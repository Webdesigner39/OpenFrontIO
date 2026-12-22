import {
  AirUnits,
  Cell,
  GroundUnits,
  MessageType,
  NavalUnits,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GameUpdateType } from "@openfront/engine-api/game/GameUpdates";
import { EventBus } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { PlaySoundEffectEvent, SoundEffect } from "../sound/Sounds";
import { TransformHandler } from "../TransformHandler";
import { SendSpawnIntentEvent } from "../Transport";
import { GameView, PlayerView, UnitView } from "../view";

// A MIRV rains hundreds of warheads over a few seconds; playing a boom per
// warhead churns the audio pipeline. Play at most one warhead boom per interval.
const MIRV_HIT_SOUND_INTERVAL_TICKS = 5;

// Several nukes can be announced inbound on the same tick (multiple silos,
// multiple attackers); don't stack the alarm and evict other cues.
const NUKE_WARNING_SOUND_INTERVAL_TICKS = 10;

// A new factory stations every owned City/Port/Factory within range on the
// same tick (FactoryExecution.createStation); play the cue once, not N times.
const TRAIN_STATION_SOUND_INTERVAL_TICKS = 10;

// hadTrainStation is keyed by unit id and normally cleared when the unit goes
// inactive, but one that leaves view without ever delivering that update would
// sit there for the rest of the session. Sweep it occasionally instead. 100
// ticks is ten seconds or so: far more often than the leak could matter, and
// rare enough that the scan costs nothing.
const TRAIN_STATION_SWEEP_INTERVAL_TICKS = 100;

// Structures a train station can be attached to (see TrainStationExecution).
const STATION_CAPABLE_TYPES = new Set<UnitType>([
  UnitType.City,
  UnitType.Factory,
  UnitType.Port,
]);

const NUKE_INBOUND_MESSAGES = new Set<MessageType>([
  MessageType.NUKE_INBOUND,
  MessageType.HYDROGEN_BOMB_INBOUND,
  MessageType.MIRV_INBOUND,
]);

// Gunfire is constant in a big war; keep it a texture, not a machine gun.
const SHELL_SOUND_INTERVAL_TICKS = 4;
const BOMB_SOUND_INTERVAL_TICKS = 3;
const UNIT_LOST_SOUND_INTERVAL_TICKS = 15;
// One horn per offensive, not one per front.
const UNDER_ATTACK_SOUND_INTERVAL_TICKS = 300;

// More of the player's own units than this appearing on one tick is a
// country's starting infrastructure, not something they ordered.
const MAX_BUILD_CUES_PER_TICK = 4;

// Below this zoom (pixels per tile) single shots are too small to be heard.
const WORLD_SOUND_MIN_SCALE = 1;

const SHIPS: readonly UnitType[] = [UnitType.Warship, ...NavalUnits.types];
const COMBAT_UNITS: ReadonlySet<UnitType> = new Set<UnitType>([
  ...SHIPS,
  ...GroundUnits.types,
  ...AirUnits.types,
]);

/** Cue for a unit the player built, by type. */
const OWN_BUILD_CUE: Partial<Record<UnitType, SoundEffect>> = {
  [UnitType.Warship]: "build-warship",
  [UnitType.Destroyer]: "build-warship",
  [UnitType.Submarine]: "build-submarine",
  [UnitType.Tank]: "build-tank",
  [UnitType.Infantry]: "build-infantry",
  [UnitType.Artillery]: "build-artillery",
  [UnitType.ReconDrone]: "drone-launch",
  [UnitType.CombatDrone]: "drone-launch",
  [UnitType.Fighter]: "plane-launch",
  [UnitType.Bomber]: "plane-launch",
  [UnitType.City]: "build-city",
  [UnitType.University]: "build-university",
  [UnitType.Airfield]: "build-airfield",
  [UnitType.Port]: "build-port",
  [UnitType.DefensePost]: "build-defense-post",
  [UnitType.SAMLauncher]: "sam-built",
  [UnitType.MissileSilo]: "silo-built",
  [UnitType.Factory]: "build-factory",
  [UnitType.TransportShip]: "transport-ship",
};

export class SoundEffectController implements Controller {
  /** Tick each throttled cue last played on. */
  private lastPlayed = new Map<SoundEffect, number>();
  /** Bombers seen carrying their bomb; it falls when `loaded` goes false. */
  private armedBombers = new Set<number>();
  private knownAttacks = new Set<string>();
  private knownTechs = 0;
  private wasResearching = false;
  private knownPoints = 0;
  /** Build cues of the current tick, played together at its end. */
  private buildCues: SoundEffect[] = [];
  private lastMirvHitSoundTick = -Infinity;
  private lastNukeWarningSoundTick = -Infinity;
  private lastTrainStationSoundTick = -Infinity;
  // A train station is a flag on an existing structure, not a unit — play the
  // build sound on the false→true edge only, so structures that already have
  // one when first seen (e.g. joining mid-game) stay silent.
  private hadTrainStation = new Map<number, boolean>();
  private lastTrainStationSweepTick = -Infinity;

