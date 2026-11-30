/**
 * Lenno War: the lobby-wide gameSpeed setting (Config.gamePace).
 *
 * "normal" must leave every upstream number untouched; "slow"/"veryslow"
 * scale troop growth, gold, land expansion and construction time.
 */
import {
  PlayerInfo,
  PlayerType,
  TerrainType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GameConfig, GameID, GameSpeed } from "@openfront/engine-api/Schemas";
import {
  Config,
  GAME_PACE,
  SAM_CONSTRUCTION_TICKS,
} from "@openfront/engine-lib/configuration/Config";
import { EngineConfig } from "@openfront/engine/configuration/EngineConfig";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { SpawnExecution } from "@openfront/engine/execution/SpawnExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { expectSnapshotRoundTrip } from "./util/Snapshot";
import { UseRealAttackLogic } from "./util/TestConfig";
import { executeTicks } from "./util/utils";

const gameID: GameID = "game_id";

function engineConfig(
  gameSpeed: GameSpeed | undefined,
  extra: Partial<GameConfig> = {},
): EngineConfig {
  return new EngineConfig(
    { instantBuild: false, ...extra, gameSpeed } as GameConfig,
    false,
  );
}

async function spawnSolo(
  gameSpeed: GameSpeed | undefined,
): Promise<{ game: Game; player: Player }> {
  // The real attack formula: TestConfig's flat one would hide the pace.
  const game = await setup(
    "big_plains",
    { gameSpeed },
    [],
    undefined,
    UseRealAttackLogic,
  );
  const info = new PlayerInfo("solo", PlayerType.Human, null, "solo_id");
  game.addPlayer(info);
  game.addExecution(
    new SpawnExecution(gameID, game.player(info.id).info(), game.ref(100, 100)),
  );
  game.executeNextTick();
  game.executeNextTick();
  return { game, player: game.player(info.id) };
}

describe("GameSpeed pace factor", () => {
  test("unset means normal pace", () => {
    expect(engineConfig(undefined).gamePace()).toBe(1);
    expect(engineConfig("normal").gamePace()).toBe(1);
    expect(engineConfig("slow").gamePace()).toBe(GAME_PACE.slow);
    expect(engineConfig("veryslow").gamePace()).toBe(GAME_PACE.veryslow);
  });

  test("slower settings really are slower", () => {
    expect(GAME_PACE.slow).toBeLessThan(GAME_PACE.normal);
    expect(GAME_PACE.veryslow).toBeLessThan(GAME_PACE.slow);
  });
});

describe("GameSpeed construction time", () => {
  test("normal keeps upstream durations", () => {
    const c = new Config({ instantBuild: false } as GameConfig, false);
    expect(c.unitInfo(UnitType.City).constructionDuration).toBe(20);
    expect(c.unitInfo(UnitType.Port).constructionDuration).toBe(50);
    expect(c.unitInfo(UnitType.MissileSilo).constructionDuration).toBe(100);
    expect(c.unitInfo(UnitType.SAMLauncher).constructionDuration).toBe(
      SAM_CONSTRUCTION_TICKS,
    );
  });

  test("slow doubles construction time", () => {
    const c = engineConfig("slow");
    expect(c.unitInfo(UnitType.City).constructionDuration).toBe(40);
    expect(c.unitInfo(UnitType.Port).constructionDuration).toBe(100);
    expect(c.unitInfo(UnitType.SAMLauncher).constructionDuration).toBe(
      SAM_CONSTRUCTION_TICKS * 2,
    );
  });

  test("instant build stays instant at any pace", () => {
    const c = engineConfig("veryslow", { instantBuild: true });
    expect(c.unitInfo(UnitType.City).constructionDuration).toBe(0);
    expect(c.unitInfo(UnitType.SAMLauncher).constructionDuration).toBe(0);
  });
});

