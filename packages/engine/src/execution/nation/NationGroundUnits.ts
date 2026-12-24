import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  Difficulty,
  GroundUnits,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  GROUND_REPAIR,
  groundUnitStats,
  TANK_PUSH,
} from "@openfront/engine-lib/configuration/GroundUnits";
import { assertNever, findClosestBy } from "@openfront/engine-lib/Util";
import { Game, Player, Unit } from "../../game/Game";
import { ConstructionExecution } from "../ConstructionExecution";
import { MoveGroundUnitsExecution } from "../MoveGroundUnitsExecution";
import { UpgradeStructureExecution } from "../UpgradeStructureExecution";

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
 * Lenno War: how nations use tanks. A nation at war (its biggest incoming
 * attack, else its biggest outgoing one, against a human or nation) builds
 * tanks and sends them to the front, where they fight on by themselves; a
 * battered one goes home for repairs. Against enemy tanks it gives its
 * trenches guns. At peace it does nothing.
 *
 * Runs once per nation attack tick. Holds no state and draws no random
 * numbers, so nation snapshots stay as they are.
 */
export function commandGroundUnits(mg: Game, nation: Player): void {
  if (mg.config().gameConfig().tutorial) return;
  const enemy = currentEnemy(nation);
  if (enemy === null) return;
  const units = nation.units(GroundUnits.types);
  if (!armTrench(mg, nation, enemy)) buildTank(mg, nation, enemy, units.length);

  for (const unit of units) {
    if (unit.targetTile() !== undefined) continue;
    const { maxHealth, builtAt } = groundUnitStats(UnitType.Tank);
    const near = (tile: TileRef, range: number) =>
      mg.manhattanDist(tile, unit.tile()) <= range;
    if (unit.health() < maxHealth * TANK_PUSH.minHealth) {
      const home = findClosestBy(nation.units(builtAt), (s) =>
        mg.manhattanDist(s.tile(), unit.tile()),
      );
      if (home !== null && !near(home.tile(), GROUND_REPAIR.range / 2)) {
        send(mg, nation, unit, home.tile());
      }
      continue;
    }
    // Under repair: wait until it is mostly whole again.
    if (
      unit.health() < maxHealth * 0.8 &&
      nation.units(builtAt).some((s) => near(s.tile(), GROUND_REPAIR.range))
    ) {
      continue;
    }
    const front = nearestBorderTile(mg, enemy, unit.tile());
    if (front !== null) send(mg, nation, unit, front);
  }
}

function send(mg: Game, nation: Player, unit: Unit, to: TileRef): void {
  mg.addExecution(new MoveGroundUnitsExecution(nation, [unit.id()], to));
}

/** Guns for the trench closest to the enemy's tanks. True if ordered. */
function armTrench(mg: Game, nation: Player, enemy: Player): boolean {
  const tank = enemy.units(UnitType.Tank)[0];
  if (tank === undefined || !canSpend(mg, nation, UnitType.DefensePost)) {
    return false;
  }
  const trench = findClosestBy(
    nation.units(UnitType.DefensePost),
    (t) => mg.manhattanDist(t.tile(), tank.tile()),
    (t) => t.level() === 1 && nation.canUpgradeUnit(t),
  );
  if (trench === null) return false;
  mg.addExecution(new UpgradeStructureExecution(nation, trench.id()));
  return true;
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

/** Whether it can buy one and keep half as much again for buildings. */
function canSpend(mg: Game, nation: Player, type: UnitType): boolean {
  if (mg.config().isUnitUnavailable(type, nation)) return false;
  return nation.gold() * 2n >= mg.unitInfo(type).cost(mg, nation) * 3n;
}

function buildTank(
  mg: Game,
  nation: Player,
  enemy: Player,
  owned: number,
): void {
  if (owned >= maxGroundUnits(mg.config().gameConfig().difficulty)) return;
  if (!canSpend(mg, nation, UnitType.Tank)) return;
  const site = nation
    .units(groundUnitStats(UnitType.Tank).builtAt)
    .find((s) => !s.isUnderConstruction());
  if (site === undefined) return;
  const front = nearestBorderTile(mg, enemy, site.tile());
  if (front === null || nation.canBuild(UnitType.Tank, front) === false) return;
  mg.addExecution(new ConstructionExecution(nation, UnitType.Tank, front));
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
