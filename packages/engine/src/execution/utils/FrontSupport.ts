import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { AIR_SUPPORT } from "@openfront/engine-lib/configuration/AirUnits";
import { FRONT_SUPPORT } from "@openfront/engine-lib/configuration/GroundUnits";
import { holdsPoint } from "@openfront/engine-lib/configuration/StrategicPoints";
import { isWithin } from "@openfront/engine-lib/game/PlacedPoints";
import { Game, Player, Unit } from "../../game/Game";

/** Which kinds of support can matter for an attack; worked out once a tick. */
export interface SupportFlags {
  tank: boolean;
  recon: boolean;
  combatDrone: boolean;
}

/**
 * Which supporting units the attacker owns, or null when it has none. Most attacks have none, and this spares them a unit search on
 * every tile they take.
 */
export function supportFlags(attacker: Player): SupportFlags | null {
  const flags = {
    tank: attacker.unitCount(UnitType.Tank) > 0,
    recon: attacker.unitCount(UnitType.ReconDrone) > 0,
    combatDrone: attacker.unitCount(UnitType.CombatDrone) > 0,
  };
  return Object.values(flags).some((present) => present) ? flags : null;
}

// A unit on a troop ship supports nobody.
const ashore = (u: Unit) => u.isLoaded() !== true;

/**
 * Lenno War combined arms: what the ground units and planes around `tile`
 * do to an attack on it (numbers in FRONT_SUPPORT and AIR_SUPPORT). Kinds add
 * up, several units of one kind do not.
 */
export function frontSupport(
  mg: Game,
  tile: TileRef,
  attacker: Player,
  flags: SupportFlags,
): { cost: number; loss: number } {
  let cost = 1;
  let loss = 1;
  const apply = (rule: { cost: number; loss: number }) => {
    cost *= rule.cost;
    loss *= rule.loss;
  };
  const near = (type: UnitType, range: number, ready: (u: Unit) => boolean) =>
    mg.anyUnitNearby(tile, range, [type], ready, attacker.id());
  const { tank } = FRONT_SUPPORT;
  if (flags.tank && near(UnitType.Tank, tank.range, ashore)) {
    apply(tank);
  }
  const { recon, combatDrone } = AIR_SUPPORT;
  const flying = (u: Unit) => u.isActive();
  if (flags.recon && near(UnitType.ReconDrone, recon.range, flying)) {
    apply(recon);
  }
  if (
    flags.combatDrone &&
    near(UnitType.CombatDrone, combatDrone.range, flying)
  ) {
    apply(combatDrone);
  }
  return { cost, loss };
}

/** What a strategic point its owner holds does to an attack on `tile`. */
function pointDefense(
  mg: Game,
  tile: TileRef,
  defender: Player,
): { slow: number; losses: number } | undefined {
  const held = defender.strategicPoints();
  if (held === 0) return undefined;
  return mg
    .config()
    .strategicPoints()
    .find(
      (p) =>
        p.bonus.defense !== undefined &&
        holdsPoint(held, p.index) &&
        isWithin(mg, tile, p, p.radius),
    )?.bonus.defense;
}

/**
 * Everything beyond terrain and numbers that shapes an attack on one tile:
 * the ground units around it, the attacker's techs and, in nations mode, the
 * attacker's pace, the defender's home land (Countries.ts) and a fortress point
 * (StrategicPoints.ts). Undefined when nothing applies.
 */
export function attackSupport(
  mg: Game,
  tile: TileRef,
  attacker: Player,
  defender: Player,
  flags: SupportFlags | null,
): { cost: number; loss: number } | undefined {
  const config = mg.config();
  const defending = config.countryOf(defender);
  const home =
    defending?.home !== undefined &&
    config.countryBorders()?.countryAt(mg, tile) === defender.country()
      ? defending.home
      : undefined;
  const techs = config.techs(attacker);
  const pace =
    (config.countryOf(attacker)?.attackSpeed ?? 1) * techs.attackSpeed;
  const losses = techs.attackLosses;
  const fortress = pointDefense(mg, tile, defender);
  if (
    flags === null &&
    home === undefined &&
    fortress === undefined &&
    pace === 1 &&
    losses === 1
  ) {
    return undefined;
  }
  const units =
    flags === null
      ? { cost: 1, loss: 1 }
      : frontSupport(
          mg,
          tile,
          attacker,
          home?.noTanks ? { ...flags, tank: false } : flags,
        );
  return {
    cost: (units.cost * (home?.slow ?? 1) * (fortress?.slow ?? 1)) / pace,
    loss: units.loss * (home?.losses ?? 1) * (fortress?.losses ?? 1) * losses,
  };
}
