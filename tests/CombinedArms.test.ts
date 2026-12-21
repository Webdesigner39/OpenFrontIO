/**
 * Lenno War: ground units sway the troop attacks around them (FrontSupport),
 * nations field ground units (NationGroundUnits), ports can be blockaded and
 * repair ships (PortRules).
 */
import {
  Difficulty,
  GroundUnits,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  FRONT_SUPPORT,
  groundUnitStats,
} from "@openfront/engine-lib/configuration/GroundUnits";
import {
  navalUnitStats,
  PORT_RULES,
} from "@openfront/engine-lib/configuration/NavalUnits";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { GroundUnitExecution } from "@openfront/engine/execution/GroundUnitExecution";
import { commandGroundUnits } from "@openfront/engine/execution/nation/NationGroundUnits";
import { NavalUnitExecution } from "@openfront/engine/execution/NavalUnitExecution";
import { PortExecution } from "@openfront/engine/execution/PortExecution";
import {
  frontSupport,
  supportFlags,
} from "@openfront/engine/execution/utils/FrontSupport";
import { Game, Player } from "@openfront/engine/game/Game";
import { isPortBlockaded } from "@openfront/engine/game/PortRules";
import { setup } from "./util/Setup";
import { expectSnapshotRoundTrip } from "./util/Snapshot";
import { UseRealAttackLogic } from "./util/TestConfig";
import { executeTicks } from "./util/utils";

const LAND = "big_plains"; // 200x200, all land
const SEA = "half_land_half_ocean"; // 16x16, water from x = 8

const human = (id: string) =>
  new PlayerInfo(id, PlayerType.Human, null, `${id}_id`);

/** Red west, blue east, meeting at x = 100. */
async function twoArmies(): Promise<{ game: Game; red: Player; blue: Player }> {
  const game = await setup(
    LAND,
    { infiniteGold: true, instantBuild: true },
    [human("red"), human("blue")],
    undefined,
    UseRealAttackLogic,
  );
  const red = game.player("red_id");
  const blue = game.player("blue_id");
  for (let y = 80; y < 120; y++) {
    for (let x = 60; x < 140; x++) {
      (x < 100 ? red : blue).conquer(game.ref(x, y));
    }
  }
  red.addTroops(150_000);
  blue.addTroops(100_000);
  return { game, red, blue };
}

describe("Combined arms", () => {
  const support = (g: Game, a: Player, d: Player) => {
    const flags = supportFlags(a, d);
    return flags && frontSupport(g, g.ref(100, 100), a, d, flags);
  };

  test("no ground units: nothing to look up", async () => {
    const { game, red, blue } = await twoArmies();
    expect(support(game, red, blue)).toBeNull();
  });

  test("tank and artillery help the attacker, and add up", async () => {
    const { game, red, blue } = await twoArmies();
    red.buildUnit(UnitType.Tank, game.ref(95, 100), {});
    expect(support(game, red, blue)).toEqual({
      cost: FRONT_SUPPORT.tank.cost,
      loss: 1,
    });
    red.buildUnit(UnitType.Artillery, game.ref(82, 100), {});
    expect(support(game, red, blue)).toEqual({
      cost: FRONT_SUPPORT.tank.cost,
      loss: FRONT_SUPPORT.artillery.loss,
    });
    // They do nothing for the other side.
    expect(support(game, blue, red)).toBeNull();
  });

  test("infantry only holds the line while it stands still, and in range", async () => {
    const { game, red, blue } = await twoArmies();
    const inf = blue.buildUnit(UnitType.Infantry, game.ref(104, 100), {});
    expect(support(game, red, blue)).toEqual({
      cost: FRONT_SUPPORT.infantry.cost,
      loss: FRONT_SUPPORT.infantry.loss,
    });
    inf.setTargetTile(game.ref(120, 100));
    expect(support(game, red, blue)).toEqual({ cost: 1, loss: 1 });
    inf.setTargetTile(undefined);
    inf.move(game.ref(130, 100));
    expect(support(game, red, blue)).toEqual({ cost: 1, loss: 1 });
  });

  test("a real attack goes further with a tank and less far against infantry", async () => {
    const taken = async (prepare: (g: Game, r: Player, b: Player) => void) => {
      const { game, red, blue } = await twoArmies();
      prepare(game, red, blue);
      const before = red.numTilesOwned();
      game.addExecution(new AttackExecution(60_000, red, blue.id()));
      executeTicks(game, 25);
      return red.numTilesOwned() - before;
    };
    const plain = await taken(() => {});
    // Units without an execution: they only stand there, so the difference
    // is the support alone.
    const tank = await taken((g, r) => {
      r.buildUnit(UnitType.Tank, g.ref(98, 100), {});
    });
    const dugIn = await taken((g, _r, b) => {
      b.buildUnit(UnitType.Infantry, g.ref(103, 100), {});
    });
    expect(plain).toBeGreaterThan(0);
    expect(tank).toBeGreaterThan(plain);
    expect(dugIn).toBeLessThan(plain);
  });

  test("a resting unit recovers near the structure it is built at", async () => {
    const { game, red } = await twoArmies();
    red.buildUnit(UnitType.Factory, game.ref(70, 100), {});
    const near = red.buildUnit(UnitType.Tank, game.ref(73, 100), {});
    const far = red.buildUnit(UnitType.Tank, game.ref(95, 100), {});
    for (const t of [near, far]) {
      t.modifyHealth(-500);
      game.addExecution(new GroundUnitExecution(t));
    }
    executeTicks(game, 60);
    expect(near.health()).toBeGreaterThan(500);
    expect(far.health()).toBe(500);
  });
});

