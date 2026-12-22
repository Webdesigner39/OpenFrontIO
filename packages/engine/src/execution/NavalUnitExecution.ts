import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  GroundUnits,
  NavalUnits,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  RECON_DETECTION_RANGE,
  STEALTH_DETECTION_RANGE,
  STEALTH_SPOTTERS,
} from "@openfront/engine-lib/configuration/AirUnits";
import {
  navalUnitDamageVs,
  navalUnitStats,
  NavalUnitType,
  PORT_RULES,
  SUBMARINE_DETECTION_RANGE,
} from "@openfront/engine-lib/configuration/NavalUnits";
import { holdsPoint } from "@openfront/engine-lib/configuration/StrategicPoints";
import { isWithin } from "@openfront/engine-lib/game/PlacedPoints";
import {
  zInt,
  zPlayerRef,
  zRef,
  zTile,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, isUnit, Player, Unit } from "../game/Game";
import { canRepairAtPort } from "../game/PortRules";
import { WaterPathFinder } from "../pathfinding/PathFinder";
import { PathStatus } from "../pathfinding/types";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import {
  restoreWaterPathFinder,
  WaterPathFinderSchema,
  waterPathFinderState,
} from "../snapshot/PathfinderSnapshots";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { ShellExecution } from "./ShellExecution";
import { shootAtPlanes } from "./utils/AirDefense";
import { movesThisTick } from "./utils/TravelSpeed";

// Ships a naval unit can shoot at.
// Ground units only while they cross the sea on a troop ship.
const TARGET_TYPES: UnitType[] = [
  UnitType.Warship,
  UnitType.TransportShip,
  ...NavalUnits.types,
  ...GroundUnits.types,
];

/**
 * Lenno War: whether `viewer` can see (and so shoot) `unit`. Everything is
 * visible except enemy submarines and stealth bombers. A submarine shows
 * while one of the viewer's destroyers is within SUBMARINE_DETECTION_RANGE of
 * it, a stealth bomber while one of the STEALTH_SPOTTERS is within
 * STEALTH_DETECTION_RANGE, and both within RECON_DETECTION_RANGE of a recon
 * drone. A strategic point with `watch` shows submarines around it to its
 * holder. The client hides them with the same rule (UnitPass).
 */
export function isVisibleTo(mg: Game, unit: Unit, viewer: Player): boolean {
  const type = unit.type();
  const hidden =
    type === UnitType.Submarine ||
    (type === UnitType.Bomber &&
      mg.config().techs(unit.owner()).abilities.has("stealth"));
  if (!hidden) return true;
  if (unit.owner() === viewer || viewer.isFriendly(unit.owner())) return true;
  const spotted = (range: number, by: readonly UnitType[]) =>
    mg.anyUnitNearby(unit.tile(), range, by, (u) => u.isActive(), viewer.id());
  if (type === UnitType.Submarine && isWatched(mg, unit, viewer)) return true;
  return (
    (type === UnitType.Submarine
      ? spotted(SUBMARINE_DETECTION_RANGE, [UnitType.Destroyer])
      : spotted(STEALTH_DETECTION_RANGE, STEALTH_SPOTTERS)) ||
    spotted(RECON_DETECTION_RANGE, [UnitType.ReconDrone])
  );
}

function isWatched(mg: Game, unit: Unit, viewer: Player): boolean {
  const held = viewer.strategicPoints();
  if (held === 0) return false;
  return mg
    .config()
    .strategicPoints()
    .some(
      (p) =>
        p.bonus.watch === true &&
        holdsPoint(held, p.index) &&
        isWithin(mg, unit.tile(), p, p.radius),
    );
}

/** What to build: a naval unit type, its owner and where it should sail. */
export interface NavalUnitOrder {
  type: NavalUnitType;
  owner: Player;
  targetTile: TileRef;
}

/**
 * Lenno War naval unit (destroyer, submarine): sails to its target tile and
 * shoots enemy ships in range (see NavalUnits.ts for all numbers).
 * MoveWarshipExecution changes its target tile, as for warships.
 *
 * Deterministic: integer tick counters and the shared water pathfinder. No
 * randomness.
 */
export class NavalUnitExecution implements Execution {
  private mg: Game | undefined;
  private unit: Unit | undefined;
  private pathfinder: WaterPathFinder | undefined;
  private moveCooldown = 0;
  private lastShotTick = -1_000_000;

