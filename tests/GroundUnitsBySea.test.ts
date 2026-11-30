/**
 * Lenno War 6b: a ground unit sent to another landmass drives to one of its
 * owner's ports, crosses on a troop ship and lands on the coast nearest the
 * target (GroundUnitExecution). On the world test map: Britain to France.
 */
import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GroundUnitExecution } from "@openfront/engine/execution/GroundUnitExecution";
import { MoveGroundUnitsExecution } from "@openfront/engine/execution/MoveGroundUnitsExecution";
import { NavalUnitExecution } from "@openfront/engine/execution/NavalUnitExecution";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { sharedLandChain } from "@openfront/engine/pathfinding/PathFinder";
import { setup } from "./util/Setup";
import { expectSnapshotRoundTrip } from "./util/Snapshot";
import { executeTicks } from "./util/utils";

const MAP = "world";
// Southern England (inland) and northern France (inland), either side of the
// Channel on the 2000x1000 test map.
const ENGLAND = { x: 925, y: 186 };
const FRANCE = { x: 945, y: 226 };

let game: Game;
let red: Player;
let blue: Player;

function ref(p: { x: number; y: number }): TileRef {
  return game.ref(p.x, p.y);
}

/**
 * Red owns the land of southern England (only what is connected to ENGLAND
 * by land) and has a port on a shore tile it can drive to.
 */
function ownEngland(): Unit {
  const lands = sharedLandChain(game);
  for (let y = 176; y <= 200; y++) {
    for (let x = 905; x <= 944; x++) {
      const t = game.ref(x, y);
      if (game.isLand(t)) red.conquer(t);
    }
  }
  // Shore tiles nearest to ENGLAND first; the first one reachable by land
  // gets the port.
  const shores = [...red.tiles()]
    .filter((t) => game.isShore(t))
    .sort(
      (a, b) =>
        game.manhattanDist(a, ref(ENGLAND)) -
        game.manhattanDist(b, ref(ENGLAND)),
    );
  for (const t of shores) {
    if (lands.findPath(ref(ENGLAND), t) !== null) {
      return red.buildUnit(UnitType.Port, t, {});
    }
  }
  throw new Error("no reachable shore in England");
}

function place(
  owner: Player,
  type: UnitType.Tank | UnitType.Infantry,
  at: TileRef,
): Unit {
  const unit = owner.buildUnit(type, at, {});
  game.addExecution(new GroundUnitExecution(unit));
  return unit;
}

beforeAll(async () => {
  // Sanity: the chosen points are land on separate landmasses.
  const g = await setup(MAP, {});
  expect(g.isLand(g.ref(ENGLAND.x, ENGLAND.y))).toBe(true);
  expect(g.isLand(g.ref(FRANCE.x, FRANCE.y))).toBe(true);
});

beforeEach(async () => {
  game = await setup(MAP, { infiniteGold: true, instantBuild: true }, [
    new PlayerInfo("red", PlayerType.Human, null, "red_id"),
    new PlayerInfo("blue", PlayerType.Human, null, "blue_id"),
  ]);
  red = game.player("red_id");
  blue = game.player("blue_id");
});

describe("Ground units by sea", () => {
  test("a tank crosses the Channel via its port and drives on to the target", () => {
    ownEngland();
    const tank = place(red, UnitType.Tank, ref(ENGLAND));
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], ref(FRANCE)),
    );
    let wasAtSea = false;
    for (let i = 0; i < 2000 && tank.tile() !== ref(FRANCE); i++) {
      game.executeNextTick();
      if (game.isWater(tank.tile())) {
        wasAtSea = true;
        // Clients draw it as a troop ship while it is "loaded".
        expect(tank.isLoaded()).toBe(true);
      }
    }
    expect(wasAtSea).toBe(true);
    expect(tank.tile()).toBe(ref(FRANCE));
    expect(tank.targetTile()).toBeUndefined();
    expect(tank.isLoaded()).toBe(false);
    // It took French land as it drove inland.
    expect(game.owner(ref(FRANCE))).toBe(red);
  });

  test("without a port it stays where it is", () => {
    for (let y = 180; y <= 192; y++) {
      for (let x = 915; x <= 935; x++) {
        if (game.isLand(game.ref(x, y))) red.conquer(game.ref(x, y));
      }
    }
    const tank = place(red, UnitType.Tank, ref(ENGLAND));
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], ref(FRANCE)),
    );
    executeTicks(game, 60);
    expect(tank.targetTile()).toBeUndefined();
    expect(game.isLand(tank.tile())).toBe(true);
    expect(game.manhattanDist(tank.tile(), ref(ENGLAND))).toBe(0);
  });

  test("at sea it is a target: enemy ships shoot the troop ship", () => {
    ownEngland();
    const inf = place(red, UnitType.Infantry, ref(ENGLAND));
    game.addExecution(
      new MoveGroundUnitsExecution(red, [inf.id()], ref(FRANCE)),
    );
    // Sail until it is out on the water.
    for (let i = 0; i < 1000 && !game.isWater(inf.tile()); i++) {
      game.executeNextTick();
    }
    expect(game.isWater(inf.tile())).toBe(true);
    const full = inf.health();
    // A blue destroyer right next to it.
    let water: TileRef | undefined;
    game.forEachNeighbor(inf.tile(), (n) => {
      if (water === undefined && game.isWater(n)) water = n;
    });
    const destroyer = blue.buildUnit(UnitType.Destroyer, water!, {});
    game.addExecution(new NavalUnitExecution(destroyer));
    executeTicks(game, 40);
    expect(!inf.isActive() || inf.health() < full).toBe(true);
  });

  test("a crossing survives a snapshot round trip in sync", async () => {
    ownEngland();
    const tank = place(red, UnitType.Tank, ref(ENGLAND));
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], ref(FRANCE)),
    );
    for (let i = 0; i < 1000 && !game.isWater(tank.tile()); i++) {
      game.executeNextTick();
    }
    expect(game.isWater(tank.tile())).toBe(true);
    await expectSnapshotRoundTrip(game, MAP, 30);
  });
});
