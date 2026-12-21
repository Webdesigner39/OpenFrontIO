/**
 * Lenno War ground units (GroundUnitExecution, MoveGroundUnitsExecution,
 * GroundUnits.ts). Tanks in detail: built
 * at a factory, drive over land, take land as they advance, fight. Then
 * infantry, artillery and their rock-paper-scissors matchups.
 */
import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  groundUnitStats,
  GroundUnitType,
} from "@openfront/engine-lib/configuration/GroundUnits";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { GroundUnitExecution } from "@openfront/engine/execution/GroundUnitExecution";
import { MoveGroundUnitsExecution } from "@openfront/engine/execution/MoveGroundUnitsExecution";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { expectSnapshotRoundTrip } from "./util/Snapshot";
import { constructionExecution, executeTicks } from "./util/utils";

const MAP = "big_plains"; // 200x200, all land
const stats = groundUnitStats(UnitType.Tank);

let game: Game;
let red: Player;
let blue: Player;

/** Owns every tile in the rectangle [x0, x1) x [y0, y1). */
function conquerRect(
  p: Player,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) p.conquer(game.ref(x, y));
  }
}

function buildTank(owner: Player, x: number, y: number): Unit {
  const before = new Set(owner.units(UnitType.Tank));
  game.addExecution(
    new ConstructionExecution(owner, UnitType.Tank, game.ref(x, y)),
  );
  executeTicks(game, 3);
  const tank = owner.units(UnitType.Tank).find((t) => !before.has(t));
  if (tank === undefined) throw new Error("no tank was built");
  return tank;
}

beforeEach(async () => {
  game = await setup(MAP, {
    infiniteGold: true,
    instantBuild: true,
    infiniteTroops: false,
  });
  const redInfo = new PlayerInfo("red", PlayerType.Human, null, "red_id");
  const blueInfo = new PlayerInfo("blue", PlayerType.Human, null, "blue_id");
  game.addPlayer(redInfo);
  game.addPlayer(blueInfo);
  red = game.player(redInfo.id);
  blue = game.player(blueInfo.id);
  // Red holds the west, blue a block further east; empty land between.
  conquerRect(red, 0, 0, 40, 200);
  conquerRect(blue, 120, 0, 200, 200);
  red.addTroops(100_000);
  blue.addTroops(100_000);
  constructionExecution(game, red, 20, 100, UnitType.Factory);
  constructionExecution(game, blue, 180, 100, UnitType.Factory);
});

describe("Tank building", () => {
  test("needs a finished factory", async () => {
    const g = await setup(MAP, { infiniteGold: true, instantBuild: true });
    const info = new PlayerInfo("solo", PlayerType.Human, null, "solo_id");
    g.addPlayer(info);
    const p = g.player(info.id);
    for (let x = 0; x < 20; x++) p.conquer(g.ref(x, 10));
    expect(p.canBuild(UnitType.Tank, g.ref(5, 10))).toBe(false);
  });

  test("is built at the factory nearest the clicked tile", () => {
    const tank = buildTank(red, 30, 100);
    const factory = red.units(UnitType.Factory)[0];
    // It starts at the factory and may already have taken a step.
    expect(game.manhattanDist(tank.tile(), factory.tile())).toBeLessThan(3);
    expect(tank.health()).toBe(stats.maxHealth);
  });

  test("costs more for each tank owned, up to the cap", async () => {
    // The shared game has infinite gold (everything free), so use another.
    const g = await setup(MAP, { infiniteGold: false });
    const info = new PlayerInfo("payer", PlayerType.Human, null, "payer_id");
    g.addPlayer(info);
    const p = g.player(info.id);
    const cost = g.unitInfo(UnitType.Tank).cost;
    expect(cost(g, p)).toBe(BigInt(stats.baseCost));
    // The third argument counts tanks the player would already have.
    expect(cost(g, p, 1)).toBe(BigInt(2 * stats.baseCost));
    expect(cost(g, p, 100)).toBe(BigInt(stats.maxCost));
  });

  test("can be ordered to land, and builds at the factory", () => {
    const factory = red.units(UnitType.Factory)[0];
    expect(red.canBuild(UnitType.Tank, game.ref(60, 100))).toBe(factory.tile());
  });

  test("cannot be ordered onto water", async () => {
    // A map with sea: a click on water gives no tank.
    const g = await setup("ocean_and_land", {
      infiniteGold: true,
      instantBuild: true,
    });
    const info = new PlayerInfo("sea", PlayerType.Human, null, "sea_id");
    g.addPlayer(info);
    const p = g.player(info.id);
    let water = -1;
    g.forEachTile((t) => {
      if (water < 0 && g.isWater(t)) water = t;
    });
    expect(water).toBeGreaterThanOrEqual(0);
    expect(p.canBuild(UnitType.Tank, water)).toBe(false);
  });
});

