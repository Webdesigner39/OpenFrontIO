import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  COUNTRIES,
  CountryId,
} from "@openfront/engine-lib/configuration/Countries";
import { assetUrl } from "@openfront/shared/AssetUrls";
import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { LitElement, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { Controller } from "../../Controller";
import { GoToPositionEvent } from "../../TransformHandler";
import { SendSpawnIntentEvent } from "../../Transport";
import { translateText } from "../../Utils";
import { GameView, PlayerView } from "../../view";

/** A country was clicked on the map while countries are being picked. */
export class SelectCountryEvent implements GameEvent {
  constructor(public readonly country: CountryId) {}
}

/**
 * Lenno War nations mode: the countries to pick from during the spawn phase,
 * with what each is good and bad at. Looking at one moves the camera there;
 * only the button takes it, as that starts a singleplayer game at once.
 */
@customElement("country-picker")
export class CountryPicker extends LitElement implements Controller {
  public game: GameView;
  public eventBus: EventBus;

  @state() private visible = false;
  @state() private selected: CountryId | null = null;

  createRenderRoot() {
    return this;
  }

  init() {
    this.selected = null;
    this.visible = false;
    const onSelect = (e: SelectCountryEvent) => (this.selected = e.country);
    this.eventBus.on(SelectCountryEvent, onSelect);
    return () => {
      this.eventBus.off(SelectCountryEvent, onSelect);
      this.visible = false;
    };
  }

  tick() {
    const config = this.game.config();
    this.visible =
      config.countryMode() &&
      this.game.inSpawnPhase() &&
      !config.isRandomSpawn() &&
      !config.isReplay() &&
      !config.isIntentionalSpectator();
    // Who leads which country can change on any tick.
    if (this.visible) this.requestUpdate();
  }

  private look(country: CountryId, leader: PlayerView | undefined) {
    this.selected = country;
    const tile = leader?.spawnTile();
    if (tile === undefined) return;
    this.eventBus.emit(
      new GoToPositionEvent(this.game.x(tile), this.game.y(tile)),
    );
  }

  private take(leader: PlayerView | undefined) {
    const tile = leader?.spawnTile();
    if (tile !== undefined) this.eventBus.emit(new SendSpawnIntentEvent(tile));
  }

  render() {
    const borders = this.visible ? this.game.config().countryBorders() : null;
    if (borders === null) return nothing;
    const leaders = new Map(
      this.game.players().map((p) => [p.country(), p] as const),
    );
    return html`
      <section
        class="fixed left-2 top-14 z-[1001] flex w-72 max-w-[calc(100vw-1rem)]
               max-h-[45vh] lg:max-h-[80vh] flex-col rounded-lg border
               border-white/10 bg-gray-900/90 text-white shadow-lg
               backdrop-blur-sm"
        aria-label=${translateText("country_mode.pick")}
        @contextmenu=${(e: MouseEvent) => e.preventDefault()}
      >
        <h2
          class="border-b border-white/10 px-3 py-2 text-sm font-bold uppercase
                 tracking-wider"
        >
          ${translateText("country_mode.pick")}
        </h2>
        <ul class="overflow-y-auto p-1">
          ${borders.countries.map((id) => this.renderCountry(id, leaders.get(id)))}
        </ul>
      </section>
    `;
  }

  private renderCountry(id: CountryId, leader: PlayerView | undefined) {
    const human = leader?.type() === PlayerType.Human ? leader : null;
    const mine = human !== null && human === this.game.myPlayer();
    const open = this.selected === id;
    return html`
      <li>
        <button
          type="button"
          data-country=${id}
          aria-expanded=${open}
          class="flex w-full items-center gap-2 rounded-md px-2 py-1.5
                 text-left hover:bg-white/10 ${open ? "bg-white/10" : ""}"
          @click=${() => this.look(id, leader)}
        >
          <img
            src=${assetUrl(`flags/${COUNTRIES[id].flag}.svg`)}
            alt=""
            class="h-5 w-7 shrink-0 object-contain"
          />
          <span class="flex-1 truncate text-sm font-semibold">
            ${translateText(`country.${id}.name`)}
          </span>
          ${
            human === null
              ? nothing
              : html`<span
                  class="max-w-28 truncate text-xs ${
                    mine ? "text-green-400" : "text-white/60"
                  }"
                  >${
                    mine
                      ? translateText("country_mode.yours")
                      : human.displayName()
                  }</span
                >`
          }
        </button>
        ${
          open
            ? html`<div class="space-y-1.5 px-2 pb-2 pt-1 text-xs leading-snug">
                <p class="text-green-300">
                  + ${translateText(`country.${id}.strength`)}
                </p>
                <p class="text-orange-300">
                  − ${translateText(`country.${id}.weakness`)}
                </p>
                ${
                  this.game.config().researchMode()
                    ? html`<p class="text-sky-300">
                        ${translateText("country_mode.start_techs", {
                          techs: COUNTRIES[id].techs
                            .map((t) =>
                              translateText(`research.tech.${t}.name`),
                            )
                            .join(", "),
                        })}
                      </p>`
                    : nothing
                }
                <button
                  type="button"
                  data-take-country
                  ?disabled=${human !== null}
                  class="w-full rounded-md bg-malibu-blue px-3 py-2 text-sm
                         font-bold text-white hover:brightness-110
                         disabled:cursor-default disabled:opacity-40"
                  @click=${() => this.take(leader)}
                >
                  ${translateText(
                    mine
                      ? "country_mode.yours"
                      : human !== null
                        ? "country_mode.taken"
                        : "country_mode.take",
                  )}
                </button>
              </div>`
            : nothing
        }
      </li>
    `;
  }
}
