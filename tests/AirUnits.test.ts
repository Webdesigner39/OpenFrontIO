/**
 * Lenno War air force (AirUnits.ts, AirUnitExecution, DropBomb, AirDefense):
 * planes start at airfields, fly over land and sea within range of a base,
 * fight, bomb, come home, and get shot at from the ground.
 */
import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { IntentSchema } from "@openfront/engine-api/Schemas";
import {
  AIR_ORBIT_RADIUS,
  AIR_SUPPORT,
  AIR_UNITS,
  AirUnitType,
  airUnitStats,
  BOMB,
  PLANES_PER_AIRFIELD_LEVEL,
} from "@openfront/engine-lib/configuration/AirUnits";
import { TechId, techMask } from "@openfront/engine-lib/configuration/Research";
import { AirUnitExecution } from "@openfront/engine/execution/AirUnitExecution";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { DefensePostExecution } from "@openfront/engine/execution/DefensePostExecution";
import { MoveAirUnitsExecution } from "@openfront/engine/execution/MoveAirUnitsExecution";
import { commandAirUnits } from "@openfront/engine/execution/nation/NationAirUnits";
import { isVisibleTo } from "@openfront/engine/execution/NavalUnitExecution";
import { SAMLauncherExecution } from "@openfront/engine/execution/SAMLauncherExecution";
import {
  frontSupport,
  supportFlags,
} from "@openfront/engine/execution/utils/FrontSupport";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { expectSnapshotRoundTrip } from "./util/Snapshot";
import { executeTicks } from "./util/utils";

let game: Game;
let red: Player;
let blue: Player;

async function start(config: Parameters<typeof setup>[1] = {}) {
  // 200x200 plains: red holds the left strip, blue the right one.
  game = await setup(
    "big_plains",
    { infiniteGold: true, instantBuild: true, ...config },
    [
      new PlayerInfo("red", PlayerType.Human, null, "red_id"),
      new PlayerInfo("blue", PlayerType.Human, null, "blue_id"),
    ],
  );
  red = game.player("red_id");
  blue = game.player("blue_id");
  for (let y = 60; y < 140; y++) {
    for (let x = 10; x < 40; x++) red.conquer(game.ref(x, y));
    for (let x = 120; x < 160; x++) blue.conquer(game.ref(x, y));
  }
  red.addTroops(100_000);
  blue.addTroops(100_000);
}

beforeEach(() => start());

const at = (x: number, y: number) => game.ref(x, y);
const learn = (p: Player, ...ids: TechId[]) =>
  (p.research().techs |= techMask(ids));
const airfield = (p: Player, x: number, y = 100) =>
  p.buildUnit(UnitType.Airfield, at(x, y), {});

/** Puts a plane into the air at a tile, circling it. */
function place(p: Player, type: AirUnitType, x: number, y = 100): Unit {
  const unit = p.buildUnit(
    type,
    at(x, y),
    type === UnitType.Bomber ? { loaded: true } : {},
  );
  game.addExecution(new AirUnitExecution(unit));
  return unit;
}
const send = (p: Player, unit: Unit, tile: number) =>
  game.addExecution(new MoveAirUnitsExecution(p, [unit.id()], tile));

