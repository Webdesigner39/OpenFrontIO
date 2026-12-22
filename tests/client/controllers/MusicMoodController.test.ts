import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import { EventBus } from "@openfront/shared/EventBus";
import { MusicMoodController } from "../../../src/client/controllers/MusicMoodController";
import { SetMusicMoodEvent } from "../../../src/client/sound/Sounds";

describe("MusicMoodController", () => {
  let tick: number;
  let incoming: { attackerID: number }[];
  let outgoing: { targetID: number }[];
  let alive: boolean;
  let moods: string[];
  let controller: MusicMoodController;

  function run(ticks: number) {
    for (let i = 0; i < ticks; i++) {
      tick++;
      controller.tick();
    }
  }

  beforeEach(() => {
    tick = 0;
    incoming = [];
    outgoing = [];
    alive = true;
    moods = [];
    const me = {
      isAlive: () => alive,
      incomingAttacks: () => incoming,
      outgoingAttacks: () => outgoing,
    };
    const game: any = {
      ticks: () => tick,
      myPlayer: () => me,
      // 2 is a nation, everybody else a bot.
      playerBySmallID: (id: number) => ({
        isPlayer: () => true,
        type: () => (id === 2 ? PlayerType.Nation : PlayerType.Bot),
      }),
    };
    const eventBus = new EventBus();
    eventBus.on(SetMusicMoodEvent, (e) => moods.push(e.mood));
    controller = new MusicMoodController(game, eventBus);
  });

  it("stays calm while taking empty land and fighting bots", () => {
    outgoing = [{ targetID: 0 }, { targetID: 3 }];
    incoming = [{ attackerID: 3 }];
    run(1000);
    expect(moods).toEqual([]);
  });

  it("goes to war after a few seconds of fighting a nation", () => {
    incoming = [{ attackerID: 2 }];
    run(20);
    expect(moods).toEqual([]);
    run(20);
    expect(moods).toEqual(["war"]);
  });

  it("holds through a pause between attacks, then calms down", () => {
    outgoing = [{ targetID: 2 }];
    run(40);
    outgoing = [];
    run(300);
    outgoing = [{ targetID: 2 }];
    run(10);
    outgoing = [];
    run(390);
    expect(moods).toEqual(["war"]);
    run(30);
    expect(moods).toEqual(["war", "calm"]);
  });

  it("calms down once the player is out", () => {
    incoming = [{ attackerID: 2 }];
    run(40);
    alive = false;
    run(500);
    expect(moods).toEqual(["war", "calm"]);
  });
});
