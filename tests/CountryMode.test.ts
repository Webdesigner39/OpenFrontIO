/**
 * Lenno War nations mode: real countries on the real World and Europe maps
 * (Countries.ts, CountryBorders.ts, CountryStart.ts).
 */
import {
  Difficulty,
  Duos,
  GameMapSize,
  GameMapType,
  GameMode,
  GameType,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GameConfig, GameStartInfo } from "@openfront/engine-api/Schemas";
import {
  COUNTRIES,
  COUNTRY_START,
  CountryId,
} from "@openfront/engine-lib/configuration/Countries";
import {
  countriesOn,
  countryBorders,
  replacedNations,
} from "@openfront/engine-lib/game/CountryBorders";
import { nationCountForGame } from "@openfront/engine-lib/game/NationCount";
import { attackSupport } from "@openfront/engine/execution/utils/FrontSupport";
import { Game, Player } from "@openfront/engine/game/Game";
import {
  createGameRunner,
  createGameRunnerFromSnapshot,
  GameRunner,
} from "@openfront/engine/GameRunner";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { NodeGameMapLoader } from "./perf/fullgame/NodeGameMapLoader";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const maps = new NodeGameMapLoader(path.join(root, "resources/maps"));

function startInfo(config: Partial<GameConfig>, humans: number): GameStartInfo {
  return {
    gameID: "landspl1",
    lobbyCreatedAt: 0,
    visibleAt: 0,
    config: {
      gameMap: GameMapType.World,
      gameMapSize: GameMapSize.Compact,
      gameMode: GameMode.FFA,
      gameType: GameType.Private,
      difficulty: Difficulty.Hard,
      nations: "disabled",
      donateGold: false,
      donateTroops: false,
      bots: 0,
      infiniteGold: false,
      infiniteTroops: false,
      instantBuild: false,
      randomSpawn: false,
      countryMode: true,
      ...config,
    },
    players: Array.from({ length: humans }, (_, i) => ({
      clientID: `client0${i}`,
      username: `Player${i}`,
      clanTag: null,
    })),
  } as unknown as GameStartInfo;
}

async function start(
  config: Partial<GameConfig> = {},
  humans = 1,
): Promise<{ runner: GameRunner; game: Game; info: GameStartInfo }> {
  const info = startInfo(config, humans);
  const files = await loadMapFiles(
    maps,
    info.config.gameMap,
    info.config.gameMapSize,
  );
  const runner = await createGameRunner(info, undefined, files, (u) => {
    if ("errMsg" in u) throw new Error(u.errMsg);
  });
  return { runner, game: runner.game, info };
}

let turn = 0;
function step(runner: GameRunner, ticks: number, intents: unknown[] = []) {
  for (let i = 0; i < ticks; i++) {
    runner.addTurn({
      turnNumber: turn++,
      intents: (i === 0 ? intents : []) as never,
    });
    expect(runner.executeNextTick()).toBe(true);
  }
}

const leader = (game: Game, id: CountryId): Player =>
  game.allPlayers().find((p) => p.country() === id)!;
const human = (game: Game, i = 0): Player =>
  game.playerByClientID(`client0${i}`)!;
const pick = (game: Game, id: CountryId, i = 0) => ({
  type: "spawn",
  clientID: `client0${i}`,
  tile: leader(game, id).spawnTile()!,
});

