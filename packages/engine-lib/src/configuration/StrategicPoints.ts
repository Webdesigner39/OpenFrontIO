import { GameMapType, UnitType } from "@openfront/engine-api/game/GameTypes";

/**
 * Lenno War strategic points: a few places on the map worth fighting for.
 * Part of nations mode (Countries.ts), all numbers in one place.
 *
 * WHO HOLDS ONE: whoever owns the most land around it, at least
 * POINT_RULES.minShare of it. Losing the land loses the bonus. An empire
 * (POINT_RULES.empireShare) holds none.
 *
 * HOW TO BALANCE: in `bonus` every value is a factor, 1 means no change.
 *   - toll      what a foreign trade ship passing pays, as a share of its
 *               cargo. Keep it small on the busy straits: at 0.3 the
 *               Suez Canal alone out-earned nearly every economy. Allies pass for free, players the holder has an embargo
 *               on lose the ship, and their warships are shelled.
 *   - watch     enemy submarines around the point are visible to the holder
 *   - growth    how fast the holder's troops come back
 *   - research  how fast the holder researches
 *   - cost      price per unit type for the holder
 *   - defense   attacks on the holder's land around the point advance slower
 *               (slow 1.4 = 40 % slower) and lose more (losses)
 *
 * `radius` is the land that counts, in degrees. `maps` leaves out maps where
 * a point makes no sense: on Europe the Suez Canal ends at the map's edge.
 * The texts players read are in resources/lang (strategic_point.<id>.*).
 *
 * Players' points are stored and sent as a bit per point, by position in this
 * list: only ever add at the end.
 */
export type StrategicPointId =
  | "suez"
  | "panama"
  | "gibraltar"
  | "bosporus"
  | "ukraine"
  | "ruhr"
  | "alps"
  | "siliconValley";

export interface PointBonus {
  toll?: number;
  watch?: boolean;
  growth?: number;
  research?: number;
  cost?: Partial<Record<UnitType, number>>;
  defense?: { slow: number; losses: number };
}

export interface StrategicPoint {
  id: StrategicPointId;
  lat: number;
  lon: number;
  radius: number;
  /** Instead of POINT_RULES.passRadius. */
  passRadius?: number;
  maps: readonly GameMapType[];
  /** Only in games with research. */
  needsResearch?: boolean;
  bonus: PointBonus;
}

const WORLD = [GameMapType.World, GameMapType.World4000];
const BOTH = [...WORLD, GameMapType.Europe];

export const STRATEGIC_POINTS: readonly StrategicPoint[] = [
  {
    id: "suez",
    lat: 30.3,
    lon: 32.5,
    radius: 1.6,
    maps: WORLD,
    bonus: { toll: 0.1 },
  },
  {
    id: "panama",
    lat: 9.1,
    lon: -79.8,
    radius: 1.6,
    maps: WORLD,
    bonus: { toll: 0.15 },
  },
  {
    id: "gibraltar",
    lat: 35.95,
    lon: -5.5,
    radius: 1.6,
    maps: BOTH,
    bonus: { toll: 0.08, watch: true },
  },
  {
    id: "bosporus",
    lat: 41.1,
    lon: 29.05,
    radius: 1.6,
    passRadius: 0.6, // ships cut the corner on World 4000
    maps: BOTH,
    bonus: { toll: 0.15 },
  },
  {
    id: "ukraine",
    lat: 49,
    lon: 32,
    radius: 1.6,
    maps: BOTH,
    bonus: { growth: 1.1 },
  },
  {
    id: "ruhr",
    lat: 51.5,
    lon: 7.4,
    radius: 1.3,
    maps: BOTH,
    bonus: { cost: { [UnitType.Tank]: 0.8 } },
  },
  {
    id: "alps",
    lat: 46.6,
    lon: 9.5,
    radius: 2.2,
    maps: BOTH,
    bonus: { defense: { slow: 1.25, losses: 1.25 } },
  },
  {
    id: "siliconValley",
    lat: 37.4,
    lon: -121.5,
    radius: 1.6,
    maps: WORLD,
    needsResearch: true,
    bonus: { research: 1.2 },
  },
];

export const POINT_RULES = {
  /** Share of the land around a point its holder needs. */
  minShare: 0.4,
  /**
   * How much more of it a challenger needs than the holder has, so a point on
   * a front doesn't change hands every few seconds.
   */
  takeoverLead: 0.25,
  /**
   * An empire with more than this share of all land loses its points, and gets
   * none before it is back below `empireReturnShare`. Without this brake the
   * leader collected all of them and won every AI test game.
   */
  empireShare: 0.4,
  empireReturnShare: 0.35,
  /** How close to a strait a ship passes through it, in degrees... */
  passRadius: 0.35,
  /** ...but never fewer tiles than this. */
  minPassTiles: 4,
  /**
   * Health a hostile warship loses on the way through a strait, in percent.
   * Dealt over the passage, so slow ships lose more.
   */
  passageDamagePercent: 40,
};

/** What all the points of one player add up to. */
export interface PointBonuses {
  growth: number;
  research: number;
  cost: Partial<Record<UnitType, number>>;
}

export function holdsPoint(points: number, index: number): boolean {
  return (points & (1 << index)) !== 0;
}

const cache = new Map<number, PointBonuses>();

export function pointBonuses(points: number): PointBonuses {
  const cached = cache.get(points);
  if (cached !== undefined) return cached;
  const total: PointBonuses = { growth: 1, research: 1, cost: {} };
  STRATEGIC_POINTS.forEach(({ bonus }, index) => {
    if (!holdsPoint(points, index)) return;
    total.growth *= bonus.growth ?? 1;
    total.research *= bonus.research ?? 1;
    for (const [type, factor] of Object.entries(bonus.cost ?? {})) {
      const unit = type as UnitType;
      total.cost[unit] = (total.cost[unit] ?? 1) * factor;
    }
  });
  cache.set(points, total);
  return total;
}
