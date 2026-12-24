import { GameMap, TileRef } from "@openfront/engine-api/game/GameMap";
import {
  POINT_RULES,
  PointBonus,
  STRATEGIC_POINTS,
  StrategicPointId,
} from "../configuration/StrategicPoints";
import { CountryBorders } from "./CountryBorders";

/** A strategic point on the map of one game. Positions and radii in tiles. */
export interface PlacedPoint {
  id: StrategicPointId;
  /** Position in STRATEGIC_POINTS and bit in Player.strategicPoints(). */
  index: number;
  x: number;
  y: number;
  radius: number;
  /** Ships this close to a strait are passing through it. */
  passRadius: number;
  bonus: PointBonus;
}

const cache = new Map<string, readonly PlacedPoint[]>();

/** The points of a map; asked for all the time, so worked out only once. */
export function placePoints(
  borders: CountryBorders,
  research: boolean,
): readonly PlacedPoint[] {
  const key = `${borders.gameMap}/${borders.scale}/${research}`;
  let points = cache.get(key);
  if (points === undefined) {
    points = computePoints(borders, research);
    cache.set(key, points);
  }
  return points;
}

function computePoints(
  borders: CountryBorders,
  research: boolean,
): PlacedPoint[] {
  return STRATEGIC_POINTS.flatMap((point, index) => {
    if (!point.maps.some((map) => map === borders.gameMap)) return [];
    if (point.needsResearch && !research) return [];
    const { x, y } = borders.position(point.lat, point.lon);
    const tiles = (degrees: number) =>
      borders.position(point.lat - degrees, point.lon).y - y;
    return [
      {
        id: point.id,
        index,
        x,
        y,
        radius: tiles(point.radius),
        passRadius: Math.max(
          POINT_RULES.minPassTiles,
          tiles(point.passRadius ?? POINT_RULES.passRadius),
        ),
        bonus: point.bonus,
      },
    ];
  });
}

export function isWithin(
  map: GameMap,
  tile: TileRef,
  point: PlacedPoint,
  radius: number,
): boolean {
  const dx = map.x(tile) - point.x;
  const dy = map.y(tile) - point.y;
  return dx * dx + dy * dy <= radius * radius;
}
