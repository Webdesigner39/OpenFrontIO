/**
 * Lenno War: a defense post is a trench of fixed length (Trenches.ts). It
 * lines up across the front, slows troops and tanks, and can get guns.
 */
import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { groundUnitStats } from "@openfront/engine-lib/configuration/GroundUnits";
import { TRENCH } from "@openfront/engine-lib/configuration/Trenches";
import { trenchEnd } from "@openfront/engine-lib/game/Trenches";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { GroundUnitExecution } from "@openfront/engine/execution/GroundUnitExecution";
import { MoveGroundUnitsExecution } from "@openfront/engine/execution/MoveGroundUnitsExecution";
import { PlayerExecution } from "@openfront/engine/execution/PlayerExecution";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import { inTrench } from "@openfront/engine/execution/utils/Trench";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { expectSnapshotRoundTrip } from "./util/Snapshot";
import { UseRealAttackLogic } from "./util/TestConfig";
import { executeTicks } from "./util/utils";

const MAP = "big_plains"; // 200x200, all land
let game: Game;
let red: Player;
let blue: Player;
const at = (x: number, y: number) => game.ref(x, y);

function give(p: Player, x0: number, y0: number, x1: number, y1: number) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) p.conquer(at(x, y));
  }
}

/** Red west, blue east, meeting at x = 100. */
beforeEach(async () => {
  const human = (id: string) =>
    new PlayerInfo(id, PlayerType.Human, null, `${id}_id`);
  game = await setup(
    MAP,
    { infiniteGold: true, instantBuild: true },
    [human("red"), human("blue")],
    undefined,
    UseRealAttackLogic,
  );
  red = game.player("red_id");
  blue = game.player("blue_id");
  give(red, 40, 40, 100, 160);
  give(blue, 100, 40, 160, 160);
  red.setTroops(200_000);
  blue.setTroops(200_000);
});

function dig(owner: Player, x: number, y: number): Unit {
  game.addExecution(
    new ConstructionExecution(owner, UnitType.DefensePost, at(x, y)),
  );
  executeTicks(game, 3);
  const trenches = owner.units(UnitType.DefensePost);
  return trenches[trenches.length - 1];
}

function tankAt(owner: Player, x: number, y: number): Unit {
  const tank = owner.buildUnit(UnitType.Tank, at(x, y), {});
  game.addExecution(new GroundUnitExecution(tank));
  return tank;
}

describe("Where a trench runs", () => {
  test("across the front, with its fixed length", () => {
    const trench = dig(blue, 106, 100);
    const end = trench.targetTile()!;
    // The front runs north to south here, and so does the trench.
    expect(Math.abs(game.x(end) - 106)).toBeLessThanOrEqual(2);
    expect(Math.abs(game.y(end) - 100)).toBeGreaterThanOrEqual(
      TRENCH.length / 2 - 1,
    );
    // The build preview works it out with the same function.
    expect(end).toBe(trenchEnd(game.map(), at(106, 100), blue.smallID()));
  });

  test("it turns with the front", () => {
    give(red, 100, 40, 160, 100); // now red also holds the north-east
    const end = trenchEnd(game.map(), at(140, 106), blue.smallID());
    expect(Math.abs(game.x(end) - 140)).toBeGreaterThan(15);
    expect(Math.abs(game.y(end) - 106)).toBeLessThan(12);
  });

  test("the nearest border decides, not the bigger land further away", () => {
    // Blue is 10 tiles east of here, a lot more of it 25 tiles south.
    const middle = at(91, 100);
    for (let y = 125; y < 200; y++) {
      for (let x = 40; x < 160; x++) blue.conquer(at(x, y));
    }
    const end = trenchEnd(game.map(), middle, red.smallID());
    expect(Math.abs(game.y(end) - 100)).toBeGreaterThan(18);
    expect(Math.abs(game.x(end) - 91)).toBeLessThan(12);
  });

  test("near the map's edge its end stays on the map", () => {
    give(blue, 180, 0, 200, 200);
    for (const [x, y] of [
      [199, 0],
      [199, 199],
      [185, 3],
    ]) {
      expect(
        game.isValidRef(trenchEnd(game.map(), at(x, y), blue.smallID())),
      ).toBe(true);
    }
  });

  test("protects a strip along the line, not a circle", () => {
    dig(blue, 106, 100);
    expect(inTrench(game, at(101, 100), blue)).toBe(true);
    expect(inTrench(game, at(104, 82), blue)).toBe(true);
    expect(inTrench(game, at(104, 118), blue)).toBe(true);
    expect(inTrench(game, at(125, 100), blue)).toBe(false);
    expect(inTrench(game, at(104, 60), blue)).toBe(false);
    expect(inTrench(game, at(101, 100), red)).toBe(false);
  });

  test("it can be dug right next to a city, but not next to a trench", () => {
    blue.buildUnit(UnitType.City, at(112, 100), {});
    const near = at(105, 100);
    expect(blue.canBuild(UnitType.DefensePost, near)).toBe(near);
    // The build menu says the same as the build order.
    const [offer] = blue.buildableUnits(near, [UnitType.DefensePost]);
    expect(offer.canBuild).toBe(near);
    expect(blue.canBuild(UnitType.Factory, near)).not.toBe(near);
    dig(blue, 105, 100);
    const beside = at(105, 106);
    expect(blue.canBuild(UnitType.DefensePost, beside)).not.toBe(beside);
    const behind = at(105, 130);
    blue.buildUnit(UnitType.DefensePost, at(105, 137), {});
    expect(blue.canBuild(UnitType.Factory, behind)).toBe(behind);
  });

  test("one under construction protects nothing yet", () => {
    const trench = dig(blue, 106, 100);
    trench.setUnderConstruction(true);
    expect(inTrench(game, at(101, 100), blue)).toBe(false);
  });
});

