import { AirUnits, UnitType } from "@openfront/engine-api/game/GameTypes";

/**
 * Lenno War air force: every tunable in one place. Times are in ticks (10
 * ticks = 1 second), distances in map tiles.
 *
 * How a plane plays (see AirUnitExecution):
 * - It is built at the owner's airfield nearest to the clicked tile and flies
 *   there in a straight line, over land and sea alike. The player can select
 *   it and send it on.
 * - A target must lie within `range` of a base: an own airfield or, with the
 *   aircraft carrier tech, an own warship. A plane whose post falls out of
 *   range flies home; without any base left it runs out of fuel and crashes.
 * - Every plane circles its post, and shoots enemies within `shotRange`.
 *   A badly damaged one flies home by itself and is repaired there.
 * - Bombers fly to their target, drop one bomb, return and rearm (BOMB).
 * - An airfield level has room for `PLANES_PER_AIRFIELD_LEVEL` planes.
 */
export interface AirUnitStats {
  /** Health when built. */
  maxHealth: number;
  /** Tiles flown per second. */
  tilesPerSecond: number;
  /** How far from a base it may be sent. */
  range: number;
  /** Shooting range in tiles, 0 for unarmed planes. */
  shotRange: number;
  /** Ticks between two shots. */
  reloadTicks: number;
  /** Damage of one shot before the damageVs factor. */
  shotDamage: number;
  /** What it shoots at, with the damage factor against each type. */
  damageVs: Readonly<Partial<Record<UnitType, number>>>;
  /** Gold for the first unit; each further one costs this much more. */
  baseCost: number;
  /** Upper limit of the rising cost. */
  maxCost: number;
}

export type AirUnitType = (typeof AirUnits.types)[number];

export const AIR_UNITS: Readonly<Record<AirUnitType, AirUnitStats>> = {
  // Eyes in the sky: unarmed, spots what hides (RECON_DETECTION_RANGE).
  [UnitType.ReconDrone]: {
    maxHealth: 200,
    tilesPerSecond: 12,
    range: 260,
    shotRange: 0,
    reloadTicks: 0,
    shotDamage: 0,
    damageVs: {},
    baseCost: 75_000,
    maxCost: 300_000,
  },
  // Clears the sky, and only the sky.
  [UnitType.Fighter]: {
    maxHealth: 600,
    tilesPerSecond: 20,
    range: 180,
    shotRange: 16,
    reloadTicks: 8,
    shotDamage: 110,
    damageVs: {
      [UnitType.Bomber]: 1.5,
      [UnitType.Fighter]: 1,
      [UnitType.CombatDrone]: 1.2,
      [UnitType.ReconDrone]: 1,
    },
    baseCost: 200_000,
    maxCost: 800_000,
  },
  // Hunts tanks, artillery and ships.
  [UnitType.CombatDrone]: {
    maxHealth: 350,
    tilesPerSecond: 10,
    range: 140,
    shotRange: 10,
    reloadTicks: 15,
    shotDamage: 110,
    damageVs: {
      [UnitType.Tank]: 1.4,
      [UnitType.Artillery]: 1.6,
      [UnitType.Infantry]: 0.8,
      [UnitType.TransportShip]: 1,
      [UnitType.Destroyer]: 0.7,
      [UnitType.Submarine]: 1,
      [UnitType.Warship]: 0.7,
      [UnitType.ReconDrone]: 0.5,
      [UnitType.CombatDrone]: 0.5,
    },
    baseCost: 150_000,
    maxCost: 600_000,
  },
  // One bomb per flight, against buildings and massed units.
  [UnitType.Bomber]: {
    maxHealth: 900,
    tilesPerSecond: 13,
    range: 300,
    shotRange: 0,
    reloadTicks: 0,
    shotDamage: 0,
    damageVs: {},
    baseCost: 400_000,
    maxCost: 1_600_000,
  },
};

export const PLANES_PER_AIRFIELD_LEVEL = 4;

/** What one bomb does where it hits. Nothing is left behind, no fallout. */
export const BOMB = {
  /** Reach in tiles. */
  radius: 7,
  /** Levels the nearest enemy building loses; at 0 it is gone. */
  structureLevels: 1,
  /** The same for stealth bombers. */
  stealthStructureLevels: 2,
  /** Damage to every enemy ground unit and ship in reach. */
  unitDamage: 450,
  /** Share of the bombed player's troops. */
  troopLoss: 0.015,
  /** Time to load the next bomb, at a base. */
  rearmTicks: 450,
} as const;

/** At a base: within `range`, planes recover this share of health a second. */
export const AIR_REPAIR = { range: 10, percentPerSecond: 4 } as const;
/** Below this share of its health a plane turns home by itself. */
export const AIR_RETREAT_HEALTH = 0.35;
/** Share of its health a plane without any base loses per second. */
export const AIR_NO_BASE_LOSS = 0.05;
/** Radius of the circle a plane flies around its post. */
export const AIR_ORBIT_RADIUS = 5;

/** How close a recon drone spots submarines and stealth bombers. */
export const RECON_DETECTION_RANGE = 30;
/** How close stealth bombers get to STEALTH_SPOTTERS before they show. */
export const STEALTH_DETECTION_RANGE = 14;
export const STEALTH_SPOTTERS: readonly UnitType[] = [
  UnitType.SAMLauncher,
  UnitType.Fighter,
  UnitType.Airfield,
];

/**
 * Guns that shoot at planes. SAM launchers do so beside their work against
 * nukes and spend no missile on it. Defense posts need the air defense tech.
 */
export const AA_GUNS = {
  [UnitType.SAMLauncher]: { range: 40, reloadTicks: 10, damage: 150 },
  [UnitType.DefensePost]: { range: 22, reloadTicks: 15, damage: 80 },
  [UnitType.Destroyer]: { range: 20, reloadTicks: 12, damage: 90 },
} as const;
export type AaGunType = keyof typeof AA_GUNS;

export function isAaGun(type: UnitType): type is AaGunType {
  return type in AA_GUNS;
}

/**
 * Planes over the front, on the attacker's side (compare FRONT_SUPPORT).
 * `cost` multiplies the time a tile takes, `loss` the attacker's troop loss.
 */
export const AIR_SUPPORT = {
  recon: { range: 25, cost: 1, loss: 0.9 },
  combatDrone: { range: 16, cost: 0.85, loss: 0.8 },
} as const;

export function airUnitStats(type: AirUnitType): AirUnitStats {
  return AIR_UNITS[type];
}

/** Damage factor of a plane's shot; 0 for what it does not shoot at. */
export function airUnitDamageVs(
  attacker: AirUnitType,
  target: UnitType,
): number {
  return AIR_UNITS[attacker].damageVs[target] ?? 0;
}
