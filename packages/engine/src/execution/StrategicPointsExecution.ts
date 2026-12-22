import {
  MessageType,
  NavalUnits,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  holdsPoint,
  POINT_RULES,
} from "@openfront/engine-lib/configuration/StrategicPoints";
import { PlacedPoint } from "@openfront/engine-lib/game/PlacedPoints";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type { ExecRecord, SnapshotReader } from "../snapshot/SnapshotContext";
import { isVisibleTo } from "./NavalUnitExecution";

const CHECK_INTERVAL_TICKS = 10;
// Big zones are sampled: about this many rows and columns either way.
const SAMPLES_PER_RADIUS = 15;
const FIGHTING_SHIPS: readonly UnitType[] = [
  UnitType.Warship,
  ...NavalUnits.types,
];

/** Who holds a strategic point right now, if anybody. */
export function pointHolder(mg: Game, index: number): Player | null {
  return (
    mg.players().find((p) => holdsPoint(p.strategicPoints(), index)) ?? null
  );
}

/** Too big to hold a point (POINT_RULES.empireShare). */
export function isEmpire(mg: Game, player: Player): boolean {
  const limit =
    player.strategicPoints() !== 0
      ? POINT_RULES.empireShare
      : POINT_RULES.empireReturnShare;
  return player.numTilesOwned() > mg.numLandTiles() * limit;
}

/** Whether a strait's holder bars it to `other`: that is what an embargo does. */
export function isBarred(holder: Player, other: Player): boolean {
  return (
    holder !== other &&
    !holder.isFriendly(other) &&
    holder.hasEmbargoAgainst(other)
  );
}

/**
 * Lenno War strategic points (rules and numbers: StrategicPoints.ts). Once a
 * second it works out who holds each point and shells the warships a strait
 * is barred to. Tolls and seized trade ships are up to TradeShipExecution.
 */
export class StrategicPointsExecution implements Execution {
  private mg: Game | undefined;
  /** The holders at the start are no news. */
  private announcing = false;

  init(mg: Game): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    const mg = this.mg!;
    if (ticks % CHECK_INTERVAL_TICKS !== 0) return;
    for (const point of mg.config().strategicPoints()) {
      const before = pointHolder(mg, point.index);
      const after = this.findHolder(point, before);
      if (after !== before) this.handOver(point, before, after);
      if (after !== null && point.bonus.toll !== undefined) {
        this.shellPassingWarships(point, after);
      }
    }
    this.announcing = true;
  }

  private findHolder(point: PlacedPoint, holder: Player | null): Player | null {
    const mg = this.mg!;
    const step = Math.max(1, Math.ceil(point.radius / SAMPLES_PER_RADIUS));
    const owned = new Map<Player, number>();
    let land = 0;
    for (let dy = -point.radius; dy <= point.radius; dy += step) {
      for (let dx = -point.radius; dx <= point.radius; dx += step) {
        if (dx * dx + dy * dy > point.radius * point.radius) continue;
        const x = point.x + dx;
        const y = point.y + dy;
        if (!mg.isValidCoord(x, y)) continue;
        const tile = mg.ref(x, y);
        if (!mg.isLand(tile) || mg.isImpassable(tile)) continue;
        land++;
        const owner = mg.owner(tile);
        if (owner.isPlayer()) owned.set(owner, (owned.get(owner) ?? 0) + 1);
      }
    }
    const tilesOf = (p: Player) => owned.get(p) ?? 0;
    const enough = (p: Player) =>
      land > 0 && tilesOf(p) >= land * POINT_RULES.minShare && !isEmpire(mg, p);
    // Only a holder with enough land still has the lead to defend.
    let best = holder !== null && enough(holder) ? holder : null;
    let bar =
      best === null ? 0 : tilesOf(best) + land * POINT_RULES.takeoverLead;
    for (const [player, tiles] of owned) {
      if (enough(player) && tiles > bar) {
        best = player;
        bar = tiles;
      }
    }
    return best;
  }

  private handOver(
    point: PlacedPoint,
    before: Player | null,
    after: Player | null,
  ): void {
    const bit = 1 << point.index;
    const outgrown = before !== null && isEmpire(this.mg!, before);
    before?.setStrategicPoints(before.strategicPoints() & ~bit);
    after?.setStrategicPoints(after.strategicPoints() | bit);
    if (!this.announcing) return;
    const name = `strategic_point.${point.id}.name`;
    if (after !== null && after.type() !== PlayerType.Bot) {
      this.mg!.displayMessage(
        "events_display.strategic_point_taken",
        MessageType.STRATEGIC_POINT,
        null,
        undefined,
        { name: after.displayName(), point: name },
        undefined,
        after.id(),
      );
    } else if (before !== null && before.type() === PlayerType.Human) {
      this.mg!.displayMessage(
        outgrown
          ? "events_display.strategic_point_outgrown"
          : "events_display.strategic_point_lost",
        MessageType.STRATEGIC_POINT,
        before.id(),
        undefined,
        { point: name },
      );
    }
  }

  private shellPassingWarships(point: PlacedPoint, holder: Player): void {
    const mg = this.mg!;
    if (!mg.isValidCoord(point.x, point.y)) return;
    // A ship is in range for about twice the radius, at a tile per tick.
    const percent =
      (POINT_RULES.passageDamagePercent * CHECK_INTERVAL_TICKS) /
      (2 * point.passRadius);
    for (const { unit } of mg.nearbyUnits(
      mg.ref(point.x, point.y),
      point.passRadius,
      FIGHTING_SHIPS,
    )) {
      if (!isBarred(holder, unit.owner())) continue;
      if (!isVisibleTo(mg, unit, holder)) continue;
      const max = mg.config().unitInfo(unit.type()).maxHealth ?? 0;
      unit.modifyHealth(-Math.round((max * percent) / 100), holder);
    }
  }

  isActive(): boolean {
    return true;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(): ExecRecord {
    return StrategicPointsExecutionSnapshot.write({
      initialized: this.mg !== undefined,
      announcing: this.announcing,
    });
  }

  restoreSnapshot(s: StrategicPointsState, r: SnapshotReader): void {
    if (s.initialized) this.mg = r.game;
    this.announcing = s.announcing;
  }
}

const StrategicPointsStateSchema = z.object({
  initialized: z.boolean(),
  announcing: z.boolean(),
});
type StrategicPointsState = z.infer<typeof StrategicPointsStateSchema>;

export const StrategicPointsExecutionSnapshot = execSnapshotType({
  name: "StrategicPoints",
  version: 1,
  schema: StrategicPointsStateSchema,
  cls: () => StrategicPointsExecution,
});