describe("country borders", () => {
  test.each([
    [GameMapType.World, GameMapSize.Normal],
    [GameMapType.World, GameMapSize.Compact],
    [GameMapType.World4000, GameMapSize.Normal],
    [GameMapType.World4000, GameMapSize.Compact],
    [GameMapType.Europe, GameMapSize.Compact],
  ])("each capital on %s (%s) lies in its country", async (map, size) => {
    const { runner, game } = await start({ gameMap: map, gameMapSize: size });
    step(runner, 3);
    const borders = countryBorders(map, size === GameMapSize.Compact)!;
    expect(borders.fits(game.map())).toBe(true);
    // World 4000 has room for all of them.
    expect(borders.countries).toHaveLength(
      map === GameMapType.World4000 ? Object.keys(COUNTRIES).length : 8,
    );
    for (const id of borders.countries) {
      const { lat, lon } = COUNTRIES[id].start[0];
      const real = borders.position(lat, lon);
      const capital = leader(game, id).spawnTile()!;
      expect([id, borders.countryAt(game, capital)]).toEqual([id, id]);
      // Cairo is just below the edge of the Europe map; all others fit.
      expect(Math.abs(game.x(capital) - real.x)).toBeLessThan(8);
      expect(Math.abs(game.y(capital) - real.y)).toBeLessThan(8);
      expect(borders.tilesOf(game, id).length).toBeGreaterThan(50);
    }
  });

  test("other maps have none, and the mode does nothing there", () => {
    expect(countriesOn(GameMapType.Asia)).toEqual([]);
    expect(countryBorders(GameMapType.Asia, false)).toBeNull();
    expect(countriesOn("toString")).toEqual([]);
  });

  test.each(["en", "de"])("every country has its %s texts", (lang) => {
    const texts = JSON.parse(
      fs.readFileSync(path.join(root, `resources/lang/${lang}.json`), "utf8"),
    ).country;
    for (const id of Object.keys(COUNTRIES)) {
      expect(Object.keys(texts[id])).toEqual(["name", "strength", "weakness"]);
    }
  });
});

