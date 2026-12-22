import {
  MessageType,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GameUpdateType } from "@openfront/engine-api/game/GameUpdates";
import { EventBus } from "@openfront/shared/EventBus";
import { SoundEffectController } from "../../../src/client/controllers/SoundEffectController";
import { PlaySoundEffectEvent } from "../../../src/client/sound/Sounds";
import { SendSpawnIntentEvent } from "../../../src/client/Transport";

describe("SoundEffectController", () => {
  /** A player with no research and no enemies. */
  const quiet = {
    research: () => ({ techs: 0, tech: null }),
    incomingAttacks: () => [],
    strategicPoints: () => 0,
    isAlive: () => true,
  };
  let eventBus: EventBus;
  let played: string[];
  let tick: number;
  let units: Map<number, any>;
  let game: any;
  let controller: SoundEffectController;

  function makeDetonatedWarhead(id: number) {
    return {
      id: () => id,
      type: () => UnitType.MIRVWarhead,
      isActive: () => false,
      reachedTarget: () => true,
      createdAt: () => 0,
      owner: () => ({}),
    };
  }

  function tickWithUnits(...us: Array<{ id: () => number }>) {
    tick++;
    units = new Map(us.map((u) => [u.id(), u]));
    game.updatesSinceLastTick = () => ({
      [GameUpdateType.Unit]: us.map((u) => ({ id: u.id() })),
    });
    controller.tick();
  }

  beforeEach(() => {
    eventBus = new EventBus();
    played = [];
    eventBus.on(PlaySoundEffectEvent, (e) => played.push(e.effect));
    tick = 0;
    game = {
      ticks: () => tick,
      unit: (id: number) => units.get(id),
      myPlayer: () => null,
      updatesSinceLastTick: () => undefined,
    };
    controller = new SoundEffectController(game, eventBus);
  });

  it("plays at most one warhead boom per interval", () => {
    // 10 warheads detonate on the same tick — one boom.
    tickWithUnits(
      ...Array.from({ length: 10 }, (_, i) => makeDetonatedWarhead(i)),
    );
    expect(played).toEqual(["atom-hit"]);

    // More warheads land on the next few ticks — still inside the interval.
    tickWithUnits(makeDetonatedWarhead(20));
    tickWithUnits(makeDetonatedWarhead(21));
    expect(played).toEqual(["atom-hit"]);

    // Once the interval has passed, the next detonation booms again.
    tick += 5;
    tickWithUnits(makeDetonatedWarhead(30));
    expect(played).toEqual(["atom-hit", "atom-hit"]);
  });

  it("does not play a boom for intercepted warheads", () => {
    const intercepted = {
      id: () => 1,
      type: () => UnitType.MIRVWarhead,
      isActive: () => false,
      reachedTarget: () => false,
      createdAt: () => 0,
      owner: () => ({}),
    };
    tickWithUnits(intercepted);
    expect(played).toEqual([]);
  });

  // createdAt reads `tick` lazily, so the unit counts as created on whichever
  // tick tickWithUnits delivers it.
  function makeCreatedUnit(id: number, type: UnitType, owner: object) {
    return {
      id: () => id,
      type: () => type,
      isActive: () => true,
      reachedTarget: () => false,
      createdAt: () => tick,
      owner: () => owner,
      hasTrainStation: () => false,
    };
  }

  it("plays the battle cue for conquering a player, ka-ching for tribes", () => {
    game.myPlayer = () => ({ ...quiet, id: () => "me" });
    game.inSpawnPhase = () => false;
    const types: Record<string, PlayerType> = {
      human: PlayerType.Human,
      bot: PlayerType.Bot,
      nation: PlayerType.Nation,
    };
    game.player = (id: string) => ({ type: () => types[id] });
    game.updatesSinceLastTick = () => ({
      [GameUpdateType.ConquestEvent]: [
        { conquerorId: "me", conqueredId: "human" },
        { conquerorId: "me", conqueredId: "bot" },
        { conquerorId: "me", conqueredId: "nation" },
        { conquerorId: "other", conqueredId: "human" },
      ],
    });
    controller.tick();
    expect(played).toEqual(["conquered", "ka-ching", "ka-ching"]);
  });

  it("plays game-start when the spawn phase ends", () => {
    game.updatesSinceLastTick = () => ({
      [GameUpdateType.SpawnPhaseEnd]: [{ startTick: 10 }],
    });
    controller.tick();
    expect(played).toEqual(["game-start"]);
  });

  it("plays spawn on every spawn placement", () => {
    game.myPlayer = () => ({ ...quiet });
    controller.init();
    eventBus.emit(new SendSpawnIntentEvent(0 as never));
    eventBus.emit(new SendSpawnIntentEvent(1 as never));
    expect(played).toEqual(["spawn", "spawn"]);
  });

  it("does not play spawn for spectators", () => {
    controller.init();
    eventBus.emit(new SendSpawnIntentEvent(0 as never));
    expect(played).toEqual([]);
  });

  it("plays nuke-warning only for nukes inbound to my player", () => {
    game.myPlayer = () => ({ ...quiet, smallID: () => 7 });
    game.inSpawnPhase = () => false;
    game.updatesSinceLastTick = () => ({
      [GameUpdateType.UnitIncoming]: [
        { playerID: 7, messageType: MessageType.NUKE_INBOUND },
        { playerID: 8, messageType: MessageType.HYDROGEN_BOMB_INBOUND },
        { playerID: 7, messageType: MessageType.NAVAL_INVASION_INBOUND },
      ],
    });
    controller.tick();
    expect(played).toEqual(["nuke-warning"]);
  });

  it("does not stack nuke warnings within the throttle interval", () => {
    game.myPlayer = () => ({ ...quiet, smallID: () => 7 });
    game.inSpawnPhase = () => false;
    game.updatesSinceLastTick = () => ({
      [GameUpdateType.UnitIncoming]: [
        { playerID: 7, messageType: MessageType.NUKE_INBOUND },
        { playerID: 7, messageType: MessageType.MIRV_INBOUND },
      ],
    });
    controller.tick();
    tick += 1;
    controller.tick();
    expect(played).toEqual(["nuke-warning"]);

    // Once the interval has passed, the next inbound nuke warns again.
    tick += 10;
    controller.tick();
    expect(played).toEqual(["nuke-warning", "nuke-warning"]);
  });

  it("plays build sounds only for my own factory and transport ship", () => {
    const me = {
      ...quiet,
    };
    game.myPlayer = () => me;
    game.inSpawnPhase = () => false;
    tickWithUnits(
      makeCreatedUnit(1, UnitType.Factory, me),
      makeCreatedUnit(2, UnitType.TransportShip, me),
      makeCreatedUnit(3, UnitType.Factory, {}),
      makeCreatedUnit(4, UnitType.TransportShip, {}),
    );
    expect(played).toEqual(["build-factory", "transport-ship"]);
  });

  it("plays build-train-station when my structure gains a station", () => {
    const me = {
      ...quiet,
    };
    game.myPlayer = () => me;
    game.inSpawnPhase = () => false;
    let hasStation = false;
    const city = {
      id: () => 1,
      type: () => UnitType.City,
      isActive: () => true,
      reachedTarget: () => false,
      createdAt: () => 0,
      owner: () => me,
      hasTrainStation: () => hasStation,
    };
    tickWithUnits(city);
    expect(played).toEqual([]);
    hasStation = true;
    tickWithUnits(city);
    expect(played).toEqual(["build-train-station"]);
    tickWithUnits(city);
    expect(played).toEqual(["build-train-station"]);
  });

  it("plays one train-station cue when several structures gain stations at once", () => {
    const me = {
      ...quiet,
    };
    game.myPlayer = () => me;
    game.inSpawnPhase = () => false;
    let hasStation = false;
    const makeStructure = (id: number) => ({
      id: () => id,
      type: () => UnitType.City,
      isActive: () => true,
      reachedTarget: () => false,
      createdAt: () => 0,
      owner: () => me,
      hasTrainStation: () => hasStation,
    });
    const structures = [makeStructure(1), makeStructure(2), makeStructure(3)];
    tickWithUnits(...structures);
    hasStation = true;
    tickWithUnits(...structures);
    expect(played).toEqual(["build-train-station"]);
  });

  it("forgets structures that vanish without going inactive", () => {
    const me = {
      ...quiet,
    };
    game.myPlayer = () => me;
    game.inSpawnPhase = () => false;
    const city = {
      id: () => 1,
      type: () => UnitType.City,
      isActive: () => true,
      reachedTarget: () => false,
      createdAt: () => 0,
      owner: () => me,
      hasTrainStation: () => false,
    };
    tickWithUnits(city);
    const tracked = (controller as any).hadTrainStation as Map<number, boolean>;
    expect(tracked.size).toBe(1);

    // Out of view, and no inactive update ever arrives for it.
    for (let i = 0; i < 120; i++) tickWithUnits();

    expect(tracked.size).toBe(0);
  });

  it("does not replay the cue for a structure that comes back with a station", () => {
    // The reason handleTrainStation tests `prev === false` and not a falsy
    // value: a pruned structure reads as undefined when it returns, which has
    // to mean "first seen" and stay silent, not "was false" and fire.
    const me = {
      ...quiet,
    };
    game.myPlayer = () => me;
    game.inSpawnPhase = () => false;
    let hasStation = false;
    const city = {
      id: () => 1,
      type: () => UnitType.City,
      isActive: () => true,
      reachedTarget: () => false,
      createdAt: () => 0,
      owner: () => me,
      hasTrainStation: () => hasStation,
    };
    tickWithUnits(city);
    for (let i = 0; i < 120; i++) tickWithUnits();
    expect((controller as any).hadTrainStation.size).toBe(0);

    hasStation = true;
    tickWithUnits(city);

    expect(played).toEqual([]);
  });

  it("stays silent for a structure first seen with a station already", () => {
    const me = {
      ...quiet,
    };
    game.myPlayer = () => me;
    game.inSpawnPhase = () => false;
    const city = {
      id: () => 1,
      type: () => UnitType.City,
      isActive: () => true,
      reachedTarget: () => false,
      createdAt: () => 0,
      owner: () => me,
      hasTrainStation: () => true,
    };
    tickWithUnits(city);
    expect(played).toEqual([]);
  });

  describe("Lenno War cues", () => {
    const me: any = {
      id: () => "me",
      smallID: () => 1,
      research: () => ({ techs, tech }),
      incomingAttacks: () => attacks,
      strategicPoints: () => points,
      isAlive: () => true,
    };
    let points: number;
    const nation = { isPlayer: () => true, type: () => PlayerType.Nation };
    const bot = { isPlayer: () => true, type: () => PlayerType.Bot };
    let techs: number;
    let tech: number | null;
    let attacks: any[];
    let onScreen: boolean;

    const unit = (type: UnitType, over: Record<string, unknown> = {}) => ({
      id: () => 1,
      type: () => type,
      isActive: () => true,
      isLoaded: () => undefined,
      createdAt: () => tick,
      reachedTarget: () => false,
      hasTrainStation: () => false,
      tile: () => 0,
      owner: () => me,
      ...over,
    });
    const attack = (id: string, attackerID: number) => ({
      id,
      attackerID,
      targetID: 1,
      troops: 100,
      retreating: false,
    });

    beforeEach(() => {
      techs = 0;
      tech = null;
      attacks = [];
      points = 0;
      onScreen = true;
      game.myPlayer = () => me;
      game.inSpawnPhase = () => false;
      game.playerBySmallID = (id: number) => (id === 2 ? nation : bot);
      game.x = () => 0;
      game.y = () => 0;
      const view: any = { scale: 2, isOnScreen: () => onScreen };
      controller = new SoundEffectController(game, eventBus, view);
    });

    it.each([
      [UnitType.Tank, "build-tank"],
      [UnitType.Submarine, "build-submarine"],
      [UnitType.Bomber, "plane-launch"],
      [UnitType.ReconDrone, "drone-launch"],
      [UnitType.Airfield, "build-airfield"],
      [UnitType.City, "build-city"],
    ])("plays the build cue of your own %s only", (type, cue) => {
      tickWithUnits(unit(type));
      expect(played).toEqual([cue]);
      tickWithUnits(unit(type, { owner: () => ({}) }));
      expect(played).toEqual([cue]);
    });

    it("stays silent for a country's starting infrastructure", () => {
      tickWithUnits(
        ...Array.from({ length: 5 }, (_, i) =>
          unit(UnitType.City, { id: () => i }),
        ),
      );
      expect(played).toEqual([]);
      tickWithUnits(unit(UnitType.City));
      expect(played).toEqual(["build-city"]);
    });

    it("plays gunfire on screen, throttled, and none off screen", () => {
      onScreen = false;
      tickWithUnits(unit(UnitType.Shell));
      expect(played).toEqual([]);
      onScreen = true;
      tickWithUnits(unit(UnitType.Shell));
      tickWithUnits(unit(UnitType.Shell));
      expect(played).toEqual(["shell-shot"]);
    });

    it("plays the bomb when a bomber lets go of it", () => {
      const old = { createdAt: () => 0 };
      tickWithUnits(unit(UnitType.Bomber, { ...old, isLoaded: () => true }));
      expect(played).toEqual([]);
      tickWithUnits(unit(UnitType.Bomber, { ...old, isLoaded: () => false }));
      tickWithUnits(unit(UnitType.Bomber, { ...old, isLoaded: () => false }));
      expect(played).toEqual(["bomb-hit"]);
    });

    it("reports a lost unit, but not one of somebody else", () => {
      const dead = { createdAt: () => 0, isActive: () => false };
      tickWithUnits(unit(UnitType.Tank, { ...dead, owner: () => ({}) }));
      expect(played).toEqual([]);
      tickWithUnits(unit(UnitType.Tank, dead));
      expect(played).toEqual(["unit-lost"]);
    });

    it("announces new techs, not the ones a country starts with", () => {
      tickWithUnits();
      techs = 0b11;
      tickWithUnits();
      expect(played).toEqual([]);
      tech = 2;
      tickWithUnits();
      techs = 0b111;
      tech = null;
      tickWithUnits();
      tickWithUnits();
      expect(played).toEqual(["research-done"]);
    });

    it("plays strategic points won in play and lost, not the first ones", () => {
      points = 0b1;
      tickWithUnits();
      expect(played).toEqual([]);
      game.updatesSinceLastTick = () => ({
        [GameUpdateType.DisplayEvent]: [
          { messageType: MessageType.STRATEGIC_POINT, focusPlayerID: 1 },
        ],
      });
      points = 0b11;
      controller.tick();
      expect(played).toEqual(["point-won"]);
      game.updatesSinceLastTick = () => ({});
      points = 0b10;
      controller.tick();
      expect(played).toEqual(["point-won", "point-lost"]);
    });

    it("sounds the horn once for an offensive, never for bots", () => {
      attacks = [attack("a", 3)];
      tickWithUnits();
      expect(played).toEqual([]);
      attacks = [attack("a", 3), attack("b", 2)];
      tickWithUnits();
      attacks = [attack("b", 2), attack("c", 2)];
      tickWithUnits();
      expect(played).toEqual(["under-attack"]);
    });
  });
});
