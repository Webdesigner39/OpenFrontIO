import { TileRef } from "@openfront/engine-api/game/GameMap";
import { GroundUnits, UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  groundUnitDamageVs,
  groundUnitStats,
  GroundUnitType,
} from "@openfront/engine-lib/configuration/GroundUnits";
import {
  zInt,
  zPlayerRef,
  zRef,
  zTile,
  zTiles,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, isUnit, Player, Unit } from "../game/Game";
import { sharedLandChain } from "../pathfinding/PathFinder";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { ShellExecution } from "./ShellExecution";

// Units a ground unit can shoot at.
const TARGET_TYPES: UnitType[] = [
  ...GroundUnits.types,
  UnitType.Warship,
  UnitType.TransportShip,
  UnitType.Destroyer,
];

/** What to build: a ground unit type, its owner and where it should drive. */
export interface GroundUnitOrder {
  type: GroundUnitType;
  owner: Player;
  targetTile: TileRef;
}

/**
 * Lenno War ground unit (tank, infantry, artillery): drives over land to its
 * target tile, takes the land it passes if its type does (see GroundUnits.ts
 * for the rules and all numbers) and shoots enemy units in range.
 * MoveGroundUnitsExecution changes its target tile; this execution notices
 * and plans a new route.
 *
 * Deterministic: integer tick counters, a path from the shared land A*, tiles
 * visited in a fixed order. No randomness.
 */
export class GroundUnitExecution implements Execution {
  private mg: Game | undefined;
  private unit: Unit | undefined;
  /** Remaining route, next tile first. */
  private path: TileRef[] = [];
  /** The target tile `path` was planned for. */
  private pathTarget: TileRef | undefined;
  private moveCooldown = 0;
  private lastShotTick = -1_000_000;

  constructor(private input: GroundUnitOrder | Unit) {}