describe("Tank movement and conquest", () => {
  test("drives to the clicked tile", () => {
    const tank = buildTank(red, 30, 100);
    executeTicks(game, 15 * stats.ticksPerTile);
    expect(tank.tile()).toBe(game.ref(30, 100));
    expect(tank.targetTile()).toBeUndefined();
  });

  test("takes empty land as it advances, for free", () => {
    const tank = buildTank(red, 20, 100);
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], game.ref(70, 100)),
    );
    const before = red.numTilesOwned();
    executeTicks(game, 55 * stats.ticksPerTile);
    expect(game.owner(game.ref(60, 100))).toBe(red);
    expect(game.owner(game.ref(60, 100 + stats.captureRadius))).toBe(red);
    expect(red.numTilesOwned()).toBeGreaterThan(before);
    expect(tank.health()).toBe(stats.maxHealth);
  });

  test("taking enemy land costs health and the enemy troops", () => {
    const tank = buildTank(red, 20, 100);
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], game.ref(140, 100)),
    );
    const blueTroops = blue.troops();
    const blueTiles = blue.numTilesOwned();
    executeTicks(game, 125 * stats.ticksPerTile);
    expect(game.owner(game.ref(130, 100))).toBe(red);
    expect(blue.numTilesOwned()).toBeLessThan(blueTiles);
    expect(blue.troops()).toBeLessThan(blueTroops);
    expect(tank.health()).toBeLessThan(stats.maxHealth);
  });

  test("leaves its own side's land alone and stops at unreachable targets", () => {
    const tank = buildTank(red, 20, 100);
    const tiles = red.numTilesOwned();
    executeTicks(game, 5);
    expect(red.numTilesOwned()).toBe(tiles);
    // Out of the map's land: an invalid ref is ignored.
    game.addExecution(new MoveGroundUnitsExecution(red, [tank.id()], -5));
    executeTicks(game, 2);
    expect(tank.isActive()).toBe(true);
  });

  test("only its owner can order it", () => {
    const tank = buildTank(red, 20, 100);
    executeTicks(game, 10);
    const at = tank.tile();
    game.addExecution(
      new MoveGroundUnitsExecution(blue, [tank.id()], game.ref(5, 5)),
    );
    executeTicks(game, 10);
    expect(tank.targetTile()).toBeUndefined();
    expect(tank.tile()).toBe(at);
  });
});

describe("Tank combat", () => {
  test("shoots an enemy tank in range until it is destroyed", () => {
    const redTank = buildTank(red, 75, 100);
    const blueTank = buildTank(blue, 82, 100);
    // Let both reach the middle and face each other.
    executeTicks(game, 120 * stats.ticksPerTile);
    expect(game.manhattanDist(redTank.tile(), blueTank.tile())).toBeLessThan(
      stats.range,
    );
    executeTicks(game, 400);
    // Equal tanks trade shots; at least one is worn down or destroyed.
    const damaged =
      !redTank.isActive() ||
      !blueTank.isActive() ||
      redTank.health() < stats.maxHealth ||
      blueTank.health() < stats.maxHealth;
    expect(damaged).toBe(true);
  });

  test("a destroyed tank is removed", () => {
    const tank = buildTank(red, 20, 100);
    tank.modifyHealth(-stats.maxHealth);
    executeTicks(game, 2);
    expect(tank.isActive()).toBe(false);
    expect(red.units(UnitType.Tank)).toHaveLength(0);
  });
});

describe("Tank snapshots", () => {
  test("a driving tank survives a snapshot round trip in sync", async () => {
    const tank = buildTank(red, 20, 100);
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], game.ref(90, 100)),
    );
    executeTicks(game, 10);
    expect(tank.targetTile()).toBe(game.ref(90, 100));
    await expectSnapshotRoundTrip(game, MAP, 30);
  });

  test("a queued move order and a tank still being built round-trip too", async () => {
    const tank = buildTank(red, 20, 100);
    // Both stored before their init runs.
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], game.ref(60, 120)),
    );
    game.addExecution(
      new ConstructionExecution(red, UnitType.Tank, game.ref(30, 30)),
    );
    await expectSnapshotRoundTrip(game, MAP, 40);
    expect(red.units(UnitType.Tank)).toHaveLength(2);
  });
});

/** Builds a ground unit through the normal build order; returns the new unit. */
function build(
  owner: Player,
  type: GroundUnitType,
  x: number,
  y: number,
): Unit {
  const before = new Set(owner.units(type));
  game.addExecution(new ConstructionExecution(owner, type, game.ref(x, y)));
  executeTicks(game, 3);
  const unit = owner.units(type).find((u) => !before.has(u));
  if (unit === undefined) throw new Error(`no ${type} was built`);
  return unit;
}

/** Puts a ground unit straight onto a tile (no factory needed). */
function place(
  owner: Player,
  type: GroundUnitType,
  x: number,
  y: number,
): Unit {
  const unit = owner.buildUnit(type, game.ref(x, y), {});
  game.addExecution(new GroundUnitExecution(unit));
  return unit;
}