describe("Nations use ground units", () => {
  async function war(difficulty = Difficulty.Medium) {
    const game = await setup(LAND, { instantBuild: true, difficulty }, [
      new PlayerInfo("nation", PlayerType.Nation, null, "nation_id"),
      human("enemy"),
    ]);
    const nation = game.player("nation_id");
    const enemy = game.player("enemy_id");
    for (let y = 80; y < 120; y++) {
      for (let x = 60; x < 140; x++) {
        (x < 100 ? nation : enemy).conquer(game.ref(x, y));
      }
    }
    nation.addTroops(100_000);
    enemy.addTroops(100_000);
    nation.addGold(50_000_000n);
    nation.buildUnit(UnitType.Factory, game.ref(70, 90), {});
    nation.buildUnit(UnitType.City, game.ref(70, 110), {});
    return { game, nation, enemy };
  }

  test("at peace it builds nothing", async () => {
    const { game, nation } = await war();
    commandGroundUnits(game, nation);
    executeTicks(game, 5);
    expect(nation.units(GroundUnits.types)).toHaveLength(0);
  });

  test("at war it builds a tank and sends it to the front", async () => {
    const { game, nation, enemy } = await war();
    game.addExecution(new AttackExecution(20_000, enemy, nation.id()));
    executeTicks(game, 2);
    commandGroundUnits(game, nation);
    executeTicks(game, 5);
    const [tank] = nation.units(UnitType.Tank);
    expect(tank).toBeDefined();
    expect(game.owner(tank.targetTile()!)).toBe(enemy);
  });

  test("it answers tanks with artillery", async () => {
    const { game, nation, enemy } = await war();
    enemy.buildUnit(UnitType.Tank, game.ref(130, 100), {});
    game.addExecution(new AttackExecution(20_000, enemy, nation.id()));
    executeTicks(game, 2);
    commandGroundUnits(game, nation);
    executeTicks(game, 5);
    expect(nation.units(UnitType.Artillery)).toHaveLength(1);
  });

  test("easy nations keep a single unit", async () => {
    const { game, nation, enemy } = await war(Difficulty.Easy);
    game.addExecution(new AttackExecution(60_000, enemy, nation.id()));
    executeTicks(game, 2);
    for (let i = 0; i < 4; i++) {
      commandGroundUnits(game, nation);
      executeTicks(game, 4);
    }
    expect(nation.units(GroundUnits.types)).toHaveLength(1);
  });
});

