import { GroundUnits, UnitType } from "@openfront/engine-api/game/GameTypes";

/**
 * Lenno War ground units: every tunable in one place, so balancing needs no
 * code changes elsewhere. Times are in ticks (10 ticks = 1 second), distances
 * in map tiles.
 *
 * How a ground unit plays (see TankExecution):
 * - It is built at the owner's nearest finished Factory and drives to the
 *   tile the player clicked; later the player can select it and send it on.
 * - While it drives it takes every tile within captureRadius that belongs to
 *   an enemy (a player the owner may attack) or to nobody. Its own side's and
 *   allies' land is left alone.
 * - Taking an enemy tile costs health in proportion to how densely the enemy
 *   holds its land (troops per tile), and the enemy loses that tile's share
 *   of its troops, the same as when a normal attack takes the tile. Empty
 *   land costs nothing. So well defended land wears tanks down.
 * - It shoots enemy units in range (tanks first, then warships and transport
 *   ships) with the warship's shells.
 */
export interface GroundUnitStats {
  /** Health when built. */
  maxHealth: number;
  /** Ticks needed to drive one tile (lower is faster). */
  ticksPerTile: number;
  /** Tiles around the unit it takes as it drives (0 = only its own tile). */
  captureRadius: number;
  /**
   * Health lost per enemy tile taken, per enemy troop on that tile (the
   * enemy's troops divided by its tiles). At least 1 per enemy tile.
   */
  damagePerDefenderTroop: number;
  /** Shooting range in tiles. */
  range: number;
  /** Ticks between two shots. */
  reloadTicks: number;
  /** Gold for the first unit; each further one costs this much more. */
  baseCost: number;
  /** Upper limit of the rising cost. */
  maxCost: number;
}

export type GroundUnitType = (typeof GroundUnits.types)[number];

export const GROUND_UNITS: Readonly<Record<GroundUnitType, GroundUnitStats>> = {
  [UnitType.Tank]: {
    maxHealth: 1000,
    ticksPerTile: 3,
    captureRadius: 2,
    damagePerDefenderTroop: 0.02,
    range: 8,
    reloadTicks: 15,
    baseCost: 150_000,
    maxCost: 600_000,
  },
};

export function groundUnitStats(type: GroundUnitType): GroundUnitStats {
  return GROUND_UNITS[type];
}
