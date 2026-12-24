import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  PlayerType,
  Structures,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  COUNTRIES,
  COUNTRY_START,
  CountryId,
  StartStructure,
} from "@openfront/engine-lib/configuration/Countries";
import { techMask } from "@openfront/engine-lib/configuration/Research";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { structureExecution } from "../execution/ConstructionExecution";
import { PlayerExecution } from "../execution/PlayerExecution";
import { Game, Player } from "./Game";

// Lenno War nations mode, the start of a game: during the spawn phase every
// country already stands on the map, run by its AI nation, and a human takes
// one over by picking any tile in it. Rules and numbers: Countries.ts.

// How far from its real place a structure may be put, in tiles.
const PLACE_RANGE = 40;

/** The country an AI nation stands for, or null if it is an ordinary one. */
export function countryOfNation(mg: Game, nation: Player): CountryId | null {
  const borders = mg.config().countryBorders();
  if (borders === null || nation.type() !== PlayerType.Nation) return null;
  const flag = nation.info().nationFlag;
  return borders.countries.find((id) => COUNTRIES[id].flag === flag) ?? null;
}

function leaderOf(mg: Game, country: CountryId): Player | undefined {
  return mg
    .allPlayers()
    .find((p) => p.country() === country && p.type() === PlayerType.Human);
}

/**
 * Whether `player` can take or keep a country: false outside nations mode,
 * and once other humans lead them all.
 */
export function freeCountries(mg: Game, player: Player): boolean {
  const borders = mg.config().countryBorders();
  if (borders === null) return false;
  return borders.countries.some((id) => {
    const leader = leaderOf(mg, id);
    return leader === undefined || leader === player;
  });
}

/** Gives every country to the AI nation that stands for it. */
export function placeCountries(mg: Game): void {
  for (const nation of mg.allPlayers()) {
    const country = countryOfNation(mg, nation);
    if (country !== null) occupy(mg, nation, country);
  }
}

/**
 * Makes `player` the leader of the country `tile` lies in, or of a random
 * free one without a tile. The country it led before goes back to its AI.
 * False, having changed nothing, if there is no free country to take.
 */
export function takeCountry(
  mg: Game,
  player: Player,
  tile: TileRef | undefined,
  random: PseudoRandom,
): boolean {
  const borders = mg.config().countryBorders();
  if (borders === null) return false;
  let country: CountryId | null;
  if (tile === undefined) {
    const free = borders.countries.filter(
      (id) => leaderOf(mg, id) === undefined,
    );
    country = free.length > 0 ? random.randElement(free) : null;
  } else {
    country = borders.countryAt(mg, tile);
  }
  if (country === null || leaderOf(mg, country) !== undefined) return false;

  const previous = player.country();
  // Land a player spawned on before a country came free.
  if (previous === null) {
    for (const t of [...player.tiles()]) player.relinquish(t);
  }
  occupy(mg, player, country);
  if (previous !== null) {
    const nation = mg
      .allPlayers()
      .find((p) => countryOfNation(mg, p) === previous);
    if (nation !== undefined) occupy(mg, nation, previous as CountryId);
  }
  return true;
}

function occupy(mg: Game, player: Player, country: CountryId): void {
  const borders = mg.config().countryBorders()!;
  const tiles = borders.tilesOf(mg, country);
  for (const holder of mg.allPlayers()) {
    if (holder !== player && holder.country() === country) {
      holder.setCountry(null);
    }
  }
  for (const tile of tiles) {
    if (mg.owner(tile) !== player) player.conquer(tile);
  }
  player.setCountry(country);
  if (!player.hasSpawned()) mg.addExecution(new PlayerExecution(player));
  const { lat, lon } = COUNTRIES[country].start[0];
  const capital =
    placeNear(mg, player, lat, lon, () => true) ?? tiles[0] ?? undefined;
  if (capital === undefined) return;
  player.setSpawnTile(capital);
  mg.stats().recordSpawnTile(player, capital);
}

/**
 * Ends the picking: gives humans who never picked a random country, then
 * leaves each country the land around its capital, builds what it starts
 * with and musters its army (COUNTRY_START). The rest of its land is empty
 * until somebody takes it; nobody else could spawn there.
 */