describe("Ports", () => {
  async function coast() {
    const game = await setup(SEA, { infiniteGold: true, instantBuild: true }, [
      human("red"),
      human("blue"),
    ]);
    const red = game.player("red_id");
    const blue = game.player("blue_id");
    for (let y = 0; y < 8; y++) red.conquer(game.ref(7, y));
    for (let y = 8; y < 16; y++) blue.conquer(game.ref(7, y));
    const port = red.buildUnit(UnitType.Port, game.ref(7, 3), {});
    return { game, red, blue, port };
  }

  test("enemy ships blockade it until as many own ships are there", async () => {
    const { game, red, blue, port } = await coast();
    const water = game.ref(12, 4);
    expect(isPortBlockaded(game, port)).toBe(false);
    blue.buildUnit(UnitType.Destroyer, game.ref(10, 4), {});
    expect(isPortBlockaded(game, port)).toBe(true);
    // It can still launch the ships that break the blockade.
    expect(red.canBuild(UnitType.Destroyer, water)).toBe(port.tile());
    red.buildUnit(UnitType.Destroyer, game.ref(9, 2), {});
    expect(isPortBlockaded(game, port)).toBe(false);
  });

  test("a blockaded port sends no trade ships and takes none", async () => {
    const { game, red, blue, port } = await coast();
    const other = blue.buildUnit(UnitType.Port, game.ref(7, 12), {});
    const exec = new PortExecution(port);
    exec.init(game, 0);
    expect(exec.tradingPorts().map((p) => p.port)).toEqual([other]);
    red.buildUnit(UnitType.Destroyer, game.ref(9, 12), {});
    expect(exec.tradingPorts()).toEqual([]);
  });

  test("ships recover at an open port only", async () => {
    const { game, red, blue } = await coast();
    const ship = red.buildUnit(UnitType.Submarine, game.ref(9, 3), {});
    const { maxHealth } = navalUnitStats(UnitType.Submarine);
    ship.modifyHealth(-300);
    game.addExecution(new NavalUnitExecution(ship));
    executeTicks(game, 21);
    const healed = ship.health();
    expect(healed).toBeGreaterThanOrEqual(
      maxHealth -
        300 +
        2 * Math.ceil((maxHealth * PORT_RULES.repairPercentPerSecond) / 100),
    );
    // Two enemies outnumber it: the port closes and repairs stop.
    blue.buildUnit(UnitType.Destroyer, game.ref(15, 15), {});
    blue.buildUnit(UnitType.Destroyer, game.ref(15, 14), {});
    executeTicks(game, 20);
    expect(ship.health()).toBeLessThanOrEqual(healed);
  });

  test("a blockade survives a snapshot round trip", async () => {
    const { game, blue, port } = await coast();
    blue.buildUnit(UnitType.Destroyer, game.ref(10, 4), {});
    game.addExecution(new PortExecution(port));
    executeTicks(game, 15);
    await expectSnapshotRoundTrip(game, SEA, 30);
  });
});

test("the support numbers favour the right side", () => {
  expect(FRONT_SUPPORT.tank.cost).toBeLessThan(1);
  expect(FRONT_SUPPORT.artillery.loss).toBeLessThan(1);
  expect(FRONT_SUPPORT.infantry.cost).toBeGreaterThan(1);
  // Artillery supports from further away than it can be reached by infantry.
  expect(FRONT_SUPPORT.artillery.range).toBeGreaterThan(
    groundUnitStats(UnitType.Infantry).range,
  );
});

test("moving a destroyed unit does not bring it back into the unit grid", async () => {
  const { game, red } = await twoArmies();
  const tank = red.buildUnit(UnitType.Tank, game.ref(70, 100), {});
  tank.delete();
  tank.move(game.ref(180, 180));
  expect(game.nearbyUnits(game.ref(180, 180), 20, UnitType.Tank)).toHaveLength(
    0,
  );
  // The grid only searches; a leftover would also break saving the game.
  await expectSnapshotRoundTrip(game, LAND, 5);
});
