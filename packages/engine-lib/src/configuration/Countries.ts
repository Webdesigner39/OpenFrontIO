import { UnitType } from "@openfront/engine-api/game/GameTypes";
import type { ResearchBranch, TechId } from "./Research";

/**
 * Lenno War, nations mode: every playable country, all numbers in one place.
 *
 * HOW TO BALANCE: every value is a factor, 1 means "like everyone else".
 *   1.2 = 20 % more, 0.8 = 20 % less. Leave a line out and it stays 1.
 *   - troops       how big the army can get
 *   - growth       how fast troops come back
 *   - gold         all income
 *   - trade        extra factor for trade ships only
 *   - trains       extra factor for trains only
 *   - attackSpeed  how fast its own attacks advance
 *   - cost         price per unit type (0.8 = 20 % cheaper)
 *   - buildTime    build time per structure type (0.5 = twice as fast)
 *   - damage       damage its units deal, per unit type
 *   - home         only for land inside the country's original borders, while
 *                  the country still owns it: attackers advance slower
 *                  (slow 1.3 = 30 % slower) and lose more (losses 1.2 = 20 %
 *                  more). noTanks: enemy tanks don't speed up attacks there.
 *   - research     how fast it researches, per branch or "all": 1.25 = a tech
 *                  costs 20 % fewer points and less time
 *   - techs        what it knows from the start (games with research only).
 *                  Never leave out a lower tier of the same branch.
 *   - start        its capital first, then its other real cities, factories
 *                  and ports by latitude and longitude. The round begins with
 *                  the capital and the nearest factory and port that fit on
 *                  the land around it (COUNTRY_START).
 *
 * A country is playable on a map if CountryBorders.gen.ts has its borders
 * there. The texts players read are in resources/lang (country.<id>.*).
 */
export type CountryId =
  | "us"
  | "ru"
  | "de"
  | "pt"
  | "au"
  | "br"
  | "jp"
  | "eg"
  | "fr"
  | "gb"
  | "it"
  | "tr";

export type CountryStructure = UnitType.City | UnitType.Factory | UnitType.Port;

export interface StartStructure {
  type: CountryStructure;
  lat: number;
  lon: number;
  level: number;
}

export interface Country {
  /** The name an AI plays it under. */
  name: string;
  /** File in resources/flags. */
  flag: string;
  /** One number, or one per map where the country's share of it differs. */
  troops?: number | { World: number; Europe: number };
  growth?: number;
  gold?: number;
  trade?: number;
  trains?: number;
  attackSpeed?: number;
  cost?: Partial<Record<UnitType, number>>;
  buildTime?: Partial<Record<CountryStructure, number>>;
  damage?: Partial<Record<UnitType, number>>;
  home?: { slow: number; losses: number; noTanks?: boolean };
  research?: Partial<Record<ResearchBranch | "all", number>>;
  techs: TechId[];
  start: StartStructure[];
}

const city = (lat: number, lon: number, level = 1): StartStructure => ({
  type: UnitType.City,
  lat,
  lon,
  level,
});
const factory = (lat: number, lon: number, level = 1): StartStructure => ({
  type: UnitType.Factory,
  lat,
  lon,
  level,
});
const port = (lat: number, lon: number, level = 1): StartStructure => ({
  type: UnitType.Port,
  lat,
  lon,
  level,
});

/**
 * How a round begins: every country holds only the land around its capital,
 * the same amount for all, and has to take the rest of its old land itself.
 */
export const COUNTRY_START = {
  /** Land it keeps: one part in this many of all land on the map. */
  landShare: 900,
  /** Army, compared to an ordinary start without countries. */
  troops: 2,
  /** Highest level its capital can have. */
  capitalLevel: 2,
} as const;

