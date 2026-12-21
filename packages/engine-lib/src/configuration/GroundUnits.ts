import { GroundUnits, UnitType } from "@openfront/engine-api/game/GameTypes";

/**
 * Lenno War ground units (tank, infantry, artillery): every tunable in one
 * place, so balancing needs no code changes elsewhere. Times are in ticks
 * (10 ticks = 1 second), distances in map tiles.
 *
 * How a ground unit plays (see GroundUnitExecution):
 * - It is built at the owner's nearest finished `builtAt` structure and
 *   drives to the tile the player clicked; later the player can select it and
 *   send it on.
 * - If it `takesLand`, while it drives it takes every tile within
 *   captureRadius that belongs to an enemy (a player the owner may attack) or
 *   to nobody. Its own side's and allies' land is left alone.
 * - Taking an enemy tile costs health in proportion to how densely the enemy
 *   holds its land (troops per tile), and the enemy loses that tile's share
 *   of its troops, the same as when a normal attack takes the tile. Empty
 *   land costs nothing. So well defended land wears units down.
 * - It shoots enemy units in range. A shot does `shotDamage` (give or take
 *   20%) times the `damageVs` factor for the target's type (1 if not
 *   listed). It aims at the target it hurts most, the nearest one on a tie.
 *
 * The three are a rock-paper-scissors: tanks beat infantry, infantry beats
 * artillery (it closes in and the guns are fragile), artillery beats tanks
 * (out-ranges them and hits hard).
 */
export interface GroundUnitStats {
  /** Health when built. */
  maxHealth: number;
  /** Ticks needed to drive one tile (lower is faster). */
  ticksPerTile: number;
  /** Whether it takes land as it advances. */
  takesLand: boolean;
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
  builtAt: UnitType.Factory | UnitType.City;
  /** Gold for the first unit; each further one costs this much more. */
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
  // Fast and tough; takes a wide strip of land. Beats infantry.
  [UnitType.Tank]: {
    maxHealth: 1000,
    ticksPerTile: 3,
    takesLand: true,
    captureRadius: 2,
    damagePerDefenderTroop: 0.02,
    range: 8,
    reloadTicks: 15,
    shotDamage: 250,
    damageVs: { [UnitType.Infantry]: 2, [UnitType.Artillery]: 0.5 },
    builtAt: UnitType.Factory,
    baseCost: 150_000,
    maxCost: 600_000,
  },
  // Cheap, slow, built in cities; takes defended land at a third of a
  // tank's cost per troop. Beats artillery up close, loses to tanks.
  [UnitType.Infantry]: {
    maxHealth: 400,
    ticksPerTile: 6,
    takesLand: true,
    captureRadius: 1,
    damagePerDefenderTroop: 0.007,
    range: 5,
    reloadTicks: 12,
    shotDamage: 100,
    damageVs: { [UnitType.Artillery]: 3, [UnitType.Tank]: 0.5 },
    builtAt: UnitType.City,
    baseCost: 40_000,
    maxCost: 200_000,
  },
  // Long range and heavy shots but slow and fragile; takes no land. Beats
  // tanks, loses to infantry that reaches it.
  [UnitType.Artillery]: {
    maxHealth: 400,
    ticksPerTile: 8,
    takesLand: false,
    captureRadius: 0,
    damagePerDefenderTroop: 0,
    range: 18,
    reloadTicks: 30,
    shotDamage: 300,
    damageVs: { [UnitType.Tank]: 2, [UnitType.Infantry]: 0.25 },
    builtAt: UnitType.Factory,
    baseCost: 200_000,
    maxCost: 800_000,
  },
};

export function groundUnitStats(type: GroundUnitType): GroundUnitStats {
  return GROUND_UNITS[type];
}

/**
 * Combined arms: how ground units sway the ordinary troop attacks around them.
 * Only attacks between players; ranges in tiles from the tile being taken.
 * `cost` multiplies the time a tile takes, `loss` the attacker's troop loss.
 */
export const FRONT_SUPPORT = {
  /** Attacker's tank close by: the front breaks through faster. */
  tank: { range: 14, cost: 0.65, loss: 1 },
  /** Attacker's artillery in range: the bombardment saves troops. */
  artillery: { range: 22, cost: 1, loss: 0.7 },
  /** Defender's infantry standing still is dug in and holds the line. */
  infantry: { range: 9, cost: 1.5, loss: 1.35 },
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
