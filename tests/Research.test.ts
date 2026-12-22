/**
 * Lenno War research (Research.ts, ResearchExecution, SetResearchExecution):
 * points, picking techs, and that every tech does something.
 */
import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { IntentSchema } from "@openfront/engine-api/Schemas";
import {
  COUNTRIES,
  CountryId,
} from "@openfront/engine-lib/configuration/Countries";
import {
  ESPIONAGE_COST,
  hasTech,
  nextTechTowards,
  RESEARCH_BRANCHES,
  RESEARCH_RATE,
  SEA_MINES,
  tech,
  techBonuses,
  techCount,
  TechId,
  techMask,
  TECHS,
  TIERS,
  TIERS_PER_BRANCH,
} from "@openfront/engine-lib/configuration/Research";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import {
  isVisibleTo,
  NavalUnitExecution,
} from "@openfront/engine/execution/NavalUnitExecution";
import { ResearchExecution } from "@openfront/engine/execution/ResearchExecution";
import { SetResearchExecution } from "@openfront/engine/execution/SetResearchExecution";
import { ShellExecution } from "@openfront/engine/execution/ShellExecution";
import { attackSupport } from "@openfront/engine/execution/utils/FrontSupport";
import { movesThisTick } from "@openfront/engine/execution/utils/TravelSpeed";
import { Game, Player } from "@openfront/engine/game/Game";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { setup } from "./util/Setup";
import { expectSnapshotRoundTrip } from "./util/Snapshot";
import { executeTicks } from "./util/utils";

let game: Game;
let red: Player;
let blue: Player;

async function start(
  config: Parameters<typeof setup>[1] = {},
  map = "half_land_half_ocean",
) {
  game = await setup(map, { research: true, instantBuild: true, ...config }, [
    new PlayerInfo("red", PlayerType.Human, null, "red_id"),
    new PlayerInfo("blue", PlayerType.Human, null, "blue_id"),
  ]);
  red = game.player("red_id");
  blue = game.player("blue_id");
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 8; x++) {
      (y < 8 ? red : blue).conquer(game.ref(x, y));
    }
  }
  game.addExecution(new ResearchExecution(new PseudoRandom(1)));
  executeTicks(game, 1);
}

const learn = (p: Player, ...ids: TechId[]) =>
  (p.research().techs |= techMask(ids));
const aim = (p: Player, id: TechId | null) => {
  game.addExecution(
    new SetResearchExecution(p, id === null ? null : tech(id).index),
  );
  executeTicks(game, 1);
};
const give = (p: Player, points: number) =>
  (p.research().sixtieths += points * 60);

beforeEach(() => start());

describe("the tree", () => {
  test("has five branches of six techs in a fixed order", () => {
    expect(TECHS).toHaveLength(30);
    TECHS.forEach((t, i) => expect(t.index).toBe(i));
    for (const branch of RESEARCH_BRANCHES) {
      const tiers = TECHS.filter((t) => t.branch === branch).map((t) => t.tier);
      expect(tiers).toEqual([1, 2, 3, 4, 5, 6]);
    }
    expect(TIERS).toHaveLength(TIERS_PER_BRANCH);
  });

  test("every tech changes something", () => {
    const none = JSON.stringify(plain(0));
    for (const t of TECHS) {
      expect([t.id, JSON.stringify(plain(1 << t.index)) !== none]).toEqual([
        t.id,
        true,
      ]);
    }
    function plain(mask: number) {
      const b = techBonuses(mask);
      return { ...b, unlocked: [...b.unlocked], abilities: [...b.abilities] };
    }
  });

  test("every tech has its texts in English and German", () => {
    const root = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../resources/lang",
    );
    for (const lang of ["en", "de"]) {
      const texts = JSON.parse(
        fs.readFileSync(path.join(root, `${lang}.json`), "utf8"),
      ).research.tech;
      expect(Object.keys(texts).sort()).toEqual(TECHS.map((t) => t.id).sort());
      for (const t of TECHS) {
        expect(texts[t.id].name && texts[t.id].desc).toBeTruthy();
      }
    }
  });

  test("countries start with three techs from tiers 1 and 2, no gaps", () => {
    for (const id of Object.keys(COUNTRIES) as CountryId[]) {
      const { techs } = COUNTRIES[id];
      const mask = techMask(techs);
      expect([id, techCount(mask)]).toEqual([id, 3]);
      for (const t of techs.map(tech)) {
        expect(t.tier).toBeLessThanOrEqual(2);
        if (t.tier === 2) expect(hasTech(mask, t.index - 1)).toBe(true);
      }
    }
  });

  test("a goal is reached tier by tier", () => {
    const goal = tech("submarines").index;
    expect(nextTechTowards(0, goal)?.id).toBe("fasterShips");
    expect(nextTechTowards(techMask(["fasterShips"]), goal)?.id).toBe(
      "seaMines",
    );
    expect(nextTechTowards(1 << goal, goal)).toBeNull();
  });
});

