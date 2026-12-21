import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { FRONT_SUPPORT } from "@openfront/engine-lib/configuration/GroundUnits";
import { Game, Player, Unit } from "../../game/Game";

/** Which kinds of support can matter for an attack; worked out once a tick. */
export interface SupportFlags {
  tank: boolean;
  artillery: boolean;
  infantry: boolean;
}

/**
 * Whether attacker or defender own any supporting unit at all, or null when
 * neither does. Most attacks have none, and this spares them a unit search on
 * every tile they take.
 */
export function supportFlags(
  attacker: Player,
  defender: Player,
): SupportFlags | null {
  const flags = {
    tank: attacker.unitCount(UnitType.Tank) > 0,
    artillery: attacker.unitCount(UnitType.Artillery) > 0,
    infantry: defender.unitCount(UnitType.Infantry) > 0,
  };
  return flags.tank || flags.artillery || flags.infantry ? flags : null;
}

// A unit on a troop ship supports nobody.
const ashore = (u: Unit) => u.isLoaded() !== true;
const dugIn = (u: Unit) => ashore(u) && u.targetTile() === undefined;

/**
 * Lenno War combined arms: what the ground units around `tile` do to an
 * attack on it (rules and numbers in FRONT_SUPPORT). Kinds add up, several
 * units of one kind do not.
 */
export function frontSupport(
  mg: Game,
  tile: TileRef,
  attacker: Player,
  defender: Player,
  flags: SupportFlags,
): { cost: number; loss: number } {
  let cost = 1;
  let loss = 1;
  const apply = (rule: { cost: number; loss: number }) => {
    cost *= rule.cost;
    loss *= rule.loss;
  };
  const near = (
    type: UnitType,
    range: number,
    owner: Player,
    ready: (u: Unit) => boolean,
  ) => mg.anyUnitNearby(tile, range, [type], ready, owner.id());
  const { tank, artillery, infantry } = FRONT_SUPPORT;
  if (flags.tank && near(UnitType.Tank, tank.range, attacker, ashore)) {
    apply(tank);
  }
  if (
    flags.artillery &&
    near(UnitType.Artillery, artillery.range, attacker, ashore)
  ) {
    apply(artillery);
  }
  if (
    flags.infantry &&
    near(UnitType.Infantry, infantry.range, defender, dugIn)
  ) {
    apply(infantry);
  }
  return { cost, loss };
}
