import {
  AirUnits,
  GroundUnits,
  NavalUnits,
  Structures,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";

/**
 * Lenno War research: every technology and all numbers in one place.
 *
 * HOW IT PLAYS: players earn research points from their cities and
 * universities. A tech costs points (paid when it starts) and time; only one
 * is researched at a time, and each branch goes strictly from tier 1 to 6.
 *
 * HOW TO BALANCE
 *   - RESEARCH_RATE   how many points per minute come in
 *   - TIERS           price and duration per tier
 *   - TECHS           what each tech does. Every number is a factor, 1 means
 *                     unchanged: 1.2 = 20 % more, 0.8 = 20 % less. Several
 *                     techs multiply. See TechEffects for what each does.
 * The target: in 45-60 minutes a player gets about 40 % of the tree and at
 * most one or two of the tier 6 techs. Research runs on the clock, so the
 * game speed of the lobby does not slow it down.
 *
 * The texts players read are in resources/lang (research.tech.<id>.*); change
 * the numbers there too.
 *
 * Air branch: its techs unlock the planes one by one; how those fight is in
 * AirUnits.ts.
 */
export const RESEARCH_BRANCHES = [
  "land",
  "air",
  "navy",
  "economy",
  "science",
] as const;
export type ResearchBranch = (typeof RESEARCH_BRANCHES)[number];

export const TIERS_PER_BRANCH = 6;

/** Points earned per minute. */
export const RESEARCH_RATE = {
  base: 25,
  /** Per city level, up to maxCityLevels of them. */
  perCityLevel: 3,
  maxCityLevels: 10,
  /** Per university level, up to maxUniversityLevels of them. */
  perUniversityLevel: 18,
  maxUniversityLevels: 5,
} as const;

/** Price in points and duration in seconds, tier 1 to 6. */
export const TIERS: readonly { points: number; seconds: number }[] = [
  { points: 120, seconds: 45 },
  { points: 270, seconds: 75 },
  { points: 480, seconds: 110 },
  { points: 780, seconds: 150 },
  { points: 1250, seconds: 200 },
  { points: 2200, seconds: 300 },
];

/** Things a tech switches on that are more than a number. */
export type TechAbility =
  /** Trenches shoot at planes too (AirUnits.ts AA_GUNS). */
  | "flak"
  /** Bombers are hidden and hit harder (AirUnits.ts). */
  | "stealth"
  /** Warships are bases for planes. */
  | "carriers"
  /** Enemy ships near own ports take damage (SEA_MINES). */
  | "seaMines"
  /** Ground units may take ship at a port and cross the sea. */
  | "ferry"
  /** Techs an enemy already has are cheaper; shows enemy research. */
  | "espionage"
  /** Enemy border land slowly changes sides (PROPAGANDA). */
  | "propaganda";

export type UnitFactors = Partial<Record<UnitType, number>>;

export interface TechEffects {
  /** Army limit. */
  troops?: number;
  /** How fast troops come back. */
  growth?: number;
  /** All income. */
  gold?: number;
  /** Extra factor for trade ships. */
  trade?: number;
  /** Extra factor for trains. */
  trains?: number;
  /** Tiles per tick trains drive faster (whole numbers; 2 is normal). */
  trainSpeed?: number;
  /** Research points and research speed. */
  research?: number;
  /** How fast own troop attacks advance. */
  attackSpeed?: number;
  /** Own troops lost when attacking. */
  attackLosses?: number;
  /** Strength left to enemy trenches against own attacks (0 = none). */
  enemyPosts?: number;
  /** Effect of own trenches on enemy attacks. */
  ownPosts?: number;
  /** More transport ships at once. */
  boats?: number;
  /** Price per unit type. */
  cost?: UnitFactors;
  /** Build time per structure type. */
  buildTime?: UnitFactors;
  /** Damage own units deal. */
  damage?: UnitFactors;
  /** Damage own units take. */
  damageTaken?: UnitFactors;
  /** Shooting range of own units. */
  range?: UnitFactors;
  /** Travel speed of own units (1 or more). */
  speed?: UnitFactors;
  /** Units that can only be built once this is researched. */
  unlocks?: readonly UnitType[];
  ability?: TechAbility;
}

/** Hits enemy ships near an own port take each second. */
export const SEA_MINES = { range: 14, damagePerSecond: 20 } as const;

/** One border tile per hostile neighbour changes sides this often. */
export const PROPAGANDA = { secondsPerTile: 2 } as const;

/** Price factor for a tech an enemy already has. */
export const ESPIONAGE_COST = 0.7;

const all = (types: readonly UnitType[], factor: number): UnitFactors =>
  Object.fromEntries(types.map((t) => [t, factor]));
const GROUND = GroundUnits.types;
const PLANES = AirUnits.types;
const SHIPS = [UnitType.Warship, ...NavalUnits.types];
const BOMBS = [UnitType.AtomBomb, UnitType.HydrogenBomb, UnitType.MIRV];

/** The techs of each branch, tier 1 to 6. */
export const RESEARCH_TREE = {
  land: {
    equipment: {
      attackLosses: 0.95,
      damage: all([...GROUND, UnitType.DefensePost], 1.1),
    },
    armor: { damageTaken: { [UnitType.Tank]: 0.8 } },
    heavyTanks: {
      damage: { [UnitType.Tank]: 1.3 },
      damageTaken: { [UnitType.Tank]: 0.8 },
    },
    rocketArtillery: {
      range: { [UnitType.DefensePost]: 1.35 },
      damage: { [UnitType.DefensePost]: 1.5 },
    },
    eliteInfantry: {
      ownPosts: 1.3,
    },
    blitzkrieg: {
      attackSpeed: 1.3,
      attackLosses: 0.9,
      speed: { [UnitType.Tank]: 1.5 },
    },
  },
  air: {
    reconDrones: { unlocks: [UnitType.Airfield, UnitType.ReconDrone] },
    airDefense: {
      unlocks: [UnitType.Fighter],
      ability: "flak",
      cost: { [UnitType.SAMLauncher]: 0.65 },
      buildTime: { [UnitType.SAMLauncher]: 0.5 },
    },
    combatDrones: { unlocks: [UnitType.CombatDrone] },
    bombers: { unlocks: [UnitType.Bomber] },
    droneSwarms: {
      cost: { [UnitType.CombatDrone]: 0.5, [UnitType.ReconDrone]: 0.5 },
      damage: { [UnitType.CombatDrone]: 1.4 },
      speed: { [UnitType.CombatDrone]: 1.3 },
    },
    stealthBombers: {
      ability: "stealth",
      damage: { [UnitType.Bomber]: 1.5 },
      enemyPosts: 0.5,
    },
  },
  navy: {
    fasterShips: { speed: all(SHIPS, 1.35) },
    seaMines: { ability: "seaMines" },
    submarines: { unlocks: [UnitType.Submarine] },
    landingCraft: { ability: "ferry", boats: 2 },
    destroyerFleet: {
      cost: { [UnitType.Destroyer]: 0.65 },
      damage: { [UnitType.Destroyer]: 1.3 },
      damageTaken: { [UnitType.Destroyer]: 0.8 },
    },
    carriers: {
      ability: "carriers",
      range: { [UnitType.Warship]: 1.3 },
      damage: { [UnitType.Warship]: 1.5 },
      damageTaken: { [UnitType.Warship]: 0.65 },
    },
  },
  economy: {
    income: { gold: 1.1 },
    railways: { trainSpeed: 1, trains: 1.2 },
    factories: {
      cost: {
        [UnitType.Factory]: 0.75,
        [UnitType.Tank]: 0.85,
      },
      buildTime: { [UnitType.Factory]: 0.7 },
    },
    tradeRoutes: { trade: 1.3 },
    oil: { gold: 1.15, speed: { [UnitType.Tank]: 1.2 } },
    warEconomy: {
      gold: 1.1,
      cost: all([...GROUND, ...SHIPS, ...PLANES], 0.7),
      buildTime: all(Structures.types, 0.7),
    },
  },
  science: {
    medicine: { troops: 1.08, growth: 1.08 },
    education: { research: 1.25 },
    espionage: { ability: "espionage" },
    propaganda: { ability: "propaganda" },
    rocketry: { unlocks: [UnitType.MissileSilo, UnitType.AtomBomb] },
    nuclear: {
      unlocks: [UnitType.HydrogenBomb, UnitType.MIRV],
      cost: all(BOMBS, 0.8),
    },
  },
} as const satisfies Record<ResearchBranch, Record<string, TechEffects>>;

export type TechId = {
  [B in ResearchBranch]: keyof (typeof RESEARCH_TREE)[B];
}[ResearchBranch];

export interface Tech {
  /** Position in TECHS; what players' research is stored and sent as. */
  index: number;
  id: TechId;
  branch: ResearchBranch;
  /** 1 to TIERS_PER_BRANCH. */
  tier: number;
  effects: TechEffects;
}

/** All techs, branch by branch: index = branch * TIERS_PER_BRANCH + tier - 1. */
export const TECHS: readonly Tech[] = RESEARCH_BRANCHES.flatMap((branch, b) =>
  Object.entries(RESEARCH_TREE[branch]).map(([id, effects], i) => ({
    index: b * TIERS_PER_BRANCH + i,
    id: id as TechId,
    branch,
    tier: i + 1,
    effects,
  })),
);

const BY_ID = new Map(TECHS.map((t) => [t.id, t]));
export function tech(id: TechId): Tech {
  return BY_ID.get(id)!;
}

/** Units that need a tech, whoever has it. */
export const LOCKED_UNITS: ReadonlyMap<UnitType, Tech> = new Map(
  TECHS.flatMap((t) =>
    (t.effects.unlocks ?? []).map((u): [UnitType, Tech] => [u, t]),
  ),
);

// A player's researched techs are one number, a bit per tech (30 fit).

export function hasTech(techs: number, index: number): boolean {
  return (techs & (1 << index)) !== 0;
}

export function techMask(ids: readonly TechId[]): number {
  return ids.reduce((mask, id) => mask | (1 << tech(id).index), 0);
}

export function techCount(techs: number): number {
  return TECHS.filter((t) => hasTech(techs, t.index)).length;
}

/** The next tech still missing on the way to `goal`, null once it is known. */
export function nextTechTowards(techs: number, goal: number): Tech | null {
  if (hasTech(techs, goal)) return null;
  const first = goal - (goal % TIERS_PER_BRANCH);
  for (let i = first; i <= goal; i++) {
    if (!hasTech(techs, i)) return TECHS[i];
  }
  return null;
}

/** What all of a player's techs add up to. */
export interface TechBonuses extends Required<
  Omit<TechEffects, "unlocks" | "ability">
> {
  unlocked: ReadonlySet<UnitType>;
  abilities: ReadonlySet<TechAbility>;
}

const cache = new Map<number, TechBonuses>();

export function techBonuses(techs: number): TechBonuses {
  const cached = cache.get(techs);
  if (cached !== undefined) return cached;
  const known = TECHS.filter((t) => hasTech(techs, t.index)).map(
    (t) => t.effects,
  );
  const product = (key: NumberKey) =>
    known.reduce((total, e) => total * (e[key] ?? 1), 1);
  const sum = (key: "trainSpeed" | "boats") =>
    known.reduce((total, e) => total + (e[key] ?? 0), 0);
  const perUnit = (key: UnitKey) => {
    const total: UnitFactors = {};
    for (const e of known) {
      for (const [type, factor] of Object.entries(e[key] ?? {})) {
        const unit = type as UnitType;
        total[unit] = (total[unit] ?? 1) * factor;
      }
    }
    return total;
  };
  const bonuses: TechBonuses = {
    troops: product("troops"),
    growth: product("growth"),
    gold: product("gold"),
    trade: product("trade"),
    trains: product("trains"),
    research: product("research"),
    attackSpeed: product("attackSpeed"),
    attackLosses: product("attackLosses"),
    enemyPosts: product("enemyPosts"),
    ownPosts: product("ownPosts"),
    trainSpeed: sum("trainSpeed"),
    boats: sum("boats"),
    cost: perUnit("cost"),
    buildTime: perUnit("buildTime"),
    damage: perUnit("damage"),
    damageTaken: perUnit("damageTaken"),
    range: perUnit("range"),
    speed: perUnit("speed"),
    unlocked: new Set(known.flatMap((e) => e.unlocks ?? [])),
    abilities: new Set(
      known.flatMap((e) => (e.ability === undefined ? [] : [e.ability])),
    ),
  };
  cache.set(techs, bonuses);
  return bonuses;
}

type NumberKey =
  | "troops"
  | "growth"
  | "gold"
  | "trade"
  | "trains"
  | "research"
  | "attackSpeed"
  | "attackLosses"
  | "enemyPosts"
  | "ownPosts";
type UnitKey =
  | "cost"
  | "buildTime"
  | "damage"
  | "damageTaken"
  | "range"
  | "speed";