describe("Infantry and artillery", () => {
  test("infantry is built in a city, artillery at a factory", () => {
    expect(red.canBuild(UnitType.Infantry, game.ref(60, 100))).toBe(false);
    constructionExecution(game, red, 20, 40, UnitType.City);
    const city = red.units(UnitType.City)[0];
    expect(red.canBuild(UnitType.Infantry, game.ref(25, 45))).toBe(city.tile());
    const factory = red.units(UnitType.Factory)[0];
    expect(red.canBuild(UnitType.Artillery, game.ref(25, 105))).toBe(
      factory.tile(),
    );
    const infantry = build(red, UnitType.Infantry, 30, 45);
    expect(infantry.health()).toBe(
      groundUnitStats(UnitType.Infantry).maxHealth,
    );
  });

  test("artillery takes no land, infantry does", () => {
    const art = place(red, UnitType.Artillery, 60, 60);
    const inf = place(red, UnitType.Infantry, 60, 140);
    game.addExecution(
      new MoveGroundUnitsExecution(red, [art.id()], game.ref(70, 60)),
      new MoveGroundUnitsExecution(red, [inf.id()], game.ref(70, 140)),
    );
    executeTicks(game, 120);
    expect(game.manhattanDist(art.tile(), game.ref(70, 60))).toBeLessThan(3);
    expect(game.owner(game.ref(65, 60))).not.toBe(red);
    expect(game.owner(game.ref(65, 140))).toBe(red);
  });

  test("infantry loses less health than a tank taking the same defended land", () => {
    // Blue holds its land densely.
    blue.addTroops(2_000_000);
    const tank = place(red, UnitType.Tank, 118, 60);
    const inf = place(red, UnitType.Infantry, 118, 140);
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], game.ref(126, 60)),
      new MoveGroundUnitsExecution(red, [inf.id()], game.ref(126, 140)),
    );
    executeTicks(game, 80);
    const tankLoss = groundUnitStats(UnitType.Tank).maxHealth - tank.health();
    const infLoss = groundUnitStats(UnitType.Infantry).maxHealth - inf.health();
    expect(tankLoss).toBeGreaterThan(0);
    expect(infLoss).toBeGreaterThan(0);
    expect(infLoss).toBeLessThan(tankLoss);
  });

  test("a unit aims at the enemy it hurts most", () => {
    // Artillery hurts tanks most: with infantry nearer, it still shells the tank.
    const art = place(red, UnitType.Artillery, 80, 100);
    const inf = place(blue, UnitType.Infantry, 92, 100);
    const tank = place(blue, UnitType.Tank, 95, 100);
    executeTicks(game, 40);
    expect(tank.health()).toBeLessThan(
      groundUnitStats(UnitType.Tank).maxHealth,
    );
    expect(inf.health()).toBe(groundUnitStats(UnitType.Infantry).maxHealth);
    expect(art.isActive()).toBe(true);
  });
});

describe("Rock-paper-scissors", () => {
  // Two units of different types meet in the middle; the winner survives.
  const duels: [GroundUnitType, GroundUnitType][] = [
    [UnitType.Tank, UnitType.Infantry],
    [UnitType.Infantry, UnitType.Artillery],
    [UnitType.Artillery, UnitType.Tank],
  ];
  for (const [winner, loser] of duels) {
    for (const side of ["red", "blue"] as const) {
      test(`${winner} beats ${loser} (${winner} is ${side})`, () => {
        const [wOwner, lOwner] = side === "red" ? [red, blue] : [blue, red];
        const [wx, lx] = side === "red" ? [70, 110] : [110, 70];
        const w = place(wOwner, winner, wx, 100);
        const l = place(lOwner, loser, lx, 100);
        // Both head for the middle, except that artillery holds its ground
        // and the other unit drives at it instead.
        const art = [w, l].find((u) => u.type() === UnitType.Artillery);
        for (const [u, owner] of [
          [w, wOwner],
          [l, lOwner],
        ] as const) {
          if (u === art) continue;
          const goal = art !== undefined ? art.tile() : game.ref(90, 100);
          game.addExecution(
            new MoveGroundUnitsExecution(owner, [u.id()], goal),
          );
        }
        for (let i = 0; i < 1500 && w.isActive() && l.isActive(); i++) {
          game.executeNextTick();
        }
        expect(l.isActive()).toBe(false);
        expect(w.isActive()).toBe(true);
      });
    }
  }
});

describe("Ground unit snapshots", () => {
  test("all three types round-trip in sync while fighting", async () => {
    place(red, UnitType.Tank, 80, 90);
    place(red, UnitType.Artillery, 70, 100);
    const inf = place(blue, UnitType.Infantry, 100, 100);
    game.addExecution(
      new MoveGroundUnitsExecution(blue, [inf.id()], game.ref(75, 100)),
    );
    executeTicks(game, 20);
    await expectSnapshotRoundTrip(game, MAP, 40);
  });
});

test("a unit worn down by defended land dies once, without crashing the game", () => {
  blue.addTroops(3_000_000);
  const tank = place(red, UnitType.Tank, 118, 100);
  tank.modifyHealth(1 - tank.health());
  game.addExecution(
    new MoveGroundUnitsExecution(red, [tank.id()], game.ref(130, 100)),
  );
  expect(() => executeTicks(game, 60)).not.toThrow();
  expect(tank.isActive()).toBe(false);
});