describe("researching", () => {
  test("cities and universities bring points, up to a limit", () => {
    const rate = () => game.config().researchPerMinute(red);
    const { base, perCityLevel, perUniversityLevel, maxUniversityLevels } =
      RESEARCH_RATE;
    expect(rate()).toBe(base);
    red.buildUnit(UnitType.City, game.ref(1, 1), {});
    const uni = red.buildUnit(UnitType.University, game.ref(4, 4), {});
    expect(rate()).toBe(base + perCityLevel + perUniversityLevel);
    for (let i = 0; i < 10; i++) uni.increaseLevel();
    const most = base + perCityLevel + maxUniversityLevels * perUniversityLevel;
    expect(rate()).toBe(most);
    learn(red, "education");
    expect(rate()).toBe(Math.round(most * 1.25));
    // A minute of ticks brings a minute of points.
    red.research().sixtieths = 0;
    executeTicks(game, 600);
    expect(red.research().sixtieths / 60).toBe(rate());
  });

  test("a tech costs its points, takes its time and comes in order", () => {
    aim(red, "armor");
    executeTicks(game, 20);
    expect(red.research().tech).toBeNull(); // not enough points yet
    give(red, 1000);
    executeTicks(game, 10);
    expect(red.research().tech).toBe(tech("equipment").index);
    expect(red.research().sixtieths / 60).toBeLessThan(
      1000 - TIERS[0].points + 100,
    );
    executeTicks(game, TIERS[0].seconds * 10 - 20);
    expect(red.techs()).toBe(0);
    executeTicks(game, 30);
    expect(red.techs()).toBe(techMask(["equipment"]));
    expect(red.research().tech).toBe(tech("armor").index);
    executeTicks(game, TIERS[1].seconds * 10 + 10);
    expect(red.techs()).toBe(techMask(["equipment", "armor"]));
    expect(red.research().goal).toBeNull();
    expect(blue.techs()).toBe(0);
  });

  test("ignores nonsense and games without research", async () => {
    for (const goal of [30, -1, 0.5, 1e9]) {
      game.addExecution(new SetResearchExecution(red, goal));
    }
    executeTicks(game, 1);
    expect(red.research().goal).toBeNull();
    expect(IntentSchema.safeParse({ type: "research", goal: 3 }).success).toBe(
      true,
    );
    expect(
      IntentSchema.safeParse({ type: "research", goal: "x" }).success,
    ).toBe(false);
    aim(red, "income");
    aim(red, null);
    expect(red.research().goal).toBeNull();
    await start({ research: false });
    aim(red, "income");
    expect(red.research().goal).toBeNull();
  });

  test("survives a snapshot", async () => {
    give(red, 500);
    aim(red, "heavyTanks");
    executeTicks(game, 50);
    red.buildUnit(UnitType.University, game.ref(4, 4), {});
    await expectSnapshotRoundTrip(game, "half_land_half_ocean");
  });

  test("spies copy what an enemy already has for less", () => {
    learn(red, "medicine", "education", "espionage");
    learn(blue, "equipment");
    const before = 10_000;
    red.research().sixtieths = before * 60;
    aim(red, "equipment");
    executeTicks(game, 10);
    const spent = before - red.research().sixtieths / 60;
    expect(red.research().tech).toBe(tech("equipment").index);
    expect(spent).toBeLessThanOrEqual(TIERS[0].points * ESPIONAGE_COST);
    expect(spent).toBeGreaterThan(TIERS[0].points * ESPIONAGE_COST - 5);
  });
});

