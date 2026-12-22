import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  hasTech,
  RESEARCH_BRANCHES,
  RESEARCH_RATE,
  ResearchBranch,
  Tech,
  techCount,
  TECHS,
} from "@openfront/engine-lib/configuration/Research";
import { renderNumber } from "@openfront/engine-lib/Format";
import { EventBus } from "@openfront/shared/EventBus";
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { Controller } from "../../Controller";
import { CloseViewEvent, ToggleResearchEvent } from "../../InputHandler";
import { SendResearchIntentEvent } from "../../Transport";
import { translateText } from "../../Utils";
import { GameView, PlayerView } from "../../view";
import { HUD_BUTTON_MAIN, hudModalHeader } from "../HudModal";

type TechState = "done" | "running" | "planned" | "next" | "locked";

const BRANCH_COLOR: Record<ResearchBranch, string> = {
  land: "text-red-300",
  air: "text-sky-300",
  navy: "text-blue-300",
  economy: "text-amber-300",
  science: "text-emerald-300",
};

const NODE: Record<TechState, string> = {
  done: "border-emerald-400/60 bg-emerald-500/25 text-white",
  running: "border-amber-300 bg-amber-500/20 text-white",
  planned: "border-amber-300/50 border-dashed bg-white/5 text-white",
  next: "border-white/40 bg-white/10 text-white hover:bg-white/15",
  locked: "border-white/10 bg-white/5 text-white/50 hover:bg-white/10",
};

