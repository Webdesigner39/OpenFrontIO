import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  AirUnits,
  Difficulty,
  GroundUnits,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  AA_GUNS,
  AirUnitType,
} from "@openfront/engine-lib/configuration/AirUnits";
import { assertNever } from "@openfront/engine-lib/Util";
import { airBases, inAirRange, nearestBase } from "../../game/AirBases";
import { Game, Player, Unit } from "../../game/Game";
import { ConstructionExecution } from "../ConstructionExecution";
import { MoveAirUnitsExecution } from "../MoveAirUnitsExecution";
import { isEnemyTarget } from "../utils/AirDefense";
import { currentEnemy, nearestBorderTile } from "./NationGroundUnits";

/** Airfield levels a nation builds at most. */
export const NATION_AIRFIELD_LEVELS = 2;

/** Planes a nation keeps at most, by difficulty. */
function maxPlanes(difficulty: Difficulty): number {
  switch (difficulty) {
    case Difficulty.Easy:
      return 1;
    case Difficulty.Medium:
      return 3;
    case Difficulty.Hard:
      return 5;
    case Difficulty.Impossible:
      return 7;
    default:
      assertNever(difficulty);
  }
}

/** What bombers go for first. */
const BOMB_TARGETS: readonly UnitType[] = [
  UnitType.Airfield,
  UnitType.MissileSilo,
  UnitType.Factory,
  UnitType.City,
  UnitType.Port,
  UnitType.DefensePost,
];

/**
 * Lenno War: how nations use planes, in a war as commandGroundUnits sees it.
 * Fighters go for enemy planes, combat drones and recon drones support the
 * front, bombers hit buildings no SAM launcher covers. At peace planes stay.
 *
 * Runs once per nation attack tick, without state or random numbers.
 */
export function commandAirUnits(mg: Game, nation: Player): void {
  if (mg.config().gameConfig().tutorial) return;
  if (nation.unitCount(UnitType.Airfield) === 0) return;
  const enemy = currentEnemy(nation);
  if (enemy === null) return;
  const bases = airBases(mg, nation);
  if (bases.length === 0) return;
  const planes = nation.units(AirUnits.types);
  buildPlane(mg, nation, enemy, bases, planes);

  for (const plane of planes) {
    if (plane.targetTile() !== undefined) continue;
    if (plane.type() === UnitType.Bomber && plane.isLoaded() === false) {
      continue;
    }
    const type = plane.type() as AirUnitType;
    const target = pickTarget(mg, nation, enemy, bases, type, plane.tile());
    // Close enough: it circles there already.
    if (target === null) continue;
    if (
      type !== UnitType.Bomber &&
      mg.manhattanDist(target, plane.tile()) <= 12
    ) {
      continue;
    }
    mg.addExecution(new MoveAirUnitsExecution(nation, [plane.id()], target));
  }
}

function buildPlane(
  mg: Game,
  nation: Player,
  enemy: Player,
  bases: readonly Unit[],
  planes: readonly Unit[],
): void {
  const config = mg.config();
  if (planes.length >= maxPlanes(config.gameConfig().difficulty)) return;
  const own = (type: UnitType) =>
    planes.filter((p) => p.type() === type).length;
  const enemyPlanes = enemy.units(AirUnits.types).length;
  const wanted: AirUnitType[] = [];
  if (enemyPlanes > own(UnitType.Fighter)) wanted.push(UnitType.Fighter);
  if (own(UnitType.Bomber) <= own(UnitType.CombatDrone)) {
    wanted.push(UnitType.Bomber);
  }
  wanted.push(UnitType.CombatDrone);
  if (own(UnitType.ReconDrone) === 0) wanted.push(UnitType.ReconDrone);
  for (const type of wanted) {
    if (config.isUnitUnavailable(type, nation)) continue;
    const cost = mg.unitInfo(type).cost(mg, nation);
    // Keep as much again, so planes don't eat the building budget.
    if (nation.gold() < cost * 2n) continue;
    const from = bases[0].tile();
    const target = pickTarget(mg, nation, enemy, bases, type, from);
    if (target === null || nation.canBuild(type, target) === false) continue;
    mg.addExecution(new ConstructionExecution(nation, type, target));
    return;
  }
}

function pickTarget(
  mg: Game,
  nation: Player,
  enemy: Player,
  bases: readonly Unit[],
  type: AirUnitType,
  from: TileRef,
): TileRef | null {
  const inRange = (tile: TileRef) => inAirRange(mg, bases, type, tile);
  if (type === UnitType.Bomber) return bombTarget(mg, enemy, bases, inRange);
  const prey =
    type === UnitType.Fighter
      ? AirUnits.types
      : type === UnitType.CombatDrone
        ? GroundUnits.types
        : [];
  let best: TileRef | null = null;
  let bestDist = Infinity;
  for (const unit of prey.length === 0 ? [] : enemy.units(prey)) {
    const dist = mg.manhattanDist(unit.tile(), from);
    if (dist >= bestDist || !inRange(unit.tile())) continue;
    if (!isEnemyTarget(mg, nation, unit)) continue;
    best = unit.tile();
    bestDist = dist;
  }
  if (best !== null) return best;
  const front = nearestBorderTile(mg, enemy, from);
  return front !== null && inRange(front) ? front : null;
}

/** The most valuable building in range outside the enemy's SAM guns. */
function bombTarget(
  mg: Game,
  enemy: Player,
  bases: readonly Unit[],
  inRange: (tile: TileRef) => boolean,
): TileRef | null {
  const guns = enemy
    .units(UnitType.SAMLauncher)
    .filter((s) => !s.isUnderConstruction());
  const { range } = AA_GUNS[UnitType.SAMLauncher];
  for (const type of BOMB_TARGETS) {
    let best: TileRef | null = null;
    let bestDist = Infinity;
    for (const building of enemy.units(type)) {
      const tile = building.tile();
      const dist = nearestBase(mg, bases, tile)?.distSquared ?? Infinity;
      if (dist >= bestDist || !inRange(tile)) continue;
      if (
        guns.some((g) => mg.euclideanDistSquared(g.tile(), tile) <= range ** 2)
      ) {
        continue;
      }
      best = tile;
      bestDist = dist;
    }
    if (best !== null) return best;
  }
  return null;
}
