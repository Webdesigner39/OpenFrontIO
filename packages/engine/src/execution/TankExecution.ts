import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { groundUnitStats } from "@openfront/engine-lib/configuration/GroundUnits";
import {
  zInt,
  zPlayerRef,
  zRef,
  zTile,
  zTiles,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import {
  Execution,
  Game,
  isUnit,
  OwnerComp,
  Player,
  Unit,
  UnitParams,
} from "../game/Game";
import { sharedLandChain } from "../pathfinding/PathFinder";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { ShellExecution } from "./ShellExecution";

// Units a tank shoots at, most important first.
const TARGET_TYPES = [
  UnitType.Tank,
  UnitType.Warship,
  UnitType.TransportShip,
] as const;

/**
 * Lenno War tank: drives over land to its target tile, takes the land it
 * passes (see GroundUnits.ts for the rules and all numbers) and shoots enemy
 * units in range. MoveTankExecution changes its target tile; this execution
 * notices and plans a new route.
 *
 * Deterministic: integer tick counters, a path from the shared land A*, tiles
 * visited in a fixed order. No randomness.
 */
export class TankExecution implements Execution {
  private mg: Game | undefined;
  private tank: Unit | undefined;
  /** Remaining route, next tile first. */
  private path: TileRef[] = [];
  /** The target tile `path` was planned for. */
  private pathTarget: TileRef | undefined;
  private moveCooldown = 0;
  private lastShotTick = -1_000_000;

  constructor(private input: (UnitParams<UnitType.Tank> & OwnerComp) | Unit) {}

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
    if (isUnit(this.input)) {
      this.tank = this.input;
      return;
    }
    const { owner, targetTile } = this.input;
    if (targetTile === undefined) return;
    const spawn = owner.canBuild(UnitType.Tank, targetTile);
    if (spawn === false) {
      console.warn(`Failed to build a tank for ${owner.name()}`);
      return;
    }
    this.tank = owner.buildUnit(UnitType.Tank, spawn, { targetTile });
    this.capture();
  }

  tick(ticks: number): void {
    const mg = this.mg;
    const tank = this.tank;
    if (mg === undefined || tank === undefined || !tank.isActive()) return;
    if (tank.health() <= 0) {
      tank.delete();
      return;
    }
    this.fight(ticks);
    if (this.drive()) {
      this.capture();
      // Taking defended land costs health, so it can finish the tank.
      if (tank.health() <= 0) tank.delete();
    }
  }

  /** One step along the route when the move timer allows. True if moved. */
  private drive(): boolean {
    const mg = this.mg!;
    const tank = this.tank!;
    const target = tank.targetTile();
    if (target === undefined) {
      this.path = [];
      this.pathTarget = undefined;
      return false;
    }
    if (target !== this.pathTarget) {
      this.plan(target);
      if (tank.targetTile() === undefined) return false;
    }
    if (this.moveCooldown > 0) {
      this.moveCooldown--;
      return false;
    }
    // Skip route points the minimap upscaling put on water or rock.
    while (
      this.path.length > 0 &&
      (this.path[0] === tank.tile() ||
        !mg.isLand(this.path[0]) ||
        mg.isImpassable(this.path[0]))
    ) {
      this.path.shift();
    }
    const next = this.path.shift();
    if (next === undefined) {
      tank.setTargetTile(undefined);
      tank.touch(); // the client shows where tanks are headed
      this.pathTarget = undefined;
      return false;
    }
    tank.move(next);
    this.moveCooldown = groundUnitStats(UnitType.Tank).ticksPerTile - 1;
    if (this.path.length === 0) {
      tank.setTargetTile(undefined);
      tank.touch(); // the client shows where tanks are headed
      this.pathTarget = undefined;
    }
    return true;
  }

  private plan(target: TileRef): void {
    const mg = this.mg!;
    const tank = this.tank!;
    this.pathTarget = target;
    const route =
      mg.isValidRef(target) && mg.isLand(target) && !mg.isImpassable(target)
        ? sharedLandChain(mg).findPath(tank.tile(), target)
        : null;
    if (route === null) {
      // Unreachable (e.g. across the sea): stay put.
      tank.setTargetTile(undefined);
      tank.touch(); // the client shows where tanks are headed
      this.path = [];
      this.pathTarget = undefined;
      return;
    }
    this.path = route;
  }

  /**
   * Take every attackable tile within captureRadius: free for empty land;
   * enemy land costs the tank health and the enemy that tile's troops.
   */
  private capture(): void {
    const mg = this.mg!;
    const tank = this.tank!;
    const owner = tank.owner();
    const stats = groundUnitStats(UnitType.Tank);
    const r = stats.captureRadius;
    const cx = mg.x(tank.tile());
    const cy = mg.y(tank.tile());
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
          tank.modifyHealth(-damage, defender);
        }
        owner.conquer(tile);
      }
    }
  }

  /** Shoot the most important enemy unit in range, once per reload. */
  private fight(ticks: number): void {
    const mg = this.mg!;
    const tank = this.tank!;
    const stats = groundUnitStats(UnitType.Tank);
    if (ticks - this.lastShotTick < stats.reloadTicks) return;
    const owner = tank.owner();
    let best: Unit | undefined;
    let bestPriority = 0;
    let bestDist = 0;
    for (const { unit, distSquared } of mg.nearbyUnits(
      tank.tile(),
      stats.range,
      [...TARGET_TYPES],
    )) {
      if (unit === tank || unit.owner() === owner) continue;
      if (!owner.canAttackPlayer(unit.owner(), true)) continue;
      const priority = TARGET_TYPES.indexOf(
        unit.type() as (typeof TARGET_TYPES)[number],
      );
      if (
        best === undefined ||
        priority < bestPriority ||
        (priority === bestPriority && distSquared < bestDist)
      ) {
        best = unit;
        bestPriority = priority;
        bestDist = distSquared;
      }
    }
    if (best === undefined) return;
    this.lastShotTick = ticks;
    mg.addExecution(new ShellExecution(tank.tile(), owner, tank, best));
  }

  isActive(): boolean {
    if (this.mg === undefined) return true;
    return this.tank?.isActive() ?? false;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return TankExecutionSnapshot.write({
      input: isUnit(this.input)
        ? { unit: w.unit(this.input) }
        : {
            owner: w.player(this.input.owner),
            targetTile: this.input.targetTile,
          },
      initialized: this.mg !== undefined,
      tank: this.tank === undefined ? null : w.unit(this.tank),
      path: w.tiles(this.path),
      pathTarget: this.pathTarget,
      moveCooldown: this.moveCooldown,
      lastShotTick: this.lastShotTick,
    });
  }

  restoreSnapshot(s: TankExecutionState, r: SnapshotReader): void {
    this.input =
      "unit" in s.input
        ? r.unit(s.input.unit)
        : { owner: r.player(s.input.owner), targetTile: s.input.targetTile };
    if (s.initialized) this.mg = r.game;
    if (s.tank !== null) this.tank = r.unit(s.tank);
    this.path = Array.from(s.path);
    this.pathTarget = s.pathTarget;
    this.moveCooldown = s.moveCooldown;
    this.lastShotTick = s.lastShotTick;
  }
}

const TankExecutionStateSchema = z.object({
  /** An existing tank, or the params to build one in init(). */
  input: z.union([
    z.object({ unit: zRef() }),
    z.object({ owner: zPlayerRef(), targetTile: zTile().optional() }),
  ]),
  initialized: z.boolean(),
  /** Null before init() or when the build failed. */
  tank: zRef().nullable(),
  path: zTiles(),
  pathTarget: zTile().optional(),
  moveCooldown: zInt(),
  lastShotTick: zInt(),
});
type TankExecutionState = z.infer<typeof TankExecutionStateSchema>;

export const TankExecutionSnapshot = execSnapshotType({
  name: "Tank",
  version: 1,
  schema: TankExecutionStateSchema,
  cls: () => TankExecution,
});