function clock(ticks: number): string {
  const seconds = Math.max(0, Math.ceil(ticks / 10));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Lenno War research tree: five branches of six techs. Picking one makes it
 * the goal; the engine then works through the branch up to it
 * (ResearchExecution). With spies, other players' trees can be looked at.
 */
@customElement("research-panel")
export class ResearchPanel extends LitElement implements Controller {
  public game: GameView;
  public eventBus: EventBus;

  @state() private open = false;
  @state() private selected = 0;
  /** smallID of the player whose tree is shown, null for the own one. */
  @state() private spyingOn: number | null = null;

  createRenderRoot() {
    return this;
  }

  init() {
    this.open = false;
    this.selected = 0;
    this.spyingOn = null;
    const toggle = () => {
      this.open = !this.open && this.me() !== null;
    };
    const close = () => (this.open = false);
    this.eventBus.on(ToggleResearchEvent, toggle);
    this.eventBus.on(CloseViewEvent, close);
    return () => {
      this.eventBus.off(ToggleResearchEvent, toggle);
      this.eventBus.off(CloseViewEvent, close);
      this.open = false;
    };
  }

  getTickIntervalMs() {
    return 250;
  }

  tick() {
    if (!this.open) return;
    if (this.me() === null) this.open = false;
    else this.requestUpdate();
  }

  /** The local player while they can research. */
  private me(): PlayerView | null {
    const me = this.game.myPlayer();
    if (!this.game.config().researchMode() || !me?.isAlive()) return null;
    return me;
  }

  private rivals(me: PlayerView): PlayerView[] {
    if (!this.game.config().techs(me).abilities.has("espionage")) return [];
    return this.game
      .players()
      .filter((p) => p !== me && p.isAlive() && p.type() !== PlayerType.Bot)
      .sort((a, b) => b.numTilesOwned() - a.numTilesOwned());
  }

  private stateOf(player: PlayerView, tech: Tech): TechState {
    const { techs, tech: running, goal } = player.research();
    if (hasTech(techs, tech.index)) return "done";
    if (running === tech.index) return "running";
    if (
      goal !== null &&
      TECHS[goal].branch === tech.branch &&
      tech.index <= goal
    ) {
      return "planned";
    }
    return tech.tier === 1 || hasTech(techs, tech.index - 1)
      ? "next"
      : "locked";
  }

  private price(me: PlayerView, tech: Tech): number {
    const config = this.game.config();
    const known =
      config.techs(me).abilities.has("espionage") &&
      this.game
        .players()
        .some(
          (p) =>
            p !== me &&
            p.isAlive() &&
            !me.isFriendly(p) &&
            hasTech(p.techs(), tech.index),
        );
    return config.techPrice(me, tech, known);
  }

  render() {
    const me = this.open ? this.me() : null;
    if (me === null) return nothing;
    const rivals = this.rivals(me);
    const shown = rivals.find((p) => p.smallID() === this.spyingOn) ?? me;
    return html`
      <section
        role="dialog"
        aria-labelledby="research-title"
        class="fixed left-1/2 top-1/2 z-[1100] flex max-h-[calc(100dvh-1rem)]
               w-[62rem] max-w-[calc(100vw-1rem)] -translate-x-1/2
               -translate-y-1/2 flex-col overflow-hidden rounded-xl border
               border-white/10 bg-gray-900/95 text-white shadow-2xl
               backdrop-blur-sm"
        @contextmenu=${(e: MouseEvent) => e.preventDefault()}
        @wheel=${(e: WheelEvent) => e.stopPropagation()}
      >
        ${hudModalHeader({
          title: translateText("research.title"),
          titleId: "research-title",
          onClose: () => (this.open = false),
        })}
        ${this.renderStatus(me)}
        ${rivals.length > 0 ? this.renderSpies(rivals, shown) : nothing}
        <div class="min-h-0 flex-1 overflow-auto p-3">
          <div class="flex min-w-[52rem] flex-col gap-2">
            ${RESEARCH_BRANCHES.map((b) => this.renderBranch(b, shown))}
          </div>
        </div>
        ${this.renderDetails(me, shown)}
      </section>
    `;
  }

  private renderStatus(me: PlayerView) {
    const { points, tech, doneTick, techs, goal } = me.research();
    const config = this.game.config();
    const running = tech === null ? null : TECHS[tech];
    const left = doneTick - this.game.ticks();
    const done =
      running === null
        ? 0
        : 1 - Math.max(0, left) / Math.max(1, config.techTicks(me, running));
    return html`
      <div
        class="flex flex-wrap items-center gap-x-6 gap-y-1 border-b
               border-white/10 px-4 py-2 text-sm"
      >
        <span>
          <b class="text-lg tabular-nums">${renderNumber(points)}</b>
          ${translateText("research.points")}
          <span class="text-emerald-300"
            >${translateText("research.per_minute", {
              points: config.researchPerMinute(me),
            })}</span
          >
        </span>
        <span class="text-white/70"
          >${translateText("research.known", {
            count: techCount(techs),
            total: TECHS.length,
          })}</span
        >
        ${
          running === null
            ? html`<span class="ms-auto text-amber-300" data-research-idle
                >${translateText(
                  goal === null ? "research.idle" : "research.saving",
                )}</span
              >`
            : html`<span class="ms-auto flex items-center gap-2">
                ${translateText(`research.tech.${running.id}.name`)}
                <span class="h-2 w-28 overflow-hidden rounded-full bg-white/15">
                  <span
                    class="block h-full bg-amber-300"
                    style="width:${Math.round(done * 100)}%"
                  ></span>
                </span>
                <span class="tabular-nums">${clock(left)}</span>
              </span>`
        }
      </div>
    `;
  }

  private renderSpies(rivals: PlayerView[], shown: PlayerView) {
    return html`
      <label
        class="flex items-center gap-2 border-b border-white/10 px-4 py-2
               text-sm"
      >
        ${translateText("research.spy_on")}
        <select
          class="min-w-0 rounded-md border border-white/15 bg-gray-800 px-2
                 py-1 text-white"
          data-research-spy
          @change=${(e: Event) => {
            const id = Number((e.target as HTMLSelectElement).value);
            this.spyingOn = id === 0 ? null : id;
          }}
        >
          <option value="0">${translateText("research.own_tree")}</option>
          ${rivals.map(
            (p) =>
              html`<option value=${p.smallID()} ?selected=${p === shown}>
                ${p.displayName()} (${techCount(p.techs())})
              </option>`,
          )}
        </select>
      </label>
    `;
  }

  private renderBranch(branch: ResearchBranch, player: PlayerView) {
    return html`
      <div class="grid grid-cols-[6.5rem_repeat(6,1fr)] items-stretch gap-x-3">
        <h3
          class="m-0 self-center text-xs font-bold uppercase tracking-wide
                 ${BRANCH_COLOR[branch]}"
        >
          ${translateText(`research.branch.${branch}`)}
        </h3>
        ${TECHS.filter((t) => t.branch === branch).map((t) =>
          this.renderTech(t, this.stateOf(player, t)),
        )}
      </div>
    `;
  }

  private renderTech(tech: Tech, state: TechState) {
    const selected = this.selected === tech.index;
    const icon =
      state === "done"
        ? "check"
        : state === "running" || state === "planned"
          ? "flask"
          : state === "locked"
            ? "lock"
            : null;
    return html`
      <button
        type="button"
        data-tech=${tech.id}
        data-tech-state=${state}
        aria-pressed=${selected}
        aria-label="${translateText(
          `research.tech.${tech.id}.name`,
        )}, ${translateText(`research.state.${state}`)}"
        class="relative flex min-h-16 flex-col items-center justify-center
               gap-1 rounded-lg border-2 px-1.5 py-1 text-center text-xs
               font-semibold leading-tight transition-colors
               ${
          tech.tier > 1
            ? "before:absolute before:-left-[0.85rem] before:top-1/2 before:h-0.5 before:w-3 before:bg-white/25"
            : ""
        }
               ${tech.tier === 6 ? "shadow-[0_0_12px_rgba(251,191,36,0.25)]" : ""}
               ${NODE[state]}
               ${selected ? "outline-2 outline-offset-1 outline-white" : ""}"
        @click=${() => (this.selected = tech.index)}
      >
        ${
          icon === null
            ? nothing
            : html`<of-icon name=${icon} size="12"></of-icon>`
        }
        <span class="hyphens-auto break-words max-w-full"
          >${translateText(`research.tech.${tech.id}.name`)}</span
        >
      </button>
    `;
  }

  private renderDetails(me: PlayerView, shown: PlayerView) {
    const tech = TECHS[this.selected];
    const state = this.stateOf(me, tech);
    const own = shown === me;
    const open = state === "next" || state === "locked" || state === "planned";
    const planned = me.research().goal === tech.index;
    return html`
      <div
        class="flex flex-wrap items-center gap-3 border-t border-white/10 px-4
               py-3"
      >
        <div class="min-w-0 flex-1 basis-72">
          <div class="font-bold">
            ${translateText(`research.tech.${tech.id}.name`)}
            <span class="text-xs font-normal text-white/60"
              >${translateText("research.tier", { tier: tech.tier })}</span
            >
          </div>
          <div class="text-sm text-white/80">
            ${translateText(`research.tech.${tech.id}.desc`)}
          </div>
          ${
            open
              ? html`<div class="mt-1 text-xs text-white/60">
                  ${translateText("research.price", {
                    points: renderNumber(this.price(me, tech)),
                    time: clock(this.game.config().techTicks(me, tech)),
                  })}
                </div>`
              : nothing
          }
        </div>
        ${
          !own
            ? nothing
            : open && !planned
              ? html`<button
                  type="button"
                  data-research-start
                  class=${HUD_BUTTON_MAIN}
                  @click=${() =>
                    this.eventBus.emit(new SendResearchIntentEvent(tech.index))}
                >
                  ${translateText(
                    state === "locked" ? "research.go_for" : "research.start",
                  )}
                </button>`
              : html`<span class="text-sm font-semibold text-emerald-300"
                  >${translateText(`research.state.${state}`)}</span
                >`
        }
        <p class="m-0 basis-full text-xs text-white/50">
          ${translateText("research.hint", {
            cities: RESEARCH_RATE.maxCityLevels,
            universities: RESEARCH_RATE.maxUniversityLevels,
          })}
        </p>
      </div>
    `;
  }
}