  constructor(private input: NavalUnitOrder | Unit) {}

  private get type(): NavalUnitType {
    return (
      isUnit(this.input) ? this.input.type() : this.input.type
    ) as NavalUnitType;
  }

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
    this.pathfinder = new WaterPathFinder(mg);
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
    if (ticks % 10 === 0) this.repair();
    this.fight(ticks);
    if (this.type === UnitType.Destroyer) {
      shootAtPlanes(this.mg, unit, ticks);
    }
    const speed = this.mg.config().techs(unit.owner()).speed[this.type] ?? 1;
    for (let i = movesThisTick(ticks, speed); i > 0; i--) this.sail();
  }

  /** Recovers at an open port; not while the Doomsday Clock drains the owner. */
  private repair(): void {
    const unit = this.unit!;
    const max = navalUnitStats(this.type).maxHealth;
    if (unit.health() >= max || unit.owner().inDoomsdayClock()) return;
    if (!canRepairAtPort(this.mg!, unit.owner(), unit.tile())) return;
    unit.modifyHealth(
      Math.ceil((max * PORT_RULES.repairPercentPerSecond) / 100),
    );
  }

  /** One step towards the target tile when the move timer allows. */
  private sail(): void {
    const unit = this.unit!;
    const target = unit.targetTile();
    if (target === undefined) return;
    if (this.moveCooldown > 0) {
      this.moveCooldown--;
      return;
    }
    const result = this.pathfinder!.next(unit.tile(), target);
    switch (result.status) {
      case PathStatus.NEXT:
        unit.move(result.node);
        this.moveCooldown = navalUnitStats(this.type).ticksPerTile - 1;
        break;
      case PathStatus.COMPLETE:
        unit.move(result.node);
        unit.setTargetTile(undefined);
        unit.touch();
        break;
      case PathStatus.NOT_FOUND:
        // Another body of water: stay where it is.
        unit.setTargetTile(undefined);
        unit.touch();
        break;
    }
  }

  /** Shoot the visible enemy ship in range this unit hurts most. */
  private fight(ticks: number): void {
    const mg = this.mg!;
    const unit = this.unit!;
    const stats = navalUnitStats(this.type);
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
      if (!isVisibleTo(mg, other, owner)) continue;
      if (GroundUnits.has(other.type()) && !mg.isWater(other.tile())) continue;
      const factor = navalUnitDamageVs(this.type, other.type());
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
    return NavalUnitExecutionSnapshot.write({
      input: isUnit(this.input)
        ? { unit: w.unit(this.input) }
        : {
            type: this.input.type,
            owner: w.player(this.input.owner),
            targetTile: this.input.targetTile,
          },
      initialized: this.mg !== undefined,
      unit: this.unit === undefined ? null : w.unit(this.unit),
      pathfinder:
        this.pathfinder === undefined
          ? null
          : waterPathFinderState(this.pathfinder),
      moveCooldown: this.moveCooldown,
      lastShotTick: this.lastShotTick,
    });
  }

  restoreSnapshot(s: NavalUnitExecutionState, r: SnapshotReader): void {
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
    if (s.pathfinder !== null) {
      this.pathfinder = restoreWaterPathFinder(r.game, s.pathfinder);
    }
    this.moveCooldown = s.moveCooldown;
    this.lastShotTick = s.lastShotTick;
  }
}

const NavalUnitExecutionStateSchema = z.object({
  /** An existing unit, or the order to build one in init(). */
  input: z.union([
    z.object({ unit: zRef() }),
    z.object({
      type: z.enum(NavalUnits.types),
      owner: zPlayerRef(),
      targetTile: zTile(),
    }),
  ]),
  initialized: z.boolean(),
  /** Null before init() or when the build failed. */
  unit: zRef().nullable(),
  pathfinder: WaterPathFinderSchema.nullable(),
  moveCooldown: zInt(),
  lastShotTick: zInt(),
});
type NavalUnitExecutionState = z.infer<typeof NavalUnitExecutionStateSchema>;

export const NavalUnitExecutionSnapshot = execSnapshotType({
  name: "NavalUnit",
  version: 1,
  schema: NavalUnitExecutionStateSchema,
  cls: () => NavalUnitExecution,
});
