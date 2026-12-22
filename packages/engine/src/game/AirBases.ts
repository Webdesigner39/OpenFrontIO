import { TileRef } from "@openfront/engine-api/game/GameMap";
import { AirUnits, UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  airUnitStats,
  AirUnitType,
  PLANES_PER_AIRFIELD_LEVEL,
} from "@openfront/engine-lib/configuration/AirUnits";
import { Game, Player, Unit } from "./Game";

/** Finished airfields: where planes are built. */
function airfields(player: Player): Unit[] {
  return player
    .units(UnitType.Airfield)
    .filter((a) => a.isActive() && !a.isUnderConstruction());
}

/**
 * Lenno War: where a player's planes can land. Airfields and, with the
 * aircraft carrier tech, warships.
 */
export function airBases(mg: Game, player: Player): Unit[] {
  const bases = airfields(player);
  if (mg.config().techs(player).abilities.has("carriers")) {
    bases.push(...player.units(UnitType.Warship).filter((w) => w.isActive()));
  }
  return bases;
}

/** The base closest to a tile, with its squared distance. */
export function nearestBase(
  mg: Game,
  bases: readonly Unit[],
  tile: TileRef,
): { base: Unit; distSquared: number } | null {
  let best: { base: Unit; distSquared: number } | null = null;
  for (const base of bases) {
    const distSquared = mg.euclideanDistSquared(base.tile(), tile);
    if (best === null || distSquared < best.distSquared) {
      best = { base, distSquared };
    }
  }
  return best;
}

/** Whether a plane may be sent to a tile: some base has to be in range. */
export function inAirRange(
  mg: Game,
  bases: readonly Unit[],
  type: AirUnitType,
  tile: TileRef,
): boolean {
  const near = nearestBase(mg, bases, tile);
  return near !== null && near.distSquared <= airUnitStats(type).range ** 2;
}

/** Whether the player's airfields have room for one more plane. */
export function hasHangarSpace(player: Player): boolean {
  const levels = airfields(player).reduce((sum, a) => sum + a.level(), 0);
  return (
    player.units(AirUnits.types).length < levels * PLANES_PER_AIRFIELD_LEVEL
  );
}

/** The airfield a new plane bound for `tile` starts from, if it can. */
export function airUnitSpawn(
  mg: Game,
  player: Player,
  type: AirUnitType,
  tile: TileRef,
): TileRef | false {
  if (!hasHangarSpace(player)) return false;
  if (!inAirRange(mg, airBases(mg, player), type, tile)) return false;
  return nearestBase(mg, airfields(player), tile)?.base.tile() ?? false;
}
