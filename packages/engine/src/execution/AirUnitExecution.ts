import { TileRef } from "@openfront/engine-api/game/GameMap";
import { AirUnits, UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  AIR_NO_BASE_LOSS,
  AIR_ORBIT_RADIUS,
  AIR_REPAIR,
  AIR_RETREAT_HEALTH,
  airUnitDamageVs,
  airUnitStats,
  AirUnitType,
  BOMB,
} from "@openfront/engine-lib/configuration/AirUnits";
import {
  zInt,
  zPlayerRef,
  zRef,
  zTile,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { airBases, nearestBase } from "../game/AirBases";
import { Execution, Game, isUnit, Player, Unit } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { ShellExecution } from "./ShellExecution";
import { isEnemyTarget } from "./utils/AirDefense";
import { dropBomb } from "./utils/DropBomb";
import { movesThisTick } from "./utils/TravelSpeed";

/** Corners of the circle flown around a post, in units of its radius. */
const ORBIT: readonly (readonly [number, number])[] = [
  [1, 0],
  [0.7, 0.7],
  [0, 1],
  [-0.7, 0.7],
  [-1, 0],
  [-0.7, -0.7],
  [0, -1],
  [0.7, -0.7],
];

/** What to build: a plane type, its owner and where it should fly. */
export interface AirUnitOrder {
  type: AirUnitType;
  owner: Player;
  targetTile: TileRef;
}

/**
 * Lenno War plane: flies to its target tile, circles there and shoots, or
 * (bombers) drops its bomb and returns. Rules and numbers in AirUnits.ts.
 * MoveAirUnitsExecution changes its target tile.
 *
 * Deterministic: integer positions and tick counters, no randomness.
 */
export class AirUnitExecution implements Execution {
  private mg: Game | undefined;
  private unit: Unit | undefined;
  /** What it circles while it has no target: its last target, or a base. */
  private post: TileRef | undefined;
  private orbit = 0;
  private lastShotTick = -1_000_000;
  /** Ticks at a base still needed to load the next bomb. */
  private rearm = 0;

  constructor(private input: AirUnitOrder | Unit) {}

  private get type(): AirUnitType {
    return (
      isUnit(this.input) ? this.input.type() : this.input.type
    ) as AirUnitType;
  }

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
    if (isUnit(this.input)) {
      this.unit = this.input;
      this.post = this.unit.tile();
      return;
    }
    const { type, owner, targetTile } = this.input;
    const spawn = owner.canBuild(type, targetTile);
    if (spawn === false) {
      console.warn(`Failed to build a ${type} for ${owner.name()}`);
      return;
    }
    this.unit = owner.buildUnit(
      type,
      spawn,
      // For a bomber, loaded means it carries a bomb.
      type === UnitType.Bomber ? { targetTile, loaded: true } : { targetTile },
    );
    this.post = spawn;
  }

  tick(ticks: number): void {
    const unit = this.unit;
    if (this.mg === undefined || unit === undefined || !unit.isActive()) {
      return;
    }
    if ((ticks + unit.id()) % 10 === 0) {
      this.checkBase();
      if (!unit.isActive()) return;
    }
    this.fight(ticks);
    this.fly(ticks);
  }

  /** Once a second: range, repair, rearming and the way home. */
  private checkBase(): void {
    const mg = this.mg!;
    const unit = this.unit!;
    const stats = airUnitStats(this.type);
    const bases = airBases(mg, unit.owner());
    const home = nearestBase(mg, bases, unit.tile());
    if (home === null) {
      if (unit.targetTile() !== undefined) this.dropTarget();
      unit.modifyHealth(-Math.ceil(stats.maxHealth * AIR_NO_BASE_LOSS));
      return;
    }

    const goal = unit.targetTile() ?? this.post!;
    const reach = nearestBase(mg, bases, goal)!.distSquared;
    const damaged = unit.health() < stats.maxHealth * AIR_RETREAT_HEALTH;
    if (damaged || reach > stats.range ** 2) {
      this.dropTarget();
      this.post = home.base.tile();
    } else if (this.type === UnitType.Bomber) {
      // Bombers wait at a base, also when it moves or a nearer one opens.
      this.post = home.base.tile();
    }

    if (home.distSquared > AIR_REPAIR.range ** 2) return;
    if (this.rearm > 0) {
      this.rearm = Math.max(0, this.rearm - 10);
      if (this.rearm === 0) unit.setLoaded(true);
    }
    if (unit.health() < stats.maxHealth && !unit.owner().inDoomsdayClock()) {
      unit.modifyHealth(
        Math.ceil((stats.maxHealth * AIR_REPAIR.percentPerSecond) / 100),
      );
    }
  }

  private dropTarget(): void {
    if (this.unit!.targetTile() === undefined) return;
    this.unit!.setTargetTile(undefined);
    this.unit!.touch(); // clients show where units are headed
  }

  private fly(ticks: number): void {
    const mg = this.mg!;
    const unit = this.unit!;
    const speed =
      (airUnitStats(this.type).tilesPerSecond / 10) *
      (mg.config().techs(unit.owner()).speed[this.type] ?? 1);
    const steps = movesThisTick(ticks, speed);
    if (steps === 0) return;

    // A bomber without a bomb keeps its order until it has rearmed at base.
    const waiting = this.type === UnitType.Bomber && this.rearm > 0;
    const target = waiting ? undefined : unit.targetTile();
    if (target === undefined) {
      const corner = this.orbitTile();
      this.stepTowards(corner, steps);
      if (unit.tile() === corner) this.orbit = (this.orbit + 1) % ORBIT.length;
      return;
    }
    this.stepTowards(target, steps);
    if (unit.tile() !== target) return;
    this.dropTarget();
    if (this.type === UnitType.Bomber) {
      this.bomb(target);
    } else {
      this.post = target;
    }
  }

  /** Bombs the target unless it is own, friendly or empty land. */
  private bomb(target: TileRef): void {
    const mg = this.mg!;
    const owner = this.unit!.owner();
    const landlord = mg.owner(target);
    const hostile = landlord.isPlayer()
      ? landlord !== owner && owner.canAttackPlayer(landlord, true)
      : mg.isWater(target);
    if (!hostile) return;
    dropBomb(mg, this.unit!, target);
    this.rearm = BOMB.rearmTicks;
    this.unit!.setLoaded(false);
  }

  private orbitTile(): TileRef {
    const mg = this.mg!;
    const [dx, dy] = ORBIT[this.orbit];
    const clamp = (v: number, size: number) =>
      Math.max(0, Math.min(size - 1, v));
    return mg.ref(
      clamp(mg.x(this.post!) + Math.round(dx * AIR_ORBIT_RADIUS), mg.width()),
      clamp(mg.y(this.post!) + Math.round(dy * AIR_ORBIT_RADIUS), mg.height()),
    );
  }

  /** Flies up to `steps` tiles in a straight line, stopping at the goal. */
  private stepTowards(goal: TileRef, steps: number): void {
    const mg = this.mg!;
    const unit = this.unit!;
    const x = mg.x(unit.tile());
    const y = mg.y(unit.tile());
    const dx = mg.x(goal) - x;
    const dy = mg.y(goal) - y;
    const far = Math.max(Math.abs(dx), Math.abs(dy));
    if (far === 0) return;
    if (far <= steps) {
      unit.move(goal);
      return;
    }
    unit.move(
      mg.ref(
        x + Math.round((dx * steps) / far),
        y + Math.round((dy * steps) / far),
      ),
    );
  }

  /** Shoot the visible enemy in range this plane hurts most. */
  private fight(ticks: number): void {
    const mg = this.mg!;
    const unit = this.unit!;
    const stats = airUnitStats(this.type);
    if (stats.shotRange === 0) return;
    if (ticks - this.lastShotTick < stats.reloadTicks) return;
    const owner = unit.owner();
    let best: Unit | undefined;
    let bestFactor = 0;
    let bestDist = 0;
    for (const { unit: other, distSquared } of mg.nearbyUnits(
      unit.tile(),
      stats.shotRange,
      Object.keys(stats.damageVs) as UnitType[],
    )) {
      const factor = airUnitDamageVs(this.type, other.type());
      if (
        best !== undefined &&
        (factor < bestFactor ||
          (factor === bestFactor && distSquared >= bestDist))
      ) {
        continue;
      }
      if (!isEnemyTarget(mg, owner, other)) continue;
      best = other;
      bestFactor = factor;
      bestDist = distSquared;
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
    return AirUnitExecutionSnapshot.write({
      input: isUnit(this.input)
        ? { unit: w.unit(this.input) }
        : {
            type: this.input.type,
            owner: w.player(this.input.owner),
            targetTile: this.input.targetTile,
          },
      initialized: this.mg !== undefined,
      unit: this.unit === undefined ? null : w.unit(this.unit),
      post: this.post ?? null,
      orbit: this.orbit,
      lastShotTick: this.lastShotTick,
      rearm: this.rearm,
    });
  }

  restoreSnapshot(s: AirUnitExecutionState, r: SnapshotReader): void {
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
    if (s.post !== null) this.post = s.post;
    this.orbit = s.orbit;
    this.lastShotTick = s.lastShotTick;
    this.rearm = s.rearm;
  }
}

const AirUnitExecutionStateSchema = z.object({
  /** An existing plane, or the order to build one in init(). */
  input: z.union([
    z.object({ unit: zRef() }),
    z.object({
      type: z.enum(AirUnits.types),
      owner: zPlayerRef(),
      targetTile: zTile(),
    }),
  ]),
  initialized: z.boolean(),
  /** Null before init() or when the build failed. */
  unit: zRef().nullable(),
  post: zTile().nullable(),
  orbit: zInt()
    .min(0)
    .max(ORBIT.length - 1),
  lastShotTick: zInt(),
  rearm: zInt(),
});
type AirUnitExecutionState = z.infer<typeof AirUnitExecutionStateSchema>;

export const AirUnitExecutionSnapshot = execSnapshotType({
  name: "AirUnit",
  version: 1,
  schema: AirUnitExecutionStateSchema,
  cls: () => AirUnitExecution,
});