  constructor(
    private readonly game: GameView,
    private readonly eventBus: EventBus,
    private readonly transformHandler?: TransformHandler,
  ) {}

  init(): void {
    // On the intent, not the sim confirmation: the cue answers the player's
    // click, and re-placing the spawn should sound every time.
    this.eventBus.on(SendSpawnIntentEvent, this.onSpawnIntent);
  }

  private onSpawnIntent = (): void => {
    // Spectators can click unowned land too, but their intent is dropped
    // server-side — no false confirmation cue.
    if (this.game.myPlayer() === null) return;
    this.emit("spawn");
  };

  tick(): void {
    const updates = this.game.updatesSinceLastTick();
    if (!updates) return;

    this.pruneTrainStations();

    for (const u of updates[GameUpdateType.Unit] ?? []) {
      const unit = this.game.unit(u.id);
      if (unit === undefined) continue;
      this.handleUnit(unit);
    }
    if (this.buildCues.length <= MAX_BUILD_CUES_PER_TICK) {
      this.buildCues.forEach((cue) => this.emit(cue));
    }
    this.buildCues = [];

    if ((updates[GameUpdateType.SpawnPhaseEnd] ?? []).length > 0) {
      this.emit("game-start");
    }

    const myPlayer = this.game.myPlayer();
    if (myPlayer === null) return;
    this.handleResearch(myPlayer);
    this.handleStrategicPoints(myPlayer);
    this.handleIncomingAttacks(myPlayer);
    for (const c of updates[GameUpdateType.ConquestEvent] ?? []) {
      if (c.conquerorId === myPlayer.id()) {
        // Battle cue for conquering a real player; the ka-ching payout
        // stays for bots and nations.
        const conquered = this.game.player(c.conqueredId);
        this.emit(
          conquered.type() === PlayerType.Human ? "conquered" : "ka-ching",
        );
      }
    }

    for (const u of updates[GameUpdateType.UnitIncoming] ?? []) {
      if (u.playerID !== myPlayer.smallID()) continue;
      if (!NUKE_INBOUND_MESSAGES.has(u.messageType)) continue;
      const tick = this.game.ticks();
      if (
        tick - this.lastNukeWarningSoundTick <
        NUKE_WARNING_SOUND_INTERVAL_TICKS
      ) {
        continue;
      }
      this.lastNukeWarningSoundTick = tick;
      this.emit("nuke-warning");
    }
  }

  private handleUnit(unit: UnitView): void {
    if (unit.isActive() && unit.createdAt() === this.game.ticks()) {
      this.onCreated(unit);
    }
    if (STATION_CAPABLE_TYPES.has(unit.type())) {
      this.handleTrainStation(unit);
    }
    switch (unit.type()) {
      case UnitType.AtomBomb:
        this.onNukeDetonation(unit, "atom-hit");
        break;
      case UnitType.MIRVWarhead:
        this.onMirvWarheadDetonation(unit);
        break;
      case UnitType.HydrogenBomb:
        this.onNukeDetonation(unit, "hydrogen-hit");
        break;
      case UnitType.Bomber:
        this.handleBomber(unit);
        break;
    }
    if (
      !unit.isActive() &&
      COMBAT_UNITS.has(unit.type()) &&
      unit.owner() === this.game.myPlayer()
    ) {
      this.emitThrottled("unit-lost", UNIT_LOST_SOUND_INTERVAL_TICKS);
    }
  }

  private handleBomber(unit: UnitView): void {
    if (!unit.isActive()) {
      this.armedBombers.delete(unit.id());
    } else if (unit.isLoaded() === true) {
      this.armedBombers.add(unit.id());
    } else if (this.armedBombers.delete(unit.id()) && this.isVisible(unit)) {
      this.emitThrottled("bomb-hit", BOMB_SOUND_INTERVAL_TICKS);
    }
  }

  /** Techs a country starts with come without having been researched. */
  private handleResearch(myPlayer: PlayerView): void {
    const { techs, tech } = myPlayer.research();
    if (this.wasResearching && techs !== this.knownTechs) {
      this.emit("research-done");
    }
    this.knownTechs = techs;
    this.wasResearching = tech !== null;
  }

  private handleStrategicPoints(myPlayer: PlayerView): void {
    // The news, as the points held from the start are none.
    const news =
      this.game.updatesSinceLastTick()?.[GameUpdateType.DisplayEvent];
    const won = (news ?? []).some(
      (e) =>
        e.messageType === MessageType.STRATEGIC_POINT &&
        e.focusPlayerID === myPlayer.smallID(),
    );
    const held = myPlayer.strategicPoints();
    const lost = (this.knownPoints & ~held) !== 0;
    this.knownPoints = held;
    if (won) this.emit("point-won");
    else if (lost && myPlayer.isAlive()) this.emit("point-lost");
  }

