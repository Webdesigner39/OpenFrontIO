import { NavalUnits, UnitType } from "@openfront/engine-api/game/GameTypes";

/**
 * Lenno War naval units (destroyer, submarine): every tunable in one place.
 * Times are in ticks (10 ticks = 1 second), distances in map tiles. The
 * upstream warship keeps its own rules (EngineConfig warship* values) and
 * plays the battleship.
 *
 * How a naval unit plays (see NavalUnitExecution):
 * - It is built at the owner's port nearest to the clicked water tile (in
 *   the same body of water) and sails there; later the player can select it
 *   and send it on, like a warship.
 * - It shoots enemy ships in range, the one it hurts most first (`damageVs`,
 *   1 when not listed), with the warship's shells.
 * - Submarines are hidden: enemies can only see and shoot one while an enemy
 *   destroyer is within `detectionRange` of it (`detectsSubmarines`).
 */
export interface NavalUnitStats {
  /** Health when built. */
  maxHealth: number;
  /** Ticks needed to sail one tile (lower is faster). */
  ticksPerTile: number;
  /** Shooting range in tiles. */
  range: number;
  /** Ticks between two shots. */
  reloadTicks: number;
  /** Damage of one shot before the damageVs factor. */
  shotDamage: number;
  /** Damage factor against each unit type (1 when not listed). */
  damageVs: Readonly<Partial<Record<UnitType, number>>>;
  /** Whether it can spot submarines (and so let its side shoot them). */
  detectsSubmarines: boolean;
  /** Whether it can be shot at all; submarines only when spotted. */
  hidden: boolean;
  /** Gold for the first unit; each further one costs this much more. */
  baseCost: number;
  /** Upper limit of the rising cost. */
  maxCost: number;
}

export type NavalUnitType = (typeof NavalUnits.types)[number];

/** How close a destroyer must be to spot a submarine, in tiles. */
export const SUBMARINE_DETECTION_RANGE = 12;

/** What spots submarines once a player has recon drones (Research.ts). */
export const RECON_SPOTTERS: readonly UnitType[] = [
  UnitType.Destroyer,
  UnitType.Submarine,
  UnitType.Warship,
  UnitType.Port,
  UnitType.City,
  UnitType.Tank,
  UnitType.Infantry,
  UnitType.Artillery,
];

export const NAVAL_UNITS: Readonly<Record<NavalUnitType, NavalUnitStats>> = {
  // Fast escort: hunts submarines and transport ships; a battleship
  // (warship) outguns it.
  [UnitType.Destroyer]: {
    maxHealth: 600,
    ticksPerTile: 1,
    range: 10,
    reloadTicks: 12,
    shotDamage: 150,
    damageVs: {
      [UnitType.Submarine]: 3,
      [UnitType.TransportShip]: 2,
      [UnitType.Warship]: 0.5,
    },
    detectsSubmarines: true,
    hidden: false,
    baseCost: 150_000,
    maxCost: 600_000,
  },
  // Hidden hunter: heavy torpedoes against warships and transport ships,
  // but fragile once a destroyer has found it.
  [UnitType.Submarine]: {
    maxHealth: 400,
    ticksPerTile: 2,
    range: 7,
    reloadTicks: 30,
    shotDamage: 400,
    damageVs: {
      [UnitType.Warship]: 1.5,
      [UnitType.TransportShip]: 2,
      [UnitType.Destroyer]: 0.5,
    },
    detectsSubmarines: false,
    hidden: true,
    baseCost: 250_000,
    maxCost: 1_000_000,
  },
};

/**
 * Ports: more enemy fighting ships than own ones within `blockadeRange` tiles
 * blockade a port. It then sends and receives no trade ships and repairs no
 * ships. It can still build them: that is how a blockade gets broken. Own destroyers and submarines within `repairRange` of an
 * open port recover `repairPercentPerSecond` of their health.
 */
export const PORT_RULES = {
  blockadeRange: 16,
  repairRange: 10,
  repairPercentPerSecond: 3,
} as const;

export function navalUnitStats(type: NavalUnitType): NavalUnitStats {
  return NAVAL_UNITS[type];
}

/** Damage factor of a naval unit's shot against a target type. */
export function navalUnitDamageVs(
  attacker: NavalUnitType,
  target: UnitType,
): number {
  return NAVAL_UNITS[attacker].damageVs[target] ?? 1;
}