describe("Building and flying", () => {
  test("needs a finished airfield, room in it and a target in range", () => {
    const type = UnitType.CombatDrone;
    expect(red.canBuild(type, at(50, 100))).toBe(false);
    const base = airfield(red, 20);
    expect(red.canBuild(type, at(50, 100))).toBe(base.tile());
    expect(red.canBuild(type, at(20 + airUnitStats(type).range + 1, 100))).toBe(
      false,
    );
    for (let i = 0; i < PLANES_PER_AIRFIELD_LEVEL; i++) place(red, type, 20);
    expect(red.canBuild(type, at(50, 100))).toBe(false);
    base.increaseLevel();
    expect(red.canBuild(type, at(50, 100))).toBe(base.tile());
    base.setUnderConstruction(true);
    expect(red.canBuild(type, at(50, 100))).toBe(false);
  });

  test("starts at the airfield and circles the clicked tile", () => {
    airfield(red, 20);
    game.addExecution(
      new ConstructionExecution(red, UnitType.ReconDrone, at(80, 110)),
    );
    executeTicks(game, 3);
    const [drone] = red.units(UnitType.ReconDrone);
    expect(game.x(drone.tile())).toBeLessThan(30);
    executeTicks(game, 80);
    expect(drone.targetTile()).toBeUndefined();
    const seen = new Set<number>();
    for (let i = 0; i < 40; i++) {
      executeTicks(game, 1);
      seen.add(drone.tile());
      expect(
        game.euclideanDistSquared(drone.tile(), at(80, 110)),
      ).toBeLessThanOrEqual((AIR_ORBIT_RADIUS + 1) ** 2);
    }
    expect(seen.size).toBeGreaterThan(8);
  });

  test("only the owner's order counts, and only within range", () => {
    airfield(red, 20);
    const drone = place(red, UnitType.CombatDrone, 20);
    send(blue, drone, at(60, 100));
    send(red, drone, at(199, 100));
    executeTicks(game, 2);
    expect(drone.targetTile()).toBeUndefined();
    send(red, drone, at(60, 100));
    executeTicks(game, 2);
    expect(drone.targetTile()).toBe(at(60, 100));
    expect(
      IntentSchema.safeParse({
        type: "move_air_units",
        unitIds: [drone.id()],
        tile: 5,
      }).success,
    ).toBe(true);
  });

  test("without any base it runs out of fuel", () => {
    const drone = place(red, UnitType.ReconDrone, 60);
    executeTicks(game, 100);
    expect(drone.isActive()).toBe(true);
    executeTicks(game, 130);
    expect(drone.isActive()).toBe(false);
  });

  test("a damaged plane flies home and is repaired", () => {
    airfield(red, 20);
    const fighter = place(red, UnitType.Fighter, 80);
    const { maxHealth } = airUnitStats(UnitType.Fighter);
    fighter.modifyHealth(-(maxHealth * 0.7));
    executeTicks(game, 60);
    expect(game.manhattanDist(fighter.tile(), at(20, 100))).toBeLessThan(12);
    executeTicks(game, 250);
    expect(fighter.health()).toBe(maxHealth);
  });

  test("warships are bases with the carrier tech", () => {
    const ship = red.buildUnit(UnitType.Warship, at(100, 100), {
      patrolTile: at(100, 100),
    });
    const drone = place(red, UnitType.ReconDrone, 100);
    send(red, drone, at(130, 100));
    executeTicks(game, 2);
    expect(drone.targetTile()).toBeUndefined();
    learn(red, "carriers");
    send(red, drone, at(130, 100));
    executeTicks(game, 2);
    expect(drone.targetTile()).toBe(at(130, 100));
    // A carrier builds no planes.
    expect(red.canBuild(UnitType.ReconDrone, at(130, 100))).toBe(false);
    expect(ship.isActive()).toBe(true);
  });
});

describe("Fighting", () => {
  test("fighters shoot planes but nothing on the ground", () => {
    airfield(red, 20);
    airfield(blue, 150);
    place(red, UnitType.Fighter, 80);
    const drone = place(blue, UnitType.ReconDrone, 84);
    const tank = blue.buildUnit(UnitType.Tank, at(80, 104), {});
    const health = tank.health();
    executeTicks(game, 60);
    expect(drone.isActive()).toBe(false);
    expect(tank.health()).toBe(health);
  });

  test("combat drones hunt tanks", () => {
    airfield(red, 20);
    place(red, UnitType.CombatDrone, 80);
    const tank = blue.buildUnit(UnitType.Tank, at(80, 104), {});
    const health = tank.health();
    executeTicks(game, 60);
    expect(tank.isActive() ? tank.health() : 0).toBeLessThan(health);
  });

  test("a bomber takes a building level, hurts units and troops, then rearms", () => {
    airfield(red, 20);
    const city = blue.buildUnit(UnitType.City, at(130, 100), {});
    city.increaseLevel();
    const tank = blue.buildUnit(UnitType.Tank, at(133, 100), {});
    const own = red.buildUnit(UnitType.Tank, at(131, 102), {});
    const [tankHealth, ownHealth] = [tank.health(), own.health()];
    const troops = blue.troops();
    const bomber = place(red, UnitType.Bomber, 20);
    send(red, bomber, city.tile());
    executeTicks(game, 95);
    expect(city.level()).toBe(1);
    expect(bomber.isLoaded()).toBe(false);
    expect(tank.health()).toBe(tankHealth - BOMB.unitDamage);
    expect(own.health()).toBe(ownHealth);
    expect(blue.troops()).toBeLessThan(troops);

    // Sent again at once, it first flies home and loads the next bomb.
    send(red, bomber, city.tile());
    executeTicks(game, 100);
    expect(city.isActive()).toBe(true);
    expect(game.manhattanDist(bomber.tile(), at(20, 100))).toBeLessThan(12);
    executeTicks(game, BOMB.rearmTicks + 100);
    expect(city.isActive()).toBe(false);
  });

  test("a bomber never bombs own land or allies", () => {
    airfield(red, 20);
    const city = red.buildUnit(UnitType.City, at(35, 100), {});
    const bomber = place(red, UnitType.Bomber, 20);
    send(red, bomber, city.tile());
    executeTicks(game, 40);
    expect(bomber.isLoaded()).toBe(true);
    expect(city.level()).toBe(1);
  });

  test("SAM launchers shoot planes without spending a missile", () => {
    airfield(red, 20);
    const sam = blue.buildUnit(UnitType.SAMLauncher, at(130, 100), {});
    game.addExecution(new SAMLauncherExecution(blue, null, sam));
    const bomber = place(red, UnitType.Bomber, 110);
    const health = bomber.health();
    executeTicks(game, 25);
    expect(bomber.isActive() ? bomber.health() : 0).toBeLessThan(health);
    expect(sam.isInCooldown()).toBe(false);
  });

  test("defense posts need the air defense tech to shoot at planes", async () => {
    await start({ research: true });
    airfield(red, 20);
    const post = blue.buildUnit(UnitType.DefensePost, at(121, 100), {});
    game.addExecution(new DefensePostExecution(post));
    const drone = place(red, UnitType.CombatDrone, 110);
    const health = drone.health();
    executeTicks(game, 40);
    expect(drone.health()).toBe(health);
    learn(blue, "airDefense");
    executeTicks(game, 40);
    expect(drone.isActive() ? drone.health() : 0).toBeLessThan(health);
  });

  test("drones over the front help the attacker", () => {
    const support = () => {
      const flags = supportFlags(red, blue);
      return flags && frontSupport(game, at(120, 100), red, blue, flags);
    };
    expect(support()).toBeNull();
    place(red, UnitType.ReconDrone, 115);
    executeTicks(game, 1);
    expect(support()).toEqual({ cost: 1, loss: AIR_SUPPORT.recon.loss });
    place(red, UnitType.CombatDrone, 115);
    executeTicks(game, 1);
    expect(support()!.cost).toBeLessThan(1);
    expect(support()!.loss).toBeLessThan(AIR_SUPPORT.recon.loss);
  });
});