  private get type(): GroundUnitType {
    return (
      isUnit(this.input) ? this.input.type() : this.input.type
    ) as GroundUnitType;
  }

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
    if (isUnit(this.input)) {
      this.unit = this.input;
      return;
    }
    const { type, owner, targetTile } = this.input;
    const spawn = owner.canBuild(type, targetTile);
    if (spawn === false) {
      console.warn(`Failed to build a ${type} for ${owner.name()}`);
      return;
    }
    this.unit = owner.buildUnit(type, spawn, { targetTile });
    this.capture();
  }

  tick(ticks: number): void {
    const unit = this.unit;
    if (this.mg === undefined || unit === undefined || !unit.isActive()) {
      return;
    }
    if (unit.health() <= 0) {
      unit.delete();
      return;
    }
    this.fight(ticks);
    if (this.drive()) {
      this.capture();
      // Taking defended land costs health, so it can finish the unit.
      if (unit.health() <= 0) unit.delete();
    }
  }

  private arrive(): void {
    this.unit!.setTargetTile(undefined);
    this.unit!.touch(); // clients show where units are headed
    this.path = [];
    this.pathTarget = undefined;
  }

  /** One step along the route when the move timer allows. True if moved. */
  private drive(): boolean {
    const mg = this.mg!;
    const unit = this.unit!;
    const target = unit.targetTile();
    if (target === undefined) {
      this.path = [];
      this.pathTarget = undefined;
      return false;
    }
    if (target !== this.pathTarget) {
      this.plan(target);
      if (unit.targetTile() === undefined) return false;
    }
    if (this.moveCooldown > 0) {
      this.moveCooldown--;
      return false;
    }
    // Skip route points the minimap upscaling put on water or rock.
    while (
      this.path.length > 0 &&
      (this.path[0] === unit.tile() ||
        !mg.isLand(this.path[0]) ||
        mg.isImpassable(this.path[0]))
    ) {
      this.path.shift();
    }
    const next = this.path.shift();
    if (next === undefined) {
      this.arrive();
      return false;
    }
    unit.move(next);
    this.moveCooldown = groundUnitStats(this.type).ticksPerTile - 1;
    if (this.path.length === 0) this.arrive();
    return true;
  }

  private plan(target: TileRef): void {
    const mg = this.mg!;
    const route =
      mg.isValidRef(target) && mg.isLand(target) && !mg.isImpassable(target)
        ? sharedLandChain(mg).findPath(this.unit!.tile(), target)
        : null;
    if (route === null) {
      // Unreachable (e.g. across the sea): stay put.
      this.arrive();
      return;
    }
    this.path = route;
    this.pathTarget = target;
  }

  /**
   * Take every attackable tile within captureRadius: free for empty land;
   * enemy land costs the unit health and the enemy that tile's troops.
   */
  private capture(): void {
    const stats = groundUnitStats(this.type);
    if (!stats.takesLand) return;
    const mg = this.mg!;
    const unit = this.unit!;
    const owner = unit.owner();
    const r = stats.captureRadius;
    const cx = mg.x(unit.tile());
    const cy = mg.y(unit.tile());
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (!mg.isValidCoord(x, y)) continue;
        const tile = mg.ref(x, y);
        if (!mg.isLand(tile) || mg.isImpassable(tile)) continue;
        const current = mg.owner(tile);
        if (current === owner) continue;
        if (current.isPlayer()) {
          const defender = current as Player;
          if (!owner.canAttackPlayer(defender, true)) continue;
          const troopsPerTile =
            defender.numTilesOwned() > 0
              ? defender.troops() / defender.numTilesOwned()
              : 0;
          defender.removeTroops(Math.floor(troopsPerTile));
          const damage = Math.max(
            1,
            Math.round(troopsPerTile * stats.damagePerDefenderTroop),
          );
          unit.modifyHealth(-damage, defender);
        }
        owner.conquer(tile);
      }
    }
  }

  /** Shoot the enemy unit in range this unit hurts most, once per reload. */
  private fight(ticks: number): void {
    const mg = this.mg!;
    const unit = this.unit!;
    const stats = groundUnitStats(this.type);
    if (ticks - this.lastShotTick < stats.reloadTicks) return;
    const owner = unit.owner();
    let best: Unit | undefined;
    let bestFactor = 0;
    let bestDist = 0;
    for (const { unit: other, distSquared } of mg.nearbyUnits(
      unit.tile(),
      stats.range,
      TARGET_TYPES,
    )) {
      if (other === unit || other.owner() === owner) continue;
      if (!owner.canAttackPlayer(other.owner(), true)) continue;
      const factor = groundUnitDamageVs(this.type, other.type());
      if (
        best === undefined ||
        factor > bestFactor ||
        (factor === bestFactor && distSquared < bestDist)
      ) {
        best = other;
        bestFactor = factor;
        bestDist = distSquared;
      }
    }
    if (best === undefined) return;
    this.lastShotTick = ticks;
    mg.addExecution(new ShellExecution(unit.tile(), owner, unit, best));
  }

  isActive(): boolean {
    if (this.mg === undefined) return true;
    return this.unit?.isActive() ?? false;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return GroundUnitExecutionSnapshot.write({
      input: isUnit(this.input)
        ? { unit: w.unit(this.input) }
        : {
            type: this.input.type,
            owner: w.player(this.input.owner),
            targetTile: this.input.targetTile,
          },
      initialized: this.mg !== undefined,
      unit: this.unit === undefined ? null : w.unit(this.unit),
      path: w.tiles(this.path),
      pathTarget: this.pathTarget,
      moveCooldown: this.moveCooldown,
      lastShotTick: this.lastShotTick,
    });
  }

  restoreSnapshot(s: GroundUnitExecutionState, r: SnapshotReader): void {
    this.input =
      "unit" in s.input
        ? r.unit(s.input.unit)
        : {
            type: s.input.type,
            owner: r.player(s.input.owner),
            targetTile: s.input.targetTile,
          };
    if (s.initialized) this.mg = r.game;
    if (s.unit !== null) this.unit = r.unit(s.unit);
    this.path = Array.from(s.path);
    this.pathTarget = s.pathTarget;
    this.moveCooldown = s.moveCooldown;
    this.lastShotTick = s.lastShotTick;
  }
}

const GroundUnitExecutionStateSchema = z.object({
  /** An existing unit, or the order to build one in init(). */
  input: z.union([
    z.object({ unit: zRef() }),
    z.object({
      type: z.enum(GroundUnits.types),
      owner: zPlayerRef(),
      targetTile: zTile(),
    }),
  ]),
  initialized: z.boolean(),
  /** Null before init() or when the build failed. */
  unit: zRef().nullable(),
  path: zTiles(),
  pathTarget: zTile().optional(),
  moveCooldown: zInt(),
  lastShotTick: zInt(),
});
type GroundUnitExecutionState = z.infer<typeof GroundUnitExecutionStateSchema>;

export const GroundUnitExecutionSnapshot = execSnapshotType({
  name: "GroundUnit",
  version: 1,
  schema: GroundUnitExecutionStateSchema,
  cls: () => GroundUnitExecution,
});