export function startCountries(mg: Game, random: PseudoRandom): void {
  for (const player of mg.allPlayers()) {
    if (player.type() === PlayerType.Human && !player.hasSpawned()) {
      takeCountry(mg, player, undefined, random);
    }
  }
  for (const player of mg.allPlayers()) {
    const country = player.country();
    if (country === null || player.numTilesOwned() === 0) continue;
    keepCapitalRegion(mg, player);
    const [capital, ...others] = COUNTRIES[country as CountryId].start;
    build(mg, player, {
      ...capital,
      level: Math.min(capital.level, COUNTRY_START.capitalLevel),
    });
    const borders = mg.config().countryBorders()!;
    const home = borders.position(capital.lat, capital.lon);
    const far = (s: StartStructure) => {
      const { x, y } = borders.position(s.lat, s.lon);
      return (x - home.x) * (x - home.x) + (y - home.y) * (y - home.y);
    };
    others.sort((a, b) => far(a) - far(b));
    for (const type of [UnitType.Factory, UnitType.Port]) {
      others.some(
        (s) => s.type === type && build(mg, player, { ...s, level: 1 }),
      );
    }
    if (mg.config().researchMode()) {
      player.research().techs |= techMask(
        COUNTRIES[country as CountryId].techs,
      );
    }
    player.setTroops(
      mg.config().startManpower(player.info()) * COUNTRY_START.troops,
    );
  }
}

/** Gives up all but the land closest to the capital. */
function keepCapitalRegion(mg: Game, player: Player): void {
  const keep = Math.round(mg.numLandTiles() / COUNTRY_START.landShare);
  const capital = player.spawnTile();
  if (capital === undefined || player.numTilesOwned() <= keep) return;
  const dist = (t: TileRef) => mg.euclideanDistSquared(t, capital);
  const tiles = [...player.tiles()].sort((a, b) => dist(a) - dist(b) || a - b);
  for (const tile of tiles.slice(keep)) player.relinquish(tile);
}

/** False if it finds no room. */
function build(mg: Game, player: Player, s: StartStructure): boolean {
  if (mg.config().isUnitDisabled(s.type)) return false;
  const fits = (t: TileRef) => s.type !== UnitType.Port || mg.isOceanShore(t);
  const spaced = (t: TileRef) =>
    fits(t) &&
    !mg.anyUnitNearby(
      t,
      mg.config().structureMinDist(),
      Structures.types,
      () => true,
      undefined,
      true,
    );
  const empty = (t: TileRef) =>
    fits(t) &&
    !mg.anyUnitNearby(t, 3, Structures.types, () => true, undefined, true);
  // Spaced like anything players build; a small country packs them tighter.
  // What still finds no room is left out.
  const tile =
    placeNear(mg, player, s.lat, s.lon, spaced) ??
    placeNear(mg, player, s.lat, s.lon, empty);
  if (tile === null) return false;
  const gold = player.gold();
  const unit = player.buildUnit(s.type, tile, {});
  for (let level = 1; level < s.level; level++) player.upgradeUnit(unit);
  player.setGold(gold);
  mg.addExecution(structureExecution(unit));
  return true;
}

/** The tile of `player`'s closest to a real place that `accept`s it. */
function placeNear(
  mg: Game,
  player: Player,
  lat: number,
  lon: number,
  accept: (tile: TileRef) => boolean,
): TileRef | null {
  const { x, y } = mg.config().countryBorders()!.position(lat, lon);
  let best: TileRef | null = null;
  let bestDist = PLACE_RANGE * PLACE_RANGE + 1;
  for (let ty = y - PLACE_RANGE; ty <= y + PLACE_RANGE; ty++) {
    for (let tx = x - PLACE_RANGE; tx <= x + PLACE_RANGE; tx++) {
      const dist = (tx - x) * (tx - x) + (ty - y) * (ty - y);
      if (dist >= bestDist || !mg.isValidCoord(tx, ty)) continue;
      const tile = mg.ref(tx, ty);
      if (mg.owner(tile) !== player || !accept(tile)) continue;
      best = tile;
      bestDist = dist;
    }
  }
  return best;
}