describe("Hiding and spotting", () => {
  test("recon drones spot submarines", () => {
    const sub = blue.buildUnit(UnitType.Submarine, at(100, 100), {});
    expect(isVisibleTo(game, sub, red)).toBe(false);
    place(red, UnitType.ReconDrone, 80);
    executeTicks(game, 1);
    expect(isVisibleTo(game, sub, red)).toBe(true);
  });

  test("stealth bombers show only close to SAM launcher, fighter or airfield", () => {
    const bomber = place(red, UnitType.Bomber, 100);
    expect(isVisibleTo(game, bomber, blue)).toBe(true);
    learn(red, "stealthBombers");
    expect(isVisibleTo(game, bomber, blue)).toBe(false);
    expect(isVisibleTo(game, bomber, red)).toBe(true);
    const base = airfield(blue, 120);
    expect(isVisibleTo(game, bomber, blue)).toBe(false);
    base.delete(false);
    airfield(blue, 110);
    expect(isVisibleTo(game, bomber, blue)).toBe(true);
  });
});

describe("Research and nations", () => {
  test("each plane needs its tech", async () => {
    await start({ research: true });
    const locked = (type: UnitType) =>
      game.config().isUnitUnavailable(type, red);
    for (const type of [UnitType.Airfield, ...Object.keys(AIR_UNITS)]) {
      expect(locked(type as UnitType)).toBe(true);
    }
    learn(red, "reconDrones");
    expect(locked(UnitType.Airfield)).toBe(false);
    expect(locked(UnitType.ReconDrone)).toBe(false);
    expect(locked(UnitType.Fighter)).toBe(true);
    learn(red, "airDefense", "combatDrones", "bombers");
    for (const type of Object.keys(AIR_UNITS)) {
      expect(locked(type as UnitType)).toBe(false);
    }
  });

  test("a nation at war builds planes and bombs what no SAM covers", async () => {
    game = await setup(
      "big_plains",
      { infiniteGold: true, instantBuild: true },
      [
        new PlayerInfo("nation", PlayerType.Nation, null, "red_id"),
        new PlayerInfo("blue", PlayerType.Human, null, "blue_id"),
      ],
    );
    red = game.player("red_id");
    blue = game.player("blue_id");
    for (let y = 60; y < 140; y++) {
      for (let x = 10; x < 80; x++) red.conquer(game.ref(x, y));
      for (let x = 80; x < 160; x++) blue.conquer(game.ref(x, y));
    }
    red.addTroops(100_000);
    red.addGold(100_000_000n);
    blue.addTroops(100_000);
    airfield(red, 20);
    blue.buildUnit(UnitType.City, at(100, 70), {});
    blue.buildUnit(UnitType.SAMLauncher, at(100, 72), {});
    const open = blue.buildUnit(UnitType.City, at(150, 135), {});
    commandAirUnits(game, red);
    executeTicks(game, 2);
    expect(red.units(UnitType.Bomber)).toHaveLength(0);
    game.addExecution(new AttackExecution(20_000, blue, red.id()));
    executeTicks(game, 2);
    commandAirUnits(game, red);
    executeTicks(game, 3);
    const [bomber] = red.units(UnitType.Bomber);
    expect(bomber.targetTile()).toBe(open.tile());
  });
});

test("planes survive a snapshot in every state", async () => {
  airfield(red, 20);
  const city = blue.buildUnit(UnitType.City, at(130, 100), {});
  const bomber = place(red, UnitType.Bomber, 100);
  place(red, UnitType.Fighter, 60);
  place(blue, UnitType.ReconDrone, 64);
  send(red, bomber, city.tile());
  executeTicks(game, 10);
  await expectSnapshotRoundTrip(game, "big_plains", 40);
  executeTicks(game, 40);
  expect(bomber.isLoaded()).toBe(false);
  await expectSnapshotRoundTrip(game, "big_plains", 40);
});
