import { AirUnits } from "@openfront/engine-api/game/GameTypes";
import {
  AA_GUNS,
  AaGunType,
} from "@openfront/engine-lib/configuration/AirUnits";
import { Game, Player, Unit } from "../../game/Game";
import { isVisibleTo } from "../NavalUnitExecution";
import { ShellExecution } from "../ShellExecution";

/** Whether anybody has a plane at all; spares everyone the search if not. */
export function anyPlanes(mg: Game): boolean {
  return AirUnits.types.some((type) => mg.unitCount(type) > 0);
}

/** Whether `owner` may and can shoot `target` right now. */
export function isEnemyTarget(mg: Game, owner: Player, target: Unit): boolean {
  return (
    target.owner() !== owner &&
    owner.canAttackPlayer(target.owner(), true) &&
    isVisibleTo(mg, target, owner)
  );
}

/**
 * Lenno War: lets a gun (AA_GUNS) shoot at the nearest enemy plane in range.
 * Stateless: when it fires depends only on the tick and the unit's id.
 */
export function shootAtPlanes(mg: Game, gun: Unit, ticks: number): void {
  const { range, reloadTicks } = AA_GUNS[gun.type() as AaGunType];
  if ((ticks + gun.id()) % reloadTicks !== 0 || !anyPlanes(mg)) return;
  const owner = gun.owner();
  let best: Unit | undefined;
  let bestDist = Infinity;
  for (const { unit, distSquared } of mg.nearbyUnits(
    gun.tile(),
    range,
    AirUnits.types,
  )) {
    if (distSquared < bestDist && isEnemyTarget(mg, owner, unit)) {
      best = unit;
      bestDist = distSquared;
    }
  }
  if (best === undefined) return;
  mg.addExecution(new ShellExecution(gun.tile(), owner, gun, best));
}
