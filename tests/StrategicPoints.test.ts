/**
 * Lenno War strategic points (StrategicPoints.ts, StrategicPointsExecution):
 * who holds one, what each does, and that ships really pass the straits.
 */
import {
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  GameType,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { Config } from "@openfront/engine-lib/configuration/Config";
import { navalUnitStats } from "@openfront/engine-lib/configuration/NavalUnits";
import {
  holdsPoint,
  POINT_RULES,
  PointBonus,
  pointBonuses,
  STRATEGIC_POINTS,
  StrategicPointId,
} from "@openfront/engine-lib/configuration/StrategicPoints";
import { countryBorders } from "@openfront/engine-lib/game/CountryBorders";
import {
  PlacedPoint,
  placePoints,
} from "@openfront/engine-lib/game/PlacedPoints";
import { isVisibleTo } from "@openfront/engine/execution/NavalUnitExecution";
import { StrategicPointsExecution } from "@openfront/engine/execution/StrategicPointsExecution";
import { TradeShipExecution } from "@openfront/engine/execution/TradeShipExecution";
import { attackSupport } from "@openfront/engine/execution/utils/FrontSupport";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { createGameRunner } from "@openfront/engine/GameRunner";
import { PathFinding } from "@openfront/engine/pathfinding/PathFinder";
import { PathStatus } from "@openfront/engine/pathfinding/types";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { NodeGameMapLoader } from "./perf/fullgame/NodeGameMapLoader";
import { setup } from "./util/Setup";
import { expectSnapshotRoundTrip } from "./util/Snapshot";
import { executeTicks } from "./util/utils";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const indexOf = (id: StrategicPointId) =>
  STRATEGIC_POINTS.findIndex((p) => p.id === id);
const bit = (id: StrategicPointId) => 1 << indexOf(id);

let game: Game;
let red: Player;
let blue: Player;
let green: Player;

/** Land is x < 8, water the rest; one point in the middle of the coast. */
async function start(bonus: PointBonus, x = 4, y = 8) {
  // Two or three players share this small map, so everyone is an empire.
  POINT_RULES.empireShare = 1;
  POINT_RULES.empireReturnShare = 1;
  game = await setup("half_land_half_ocean", { instantBuild: true }, [
    new PlayerInfo("red", PlayerType.Human, null, "red_id"),
    new PlayerInfo("blue", PlayerType.Human, null, "blue_id"),
    new PlayerInfo("green", PlayerType.Human, null, "green_id"),
  ]);
  red = game.player("red_id");
  blue = game.player("blue_id");
  green = game.player("green_id");
  const point: PlacedPoint = {
    id: "suez",
    index: 0,
    x,
    y,
    radius: 3,
    passRadius: 3,
    bonus,
  };
  // On the prototype, as a game restored from a snapshot has its own config.
  vi.spyOn(Config.prototype, "strategicPoints").mockReturnValue([point]);
  game.addExecution(new StrategicPointsExecution());
}

function give(player: Player, fromY: number, toY: number) {
  for (let y = fromY; y < toY; y++) {
    for (let x = 0; x < 8; x++) player.conquer(game.ref(x, y));
  }
}
const holder = () =>
  game.players().find((p) => holdsPoint(p.strategicPoints(), 0)) ?? null;

const rules = { ...POINT_RULES };
afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(POINT_RULES, rules);
});

describe("holding a point", () => {
  beforeEach(() => start({ growth: 1.2 }));

  test("takes land around it, and most of it", () => {
    executeTicks(game, 11);
    expect(holder()).toBeNull();
    give(red, 0, 7); // two of seven rows
    executeTicks(game, 10);
    expect(holder()).toBeNull();
    give(red, 7, 10);
    executeTicks(game, 10);
    expect(holder()).toBe(red);
  });

  test("a challenger needs a clear lead, and the old holder loses it", () => {
    give(red, 0, 16);
    executeTicks(game, 11);
    expect(holder()).toBe(red);
    give(blue, 9, 16);
    // 15 of the 29 tiles around it: more than red, but no clear lead
    for (let x = 1; x < 5; x++) blue.conquer(game.ref(x, 8));
    executeTicks(game, 10);
    expect(holder()).toBe(red);
    give(blue, 8, 9);
    executeTicks(game, 10);
    expect(holder()).toBe(blue);
    expect(red.strategicPoints()).toBe(0);
  });

  test("everybody hears about a new holder, but not at the start", () => {
    const say = vi.spyOn(game, "displayMessage");
    give(red, 0, 16);
    executeTicks(game, 11);
    expect(say).not.toHaveBeenCalled();
    give(blue, 0, 16);
    executeTicks(game, 10);
    expect(say).toHaveBeenCalledTimes(1);
    expect(say.mock.calls[0]).toMatchObject([
      "events_display.strategic_point_taken",
      expect.anything(),
      null,
      undefined,
      { name: "blue", point: "strategic_point.suez.name" },
      undefined,
      "blue_id",
    ]);
  });

  test("an empire loses it, and gets it back only once it has shrunk", () => {
    give(red, 0, 12); // 12 of the 16 rows of land
    executeTicks(game, 11);
    expect(holder()).toBe(red);
    const say = vi.spyOn(game, "displayMessage");
    POINT_RULES.empireShare = 0.7;
    POINT_RULES.empireReturnShare = 0.6;
    executeTicks(game, 10);
    expect(holder()).toBeNull();
    expect(say.mock.calls[0][0]).toBe(
      "events_display.strategic_point_outgrown",
    );
    give(blue, 0, 2); // 10 rows left, still too many
    executeTicks(game, 10);
    expect(holder()).toBeNull();
    give(blue, 2, 4);
    executeTicks(game, 10);
    expect(holder()).toBe(red);
  });

  test("survives a snapshot", async () => {
    give(red, 0, 16);
    executeTicks(game, 11);
    expect(red.strategicPoints()).toBe(1);
    await expectSnapshotRoundTrip(game, "half_land_half_ocean", 60);
  });
});

