import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import { EventBus } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { MusicMood, SetMusicMoodEvent } from "../sound/Sounds";
import { GameView, PlayerView } from "../view";

// Fighting has to last this long before the drums come in, so a border
// scuffle does not change the music...
const WAR_AFTER_TICKS = 30;
// ...and be over for this long before they leave, so a pause between two
// attacks does not either. Ten ticks are a second.
const CALM_AFTER_TICKS = 400;

/**
 * Picks the soundtrack's mood: war while the player and another player or
 * nation attack each other. Bots and empty land do not count, or the opening
 * land grab would already be a war.
 */
export class MusicMoodController implements Controller {
  private mood: MusicMood = "calm";
  /** First tick of the state that contradicts the current mood. */
  private changingSince: number | null = null;

  constructor(
    private readonly game: GameView,
    private readonly eventBus: EventBus,
  ) {}

  tick(): void {
    const me = this.game.myPlayer();
    const wanted: MusicMood =
      me !== null && me.isAlive() && this.isFighting(me) ? "war" : "calm";
    if (wanted === this.mood) {
      this.changingSince = null;
      return;
    }
    const tick = this.game.ticks();
    this.changingSince ??= tick;
    const wait = wanted === "war" ? WAR_AFTER_TICKS : CALM_AFTER_TICKS;
    if (tick - this.changingSince < wait) return;
    this.mood = wanted;
    this.changingSince = null;
    this.eventBus.emit(new SetMusicMoodEvent(wanted));
  }

  private isFighting(me: PlayerView): boolean {
    return (
      me.incomingAttacks().some((a) => this.isRival(a.attackerID)) ||
      me.outgoingAttacks().some((a) => this.isRival(a.targetID))
    );
  }

  private isRival(smallID: number): boolean {
    if (smallID === 0) return false;
    const player = this.game.playerBySmallID(smallID);
    return player.isPlayer() && player.type() !== PlayerType.Bot;
  }
}