describe("what techs do", () => {
  test("lock units until they are researched", async () => {
    red.addGold(100_000_000n);
    red.buildUnit(UnitType.Port, game.ref(7, 3), {});
    const sub = () => red.canBuild(UnitType.Submarine, game.ref(12, 4));
    expect(sub()).toBe(false);
    expect(game.config().missingTech(UnitType.Submarine, red)?.id).toBe(
      "submarines",
    );
    learn(red, "submarines");
    expect(sub()).not.toBe(false);
    await start({}, "big_plains");
    red.addGold(100_000_000n);
    const silo = () => red.canBuild(UnitType.MissileSilo, game.ref(3, 3));
    expect(silo()).toBe(false);
    learn(red, "rocketry");
    expect(silo()).not.toBe(false);
    // Without research nothing is locked, and there is no university.
    await start({ research: false });
    expect(game.config().missingTech(UnitType.MIRV, red)).toBeNull();
    expect(game.config().isUnitDisabled(UnitType.University)).toBe(true);
  });

  test("change income, prices, army and transport ships", () => {
    const config = game.config();
    const gold = config.goldAdditionRate(red);
    const troops = config.maxTroops(red);
    const cost = game.unitInfo(UnitType.Tank).cost(game, red);
    learn(red, "income", "medicine", "warEconomy", "landingCraft");
    expect(config.goldAdditionRate(red)).toBeGreaterThan(gold);
    expect(config.maxTroops(red)).toBeCloseTo(troops * 1.08, 0);
    expect(Number(game.unitInfo(UnitType.Tank).cost(game, red))).toBeCloseTo(
      Number(cost) * 0.7,
      0,
    );
    expect(config.boatMaxNumber(red)).toBe(config.boatMaxNumber() + 2);
    expect(config.boatMaxNumber(blue)).toBe(config.boatMaxNumber());
  });

  test("make attacks faster and cheaper, and defense posts weaker", () => {
    const tile = game.ref(3, 9);
    expect(attackSupport(game, tile, red, blue, null)).toBeUndefined();
    learn(red, "blitzkrieg", "equipment");
    const support = attackSupport(game, tile, red, blue, null)!;
    expect(support.cost).toBeCloseTo(1 / 1.3);
    expect(support.loss).toBeCloseTo(0.9 * 0.95);
    const attack = (postStrength: number, defenderHasDefensePost = true) =>
      EngineConfig.prototype.attackLogic.call(game.config(), {
        terrain: game.terrainType(tile),
        attackTroops: 100_000,
        attacker: { type: PlayerType.Human, numTiles: 10_000 },
        defender: {
          type: PlayerType.Human,
          numTiles: 10_000,
          troops: 50_000,
          isTraitor: false,
          isDisconnectedTeammate: false,
        },
        defenderHasDefensePost,
        postStrength,
        falloutRatio: null,
        borderSize: 200,
      });
    expect(attack(0.5).tickFraction).toBeLessThan(attack(1).tickFraction);
    expect(attack(0)).toEqual(attack(1, false));
  });

  test("raise damage and soften blows", () => {
    const tank = red.buildUnit(UnitType.Tank, game.ref(2, 2), {});
    const target = blue.buildUnit(UnitType.Tank, game.ref(2, 10), {});
    const hit = () => {
      const shell = new ShellExecution(tank.tile(), red, tank, target);
      shell.init(game, 0);
      return shell.getEffectOnTargetForTesting();
    };
    const plain = hit();
    learn(red, "heavyTanks");
    expect(hit() / plain).toBeCloseTo(1.3, 1);
    learn(blue, "armor");
    expect(hit() / plain).toBeCloseTo(1.3 * 0.8, 1);
  });

  test("speed units up exactly", () => {
    let moves = 0;
    for (let tick = 1; tick <= 1000; tick++) moves += movesThisTick(tick, 1.35);
    expect(moves).toBe(1350);
    expect(movesThisTick(77, 1)).toBe(1);
  });

  test("sea mines wear down enemy ships near a port", () => {
    red.buildUnit(UnitType.Port, game.ref(7, 3), {});
    const ship = blue.buildUnit(UnitType.Destroyer, game.ref(10, 3), {});
    const own = red.buildUnit(UnitType.Destroyer, game.ref(9, 3), {});
    const health = ship.health();
    executeTicks(game, 20);
    expect(ship.health()).toBe(health);
    learn(red, "seaMines");
    executeTicks(game, 20);
    expect(ship.health()).toBe(health - 2 * SEA_MINES.damagePerSecond);
    expect(own.health()).toBe(health);
  });

  test("recon drones spot submarines without a destroyer", () => {
    red.buildUnit(UnitType.Port, game.ref(7, 3), {});
    const sub = blue.buildUnit(UnitType.Submarine, game.ref(12, 3), {});
    game.addExecution(new NavalUnitExecution(sub));
    executeTicks(game, 2);
    expect(isVisibleTo(game, sub, red)).toBe(false);
    learn(red, "reconDrones");
    expect(isVisibleTo(game, sub, red)).toBe(true);
  });

  test("propaganda turns land that is not immune", async () => {
    await start({}, "big_plains");
    for (let y = 0; y < 60; y++) {
      for (let x = 0; x < 20; x++) {
        (x < 10 ? red : blue).conquer(game.ref(x, y));
      }
    }
    const land = blue.numTilesOwned();
    learn(red, "propaganda");
    executeTicks(game, 100);
    const lost = land - blue.numTilesOwned();
    expect(lost).toBeGreaterThanOrEqual(4);
    expect(lost).toBeLessThanOrEqual(6);
    learn(blue, "propaganda");
    executeTicks(game, 100);
    expect(blue.numTilesOwned()).toBe(land - lost);
  });
});

describe("AI nations", () => {
  test("pick techs on their own", async () => {
    await start();
    const nation = game.addPlayer(
      new PlayerInfo("ai", PlayerType.Nation, null, "ai_id"),
    );
    nation.conquer(game.ref(0, 0));
    give(nation, 5000);
    executeTicks(game, 4000);
    expect(techCount(nation.techs())).toBeGreaterThanOrEqual(3);
    // No port, no navy research, and never a gap in a branch.
    for (const t of TECHS.filter((t) => hasTech(nation.techs(), t.index))) {
      expect(t.branch).not.toBe("navy");
      if (t.tier > 1) expect(hasTech(nation.techs(), t.index - 1)).toBe(true);
    }
  });
});