describe("what the points do", () => {
  test("every point does something, and there is a bit for each", () => {
    expect(STRATEGIC_POINTS.length).toBeLessThan(31);
    for (const point of STRATEGIC_POINTS) {
      expect(Object.keys(point.bonus).length).toBeGreaterThan(0);
    }
    expect(pointBonuses(0)).toEqual({ growth: 1, research: 1, cost: {} });
  });

  test("Ukraine: troops come back faster", async () => {
    await start({});
    give(red, 0, 16);
    red.setTroops(1000);
    const before = game.config().troopIncreaseRate(red);
    red.setStrategicPoints(bit("ukraine"));
    expect(game.config().troopIncreaseRate(red)).toBeCloseTo(before * 1.1);
  });

  test("Ruhr: tanks are cheaper, cities are not", async () => {
    await start({});
    const price = (t: UnitType) => Number(game.unitInfo(t).cost(game, red));
    const types = [UnitType.Tank, UnitType.City];
    const before = types.map(price);
    red.setStrategicPoints(bit("ruhr"));
    expect(types.map(price)).toEqual([before[0] * 0.8, before[1]]);
  });

  test("Silicon Valley: research is faster", async () => {
    await start({});
    const before = game.config().researchPerMinute(red);
    red.setStrategicPoints(bit("siliconValley"));
    expect(game.config().researchPerMinute(red)).toBeGreaterThanOrEqual(before);
    expect(pointBonuses(bit("siliconValley")).research).toBe(1.2);
  });

  test("Alps: only the holder's land there is a fortress", async () => {
    await start({ defense: { slow: 1.4, losses: 1.3 } });
    const at = (y: number) =>
      attackSupport(game, game.ref(4, y), blue, red, null);
    expect(at(8)).toBeUndefined();
    red.setStrategicPoints(1);
    expect(at(8)).toEqual({ cost: 1.4, loss: 1.3 });
    expect(at(14)).toBeUndefined();
  });

  test("Gibraltar: the holder sees submarines there", async () => {
    await start({ watch: true }, 10, 8);
    const sub = blue.buildUnit(UnitType.Submarine, game.ref(11, 8), {
      patrolTile: game.ref(11, 8),
    } as never);
    expect(isVisibleTo(game, sub, red)).toBe(false);
    red.setStrategicPoints(1);
    expect(isVisibleTo(game, sub, red)).toBe(true);
    expect(isVisibleTo(game, sub, green)).toBe(false);
    sub.move(game.ref(11, 14));
    expect(isVisibleTo(game, sub, red)).toBe(false);
  });
});

describe("straits", () => {
  let from: Unit;
  let to: Unit;

  /** Blue trades with green past red's strait. */
  beforeEach(async () => {
    await start({ toll: 0.3 }, 9, 8);
    give(blue, 0, 4);
    give(red, 4, 12);
    give(green, 12, 16);
    from = blue.buildUnit(UnitType.Port, game.ref(7, 1), {});
    to = green.buildUnit(UnitType.Port, game.ref(7, 14), {});
    executeTicks(game, 11);
    expect(holder()).toBe(red);
  });

  /** Gold each of the three made from one trip. */
  function sail() {
    const players = [blue, green, red];
    const before = players.map((p) => p.gold());
    const earned = players.map(() => 0n);
    players.forEach((p, i) => {
      const add = p.addGold.bind(p);
      vi.spyOn(p, "addGold").mockImplementation((gold, tile) => {
        if (tile !== undefined) earned[i] += gold;
        add(gold, tile);
      });
    });
    game.addExecution(new TradeShipExecution(blue, from, to));
    executeTicks(game, 60);
    expect(before).toHaveLength(3);
    return earned.map(Number);
  }

  test("a foreign ship pays, and the toll comes out of the cargo", () => {
    const [b, g, r] = sail();
    expect(b).toBeGreaterThan(0);
    expect(g).toBe(b);
    const cargo = b + r / 2;
    expect(r / 2 / cargo).toBeCloseTo(0.3, 2);
  });

  test("allies of either trader pass for free", () => {
    const request = red.createAllianceRequest(green);
    request!.accept();
    const [b, g, r] = sail();
    expect(b).toBeGreaterThan(0);
    expect(g).toBe(b);
    expect(r).toBe(0);
  });

  test("nobody holds the strait: no toll", () => {
    give(blue, 4, 8);
    give(green, 8, 12);
    red.setStrategicPoints(0);
    vi.spyOn(blue, "strategicPoints").mockReturnValue(0);
    vi.spyOn(green, "strategicPoints").mockReturnValue(0);
    const [b, , r] = sail();
    expect(b).toBeGreaterThan(0);
    expect(r).toBe(0);
  });

  test("an embargo bars it: the holder takes the ship", () => {
    red.buildUnit(UnitType.Port, game.ref(7, 8), {});
    red.addEmbargo(blue, false);
    const [b, g, r] = sail();
    expect(b).toBe(0);
    expect(g).toBe(0);
    expect(r).toBeGreaterThan(0);
  });

  test("warships of a barred player take damage, others do not", () => {
    const place = (p: Player, y: number) =>
      p.buildUnit(UnitType.Destroyer, game.ref(10, y), {
        patrolTile: game.ref(10, y),
      } as never);
    red.addEmbargo(blue, false);
    const theirs = place(blue, 7);
    const neutral = place(green, 9);
    executeTicks(game, 10);
    const max = navalUnitStats(UnitType.Destroyer).maxHealth;
    expect(theirs.health()).toBeLessThan(max);
    expect(neutral.health()).toBe(max);
  });

  test("a ship under way keeps its toll through a snapshot", async () => {
    game.addExecution(new TradeShipExecution(blue, from, to));
    executeTicks(game, 8);
    await expectSnapshotRoundTrip(game, "half_land_half_ocean", 60);
  });
});