describe("GameSpeed expansion speed", () => {
  const input = {
    terrain: TerrainType.Plains,
    attacker: { type: PlayerType.Human, numTiles: 1_000 },
    defenderHasDefensePost: false,
    falloutRatio: null,
    borderSize: 50,
    attackTroops: 20_000,
  };

  test("tiles cost 1/pace as many ticks, troop losses unchanged", () => {
    for (const defender of [
      null,
      {
        type: PlayerType.Human,
        numTiles: 800,
        troops: 30_000,
        isTraitor: false,
        isDisconnectedTeammate: false,
      },
    ]) {
      const normal = engineConfig("normal").attackLogic({ ...input, defender });
      const slow = engineConfig("slow").attackLogic({ ...input, defender });
      expect(slow.tickFraction).toBeCloseTo(
        normal.tickFraction / GAME_PACE.slow,
        12,
      );
      expect(slow.attackerTroopLoss).toBe(normal.attackerTroopLoss);
      expect(slow.defenderTroopLoss).toBe(normal.defenderTroopLoss);
    }
  });
});

describe("GameSpeed in a running game", () => {
  test("slow halves passive gold income", async () => {
    const normal = await spawnSolo("normal");
    const slow = await spawnSolo("slow");
    const g0n = normal.player.gold();
    const g0s = slow.player.gold();
    for (let i = 0; i < 100; i++) {
      normal.game.executeNextTick();
      slow.game.executeNextTick();
    }
    const gainNormal = normal.player.gold() - g0n;
    const gainSlow = slow.player.gold() - g0s;
    expect(gainNormal).toBeGreaterThan(0n);
    expect(gainSlow * 2n).toBe(gainNormal);
  });

  test("slow grows troops more slowly", async () => {
    const normal = await spawnSolo("normal");
    const slow = await spawnSolo("slow");
    const t0 = normal.player.troops();
    expect(slow.player.troops()).toBe(t0);
    for (let i = 0; i < 100; i++) {
      normal.game.executeNextTick();
      slow.game.executeNextTick();
    }
    const gainNormal = normal.player.troops() - t0;
    const gainSlow = slow.player.troops() - t0;
    expect(gainSlow).toBeGreaterThan(0);
    // Roughly half: growth compounds a little, so allow some slack.
    expect(gainSlow / gainNormal).toBeGreaterThan(0.4);
    expect(gainSlow / gainNormal).toBeLessThan(0.6);
  });

  // A small front conquers at least one tile per tick upstream; at a slower
  // pace that floor must stretch too, or the early game is not slowed at all.
  test("slow conquers empty land more slowly, even from a small start", async () => {
    // Same attack, sampled while it is still running (the normal one runs
    // out of troops after ~50 ticks): slow should need twice the ticks for
    // the same land.
    const gainAfter = async (speed: GameSpeed, ticks: number) => {
      const { game, player } = await spawnSolo(speed);
      const start = player.numTilesOwned();
      game.addExecution(
        new AttackExecution(10_000, player, game.terraNullius().id()),
      );
      for (let i = 0; i < ticks; i++) game.executeNextTick();
      return player.numTilesOwned() - start;
    };
    const normal10 = await gainAfter("normal", 10);
    const slow10 = await gainAfter("slow", 10);
    const slow20 = await gainAfter("slow", 20);
    expect(slow10).toBeGreaterThan(0);
    expect(slow10).toBeLessThan(normal10 * 0.5);
    expect(slow20 / normal10).toBeGreaterThan(0.9);
    expect(slow20 / normal10).toBeLessThan(1.1);
  });

  test("a slow attack survives a snapshot round trip in sync", async () => {
    const { game, player } = await spawnSolo("slow");
    game.addExecution(
      new AttackExecution(10_000, player, game.terraNullius().id()),
    );
    executeTicks(game, 7);
    expect(player.outgoingAttacks().length).toBeGreaterThan(0);
    await expectSnapshotRoundTrip(game, "big_plains", 20);
  });
});