export const COUNTRIES: Record<CountryId, Country> = {
  // Money, distance and the strongest air force.
  us: {
    name: "United States",
    flag: "us",
    gold: 1.3,
    cost: {
      [UnitType.SAMLauncher]: 0.75,
      [UnitType.Airfield]: 0.75,
      [UnitType.CombatDrone]: 0.8,
      [UnitType.Bomber]: 0.8,
    },
    damage: { [UnitType.Fighter]: 1.2, [UnitType.Bomber]: 1.2 },
    growth: 0.9,
    research: { air: 1.25 },
    techs: ["income", "reconDrones", "airDefense"],
    start: [
      city(40.7, -74.5, 1), // New York
      city(41.9, -88, 1), // Chicago
      city(34.1, -117.5, 1), // Los Angeles
      factory(42.2, -83.8), // Detroit
      factory(32.8, -96.8), // Dallas
      port(36.8, -76.3), // Norfolk
      port(37.8, -122.4), // San Francisco
    ],
  },
  // A huge army that is slow to equip.
  ru: {
    name: "Russia",
    flag: "ru",
    troops: { World: 1.3, Europe: 0.6 },
    gold: 0.85,
    cost: {
      [UnitType.DefensePost]: 0.7,
      [UnitType.Warship]: 1.3,
      [UnitType.Destroyer]: 1.3,
      [UnitType.Submarine]: 1.3,
    },
    buildTime: {
      [UnitType.City]: 1.4,
      [UnitType.Factory]: 1.4,
      [UnitType.Port]: 1.4,
    },
    damage: {
      [UnitType.Warship]: 0.85,
      [UnitType.Destroyer]: 0.85,
      [UnitType.Submarine]: 0.85,
    },
    home: { slow: 1.35, losses: 1.35 }, // winter
    research: { land: 1.25 },
    techs: ["equipment", "medicine", "reconDrones"],
    start: [
      city(55.75, 37.6, 2), // Moscow
      city(59.6, 31, 1), // Saint Petersburg
      city(55, 82.9, 1), // Novosibirsk
      factory(56.3, 44), // Nizhny Novgorod
      factory(56.8, 60.6), // Yekaterinburg
      port(43.1, 131.9), // Vladivostok
    ],
  },
  // Industry and tanks, with neighbours on every side.
  de: {
    name: "Germany",
    flag: "de",
    trains: 1.25,
    cost: { [UnitType.Tank]: 0.75, [UnitType.Factory]: 0.8 },
    buildTime: { [UnitType.Factory]: 0.7 },
    damage: { [UnitType.Tank]: 1.25 },
    home: { slow: 0.9, losses: 1 }, // open on all sides
    research: { land: 1.25, economy: 1.1 },
    techs: ["equipment", "armor", "income"],
    start: [
      city(52.5, 13.4, 2), // Berlin
      city(48.2, 11.6, 1), // Munich
      city(50.1, 8.7, 1), // Frankfurt
      factory(51.4, 7), // Essen
      factory(48.8, 9.4), // Stuttgart
      factory(51.2, 12.4), // Leipzig
      port(53.8, 8.9), // Hamburg
    ],
  },
  // Sea power and trade, weak on land.
  pt: {
    name: "Portugal",
    flag: "pt",
    troops: 0.9,
    trade: 1.5,
    cost: {
      [UnitType.Port]: 0.7,
      [UnitType.Warship]: 0.75,
      [UnitType.Destroyer]: 0.75,
      [UnitType.Submarine]: 0.75,
      [UnitType.Tank]: 1.25,
    },
    buildTime: { [UnitType.Port]: 0.5 },
    damage: { [UnitType.Destroyer]: 1.2, [UnitType.Tank]: 0.85 },
    attackSpeed: 0.9,
    research: { navy: 1.25 },
    techs: ["fasterShips", "seaMines", "income"],
    start: [
      city(38.8, -9, 3), // Lisbon
      city(41.1, -8.3, 2), // Porto
      port(38.6, -9.2, 2), // Lisbon
      port(41.2, -8.7), // Porto
      port(37.1, -8.2), // Faro
    ],
  },
  // An island fortress with few people.
  au: {
    name: "Australia",
    flag: "au",
    troops: 0.9,
    growth: 0.8,
    gold: 1.2,
    cost: { [UnitType.Submarine]: 0.6 },
    damage: { [UnitType.Submarine]: 1.25 },
    home: { slow: 1.15, losses: 1.25 },
    research: { navy: 1.25 },
    techs: ["fasterShips", "seaMines", "medicine"],
    start: [
      city(-33.8, 150.8, 1), // Sydney
      city(-37.6, 145, 1), // Melbourne
      factory(-34.7, 138.8), // Adelaide
      port(-32, 115.8), // Perth
      port(-27.4, 153.1), // Brisbane
    ],
  },
  // Vast and rich, but hardly developed.
  br: {
    name: "Brazil",
    flag: "br",
    gold: 1.2,
    attackSpeed: 0.85,
    buildTime: { [UnitType.City]: 1.25, [UnitType.Factory]: 1.4 },
    trains: 0.8,
    home: { slow: 1.15, losses: 1.15, noTanks: true }, // jungle
    research: { economy: 1.25 },
    techs: ["income", "medicine", "equipment"],
    start: [
      city(-23.5, -46.8, 2), // São Paulo
      city(-15.8, -47.9, 1), // Brasília
      port(-22.9, -43.3), // Rio de Janeiro
    ],
  },
  // The best technology, but everything comes by sea.
  jp: {
    name: "Japan",
    flag: "jp",
    gold: 0.8,
    trade: 1.4,
    cost: { [UnitType.Destroyer]: 0.8, [UnitType.Warship]: 0.8 },
    buildTime: {
      [UnitType.City]: 0.7,
      [UnitType.Factory]: 0.7,
      [UnitType.Port]: 0.7,
    },
    damage: {
      [UnitType.Warship]: 1.2,
      [UnitType.Destroyer]: 1.2,
      [UnitType.Tank]: 1.1,
    },
    research: { all: 1.15 },
    techs: ["fasterShips", "medicine", "education"],
    start: [
      city(35.8, 139.6, 3), // Tokyo
      city(34.8, 135.6, 1), // Osaka
      factory(35.2, 137), // Nagoya
      port(35.4, 139.8, 2), // Yokohama
      port(33.6, 130.4), // Fukuoka
    ],
  },
  // Desert around the canal; the trade bonus stands in for the Suez toll.
  eg: {
    name: "Egypt",
    flag: "eg",
    gold: 0.8,
    trade: 1.2, // on top of the Suez toll (StrategicPoints.ts)
    home: { slow: 1.35, losses: 1.2 }, // desert
    research: { navy: 1.25 },
    techs: ["fasterShips", "seaMines", "equipment"],
    start: [
      city(30, 31.2, 3), // Cairo
      city(30.8, 30.6, 1), // Nile delta
      factory(30.5, 31.6), // Zagazig
      port(31.2, 29.9), // Alexandria
      port(31.2, 32.3), // Port Said
    ],
  },
  // The four below are played on the Europe map only.
  fr: {
    name: "France",
    flag: "fr",
    growth: 1.1,
    cost: { [UnitType.DefensePost]: 0.6 },
    damage: { [UnitType.DefensePost]: 1.3 },
    attackSpeed: 0.9,
    research: { land: 1.25 },
    techs: ["equipment", "medicine", "income"],
    start: [
      city(48.8, 2.4, 2), // Paris
      city(45.8, 4.8, 1), // Lyon
      factory(50.4, 3), // Lille
      factory(43.7, 1.4), // Toulouse
      port(43.3, 5.4), // Marseille
      port(47.3, -2.1), // Saint-Nazaire
    ],
  },
  gb: {
    name: "United Kingdom",
    flag: "gb",
    troops: 0.9,
    trade: 1.3,
    cost: { [UnitType.Warship]: 0.75, [UnitType.Destroyer]: 0.75 },
    damage: { [UnitType.Warship]: 1.2 },
    home: { slow: 1.1, losses: 1.15 },
    research: { navy: 1.25 },
    techs: ["fasterShips", "seaMines", "reconDrones"],
    start: [
      city(51.6, -0.2, 2), // London
      city(53.5, -2, 1), // Manchester
      factory(52.5, -1.8), // Birmingham
      port(50.9, -1.3), // Southampton
      port(53.4, -3), // Liverpool
      port(55.9, -3.2), // Edinburgh
    ],
  },
  it: {
    name: "Italy",
    flag: "it",
    trade: 1.25,
    buildTime: { [UnitType.City]: 0.75, [UnitType.Port]: 0.75 },
    cost: { [UnitType.Submarine]: 0.75 },
    damage: { [UnitType.Tank]: 0.85 },
    research: { economy: 1.25 },
    techs: ["fasterShips", "income", "railways"],
    start: [
      city(41.9, 12.6, 2), // Rome
      city(45.5, 9.3, 1), // Milan
      factory(45, 7.8), // Turin
      factory(44.5, 11.4), // Bologna
      port(40.8, 14.2), // Naples
      port(44.4, 8.9), // Genoa
    ],
  },
  tr: {
    name: "Türkiye",
    flag: "tr",
    gold: 0.9,
    cost: { [UnitType.DefensePost]: 0.7, [UnitType.Tank]: 0.85 },
    home: { slow: 1.2, losses: 1.1 }, // highlands
    research: { land: 1.25 },
    techs: ["equipment", "armor", "medicine"],
    start: [
      city(41, 29.3, 2), // Istanbul
      city(39.9, 32.8, 1), // Ankara
      factory(40.2, 30), // Bursa
      port(38.4, 27.1), // Izmir
      port(36.8, 34.6), // Mersin
    ],
  },
};
