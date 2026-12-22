import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  GroundUnits,
  MessageType,
  NavalUnits,
  Structures,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { BOMB } from "@openfront/engine-lib/configuration/AirUnits";
import { Game, Player, Unit } from "../../game/Game";

const SOFT_TARGETS: readonly UnitType[] = [
  ...GroundUnits.types,
  ...NavalUnits.types,
  UnitType.Warship,
  UnitType.TransportShip,
];

/**
 * Lenno War: a bomber's bomb hits (rules and numbers in BOMB). It costs the
 * nearest enemy building levels, damages enemy units around and kills some of
 * the troops of whoever owns the tile. Friends are never hit.
 */
export function dropBomb(mg: Game, bomber: Unit, tile: TileRef): void {
  const owner = bomber.owner();
  const techs = mg.config().techs(owner);
  const power =
    (techs.damage[UnitType.Bomber] ?? 1) *
    (mg.config().countryOf(owner)?.damage?.[UnitType.Bomber] ?? 1);
  const hostile = (p: Player) => p !== owner && owner.canAttackPlayer(p, true);

  let building: Unit | undefined;
  let buildingDist = Infinity;
  for (const { unit, distSquared } of mg.nearbyUnits(
    tile,
    BOMB.radius,
    Structures.types,
    undefined,
    true,
  )) {
    if (distSquared < buildingDist && hostile(unit.owner())) {
      building = unit;
      buildingDist = distSquared;
    }
  }
  const victims = new Set<Player>();
  if (building !== undefined) {
    victims.add(building.owner());
    mg.displayMessage(
      "events_display.building_bombed",
      MessageType.UNIT_DESTROYED,
      building.owner().id(),
      undefined,
      { name: owner.displayName() },
      building.id(),
    );
    const levels = techs.abilities.has("stealth")
      ? BOMB.stealthStructureLevels
      : BOMB.structureLevels;
    for (let i = 0; i < levels && building.isActive(); i++) {
      building.decreaseLevel(owner);
    }
  }

  for (const { unit } of mg.nearbyUnits(tile, BOMB.radius, SOFT_TARGETS)) {
    if (!hostile(unit.owner())) continue;
    victims.add(unit.owner());
    const armor = mg.config().techs(unit.owner()).damageTaken[unit.type()] ?? 1;
    if (unit.hasHealth()) {
      unit.modifyHealth(-Math.round(BOMB.unitDamage * power * armor), owner);
    } else {
      unit.delete(true, owner);
    }
  }

  const landlord = mg.owner(tile);
  if (landlord.isPlayer() && hostile(landlord)) {
    victims.add(landlord);
    landlord.removeTroops(landlord.troops() * BOMB.troopLoss * power);
  }
  for (const victim of victims) victim.updateRelation(owner, -40);
}
