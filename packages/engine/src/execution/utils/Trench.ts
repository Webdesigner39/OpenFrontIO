import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { TRENCH_MAX_REACH } from "@openfront/engine-lib/configuration/Trenches";
import { trenchCovers, trenchEnd } from "@openfront/engine-lib/game/Trenches";
import { Game, Player, Unit } from "../../game/Game";

/** Lines a new trench up with the front. One end is kept as its targetTile. */
export function digTrench(mg: Game, trench: Unit): void {
  if (trench.targetTile() !== undefined) return;
  trench.setTargetTile(
    trenchEnd(mg.map(), trench.tile(), trench.owner().smallID()),
  );
  trench.touch();
}

/** Whether `tile` is protected by a finished trench of `defender`'s. */
export function inTrench(mg: Game, tile: TileRef, defender: Player): boolean {
  return mg.anyUnitNearby(
    tile,
    TRENCH_MAX_REACH,
    [UnitType.DefensePost],
    (t) => trenchCovers(mg.map(), t.tile(), t.targetTile() ?? t.tile(), tile),
    defender.id(),
  );
}

/** Whether `tile` lies at a finished trench of anyone `player` may attack. */
export function inEnemyTrench(
  mg: Game,
  tile: TileRef,
  player: Player,
): boolean {
  return mg.anyUnitNearby(
    tile,
    TRENCH_MAX_REACH,
    [UnitType.DefensePost],
    (t) =>
      trenchCovers(mg.map(), t.tile(), t.targetTile() ?? t.tile(), tile) &&
      player.canAttackPlayer(t.owner(), true),
  );
}
