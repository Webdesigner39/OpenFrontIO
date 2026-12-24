import { GroundUnits, UnitType } from "@openfront/engine-api/game/GameTypes";

/**
 * Lenno War ground units (tanks): every tunable in one place, so balancing
 * needs no code changes elsewhere. Times are in ticks (10 ticks = 1 second),
 * distances in map tiles.
 *
 * How a tank plays (see GroundUnitExecution):
 * - It is built at the owner's nearest finished `builtAt` structure and
 *   drives to the tile the player clicked; later the player can select it and
 *   send it on.
 * - While it drives it takes every tile within captureRadius that belongs to
 *   an enemy (a player the owner may attack) or to nobody. Its own side's and
 *   allies' land is left alone.
 * - Taking an enemy tile costs health in proportion to how densely the enemy
 *   holds its land (troops per tile), and the enemy loses that tile's share
 *   of its troops, the same as when a normal attack takes the tile. Empty
 *   land costs nothing. So well defended land wears tanks down.
 * - Where it was sent, it fights on by itself (TANK_PUSH).
 * - It shoots enemy units in range. A shot does `shotDamage` (give or take
 *   20%) times the `damageVs` factor for the target's type (1 if not
 *   listed). It aims at the target it hurts most, the nearest one on a tie.
 * - Trenches stop it (Trenches.ts).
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
  /** Damage of one shot before the damageVs factor. */
  shotDamage: number;
  /** Damage factor against each unit type (1 when not listed). */
  damageVs: Readonly<Partial<Record<UnitType, number>>>;
  /** The structure it is built at. */
  builtAt: UnitType.Factory;
  /** Gold for the first unit; each one owned adds half of it. */
  baseCost: number;
  /** Upper limit of the rising cost. */
  maxCost: number;
}

export type GroundUnitType = (typeof GroundUnits.types)[number];

/**
 * Ticks per tile at sea. A ground unit sent to another landmass drives to
 * one of its owner's ports and crosses on a troop ship at this speed; at sea
 * it cannot shoot and enemy ships can sink it (GroundUnitExecution).
 */
export const SEA_TICKS_PER_TILE = 2;

export const GROUND_UNITS: Readonly<Record<GroundUnitType, GroundUnitStats>> = {
  [UnitType.Tank]: {
    maxHealth: 1000,
    ticksPerTile: 3,
    captureRadius: 3,
    damagePerDefenderTroop: 0.02,
    range: 8,
    reloadTicks: 15,
    shotDamage: 250,
    damageVs: {},
    builtAt: UnitType.Factory,
    baseCost: 100_000,
    maxCost: 400_000,
  },
};

export function groundUnitStats(type: GroundUnitType): GroundUnitStats {
  return GROUND_UNITS[type];
}

/**
 * A tank that has arrived fights on by itself: against the player whose land
 * it was sent to, and whomever its owner is attacking with troops. It never
 * starts a war of its own.
 */
export const TANK_PUSH = {
  /** Enemy land this close draws it on. */
  range: 12,
  /** It stays this close to where it was sent. */
  leash: 25,
  /** Below this share of its health it holds still instead. */
  minHealth: 0.4,
} as const;

/**
 * How tanks sway the ordinary troop attacks around them. Only attacks between
 * players; range in tiles from the tile being taken. `cost` multiplies the
 * time a tile takes, `loss` the attacker's troop loss.
 */
export const FRONT_SUPPORT = {
  tank: { range: 14, cost: 0.65, loss: 0.85 },
} as const;

/**
 * Repairs: a ground unit standing near one of its owner's structures of the
 * type it is built at recovers this share of its health per second.
 */
export const GROUND_REPAIR = { range: 10, percentPerSecond: 2 } as const;

/** Damage factor of a ground unit's shot against a target type. */
export function groundUnitDamageVs(
  attacker: GroundUnitType,
  target: UnitType,
): number {
  return GROUND_UNITS[attacker].damageVs[target] ?? 1;
}
