import { TileRef } from "@openfront/engine-api/game/GameMap";
import { GroundUnits, UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  GROUND_REPAIR,
  groundUnitDamageVs,
  groundUnitStats,
  GroundUnitType,
  SEA_TICKS_PER_TILE,
  TANK_PUSH,
} from "@openfront/engine-lib/configuration/GroundUnits";
import { TRENCH } from "@openfront/engine-lib/configuration/Trenches";

// How many of the owner's ports (nearest first) are tried as a place to take
// ship, each costing a land path search.
const MAX_PORTS_TRIED = 3;
import {
  zInt,
  zPlayerRef,
  zRef,
  zTile,
  zTiles,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, isUnit, Player, Unit } from "../game/Game";
import { targetTransportTile } from "../game/TransportShipUtils";
import { sharedLandChain, WaterPathFinder } from "../pathfinding/PathFinder";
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
import { movesThisTick } from "./utils/TravelSpeed";
import { inEnemyTrench } from "./utils/Trench";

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
 * Lenno War ground unit (tank): drives over land to its target tile, takes
 * the land it passes, fights on where it was sent and shoots enemy units in
 * range (GroundUnits.ts has the rules and all numbers).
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
  /**
   * Lenno War 6b: which part of the way it is on. "land" straight to the
   * target, "toPort" by land to the port it takes ship at, "sea" across to
   * `landing` (the coast nearest the target) on a troop ship.
   */
  private leg: "land" | "toPort" | "sea" = "land";
  private landing: TileRef | undefined;
  private seaPath: WaterPathFinder | undefined;
  /** The target it last took ship for, so it ferries only once per order. */
  private ferriedTo: TileRef | undefined;
  /** Where its owner last sent it, and whose land that was. */
  private post: TileRef | undefined;
  private foe: Player | undefined;
  /** The target it chose itself while pushing on; not an order. */
  private pushTarget: TileRef | undefined;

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
    if (this.leg !== "sea") {
      if (ticks % 10 === 0) {
        this.repair();
        this.pushOn();
      }
      this.fight(ticks);
    }
    const speed = this.techs().speed[this.type] ?? 1;
    for (let i = movesThisTick(ticks, speed); i > 0; i--) {
      if (this.drive()) this.capture();
      if (!unit.isActive()) return;
    }
  }

  private techs() {
    return this.mg!.config().techs(this.unit!.owner());
  }

  /** A resting unit recovers near a structure of the type it is built at. */
  private repair(): void {
    const unit = this.unit!;
    const { maxHealth, builtAt } = groundUnitStats(this.type);
    if (unit.targetTile() !== undefined || unit.health() >= maxHealth) return;
    if (unit.owner().inDoomsdayClock()) return;
    if (
      this.mg!.hasUnitNearby(
        unit.tile(),
        GROUND_REPAIR.range,
        builtAt,
        unit.owner().id(),
      )
    ) {
      unit.modifyHealth(
        Math.ceil((maxHealth * GROUND_REPAIR.percentPerSecond) / 100),
      );
    }
  }

  /** Resting at the front, picks the nearest enemy land and drives at it. */
  private pushOn(): void {
    const mg = this.mg!;
    const unit = this.unit!;
    if (unit.targetTile() !== undefined || this.post === undefined) return;
    if (
      unit.health() <
      groundUnitStats(this.type).maxHealth * TANK_PUSH.minHealth
    ) {
      return;
    }
    const owner = unit.owner();
    const foes = new Set<Player>();
    if (this.foe !== undefined) foes.add(this.foe);
    for (const attack of owner.outgoingAttacks()) {
      const target = attack.target();
      if (target.isPlayer()) foes.add(target);
    }
    for (const foe of [...foes]) {
      if (!foe.isAlive() || !owner.canAttackPlayer(foe, true)) foes.delete(foe);
    }
    if (foes.size === 0) return;
    const { range, leash } = TANK_PUSH;
    const cx = mg.x(unit.tile());
    const cy = mg.y(unit.tile());
    let best: TileRef | undefined;
    let bestDist = range * range + 1;
    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        const dist = dx * dx + dy * dy;
        if (dist >= bestDist || !mg.isValidCoord(cx + dx, cy + dy)) continue;
        const tile = mg.ref(cx + dx, cy + dy);
        if (!mg.isLand(tile) || mg.isImpassable(tile)) continue;
        const holder = mg.owner(tile);
        if (!holder.isPlayer() || !foes.has(holder as Player)) continue;
        if (mg.euclideanDistSquared(tile, this.post) > leash * leash) continue;
        best = tile;
        bestDist = dist;
      }
    }
    // Only by land: a push never takes ship.
    if (
      best === undefined ||
      sharedLandChain(mg).findPath(unit.tile(), best) === null
    ) {
      return;
    }
    this.pushTarget = best;
    unit.setTargetTile(best);
    unit.touch();
  }

  private arrive(): void {
    this.unit!.setTargetTile(undefined);
    this.unit!.touch(); // clients show where units are headed
    this.resetRoute();
    this.ferriedTo = undefined;
  }

  /** One step along the route when the move timer allows. True if moved. */
  private drive(): boolean {
    const mg = this.mg!;
    const unit = this.unit!;
    const target = unit.targetTile();
    if (target === undefined) {
      this.resetRoute();
      return false;
    }
    if (target !== this.pathTarget) {
      if (target !== this.pushTarget) this.takeOrder(target);
      this.plan(target);
      if (unit.targetTile() === undefined) return false;
    }
    if (this.moveCooldown > 0) {
      this.moveCooldown--;
      return false;
    }
    if (this.leg === "sea") return this.sail();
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
    if (next !== undefined) {
      unit.move(next);
      const slow = inEnemyTrench(mg, next, unit.owner()) ? TRENCH.tankSlow : 1;
      this.moveCooldown = groundUnitStats(this.type).ticksPerTile * slow - 1;
    }
    if (this.path.length === 0) {
      if (this.leg === "toPort") this.embark();
      else this.arrive();
    }
    return next !== undefined;
  }

  private takeOrder(target: TileRef): void {
    const mg = this.mg!;
    this.pushTarget = undefined;
    this.post = target;
    const holder = mg.isValidRef(target) ? mg.owner(target) : undefined;
    this.foe =
      holder?.isPlayer() === true && holder !== this.unit!.owner()
        ? (holder as Player)
        : undefined;
  }

  /**
   * Plans the way to `target`: straight there by land if it can, otherwise
   * (another landmass) by land to one of the owner's ports, then by sea to
   * the coast nearest the target. Stays put when neither works.
   */
  private plan(target: TileRef): void {
    const mg = this.mg!;
    const unit = this.unit!;
    this.resetRoute();
    if (
      !mg.isValidRef(target) ||
      !mg.isLand(target) ||
      mg.isImpassable(target)
    ) {
      this.arrive();
      return;
    }
    const route = sharedLandChain(mg).findPath(unit.tile(), target);
    if (route !== null) {
      this.path = route;
      this.pathTarget = target;
      return;
    }
    // Ferry at most once per order: if it already crossed and still cannot
    // reach the target by land, give up instead of sailing in circles.
    if (this.ferriedTo !== target && this.planFerry(target)) return;
    this.arrive();
  }

  private planFerry(target: TileRef): boolean {
    const mg = this.mg!;
    const unit = this.unit!;
    const owner = unit.owner();
    // With research, crossing the sea takes landing craft.
    if (mg.config().researchMode() && !this.techs().abilities.has("ferry")) {
      return false;
    }
    const landing = targetTransportTile(mg, owner, target);
    if (landing === null) return false;
    const water = mg.getWaterComponent(landing);
    if (water === null) return false;
    // The owner's finished ports on that water, nearest first; the first one
    // reachable by land is where the unit takes ship.
    const ports = owner
      .units(UnitType.Port)
      .filter(
        (p) =>
          p.isActive() &&
          !p.isUnderConstruction() &&
          mg.hasWaterComponent(p.tile(), water),
      )
      .sort(
        (a, b) =>
          mg.manhattanDist(a.tile(), unit.tile()) -
          mg.manhattanDist(b.tile(), unit.tile()),
      );
    for (const port of ports.slice(0, MAX_PORTS_TRIED)) {
      const route =
        port.tile() === unit.tile()
          ? [port.tile()]
          : sharedLandChain(mg).findPath(unit.tile(), port.tile());
      if (route === null) continue;
      this.leg = "toPort";
      this.path = route;
      this.pathTarget = target;
      this.landing = landing;
      this.ferriedTo = target;
      return true;
    }
    return false;
  }

  /** At the port: take ship (the client now draws a troop ship). */
  private embark(): void {
    this.leg = "sea";
    this.path = [];
    this.seaPath = new WaterPathFinder(this.mg!);
    // "Loaded" tells clients to draw a troop ship instead of the unit.
    this.unit!.setLoaded(true);
    this.unit!.touch();
  }

  /** One tile across the sea; at the landing tile, go ashore. */
  private sail(): boolean {
    const unit = this.unit!;
    const landing = this.landing;
    if (landing === undefined || this.seaPath === undefined) {
      this.arrive();
      return false;
    }
    const result = this.seaPath.next(unit.tile(), landing);
    switch (result.status) {
      case PathStatus.NEXT:
        unit.move(result.node);
        this.moveCooldown = SEA_TICKS_PER_TILE - 1;
        return false; // nothing to take at sea
      case PathStatus.COMPLETE:
        unit.move(result.node);
        // Ashore: the rest of the way is by land, planned on the next tick.
        this.leg = "land";
        this.seaPath = undefined;
        this.landing = undefined;
        this.pathTarget = undefined;
        unit.setLoaded(false);
        unit.touch();
        return this.mg!.isLand(unit.tile());
      case PathStatus.NOT_FOUND:
        this.arrive();
        return false;
    }
  }

  /** Forgets the current route (not the order). */
  private resetRoute(): void {
    this.path = [];
    this.pathTarget = undefined;
    this.leg = "land";
    this.landing = undefined;
    this.seaPath = undefined;
  }

  /**
   * Take every attackable tile within captureRadius: free for empty land;
   * enemy land costs the unit health and the enemy that tile's troops.
   */
  private capture(): void {
    const stats = groundUnitStats(this.type);
    const mg = this.mg!;
    const unit = this.unit!;
    const owner = unit.owner();
    const armor =
      (this.techs().damageTaken[this.type] ?? 1) *
      (inEnemyTrench(mg, unit.tile(), owner) ? TRENCH.tankDamage : 1);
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
            Math.round(
              Math.max(1, troopsPerTile * stats.damagePerDefenderTroop) * armor,
            ),
          );
          unit.modifyHealth(-damage, defender);
          // Defended land can finish the unit: modifyHealth then removes it,
          // and it takes nothing more.
          if (!unit.isActive()) return;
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
      Math.round(stats.range * (this.techs().range[this.type] ?? 1)),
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
      leg: this.leg,
      landing: this.landing,
      seaPath:
        this.seaPath === undefined ? null : waterPathFinderState(this.seaPath),
      ferriedTo: this.ferriedTo,
      post: this.post,
      foe: this.foe === undefined ? null : w.player(this.foe),
      pushTarget: this.pushTarget,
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
    this.leg = s.leg;
    this.landing = s.landing;
    this.seaPath =
      s.seaPath === null
        ? undefined
        : restoreWaterPathFinder(r.game, s.seaPath);
    this.ferriedTo = s.ferriedTo;
    this.post = s.post;
    if (s.foe !== null) this.foe = r.player(s.foe);
    this.pushTarget = s.pushTarget;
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
  leg: z.enum(["land", "toPort", "sea"]),
  landing: zTile().optional(),
  seaPath: WaterPathFinderSchema.nullable(),
  ferriedTo: zTile().optional(),
  post: zTile().optional(),
  foe: zPlayerRef().nullable(),
  pushTarget: zTile().optional(),
});
type GroundUnitExecutionState = z.infer<typeof GroundUnitExecutionStateSchema>;

export const GroundUnitExecutionSnapshot = execSnapshotType({
  name: "GroundUnit",
  version: 2,
  migrations: { 1: (d) => ({ ...(d as object), foe: null }) },
  schema: GroundUnitExecutionStateSchema,
  cls: () => GroundUnitExecution,
});
