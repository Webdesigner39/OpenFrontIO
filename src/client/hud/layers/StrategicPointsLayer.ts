import { Cell } from "@openfront/engine-api/game/GameTypes";
import {
  holdsPoint,
  POINT_RULES,
  StrategicPointId,
} from "@openfront/engine-lib/configuration/StrategicPoints";
import { PlacedPoint } from "@openfront/engine-lib/game/PlacedPoints";
import { LitElement, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import "../../components/OfIcon";
import type { OfIconName } from "../../components/OfIcon";
import { Controller } from "../../Controller";
import { TransformHandler } from "../../TransformHandler";
import { translateText } from "../../Utils";
import { GameView, PlayerView } from "../../view";

const ICONS: Record<StrategicPointId, OfIconName> = {
  suez: "strait",
  panama: "strait",
  gibraltar: "strait",
  bosporus: "strait",
  ukraine: "wheat",
  ruhr: "factory",
  alps: "mountain",
  siliconValley: "flask",
};

// The icons shrink on a zoomed-out map, where they'd hide whole countries.
const FULL_SIZE_SCALE = 2;
const MIN_SIZE = 0.65;

/** Who holds a point, as far as this client knows. */
export function pointHolderView(
  game: GameView,
  index: number,
): PlayerView | null {
  return (
    game
      .players()
      .find((p) => p.isAlive() && holdsPoint(p.strategicPoints(), index)) ??
    null
  );
}

/** The numbers in a point's description, from the rules themselves. */
export function pointTextParams(point: PlacedPoint): Record<string, number> {
  const { toll, growth, research, cost, defense } = point.bonus;
  const percent = (factor: number) => Math.round(Math.abs(factor - 1) * 100);
  return {
    toll: Math.round((toll ?? 0) * 100),
    growth: percent(growth ?? 1),
    research: percent(research ?? 1),
    cost: percent(Object.values(cost ?? {})[0] ?? 1),
    slow: percent(defense?.slow ?? 1),
    losses: percent(defense?.losses ?? 1),
  };
}

/**
 * Lenno War strategic points (engine-lib StrategicPoints.ts): an icon on the
 * map per point with its holder's color as the ring; a click says what the
 * point does and who holds it.
 */
@customElement("strategic-points")
export class StrategicPointsLayer extends LitElement implements Controller {
  public game: GameView;
  public transformHandler: TransformHandler;

  @state() private visible = false;
  @state() private open: number | null = null;

  private frame: number | null = null;

  createRenderRoot() {
    return this;
  }

  init() {
    this.open = null;
    this.visible = false;
    if (this.frame === null && this.points().length > 0) this.follow();
    const close = (e: PointerEvent) => {
      if (!this.contains(e.target as Node)) this.open = null;
    };
    window.addEventListener("pointerdown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      this.visible = false;
    };
  }

  tick() {
    this.visible = this.points().length > 0;
    // Any tick can bring a new holder.
    if (this.visible) this.requestUpdate();
  }

  private points(): readonly PlacedPoint[] {
    return this.game.config().strategicPoints();
  }

  /** Keeps the icons on their places as the camera moves. */
  private follow = () => {
    this.frame = requestAnimationFrame(this.follow);
    const size = Math.min(
      1,
      Math.max(MIN_SIZE, this.transformHandler.scale / FULL_SIZE_SCALE),
    );
    for (const point of this.points()) {
      const marker = this.querySelector<HTMLElement>(
        `[data-point="${point.id}"]`,
      );
      if (marker === null) continue;
      const { x, y } = this.transformHandler.worldToScreenCoordinates(
        new Cell(point.x + 0.5, point.y + 0.5),
      );
      marker.style.transform = `translate(${x}px, ${y}px)`;
      marker.style.setProperty("--point-size", `${size}`);
    }
  };

  /** Zooming with the pointer on an icon zooms the map. */
  private passWheel = (e: WheelEvent) => {
    e.preventDefault();
    const below = document
      .elementsFromPoint(e.clientX, e.clientY)
      .find((el) => !this.contains(el));
    below?.dispatchEvent(new WheelEvent("wheel", e));
  };

  render() {
    if (!this.visible) return nothing;
    return html`
      <div class="pointer-events-none fixed inset-0 z-[1] overflow-hidden">
        ${this.points().map((point) => this.renderPoint(point))}
      </div>
    `;
  }

  private renderPoint(point: PlacedPoint) {
    const holder = pointHolderView(this.game, point.index);
    const mine = holder !== null && holder === this.game.myPlayer();
    const open = this.open === point.index;
    const name = translateText(`strategic_point.${point.id}.name`);
    const ring = holder?.territoryColor().toHex() ?? "#9ca3af";
    return html`
      <div
        data-point=${point.id}
        class="absolute left-0 top-0 h-0 w-0 ${open ? "z-10" : ""}"
      >
        <button
          type="button"
          aria-label=${name}
          title=${name}
          aria-expanded=${open}
          class="pointer-events-auto absolute flex h-9 w-9 items-center
                 justify-center rounded-md border-4 bg-amber-400
                 shadow-[0_0_0_2px_#111827,0_2px_10px_4px_rgb(0_0_0/0.45)]
                 hover:brightness-110"
          style="border-color:${ring};
                 transform:translate(-50%,-50%) scale(var(--point-size,1)) rotate(45deg)"
          @click=${() => (this.open = open ? null : point.index)}
          @wheel=${this.passWheel}
        >
          <of-icon
            name=${ICONS[point.id]}
            class="h-5 w-5 -rotate-45 text-gray-900"
          ></of-icon>
        </button>
        ${open ? this.renderCard(point, name, holder, mine) : nothing}
      </div>
    `;
  }

  private renderCard(
    point: PlacedPoint,
    name: string,
    holder: PlayerView | null,
    mine: boolean,
  ) {
    return html`
      <div
        role="status"
        class="pointer-events-auto absolute left-0 top-8 w-60 -translate-x-1/2
               space-y-1 rounded-lg border border-white/10 bg-gray-900/95 p-3
               text-xs leading-snug text-white shadow-lg"
        @wheel=${this.passWheel}
      >
        <p class="text-sm font-bold">${name}</p>
        <p class=${mine ? "text-green-400" : "text-white/70"}>
          ${
            holder === null
              ? translateText("strategic_point.nobody", {
                  percent: Math.round(POINT_RULES.empireShare * 100),
                })
              : mine
                ? translateText("strategic_point.yours")
                : translateText("strategic_point.held_by", {
                    name: holder.displayName(),
                  })
          }
        </p>
        <p>
          ${translateText(
            `strategic_point.${point.id}.effect`,
            pointTextParams(point),
          )}
        </p>
        ${
          point.bonus.toll !== undefined
            ? html`<p class="text-white/70">
                ${translateText("strategic_point.strait_rules")}
              </p>`
            : nothing
        }
      </div>
    `;
  }
}
