/**
 * Lenno War trenches: every tunable in one place. A trench is what upstream
 * calls a defense post (UnitType.DefensePost, still its name in the code and
 * on the wire). Times are in ticks (10 ticks = 1 second), distances in tiles.
 *
 * How a trench plays:
 * - The player clicks where its middle goes. Its length is fixed and it lines
 *   up across the nearest front by itself (game/Trenches.ts).
 * - Enemy troops taking the owner's land within `reach` of the line are
 *   slower and lose more (EngineConfig defensePostSpeedBonus and
 *   defensePostDefenseBonus).
 * - Enemy tanks near the line crawl and take heavy damage.
 * - From level 2 it has guns that shoot at enemy tanks; each further level
 *   makes them fire faster.
 * - It is lost, whole, when the enemy takes the tile at its middle.
 */
export const TRENCH = {
  /** End to end. */
  length: 44,
  /** How far to either side of the line it protects. */
  reach: 9,
  maxLevel: 3,
  /** How close its middle may be to other buildings (tiles). */
  buildingDist: 5,
  /** AI nations dig this far behind an attack, times a factor (tiles). */
  nationSpacing: 30,
  /** Enemy tanks near it: factor on the damage land does to them. */
  tankDamage: 4,
  /** Enemy tanks near it: factor on the time a tile takes them. */
  tankSlow: 3,
  /** The guns; reloadTicks at level 2, divided by level - 1. */
  gun: { range: 24, reloadTicks: 30, shotDamage: 150 },
  /** Gold for the first; each further one or level costs this much more. */
  baseCost: 50_000,
  maxCost: 250_000,
} as const;

/** How far from its middle a trench can protect anything. */
export const TRENCH_MAX_REACH = TRENCH.length / 2 + TRENCH.reach;
