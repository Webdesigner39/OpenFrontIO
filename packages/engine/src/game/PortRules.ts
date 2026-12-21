import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { PORT_RULES } from "@openfront/engine-lib/configuration/NavalUnits";
import { Game, Player, Unit } from "./Game";

const FIGHTING_SHIPS = [
  UnitType.Warship,
  UnitType.Destroyer,
  UnitType.Submarine,
];

/**
 * Lenno War: a port is blockaded while more hostile than own (or friendly)
 * fighting ships are within PORT_RULES.blockadeRange of it.
 */
export function isPortBlockaded(mg: Game, port: Unit): boolean {
  const owner = port.owner();
  let balance = 0;
  for (const { unit } of mg.nearbyUnits(
    port.tile(),
    PORT_RULES.blockadeRange,
    FIGHTING_SHIPS,
  )) {
    const friendly = unit.owner() === owner || owner.isFriendly(unit.owner());
    balance += friendly ? -1 : 1;
  }
  return balance > 0;
}

/** Whether one of the player's open ports is close enough to repair a ship. */
export function canRepairAtPort(
  mg: Game,
  player: Player,
  tile: TileRef,
): boolean {
  return mg.anyUnitNearby(
    tile,
    PORT_RULES.repairRange,
    [UnitType.Port],
    (port) => !port.isUnderConstruction() && !isPortBlockaded(mg, port),
    player.id(),
  );
}
