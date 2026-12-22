import {
  MessageType,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  hasTech,
  nextTechTowards,
  PROPAGANDA,
  SEA_MINES,
  Tech,
  TECHS,
} from "@openfront/engine-lib/configuration/Research";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { zRandom } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player, Unit } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

const TICKS_PER_SECOND = 10;

const MINED_SHIPS = [UnitType.Warship, UnitType.Destroyer, UnitType.Submarine];

/**
 * Lenno War research, one for the whole game: once a second it hands out
 * research points, finishes and starts techs, lets AI nations pick what to go
 * for, and runs the two techs that act by themselves (sea mines and
 * propaganda). Rules and numbers are in engine-lib Research.ts; everything a
 * player has researched is on the player (Player.research()).
 */
export class ResearchExecution implements Execution {
  private mg: Game;

  constructor(private random: PseudoRandom) {}

  init(mg: Game): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    if (ticks % TICKS_PER_SECOND !== 0) return;
    const config = this.mg.config();
    for (const player of this.mg.players()) {
      if (player.type() === PlayerType.Bot) continue;
      this.advance(player);
      const { abilities } = config.techs(player);
      if (abilities.has("seaMines")) this.mineShips(player);
      if (
        abilities.has("propaganda") &&
        ticks % (TICKS_PER_SECOND * PROPAGANDA.secondsPerTile) === 0
      ) {
        this.spreadPropaganda(player);
      }
    }
  }

  private advance(player: Player): void {
    const config = this.mg.config();
    const research = player.research();
    research.sixtieths += config.researchPerMinute(player);

    if (research.tech !== null && this.mg.ticks() >= research.doneTick) {
      this.finish(player, TECHS[research.tech]);
    }
    if (research.goal === null && player.type() === PlayerType.Nation) {
      research.goal = this.chooseGoal(player);
    }
    if (research.tech !== null || research.goal === null) return;
    const next = nextTechTowards(research.techs, research.goal);
    if (next === null) {
      research.goal = null;
      return;
    }
    const price =
      60 * config.techPrice(player, next, this.enemiesKnow(player, next));
    if (research.sixtieths < price) return;
    research.sixtieths -= price;
    research.tech = next.index;
    research.doneTick = this.mg.ticks() + config.techTicks(player, next);
  }

  private finish(player: Player, tech: Tech): void {
    const research = player.research();
    research.techs |= 1 << tech.index;
    research.tech = null;
    if (research.goal === tech.index) research.goal = null;
    if (player.type() !== PlayerType.Human) return;
    this.mg.displayMessage(
      "events_display.tech_researched",
      MessageType.TECH_RESEARCHED,
      player.id(),
      undefined,
      { tech: `research.tech.${tech.id}.name` },
    );
  }

  /** Whether spies could copy this tech from somebody. */
  private enemiesKnow(player: Player, tech: Tech): boolean {
    if (!this.mg.config().techs(player).abilities.has("espionage")) {
      return false;
    }
    return this.mg
      .players()
      .some(
        (p) =>
          p !== player &&
          !player.isFriendly(p) &&
          hasTech(p.research().techs, tech.index),
      );
  }

  /**
   * An AI's next tech: the first missing one of a branch drawn by weight. It
   * prefers its country's own fields and branches it has already started, and
   * leaves the navy alone without a port.
   */
  private chooseGoal(player: Player): number | null {
    const { techs } = player.research();
    const fields = this.mg.config().countryOf(player)?.research ?? {};
    const options: { index: number; weight: number }[] = [];
    let total = 0;
    for (const tech of TECHS) {
      if (hasTech(techs, tech.index)) continue;
      if (tech.tier > 1 && !hasTech(techs, tech.index - 1)) continue;
      if (tech.branch === "navy" && player.unitCount(UnitType.Port) === 0) {
        continue;
      }
      const favoured =
        (fields[tech.branch] ?? 1) > 1 ||
        // An airfield is only worth it with more than recon drones.
        (tech.branch === "air" && player.unitCount(UnitType.Airfield) > 0);
      const weight = 1 + tech.tier + (favoured ? 4 : 0);
      options.push({ index: tech.index, weight });
      total += weight;
    }
    if (total === 0) return null;
    let roll = this.random.nextInt(0, total);
    for (const { index, weight } of options) {
      if (roll < weight) return index;
      roll -= weight;
    }
    return null;
  }

  private mineShips(player: Player): void {
    const hit = new Set<Unit>();
    for (const port of player.units(UnitType.Port)) {
      if (port.isUnderConstruction()) continue;
      for (const { unit } of this.mg.nearbyUnits(
        port.tile(),
        SEA_MINES.range,
        MINED_SHIPS,
      )) {
        // A ship between two ports is hit once.
        if (hit.has(unit) || !player.canAttackPlayer(unit.owner(), true)) {
          continue;
        }
        hit.add(unit);
        unit.modifyHealth(-SEA_MINES.damagePerSecond, player);
      }
    }
  }

  /** One border tile of each hostile neighbour changes sides. */
  private spreadPropaganda(player: Player): void {
    const mg = this.mg;
    const border = player.borderTiles();
    if (border.size === 0) return;
    // Start somewhere else each time, so the land frays evenly.
    const start = this.random.nextInt(0, border.size);
    const turned = new Set<Player>();
    const targets: number[] = [];
    let i = 0;
    const visit = (tile: number) => {
      mg.forEachNeighbor(tile, (neighbor) => {
        const owner = mg.owner(neighbor);
        if (!owner.isPlayer() || owner === player) return;
        const other = owner as Player;
        if (turned.has(other) || !player.canAttackPlayer(other, true)) return;
        // Its last tiles have to be taken by force.
        if (other.numTilesOwned() < 100) return;
        // Neighbours who run propaganda themselves are immune.
        if (mg.config().techs(other).abilities.has("propaganda")) return;
        turned.add(other);
        targets.push(neighbor);
      });
    };
    border.forEach((tile) => {
      if (i++ >= start) visit(tile);
    });
    i = 0;
    border.forEach((tile) => {
      if (i++ < start) visit(tile);
    });
    for (const tile of targets) player.conquer(tile);
  }

  isActive(): boolean {
    return true;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return ResearchExecutionSnapshot.write({
      initialized: this.mg !== undefined,
      random: w.random(this.random),
    });
  }

  restoreSnapshot(s: ResearchState, r: SnapshotReader): void {
    if (s.initialized) this.mg = r.game;
    this.random = r.random(s.random);
  }
}

const ResearchStateSchema = z.object({
  initialized: z.boolean(),
  random: zRandom(),
});
type ResearchState = z.infer<typeof ResearchStateSchema>;

export const ResearchExecutionSnapshot = execSnapshotType({
  name: "Research",
  version: 1,
  schema: ResearchStateSchema,
  cls: () => ResearchExecution,
});