describe("starting as a country", () => {
  test("AI nations hold every country until a human takes one", async () => {
    const { runner, game } = await start({}, 2);
    step(runner, 3);
    for (const id of countriesOn(GameMapType.World)) {
      expect(leader(game, id).type()).toBe(PlayerType.Nation);
      expect(leader(game, id).numTilesOwned()).toBeGreaterThan(50);
    }
    const germany = leader(game, "de");
    const land = germany.numTilesOwned();
    step(runner, 2, [pick(game, "de")]);
    expect(human(game).country()).toBe("de");
    expect(human(game).numTilesOwned()).toBe(land);
    expect(germany.numTilesOwned()).toBe(0);

    // Nobody else gets a taken country.
    const other = human(game, 1);
    step(runner, 2, [pick(game, "de", 1)]);
    expect(other.country()).toBeNull();

    // Changing one's mind gives the first country back.
    step(runner, 2, [pick(game, "jp")]);
    expect(human(game).country()).toBe("jp");
    expect(leader(game, "de")).toBe(germany);
    expect(germany.numTilesOwned()).toBe(land);
  });

  test("the round begins with real cities, ports and an army", async () => {
    const { runner, game } = await start({}, 2);
    step(runner, 3);
    step(runner, 1, [pick(game, "pt")]);
    step(runner, game.config().numSpawnPhaseTurns() + 5);
    expect(game.inSpawnPhase()).toBe(false);
    // Whoever never picked gets a country anyway.
    expect(human(game, 1).country()).not.toBeNull();
    for (const id of countriesOn(GameMapType.World)) {
      const player = leader(game, id);
      expect(player.isAlive()).toBe(true);
      // Everyone starts equally small (they grab some at once), with a capital and at most a factory
      // and a port besides.
      expect(player.numTilesOwned()).toBeLessThan(
        (game.numLandTiles() / COUNTRY_START.landShare) * 3,
      );
      const levels = (t: UnitType) =>
        player.units(t).reduce((sum, u) => sum + u.level(), 0);
      expect(levels(UnitType.City)).toBeGreaterThan(0);
      expect(levels(UnitType.City)).toBeLessThanOrEqual(
        COUNTRY_START.capitalLevel,
      );
      expect(levels(UnitType.Factory)).toBeLessThanOrEqual(1);
      expect(levels(UnitType.Port)).toBeLessThanOrEqual(1);
      // The AIs send some of theirs out at once.
      const army = player
        .outgoingAttacks()
        .reduce((sum, a) => sum + a.troops(), player.troops());
      const start =
        game.config().startManpower(player.info()) * COUNTRY_START.troops;
      expect(army).toBeGreaterThan(start * 0.8);
      expect(army).toBeLessThan(start * 1.3);
    }
    // The AIs of the two human countries are out of the game.
    const nations = game
      .allPlayers()
      .filter((p) => p.type() === PlayerType.Nation);
    expect(nations.filter((p) => !p.isAlive())).toHaveLength(2);
  });

  test("all twelve start on World 4000, none of its own nations inside them", async () => {
    const { runner, game } = await start({
      gameMap: GameMapType.World4000,
      nations: "default",
    });
    step(runner, 3);
    const borders = countryBorders(GameMapType.World4000, true)!;
    // France is the one in Europe, without French Guiana.
    const guiana = borders.position(4, -53);
    expect(borders.countryAtCell(guiana.x, guiana.y)).toBeNull();
    // The map's own nations stand next to the countries, not in them.
    const manifest = await maps.getMapData(GameMapType.World4000).manifest();
    const replaced = replacedNations(GameMapType.World4000);
    for (const { name, coordinates } of manifest.nations) {
      if (coordinates === undefined || replaced.includes(name)) continue;
      const [x, y] = coordinates.map((c) => Math.floor(c / 2));
      expect([name, borders.countryAtCell(x, y)]).toEqual([name, null]);
    }
    step(runner, 1, [pick(game, "tr")]);
    step(runner, game.config().numSpawnPhaseTurns() + 5);
    expect(human(game).country()).toBe("tr");
    for (const id of countriesOn(GameMapType.World4000)) {
      const player = leader(game, id);
      expect([id, player.isAlive()]).toEqual([id, true]);
      expect([id, player.units(UnitType.City).length > 0]).toEqual([id, true]);
    }
  });

  test("a singleplayer round starts with the pick", async () => {
    const { runner, game } = await start({ gameType: GameType.Singleplayer });
    step(runner, 3);
    expect(game.inSpawnPhase()).toBe(true);
    step(runner, 3, [pick(game, "br")]);
    expect(game.inSpawnPhase()).toBe(false);
    expect(human(game).country()).toBe("br");
    expect(human(game).units(UnitType.City).length).toBeGreaterThan(0);
  });

  test.each([
    ["1v1", 2, { gameMode: GameMode.FFA }],
    ["2v2", 4, { gameMode: GameMode.Team, playerTeams: Duos }],
    [
      "battle royale",
      3,
      {
        gameMode: GameMode.FFA,
        doomsdayClock: { enabled: true, speed: "veryfast" as const },
      },
    ],
  ])("%s runs with countries", async (_name, humans, config) => {
    const { runner, game } = await start(config, humans);
    step(runner, 3);
    const ids = countriesOn(GameMapType.World);
    for (let i = 0; i < humans; i++) step(runner, 1, [pick(game, ids[i], i)]);
    step(runner, game.config().numSpawnPhaseTurns() + 300);
    for (let i = 0; i < humans; i++) {
      expect(human(game, i).country()).toBe(ids[i]);
      expect(human(game, i).isAlive()).toBe(true);
      expect(human(game, i).team() !== null).toBe(
        config.gameMode === GameMode.Team,
      );
    }
    expect(game.getWinner()).toBeNull();
  });

  test("more players than countries: the rest spawn freely", async () => {
    const { runner, game } = await start({}, 9);
    step(runner, 3);
    countriesOn(GameMapType.World).forEach((id, i) =>
      step(runner, 1, [pick(game, id, i)]),
    );
    const borders = game.config().countryBorders()!;
    const { x, y } = borders.position(23, 80); // India
    step(runner, 3, [
      { type: "spawn", clientID: "client08", tile: game.ref(x, y) },
    ]);
    expect(human(game, 8).country()).toBeNull();
    expect(human(game, 8).numTilesOwned()).toBeGreaterThan(0);
  });

  test("the map's other nations stay, without doubles", async () => {
    for (const gameMap of [
      GameMapType.World,
      GameMapType.World4000,
      GameMapType.Europe,
    ]) {
      const { game, info } = await start({ gameMap, nations: "default" });
      const names = game
        .allPlayers()
        .filter((p) => p.type() === PlayerType.Nation)
        .map((p) => p.name());
      expect(new Set(names).size).toBe(names.length);
      const manifest = await maps.getMapData(gameMap).manifest();
      const all = manifest.nations.map((n) => n.name);
      expect(all).toEqual(
        expect.arrayContaining([...replacedNations(gameMap)]),
      );
      expect(names).toHaveLength(
        nationCountForGame(info.config, all.length, 1),
      );
    }
  });

  test("a game saved during the spawn phase goes on the same", async () => {
    const { runner, game, info } = await start({ nations: "default" }, 2);
    step(runner, 3);
    step(runner, 2, [pick(game, "eg")]);
    const files = await loadMapFiles(
      maps,
      info.config.gameMap,
      info.config.gameMapSize,
    );
    const copy = await createGameRunnerFromSnapshot(
      info,
      runner.snapshot(),
      undefined,
      files,
      () => {},
    );
    const rest = game.config().numSpawnPhaseTurns() + 60;
    step(runner, rest);
    step(copy, rest);
    expect(human(copy.game).country()).toBe("eg");
    const hash = (g: Game) => (g as unknown as { hash(): number }).hash();
    expect(hash(copy.game)).toBe(hash(game));
  });
});

