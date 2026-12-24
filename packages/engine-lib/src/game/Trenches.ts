import { GameMap, TileRef } from "@openfront/engine-api/game/GameMap";
import { TRENCH } from "../configuration/Trenches";

// Lenno War trenches: where one runs and what it covers. Shared by the engine
// and the build preview, so the player sees the line they will get.

/** How far around the middle the front is looked for, in tiles. */
const FRONT_SEARCH = 30;
/** Every how many tiles it looks. */
const FRONT_STEP = 2;
/** Land somebody holds counts this much more than empty land. */
const HELD_WEIGHT = 4;

/**
 * One end of the trench with its middle at `middle`, dug by the player with
 * this smallID; the other end lies opposite. It runs along the nearest border,
 * west to east if there is none.
 */
export function trenchEnd(
  map: GameMap,
  middle: TileRef,
  smallID: number,
): TileRef {
  const cx = map.x(middle);
  const cy = map.y(middle);
  let fx = 0;
  let fy = 0;
  for (let dy = -FRONT_SEARCH; dy <= FRONT_SEARCH; dy += FRONT_STEP) {
    for (let dx = -FRONT_SEARCH; dx <= FRONT_SEARCH; dx += FRONT_STEP) {
      const dist2 = dx * dx + dy * dy;
      if (dist2 === 0 || dist2 > FRONT_SEARCH * FRONT_SEARCH) continue;
      if (!map.isValidCoord(cx + dx, cy + dy)) continue;
      const tile = map.ref(cx + dx, cy + dy);
      if (!map.isLand(tile) || map.isImpassable(tile)) continue;
      const owner = map.ownerID(tile);
      if (owner === smallID) continue;
      // The nearest border decides: far land barely counts, however much.
      const weight = (owner === 0 ? 1 : HELD_WEIGHT) / (dist2 * dist2);
      fx += dx * weight;
      fy += dy * weight;
    }
  }
  const size = Math.sqrt(fx * fx + fy * fy);
  const half = TRENCH.length / 2;
  const ex = size < 1e-6 ? half : Math.round((-fy / size) * half);
  const ey = size < 1e-6 ? 0 : Math.round((fx / size) * half);
  // The two ends mirror each other, so near the map's edge take the one on it.
  for (const sign of [1, -1]) {
    const x = cx + sign * ex;
    const y = cy + sign * ey;
    if (map.isValidCoord(x, y)) return map.ref(x, y);
  }
  const x = Math.min(map.width() - 1, Math.max(0, cx + ex));
  const y = Math.min(map.height() - 1, Math.max(0, cy + ey));
  return map.ref(x, y);
}

/**
 * Whether `tile` lies within the reach of the trench from `end` through
 * `middle` to the opposite end.
 */
export function trenchCovers(
  map: GameMap,
  middle: TileRef,
  end: TileRef,
  tile: TileRef,
): boolean {
  const px = map.x(tile) - map.x(middle);
  const py = map.y(tile) - map.y(middle);
  const ex = map.x(end) - map.x(middle);
  const ey = map.y(end) - map.y(middle);
  const len2 = ex * ex + ey * ey;
  const along =
    len2 === 0 ? 0 : Math.max(-1, Math.min(1, (px * ex + py * ey) / len2));
  const dx = px - along * ex;
  const dy = py - along * ey;
  return dx * dx + dy * dy <= TRENCH.reach * TRENCH.reach;
}
