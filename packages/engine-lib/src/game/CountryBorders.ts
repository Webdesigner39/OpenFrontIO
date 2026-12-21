import { GameMap, TileRef } from "@openfront/engine-api/game/GameMap";
import { CountryId } from "../configuration/Countries";
import { COUNTRY_BORDER_DATA } from "./CountryBorders.gen";

type BorderMap = keyof typeof COUNTRY_BORDER_DATA;

/** Whether nations mode can be played on a map: it needs real borders. */
export function hasCountries(gameMap: string): gameMap is BorderMap {
  return Object.keys(COUNTRY_BORDER_DATA).includes(gameMap);
}

/** The countries that can be played on a map, in the order they are listed. */
export function countriesOn(gameMap: string): readonly CountryId[] {
  return hasCountries(gameMap) ? COUNTRY_BORDER_DATA[gameMap].countries : [];
}

/** The map's own nations that the playable countries stand in for, by name. */
export function replacedNations(gameMap: string): readonly string[] {
  return hasCountries(gameMap) ? COUNTRY_BORDER_DATA[gameMap].replaces : [];
}

/**
 * Real country borders on one map, from the run-length data in
 * CountryBorders.gen.ts. That is at half the Normal map's size, which is a
 * Compact game's own size, so `scale` is 2 or 1 tiles per border cell.
 */
export class CountryBorders {
  readonly countries: readonly CountryId[];
  private readonly cells: Uint8Array;
  private readonly width: number;
  private readonly height: number;

  constructor(
    readonly gameMap: BorderMap,
    private readonly scale: 1 | 2,
  ) {
    const data = COUNTRY_BORDER_DATA[gameMap];
    this.countries = data.countries;
    this.width = data.width;
    this.height = data.height;
    this.cells = decode(data.rle, data.width * data.height);
  }

  /** Whether these borders are for a map of this size. */
  fits(map: GameMap): boolean {
    return (
      Math.floor(map.width() / this.scale) === this.width &&
      Math.floor(map.height() / this.scale) === this.height
    );
  }

  /** Whose original territory a tile is, or null for no playable country's. */
  countryAt(map: GameMap, tile: TileRef): CountryId | null {
    return this.countryAtCell(map.x(tile), map.y(tile));
  }

  /** countryAt for a position on the map, in tiles. */
  countryAtCell(tileX: number, tileY: number): CountryId | null {
    const x = Math.floor(tileX / this.scale);
    const y = Math.floor(tileY / this.scale);
    if (x >= this.width || y >= this.height) return null;
    const cell = this.cells[y * this.width + x];
    return cell === 0 ? null : this.countries[cell - 1];
  }

  /** Every tile a player can own inside a country's original borders. */
  tilesOf(map: GameMap, country: CountryId): TileRef[] {
    const value = this.countries.indexOf(country) + 1;
    const tiles: TileRef[] = [];
    if (value === 0) return tiles;
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] !== value) continue;
      const x = (i % this.width) * this.scale;
      const y = Math.floor(i / this.width) * this.scale;
      for (let dy = 0; dy < this.scale; dy++) {
        for (let dx = 0; dx < this.scale; dx++) {
          const tile = map.ref(x + dx, y + dy);
          if (map.isLand(tile) && !map.isImpassable(tile)) tiles.push(tile);
        }
      }
    }
    return tiles;
  }

  /** Map position of a latitude and longitude, in tiles. */
  position(lat: number, lon: number): { x: number; y: number } {
    const { x0, kx, y0, ky } = COUNTRY_BORDER_DATA[this.gameMap].projection;
    return {
      x: Math.round(((x0 + kx * lon) * this.scale) / 2),
      y: Math.round(((y0 - ky * lat) * this.scale) / 2),
    };
  }
}

// "@" for no country, "A" for the first and so on, each followed by how many
// cells it goes on for, in base 36 (digits and lower case).
function decode(rle: string, size: number): Uint8Array {
  const cells = new Uint8Array(size);
  let at = 0;
  let i = 0;
  while (i < rle.length) {
    const value = rle.charCodeAt(i++) - 64;
    let length = 0;
    while (i < rle.length) {
      const c = rle.charCodeAt(i);
      if (c >= 64 && c <= 90) break;
      length = length * 36 + (c >= 97 ? c - 87 : c - 48);
      i++;
    }
    if (value !== 0) cells.fill(value, at, at + length);
    at += length;
  }
  if (at !== size) throw new Error(`country borders: ${at} of ${size} cells`);
  return cells;
}

const cache = new Map<string, CountryBorders>();

/** The borders for a map and size, or null if the map has none. */
export function countryBorders(
  gameMap: string,
  compact: boolean,
): CountryBorders | null {
  if (!hasCountries(gameMap)) return null;
  const scale = compact ? 1 : 2;
  const key = `${gameMap}/${scale}`;
  let borders = cache.get(key);
  if (borders === undefined) {
    borders = new CountryBorders(gameMap, scale);
    cache.set(key, borders);
  }
  return borders;
}
