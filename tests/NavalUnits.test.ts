/**
 * Lenno War naval units (NavalUnitExecution, NavalUnits.ts): destroyers and
 * submarines are built at ports, steered like warships, fight ships, and
 * submarines stay hidden until an enemy destroyer comes close.
 */
import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  navalUnitStats,
  NavalUnitType,
  SUBMARINE_DETECTION_RANGE,
} from "@openfront/engine-lib/configuration/NavalUnits";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { MoveWarshipExecution } from "@openfront/engine/execution/MoveWarshipExecution";
import {
  isVisibleTo,
  NavalUnitExecution,
} from "@openfront/engine/execution/NavalUnitExecution";
import { WarshipExecution } from "@openfront/engine/execution/WarshipExecution";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { expectSnapshotRoundTrip } from "./util/Snapshot";
import { executeTicks } from "./util/utils";

// 16x16: land at x 0..7, water at x 8..15.
const MAP = "half_land_half_ocean";
const coastX = 7;
let game: Game;
let red: Player;
let blue: Player;

beforeEach(async () => {
  game = await setup(MAP, { infiniteGold: true, instantBuild: true }, [
    new PlayerInfo("red", PlayerType.Human, null, "red_id"),
    new PlayerInfo("blue", PlayerType.Human, null, "blue_id"),
  ]);
  red = game.player("red_id");
  blue = game.player("blue_id");
  for (let y = 0; y < 8; y++) red.conquer(game.ref(coastX, y));
  for (let y = 8; y < 16; y++) blue.conquer(game.ref(coastX, y));
});

/** Puts a naval unit straight onto a water tile. */
function place(owner: Player, type: NavalUnitType, x: number, y: number): Unit {
  const unit = owner.buildUnit(type, game.ref(x, y), {});
  game.addExecution(new NavalUnitExecution(unit));
  return unit;
}

describe("Building and steering", () => {
  test("needs a port on the same water", () => {
    expect(red.canBuild(UnitType.Destroyer, game.ref(12, 4))).toBe(false);
    const port = red.buildUnit(UnitType.Port, game.ref(coastX, 3), {});
    expect(red.canBuild(UnitType.Destroyer, game.ref(12, 4))).toBe(port.tile());
    expect(red.canBuild(UnitType.Submarine, game.ref(12, 4))).toBe(port.tile());
    // Not onto land.
    expect(red.canBuild(UnitType.Submarine, game.ref(2, 4))).toBe(false);
  });

  test("is built at the port and sails to the clicked water", () => {
    red.buildUnit(UnitType.Port, game.ref(coastX, 3), {});
    game.addExecution(
      new ConstructionExecution(red, UnitType.Destroyer, game.ref(13, 5)),
    );
    executeTicks(game, 3);
    const destroyer = red.units(UnitType.Destroyer)[0];
    expect(destroyer).toBeDefined();
    expect(destroyer.health()).toBe(
      navalUnitStats(UnitType.Destroyer).maxHealth,
    );
    executeTicks(game, 40);
    expect(destroyer.tile()).toBe(game.ref(13, 5));
    expect(destroyer.targetTile()).toBeUndefined();
  });

  test("the warship move order steers it, and only its owner's", () => {
    const sub = place(red, UnitType.Submarine, 9, 2);
    game.addExecution(
      new MoveWarshipExecution(blue, [sub.id()], game.ref(14, 2)),
    );
    executeTicks(game, 2);
    expect(sub.targetTile()).toBeUndefined();
    game.addExecution(
      new MoveWarshipExecution(red, [sub.id()], game.ref(14, 2)),
    );
    executeTicks(game, 40);
    expect(sub.tile()).toBe(game.ref(14, 2));
  });

  test("costs more for each one owned, up to the cap", async () => {
    const g = await setup(MAP, { infiniteGold: false }, [
      new PlayerInfo("payer", PlayerType.Human, null, "payer_id"),
    ]);
    const p = g.player("payer_id");
    for (const type of [UnitType.Destroyer, UnitType.Submarine] as const) {
      const { baseCost, maxCost } = navalUnitStats(type);
      const cost = g.unitInfo(type).cost;
      expect(cost(g, p)).toBe(BigInt(baseCost));
      expect(cost(g, p, 1)).toBe(BigInt(1.5 * baseCost));
      expect(cost(g, p, 100)).toBe(BigInt(maxCost));
    }
  });
});