describe("on the real maps", () => {
  const maps = new NodeGameMapLoader(path.join(root, "resources/maps"));

  test("the Europe map leaves out what isn't on it", () => {
    const on = (map: GameMapType, research: boolean) =>
      placePoints(countryBorders(map, true)!, research).map((p) => p.id);
    expect(on(GameMapType.World, true)).toHaveLength(8);
    expect(on(GameMapType.World4000, true)).toHaveLength(8);
    expect(on(GameMapType.World, false)).not.toContain("siliconValley");
    expect(on(GameMapType.Europe, true)).toEqual([
      "gibraltar",
      "bosporus",
      "ukraine",
      "ruhr",
      "alps",
    ]);
  });

  // [strait, one side, other side]
  const TRIPS: [StrategicPointId, [number, number], [number, number]][] = [
    ["suez", [33, 30], [24, 36]],
    ["panama", [12, -78], [5, -81]],
    ["gibraltar", [36.3, -8], [36.2, -3]],
    ["bosporus", [43, 33], [38.5, 25]],
  ];
  test.each([
    [GameMapType.World, false],
    [GameMapType.World, true],
    [GameMapType.World4000, false],
    [GameMapType.World4000, true],
    [GameMapType.Europe, false],
    [GameMapType.Europe, true],
  ])(
    "ships sail through the straits (%s, compact %s)",
    async (map, compact) => {
      const config = {
        gameMap: map,
        gameMapSize: compact ? GameMapSize.Compact : GameMapSize.Normal,
        gameMode: GameMode.FFA,
        gameType: GameType.Private,
        difficulty: Difficulty.Medium,
        nations: "disabled",
        donateGold: false,
        donateTroops: false,
        bots: 0,
        infiniteGold: false,
        infiniteTroops: false,
        instantBuild: false,
        randomSpawn: false,
        countryMode: true,
      };
      const files = await loadMapFiles(maps, map, config.gameMapSize);
      const { game: real } = await createGameRunner(
        { gameID: "straits1", lobbyCreatedAt: 0, config, players: [] } as never,
        undefined,
        files,
        () => {},
      );
      const borders = countryBorders(map, compact)!;
      const points = placePoints(borders, true);
      for (const [id, a, b] of TRIPS) {
        const point = points.find((p) => p.id === id);
        if (point === undefined) continue;
        const tile = ([lat, lon]: [number, number]) => {
          const { x, y } = borders.position(lat, lon);
          const t = real.ref(x, y);
          expect(real.isWater(t), `${id} ${lat} ${lon}`).toBe(true);
          return t;
        };
        const finder = PathFinding.Water(real);
        let at = tile(a);
        const goal = tile(b);
        let passed = false;
        for (let i = 0; i < 2000; i++) {
          const next = finder.next(at, goal);
          if (next.status !== PathStatus.NEXT) {
            expect(next.status, id).toBe(PathStatus.COMPLETE);
            break;
          }
          at = next.node;
          const dx = real.x(at) - point.x;
          const dy = real.y(at) - point.y;
          passed ||= dx * dx + dy * dy <= point.passRadius ** 2;
        }
        expect(passed, `${id} on ${map}`).toBe(true);
      }
    },
  );

  test.each(["en", "de"])("every point has its %s texts", (lang) => {
    const texts = JSON.parse(
      fs.readFileSync(path.join(root, `resources/lang/${lang}.json`), "utf8"),
    ).strategic_point;
    for (const { id } of STRATEGIC_POINTS) {
      expect(Object.keys(texts[id])).toEqual(["effect", "name"]);
    }
  });
});
