/**
 * Lenno War battle royale: with the Doomsday Clock on, the last side standing
 * wins (WinCheckExecution.checkLastSideStanding).
 */
import {
  ColoredTeams,
  GameMode,
  PlayerType,
  Team,
} from "@openfront/engine-api/game/GameTypes";
import { WinCheckExecution } from "@openfront/engine/execution/WinCheckExecution";
import { Game } from "@openfront/engine/game/Game";

const GRACE_OVER = 601; // every clock speed has a 600s grace

class FakePlayer {
  constructor(
    public kind: PlayerType,
    public tiles: number,
    public teamId: Team | null = null,
  ) {}
  type(): PlayerType {
    return this.kind;
  }
  team(): Team | null {
    return this.teamId;
  }
  numTilesOwned(): number {
    return this.tiles;
  }
  isDisconnected(): boolean {
    return false;
  }
}

class FakeGame {
  winner: unknown = undefined;
  constructor(
    public players_: FakePlayer[],
    public elapsed: number,
    public clockEnabled = true,
    public gameMode: GameMode = GameMode.FFA,
  ) {}
  players(): FakePlayer[] {
    return this.players_;
  }
  elapsedGameSeconds(): number {
    return this.elapsed;
  }
  numLandTiles(): number {
    return 10_000;
  }
  numTilesWithFallout(): number {
    return 0;
  }
  setWinner(w: unknown): void {
    this.winner = w;
  }
  stats() {
    return { stats: () => ({}) };
  }
  config() {
    return {
      doomsdayClockConfig: () => ({
        enabled: this.clockEnabled,
        speed: "slow",
        suddenDeathMinutes: 0,
      }),
      gameConfig: () => ({ gameMode: this.gameMode }),
      percentageTilesOwnedToWinTenths: () => 800,
    };
  }
}

function check(game: FakeGame): void {
  const exec = new WinCheckExecution();
  exec.init(game as unknown as Game, 0);
  exec.tick(10);
}

describe("Battle royale: last side standing", () => {
  test("the only player left wins, even with little land", () => {
    const last = new FakePlayer(PlayerType.Human, 100);
    const game = new FakeGame([last], GRACE_OVER);
    check(game);
    expect(game.winner).toBe(last);
  });

  test("map bots don't keep the game going", () => {
    const last = new FakePlayer(PlayerType.Nation, 100);
    const bot = new FakePlayer(PlayerType.Bot, 500);
    const game = new FakeGame([bot, last], GRACE_OVER);
    check(game);
    expect(game.winner).toBe(last);
  });

  test("two sides left is not a win yet", () => {
    const game = new FakeGame(
      [
        new FakePlayer(PlayerType.Human, 100),
        new FakePlayer(PlayerType.Human, 100),
      ],
      GRACE_OVER,
    );
    check(game);
    expect(game.winner).toBeUndefined();
  });

  test("not during the clock's grace (e.g. solo against bots)", () => {
    const game = new FakeGame(
      [new FakePlayer(PlayerType.Human, 100)],
      GRACE_OVER - 2,
    );
    check(game);
    expect(game.winner).toBeUndefined();
  });

  test("not without the Doomsday Clock", () => {
    const game = new FakeGame(
      [new FakePlayer(PlayerType.Human, 100)],
      GRACE_OVER,
      false,
    );
    check(game);
    expect(game.winner).toBeUndefined();
  });

  test("in team games the last team wins", () => {
    const red = ColoredTeams.Red;
    const game = new FakeGame(
      [
        new FakePlayer(PlayerType.Human, 100, red),
        new FakePlayer(PlayerType.Human, 50, red),
        new FakePlayer(PlayerType.Bot, 900, ColoredTeams.Bot),
      ],
      GRACE_OVER,
      true,
      GameMode.Team,
    );
    check(game);
    expect(game.winner).toBe(red);
  });

  test("two teams left is not a win yet", () => {
    const game = new FakeGame(
      [
        new FakePlayer(PlayerType.Human, 100, ColoredTeams.Red),
        new FakePlayer(PlayerType.Human, 100, ColoredTeams.Blue),
      ],
      GRACE_OVER,
      true,
      GameMode.Team,
    );
    check(game);
    expect(game.winner).toBeUndefined();
  });
});