describe("What a trench does", () => {
  test("a troop attack gets much less far", async () => {
    const attack = () => {
      const before = red.numTilesOwned();
      game.addExecution(new AttackExecution(60_000, red, blue.id()));
      executeTicks(game, 25);
      return red.numTilesOwned() - before;
    };
    // Only a short front, all of it in front of the trench.
    for (let y = 40; y < 160; y++) {
      if (y >= 90 && y < 110) continue;
      for (let x = 94; x < 100; x++) red.relinquish(at(x, y));
    }
    const snapshotTroops = [red.troops(), blue.troops()];
    dig(blue, 106, 100);
    const held = attack();
    // Same again without it.
    give(blue, 100, 40, 160, 160);
    blue.units(UnitType.DefensePost)[0]?.delete();
    red.setTroops(snapshotTroops[0]);
    blue.setTroops(snapshotTroops[1]);
    executeTicks(game, 60);
    give(blue, 100, 40, 160, 160);
    const open = attack();
    expect(open).toBeGreaterThan(held * 1.5);
  });

  test("a tank crawls in front of it and is worn down", () => {
    const drive = (withTrench: boolean) => {
      give(blue, 100, 40, 160, 160);
      const trench = withTrench ? dig(blue, 112, 100) : undefined;
      const tank = tankAt(red, 98, 100);
      game.addExecution(
        new MoveGroundUnitsExecution(red, [tank.id()], at(130, 100)),
      );
      executeTicks(game, 40);
      const result = {
        x: game.x(tank.tile()),
        health: tank.isActive() ? tank.health() : 0,
      };
      if (tank.isActive()) tank.delete();
      if (trench?.isActive() === true) trench.delete();
      return result;
    };
    const open = drive(false);
    const held = drive(true);
    expect(held.x).toBeLessThan(open.x - 3);
    const perTile = (r: typeof open) =>
      (groundUnitStats(UnitType.Tank).maxHealth - r.health) / (r.x - 98);
    expect(perTile(held)).toBeGreaterThan(perTile(open) * 1.5);
  });

  test("from level 2 its guns shoot at enemy tanks, at nobody else's", () => {
    const trench = dig(blue, 112, 100);
    const enemy = tankAt(red, 92, 100);
    const own = tankAt(blue, 125, 100);
    const full = enemy.health();
    executeTicks(game, 80);
    expect(enemy.health()).toBe(full);
    game.addExecution(new UpgradeStructureExecution(blue, trench.id()));
    executeTicks(game, 80);
    expect(enemy.isActive() ? enemy.health() : 0).toBeLessThan(full);
    expect(own.health()).toBe(full);
  });

  test("it cannot be upgraded beyond its highest level", () => {
    const trench = dig(blue, 112, 100);
    game.addExecution(new UpgradeStructureExecution(blue, trench.id(), 9));
    executeTicks(game, 2);
    expect(trench.level()).toBe(TRENCH.maxLevel);
    const [offer] = blue.buildableUnits(trench.tile(), [UnitType.DefensePost]);
    expect(offer.canUpgrade).toBe(false);
  });

  test("taking its middle destroys it", () => {
    const trench = dig(blue, 106, 100);
    game.addExecution(new PlayerExecution(blue));
    red.conquer(trench.tile());
    executeTicks(game, 2);
    expect(trench.isActive()).toBe(false);
    expect(red.units(UnitType.DefensePost)).toHaveLength(0);
  });
});

describe("Tanks fight on where they were sent", () => {
  test("against the player whose land it was, near that place", () => {
    const tank = tankAt(red, 98, 100);
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], at(104, 100)),
    );
    executeTicks(game, 40);
    const early = red.numTilesOwned();
    executeTicks(game, 200);
    expect(red.numTilesOwned()).toBeGreaterThan(early + 20);
    if (tank.isActive()) {
      expect(
        Math.sqrt(game.euclideanDistSquared(tank.tile(), at(104, 100))),
      ).toBeLessThanOrEqual(26);
    }
  });

  test("a tank resting on its own land starts no war", () => {
    const tank = tankAt(red, 90, 100);
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], at(96, 100)),
    );
    executeTicks(game, 150);
    expect(blue.numTilesOwned()).toBe(60 * 120);
    expect(tank.targetTile()).toBeUndefined();
  });

  test("a battered tank holds still", () => {
    const tank = tankAt(red, 98, 100);
    tank.modifyHealth(-700);
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], at(101, 100)),
    );
    executeTicks(game, 30);
    const land = red.numTilesOwned();
    executeTicks(game, 100);
    expect(red.numTilesOwned()).toBe(land);
  });

  test("a pushing tank and a trench with guns round-trip in sync", async () => {
    const trench = dig(blue, 125, 100);
    game.addExecution(new UpgradeStructureExecution(blue, trench.id()));
    const tank = tankAt(red, 98, 100);
    game.addExecution(
      new MoveGroundUnitsExecution(red, [tank.id()], at(102, 100)),
    );
    executeTicks(game, 45);
    await expectSnapshotRoundTrip(game, MAP, 40);
  });
});