describe("Submarine stealth", () => {
  test("is hidden from enemies until their destroyer comes close", () => {
    const sub = place(blue, UnitType.Submarine, 8, 15);
    expect(isVisibleTo(game, sub, blue)).toBe(true);
    expect(isVisibleTo(game, sub, red)).toBe(false);
    // A red destroyer far away (more than the detection range) spots nothing.
    const far = place(red, UnitType.Destroyer, 15, 0);
    expect(game.manhattanDist(far.tile(), sub.tile())).toBeGreaterThan(
      SUBMARINE_DETECTION_RANGE,
    );
    expect(isVisibleTo(game, sub, red)).toBe(false);
    const near = place(red, UnitType.Destroyer, 12, 15);
    expect(isVisibleTo(game, sub, red)).toBe(true);
    near.delete(false);
    expect(isVisibleTo(game, sub, red)).toBe(false);
  });

  test("a warship cannot shoot a hidden submarine, but the submarine hits it", () => {
    const sub = place(blue, UnitType.Submarine, 8, 15);
    const warship = red.buildUnit(UnitType.Warship, game.ref(10, 15), {
      patrolTile: game.ref(10, 15),
    });
    game.addExecution(new WarshipExecution(warship));
    executeTicks(game, 60);
    expect(sub.health()).toBe(navalUnitStats(UnitType.Submarine).maxHealth);
    expect(warship.health()).toBeLessThan(
      game.config().unitInfo(UnitType.Warship).maxHealth!,
    );
  });
});

describe("Sea battles", () => {
  test("a destroyer hunts down a submarine", () => {
    const sub = place(blue, UnitType.Submarine, 9, 3);
    const destroyer = place(red, UnitType.Destroyer, 13, 3);
    for (let i = 0; i < 300 && sub.isActive(); i++) game.executeNextTick();
    expect(sub.isActive()).toBe(false);
    expect(destroyer.isActive()).toBe(true);
  });

  test("a warship outguns a destroyer", () => {
    const destroyer = place(blue, UnitType.Destroyer, 13, 8);
    const warship = red.buildUnit(UnitType.Warship, game.ref(9, 8), {
      patrolTile: game.ref(9, 8),
    });
    game.addExecution(new WarshipExecution(warship));
    for (let i = 0; i < 400 && destroyer.isActive(); i++) {
      game.executeNextTick();
    }
    expect(destroyer.isActive()).toBe(false);
    expect(warship.isActive()).toBe(true);
  });

  test("submarine torpedoes hit warships harder than destroyers", () => {
    const stats = navalUnitStats(UnitType.Submarine);
    expect(stats.damageVs[UnitType.Warship]).toBeGreaterThan(
      stats.damageVs[UnitType.Destroyer] ?? 1,
    );
  });
});

describe("Naval unit snapshots", () => {
  test("ships in battle round-trip in sync", async () => {
    red.buildUnit(UnitType.Port, game.ref(coastX, 3), {});
    place(blue, UnitType.Submarine, 9, 12);
    place(red, UnitType.Destroyer, 14, 2);
    const sub2 = place(red, UnitType.Submarine, 14, 14);
    game.addExecution(
      new MoveWarshipExecution(red, [sub2.id()], game.ref(9, 10)),
      new ConstructionExecution(red, UnitType.Destroyer, game.ref(12, 6)),
    );
    executeTicks(game, 5);
    await expectSnapshotRoundTrip(game, MAP, 40);
  });
});
