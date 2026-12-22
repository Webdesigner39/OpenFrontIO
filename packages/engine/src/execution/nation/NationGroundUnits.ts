import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  Difficulty,
  GroundUnits,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GroundUnitType } from "@openfront/engine-lib/configuration/GroundUnits";
import { assertNever } from "@openfront/engine-lib/Util";
import { Game, Player } from "../../game/Game";
import { ConstructionExecution } from "../ConstructionExecution";
import { MoveGroundUnitsExecution } from "../MoveGroundUnitsExecution";

/** Ground units a nation keeps at most, by difficulty. */
function maxGroundUnits(difficulty: Difficulty): number {
  switch (difficulty) {
    case Difficulty.Easy:
      return 1;
    case Difficulty.Medium:
      return 3;
    case Difficulty.Hard:
      return 5;
    case Difficulty.Impossible:
      return 7;
    default:
      assertNever(difficulty);
  }
}

/** Border tiles looked at when picking where to send a unit. */
const BORDER_SAMPLES = 200;

/**
 * Lenno War: how nations use ground units. A nation at war (its biggest
 * incoming attack, else its biggest outgoing one, against a human or nation)
 * builds the counter to what the enemy fields and sends its units to the
 * front. At peace it neither builds nor moves, so infantry stays dug in.
 *
 * Runs once per nation attack tick. Holds no state and draws no random
 * numbers, so nation snapshots stay as they are.
 */
export function commandGroundUnits(mg: Game, nation: Player): void {
  if (mg.config().gameConfig().tutorial) return;
  const enemy = currentEnemy(nation);
  if (enemy === null) return;
  const units = nation.units(GroundUnits.types);
  buildCounter(mg, nation, enemy, units.length);

  const idle = units.filter((u) => u.targetTile() === undefined);
  if (idle.length === 0) return;
  // Dug-in infantry stays while the enemy is the one attacking.
  const defending = nation.incomingAttacks().length > 0;
  for (const unit of idle) {
    const front = nearestBorderTile(mg, enemy, unit.tile());
    if (front === null) continue;
    if (
      defending &&
      unit.type() === UnitType.Infantry &&
      mg.manhattanDist(front, unit.tile()) <= 12
    ) {
      continue;
    }
    mg.addExecution(new MoveGroundUnitsExecution(nation, [unit.id()], front));
  }
}

/** Whom a nation is at war with: its biggest attacker, else its biggest target. */
export function currentEnemy(nation: Player): Player | null {
  const foe = (p: Player) =>
    p.type() !== PlayerType.Bot && nation.canAttackPlayer(p, true);
  let best: Player | null = null;
  let bestTroops = 0;
  for (const attack of nation.incomingAttacks()) {
    if (attack.troops() > bestTroops && foe(attack.attacker())) {
      best = attack.attacker();
      bestTroops = attack.troops();
    }
  }
  if (best !== null) return best;
  for (const attack of nation.outgoingAttacks()) {
    const target = attack.target();
    if (target.isPlayer() && attack.troops() > bestTroops && foe(target)) {
      best = target;
      bestTroops = attack.troops();
    }
  }
  return best;
}

function buildCounter(
  mg: Game,
  nation: Player,
  enemy: Player,
  owned: number,
): void {
  const config = mg.config();
  if (owned >= maxGroundUnits(config.gameConfig().difficulty)) return;
  const count = (type: UnitType) => enemy.unitCount(type);
  // What beats the enemy's most common ground unit; a tank if it has none.
  const tanks = count(UnitType.Tank);
  const infantry = count(UnitType.Infantry);
  const artillery = count(UnitType.Artillery);
  let first: GroundUnitType = UnitType.Tank;
  if (tanks > 0 && tanks >= infantry && tanks >= artillery) {
    first = UnitType.Artillery;
  } else if (artillery > 0 && artillery >= infantry) {
    first = UnitType.Infantry;
  }
  // Without a factory (or the gold) infantry is what it can raise.
  for (const type of new Set<GroundUnitType>([first, UnitType.Infantry])) {
    if (config.isUnitUnavailable(type, nation)) continue;
    const cost = mg.unitInfo(type).cost(mg, nation);
    // Keep half as much again, so units don't eat the building budget.
    if (nation.gold() * 2n < cost * 3n) continue;
    const site = nation
      .units(type === UnitType.Infantry ? UnitType.City : UnitType.Factory)
      .find((s) => !s.isUnderConstruction());
    if (site === undefined) continue;
    const front = nearestBorderTile(mg, enemy, site.tile());
    if (front === null || nation.canBuild(type, front) === false) continue;
    mg.addExecution(new ConstructionExecution(nation, type, front));
    return;
  }
}

/** The enemy border tile closest to `from`, among an even sample of them. */
export function nearestBorderTile(
  mg: Game,
  enemy: Player,
  from: TileRef,
): TileRef | null {
  const border = enemy.borderTiles();
  const step = Math.max(1, Math.floor(border.size / BORDER_SAMPLES));
  let best: TileRef | null = null;
  let bestDist = Infinity;
  let i = 0;
  border.forEach((tile) => {
    if (i++ % step !== 0) return;
    const dist = mg.manhattanDist(tile, from);
    if (dist < bestDist) {
      bestDist = dist;
      best = tile;
    }
  });
  return best;
}