describe("strengths and weaknesses", () => {
  async function world() {
    const { runner, game } = await start({ gameSpeed: "normal" }, 0);
    step(runner, game.config().numSpawnPhaseTurns() + 5);
    return { game, by: (id: CountryId) => leader(game, id) };
  }

  test("prices, build times, income and army size", async () => {
    const { game, by } = await world();
    const config = game.config();
    const cost = (type: UnitType, id: CountryId) =>
      Number(config.unitInfo(type).cost(game, by(id)));
    expect(cost(UnitType.Tank, "de")).toBe(cost(UnitType.Tank, "us") * 0.75);
    expect(cost(UnitType.DefensePost, "ru")).toBe(
      cost(UnitType.DefensePost, "us") * 0.7,
    );
    expect(config.constructionTicks(UnitType.Port, by("pt"))).toBe(
      config.constructionTicks(UnitType.Port, by("us")) / 2,
    );
    expect(config.goldAdditionRate(by("us"))).toBe(130n);
    expect(config.goldAdditionRate(by("ru"))).toBe(85n);
    expect(config.tradeShipGold(300, by("pt"))).toBeGreaterThan(
      config.tradeShipGold(300, by("de")),
    );
    // Nobody starts with a much bigger army than anyone else can have.
    const armies = countriesOn(GameMapType.World).map((id) =>
      config.maxTroops(by(id)),
    );
    expect(Math.max(...armies) / Math.min(...armies)).toBeLessThan(2);
  });

  test("a city adds the same army in every country, as without them", async () => {
    const { game, by } = await world();
    const config = game.config();
    for (const id of countriesOn(GameMapType.World)) {
      const p = by(id);
      const levels = p
        .units(UnitType.City)
        .reduce((sum, u) => sum + u.level(), 0);
      expect(
        config.maxTroops(p) - config.maxTroopsWithoutCities(p),
      ).toBeCloseTo(
        levels * config.cityTroopIncrease() * config.techs(p).troops,
      );
    }
  });

  test("home land only helps its own country", async () => {
    const { game, by } = await world();
    const [ru, de, br] = [by("ru"), by("de"), by("br")];
    const moscow = ru.spawnTile()!;
    const { slow, losses } = COUNTRIES.ru.home!;
    expect(attackSupport(game, moscow, de, ru, null)).toEqual({
      cost: slow,
      loss: losses,
    });
    // Land Russia took elsewhere is ordinary land.
    expect(
      attackSupport(game, de.spawnTile()!, by("us"), ru, null),
    ).toBeUndefined();
    // Brazil's slow attacks count wherever it attacks.
    expect(
      attackSupport(game, by("us").spawnTile()!, br, by("us"), null),
    ).toEqual({ cost: 1 / COUNTRIES.br.attackSpeed!, loss: 1 });
  });
});