  /** A horn when a player or nation (not a bot) opens a new attack on us. */
  private handleIncomingAttacks(myPlayer: PlayerView): void {
    const attacks = myPlayer.incomingAttacks();
    for (const attack of attacks) {
      if (this.knownAttacks.has(attack.id) || attack.retreating) continue;
      const attacker = this.game.playerBySmallID(attack.attackerID);
      if (!attacker.isPlayer() || attacker.type() === PlayerType.Bot) continue;
      this.emitThrottled("under-attack", UNDER_ATTACK_SOUND_INTERVAL_TICKS);
    }
    this.knownAttacks = new Set(attacks.map((a) => a.id));
  }

  /** On screen and close enough to be heard. */
  private isVisible(unit: UnitView): boolean {
    const view = this.transformHandler;
    if (view === undefined || view.scale < WORLD_SOUND_MIN_SCALE) return false;
    const tile = unit.tile();
    return view.isOnScreen(new Cell(this.game.x(tile), this.game.y(tile)));
  }

  private emitThrottled(sound: SoundEffect, interval: number): void {
    const tick = this.game.ticks();
    if (tick - (this.lastPlayed.get(sound) ?? -Infinity) < interval) return;
    this.lastPlayed.set(sound, tick);
    this.emit(sound);
  }

  private onMirvWarheadDetonation(unit: UnitView): void {
    if (unit.isActive()) return;
    if (!unit.reachedTarget()) return;
    const tick = this.game.ticks();
    if (tick - this.lastMirvHitSoundTick < MIRV_HIT_SOUND_INTERVAL_TICKS) {
      return;
    }
    this.lastMirvHitSoundTick = tick;
    this.emit("atom-hit");
  }

  private onCreated(unit: UnitView): void {
    const myPlayer = this.game.myPlayer();
    switch (unit.type()) {
      case UnitType.AtomBomb:
        this.emit("atom-launch");
        break;
      case UnitType.HydrogenBomb:
        this.emit("hydrogen-launch");
        break;
      case UnitType.MIRV:
        this.emit("mirv-launch");
        break;
      case UnitType.Shell:
        if (this.isVisible(unit)) {
          this.emitThrottled("shell-shot", SHELL_SOUND_INTERVAL_TICKS);
        }
        break;
      default: {
        const cue = OWN_BUILD_CUE[unit.type()];
        if (cue !== undefined && unit.owner() === myPlayer) {
          this.buildCues.push(cue);
        }
      }
    }
  }

  /**
   * Drops entries for structures that are gone.
   *
   * No cue can be lost to this. GameView only removes a unit once it is
   * inactive (it queues the id on the tick isActive() goes false), so both
   * arms of the test below mean destroyed, and a destroyed structure never
   * comes back to gain a station. The sweep is the same condition
   * handleTrainStation already applies, catching the units whose final update
   * never reached it.
   *
   * Nor can one be replayed, which is what the `prev === false` check in
   * handleTrainStation is for rather than a plain falsy test: a structure
   * whose entry has gone reads as undefined, not false, so it is treated like
   * one first seen with a station already and stays silent.
   */
  private pruneTrainStations(): void {
    const tick = this.game.ticks();
    if (
      tick - this.lastTrainStationSweepTick <
      TRAIN_STATION_SWEEP_INTERVAL_TICKS
    ) {
      return;
    }
    this.lastTrainStationSweepTick = tick;
    for (const id of this.hadTrainStation.keys()) {
      const unit = this.game.unit(id);
      if (unit === undefined || !unit.isActive()) {
        this.hadTrainStation.delete(id);
      }
    }
  }

  private handleTrainStation(unit: UnitView): void {
    if (!unit.isActive()) {
      this.hadTrainStation.delete(unit.id());
      return;
    }
    const hasStation = unit.hasTrainStation();
    const prev = this.hadTrainStation.get(unit.id());
    if (prev === false && hasStation && unit.owner() === this.game.myPlayer()) {
      const tick = this.game.ticks();
      if (
        tick - this.lastTrainStationSoundTick >=
        TRAIN_STATION_SOUND_INTERVAL_TICKS
      ) {
        this.lastTrainStationSoundTick = tick;
        this.emit("build-train-station");
      }
    }
    this.hadTrainStation.set(unit.id(), hasStation);
  }

  private onNukeDetonation(unit: UnitView, sound: SoundEffect): void {
    if (unit.isActive()) return;
    if (!unit.reachedTarget()) return;
    this.emit(sound);
  }

  private emit(sound: SoundEffect): void {
    this.eventBus.emit(new PlaySoundEffectEvent(sound));
  }
}
