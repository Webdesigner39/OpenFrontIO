import {
  Difficulty,
  GameMapSize,
  GameMapType,
  GameType,
  PlayerType,
  Tick,
  UnitInfo,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PlayerLike } from "@openfront/engine-api/game/ReadViews";
import { GameConfig, GameSpeed } from "@openfront/engine-api/Schemas";
import { pow } from "../DetMath";
import {
  countryBorders,
  CountryBorders,
  hasCountries,
} from "../game/CountryBorders";
import { DoomsdayClockSpeed } from "../game/DoomsdayClock";
import { PlacedPoint, placePoints } from "../game/PlacedPoints";
import { assertNever } from "../Util";
import { airUnitStats } from "./AirUnits";
import { COUNTRIES, Country, CountryId } from "./Countries";
import { groundUnitStats } from "./GroundUnits";
import { navalUnitStats } from "./NavalUnits";
import {
  ESPIONAGE_COST,
  LOCKED_UNITS,
  RESEARCH_RATE,
  Tech,
  TechBonuses,
  techBonuses,
  TIERS,
} from "./Research";
import { PointBonuses, pointBonuses } from "./StrategicPoints";
import { TRENCH } from "./Trenches";

export interface NukeMagnitude {
  inner: number;
  outer: number;
}

const DEFAULT_SPAWN_IMMUNITY_TICKS = 5 * 10;

/** SAM launcher construction duration in ticks (non-instant-build). */
export const SAM_CONSTRUCTION_TICKS = 30 * 10;

// Doomsday Clock tunables (anti-stall). Off unless enabled in GameConfig.
// Times in seconds. The required map share rises in waves (levels + times in
// DoomsdayClock.ts, chosen by `speed`). A side caught below the bar gets a
// warnSeconds cooldown ("Danger, decay in Xs"), then troops bleed DOWN TO A
// FLOOR (drainFloorPercent of max), not to zero: the warn (30s) + the linear
// drain (~90s from full troops, sooner with fewer troops or a shrinking
// territory) make ~2 minutes from caught to the floor. A doomed side is crippled
// to 5% of max, not eliminated, so a brief dip below the bar is recoverable (the
// drain stops the moment it climbs back); the rising bar still guarantees a
// finish by squeezing territory and leaving the doomed side easy to conquer.
const DOOMSDAY_CLOCK_DEFAULTS = {
  enabled: false,
  speed: "normal" as DoomsdayClockSpeed,
  // Lenno War: game minute Sudden Death starts (0 = off). From then on only
  // the territory leader is safe; everyone else is doomed as if below the bar.
  suddenDeathMinutes: 0,
  warnSeconds: 30, // cooldown (the flashing danger cue) before decay begins
  drainStartPercent: 2, // starts bleeding at once (already beats troop income)
  drainMaxPercent: 5,
  drainRampSeconds: 90, // ramps LINEARLY to the max over this long
  drainFloorPercent: 5, // drain settles here: crippled to 5% of max, never wiped
  // The floor decays start -> drainFloorPercent over floorDecaySeconds, leaving
  // one comeback window with a usable army. It must not be permanent: maxTroops is
  // sublinear (~100k at one tile), so a fixed 40% is ~40k troops on a single tile.
  floorStartPercent: 40,
  floorDecaySeconds: 90,
  // TERRITORY ROT — the finisher, since the drain never kills. rotDeathSeconds is
  // a DEADLINE, not a rate: the territory is gone this long after the skull
  // appeared, whatever it holds. 0 disables rot. Timeline:
  //
  //   0s    skull blinks, warn countdown
  //   30s   skull steady, troops draining              (warnSeconds)
  //   120s  floor at 5%, territory rotting, skull RED  (warn + floorDecay)
  //   150s  nothing left, eliminated                   (rotDeathSeconds)
  rotDeathSeconds: 150,
  // Grainy opening: pinholes across this share of the territory before the holes
  // grow together. Held to a third of the rot window, so shortening the window
  // shortens this too: at 20s the speckle WAS the death rather than its opening.
  rotGrainSeconds: 10,
  rotSpecklePercent: 15,
  // Warships bleed on their OWN gentler start + a STEEP (convex) ramp to a much
  // higher ceiling. A ship caught when its side is first doomed lasts about as
  // long as troops (the low start + no income ≈ the troop net rate), but the rate
  // curves up sharply (warshipDrainCurveExponent), so once a side has been under
  // the clock the full ramp, ships drop to the same floor in ~2s (50%/s), not
  // sunk. Ships only.
  warshipDrainStartPercent: 1,
  warshipDrainMaxPercent: 50,
  warshipDrainCurveExponent: 8, // >1 = convex: stays gentle early, then spikes
};

// Share of the land a side must hold to win, in every game mode.
const PERCENT_TILES_OWNED_TO_WIN = 80;

// Overtime tunables (anti-stalemate). Off unless enabled in GameConfig.
// After startMinutes the percentage of tiles required to win falls from the
// base by dropPercentPerMinute, with no floor: the bar keeps sinking until the
// leading side crosses it, so a stalled game always ends. Only `enabled` and
// `startMinutes` are wire-configurable.
const OVERTIME_DEFAULTS = {
  enabled: false,
  startMinutes: 30,
  dropPercentPerMinute: 2,
};

// Lenno War: how fast the economy and expansion run per lobby gameSpeed.
// 1 = upstream pace. Troop growth, gold income and land expansion are
// multiplied by it; construction durations are divided by it. Unit movement,
// cooldowns and timers are deliberately untouched so the game does not feel
// like slow motion.
export const GAME_PACE: Readonly<Record<GameSpeed, number>> = {
  normal: 1,
  slow: 0.5,
  veryslow: 0.35,
};

const NO_POINTS: readonly PlacedPoint[] = [];

export class Config {
  private unitInfoCache = new Map<UnitType, UnitInfo>();
  constructor(
    protected _gameConfig: GameConfig,
    private _isReplay: boolean,
    public readonly listed: boolean = false,
    private _spectator: boolean = false,
  ) {}

  isReplay(): boolean {
    return this._isReplay;
  }

  /** True when the player joined the lobby as a spectator (watch-only). */
  isIntentionalSpectator(): boolean {
    return this._spectator;
  }

  traitorDefenseDebuff(): number {
    return 0.5;
  }
  traitorDuration(): number {
    return 30 * 10; // 30 seconds
  }

  // Doomsday Clock config, resolved against defaults. One read per tick.
  doomsdayClockConfig(): typeof DOOMSDAY_CLOCK_DEFAULTS {
    const c = this._gameConfig.doomsdayClock;
    const d = DOOMSDAY_CLOCK_DEFAULTS;
    return {
      enabled: c?.enabled ?? d.enabled,
      speed: c?.speed ?? d.speed,
      suddenDeathMinutes: c?.suddenDeathMinutes ?? d.suddenDeathMinutes,
      // Drain/warn tuning is internal (not wire-configurable): always defaults.
      warnSeconds: d.warnSeconds,
      drainStartPercent: d.drainStartPercent,
      drainMaxPercent: d.drainMaxPercent,
      drainRampSeconds: d.drainRampSeconds,
      drainFloorPercent: d.drainFloorPercent,
      floorStartPercent: d.floorStartPercent,
      floorDecaySeconds: d.floorDecaySeconds,
      rotDeathSeconds: d.rotDeathSeconds,
      rotGrainSeconds: d.rotGrainSeconds,
      rotSpecklePercent: d.rotSpecklePercent,
      warshipDrainStartPercent: d.warshipDrainStartPercent,
      warshipDrainMaxPercent: d.warshipDrainMaxPercent,
      warshipDrainCurveExponent: d.warshipDrainCurveExponent,
    };
  }
  // Overtime config, resolved against defaults.
  overtimeConfig(): typeof OVERTIME_DEFAULTS {
    const c = this._gameConfig.overtime;
    const d = OVERTIME_DEFAULTS;
    return {
      enabled: c?.enabled ?? d.enabled,
      startMinutes: c?.startMinutes ?? d.startMinutes,
      // The drop rate is internal (not wire-configurable): always the default.
      dropPercentPerMinute: d.dropPercentPerMinute,
    };
  }
  spawnImmunityDuration(): Tick {
    return (
      this._gameConfig.spawnImmunityDuration ?? DEFAULT_SPAWN_IMMUNITY_TICKS
    );
  }
  nationSpawnImmunityDuration(): Tick {
    return DEFAULT_SPAWN_IMMUNITY_TICKS;
  }
  hasExtendedSpawnImmunity(): boolean {
    return this.spawnImmunityDuration() > DEFAULT_SPAWN_IMMUNITY_TICKS;
  }

  gameConfig(): GameConfig {
    return this._gameConfig;
  }

  /** Lenno War: economy/expansion multiplier for this game (see GAME_PACE). */
  gamePace(): number {
    return GAME_PACE[this._gameConfig.gameSpeed ?? "normal"];
  }

  /** Nations mode: players lead real countries (Countries.ts). */
  countryMode(): boolean {
    return (
      this._gameConfig.countryMode === true &&
      hasCountries(this._gameConfig.gameMap)
    );
  }

  /** The original borders of this game's countries, null outside nations mode. */
  countryBorders(): CountryBorders | null {
    if (!this.countryMode()) return null;
    return countryBorders(
      this._gameConfig.gameMap,
      this._gameConfig.gameMapSize === GameMapSize.Compact,
    );
  }

  /** The country a player leads, with its strengths and weaknesses. */
  countryOf(player: PlayerLike): Country | null {
    const id = player.country?.() ?? null;
    if (id === null) return null;
    return COUNTRIES[id as CountryId] ?? null;
  }

  /** The strategic points on this game's map; part of nations mode. */
  strategicPoints(): readonly PlacedPoint[] {
    const borders = this.countryBorders();
    return borders === null
      ? NO_POINTS
      : placePoints(borders, this.researchMode());
  }

  /** What the strategic points a player holds add up to; neutral without any. */
  points(player: PlayerLike): PointBonuses {
    return pointBonuses(player.strategicPoints?.() ?? 0);
  }

  /** Whether this game is played with the research tree (Research.ts). */
  researchMode(): boolean {
    return this._gameConfig.research === true;
  }

  /** What a player's researched techs add up to; all neutral without any. */
  techs(player: PlayerLike): TechBonuses {
    return techBonuses(player.techs?.() ?? 0);
  }

  /** Research points a player earns per minute, a whole number. */
  researchPerMinute(player: PlayerLike): number {
    const levels = (type: UnitType) =>
      player
        .units(type)
        .reduce((sum, u) => sum + (u.isUnderConstruction() ? 0 : u.level()), 0);
    const r = RESEARCH_RATE;
    const points =
      r.base +
      r.perCityLevel * Math.min(levels(UnitType.City), r.maxCityLevels) +
      r.perUniversityLevel *
        Math.min(levels(UnitType.University), r.maxUniversityLevels);
    return Math.round(points * this.researchFactor(player));
  }

  /** Points a tech costs a player; less if spies can copy it. */
  techPrice(player: PlayerLike, tech: Tech, enemyKnowsIt = false): number {
    const field = this.countryOf(player)?.research?.[tech.branch] ?? 1;
    const spies = enemyKnowsIt ? ESPIONAGE_COST : 1;
    return Math.round((TIERS[tech.tier - 1].points * spies) / field);
  }

  /** Ticks a tech takes a player. */
  techTicks(player: PlayerLike, tech: Tech): number {
    const field = this.countryOf(player)?.research?.[tech.branch] ?? 1;
    return Math.round(
      (TIERS[tech.tier - 1].seconds * 10) /
        (field * this.researchFactor(player)),
    );
  }

  private researchFactor(player: PlayerLike): number {
    return (
      this.techs(player).research *
      this.points(player).research *
      (this.countryOf(player)?.research?.all ?? 1)
    );
  }

  /** The tech a player still needs before they can build this, if any. */
  missingTech(type: UnitType, player: PlayerLike): Tech | null {
    if (!this.researchMode()) return null;
    const tech = LOCKED_UNITS.get(type);
    if (tech === undefined || this.techs(player).unlocked.has(type)) {
      return null;
    }
    return tech;
  }

  /** Disabled in this game, or not researched by this player yet. */
  isUnitUnavailable(type: UnitType, player: PlayerLike): boolean {
    return this.isUnitDisabled(type) || this.missingTech(type, player) !== null;
  }

  private countryTroops(player: PlayerLike): number {
    const troops = this.countryOf(player)?.troops ?? 1;
    if (typeof troops === "number") return troops;
    return this._gameConfig.gameMap === GameMapType.Europe
      ? troops.Europe
      : troops.World;
  }

  // Construction time for a base duration in ticks, stretched by the pace.
  private buildTicks(baseTicks: number): number {
    if (this.instantBuild()) return 0;
    return Math.round(baseTicks / this.gamePace());
  }

  cityTroopIncrease(): number {
    return 250_000;
  }
  msPerTick(): number {
    return 100;
  }
  SAMCooldown(): number {
    return 90;
  }
  SiloCooldown(): number {
    return 90;
  }

  /** How far to either side of its line a trench protects (Trenches.ts). */
  defensePostRange(): number {
    return TRENCH.reach;
  }

  isUnitDisabled(unitType: UnitType): boolean {
    if (unitType === UnitType.University && !this.researchMode()) return true;
    return this._gameConfig.disabledUnits?.includes(unitType) ?? false;
  }
  instantBuild(): boolean {
    return this._gameConfig.instantBuild;
  }
  disableAlliances(): boolean {
    // customAllianceDuration === 0 disables alliances (the "custom alliances"
    // control at 0). The legacy boolean is still honored for older configs.
    return (
      this._gameConfig.customAllianceDuration === 0 ||
      (this._gameConfig.disableAlliances ?? false)
    );
  }
  isRandomSpawn(): boolean {
    return this._gameConfig.randomSpawn;
  }
  infiniteTroops(): boolean {
    return this._gameConfig.infiniteTroops;
  }
  donateTroops(): boolean {
    return this._gameConfig.donateTroops;
  }
  trainStationMaxRange(): number {
    return 110;
  }

  unitInfo(type: UnitType): UnitInfo {
    const cached = this.unitInfoCache.get(type);
    if (cached !== undefined) {
      return cached;
    }

    let info: UnitInfo;
    switch (type) {
      case UnitType.Warship:
        info = { maxHealth: 1000 };
        break;
      case UnitType.Shell:
        info = { damage: 250 };
        break;
      case UnitType.Port:
        info = {
          constructionDuration: this.buildTicks(5 * 10),
          upgradable: true,
        };
        break;
      case UnitType.MissileSilo:
        info = {
          constructionDuration: this.buildTicks(10 * 10),
          upgradable: true,
        };
        break;
      case UnitType.DefensePost:
        info = {
          constructionDuration: this.buildTicks(5 * 10),
          upgradable: true, // up to TRENCH.maxLevel
        };
        break;
      case UnitType.SAMLauncher:
        info = {
          constructionDuration: this.buildTicks(SAM_CONSTRUCTION_TICKS),
          upgradable: true,
        };
        break;
      case UnitType.University:
      case UnitType.Airfield:
        info = {
          constructionDuration: this.buildTicks(5 * 10),
          upgradable: true,
        };
        break;
      case UnitType.City:
      case UnitType.Factory:
        info = {
          constructionDuration: this.buildTicks(2 * 10),
          upgradable: true,
        };
        break;
      case UnitType.TransportShip:
      case UnitType.SAMMissile:
      case UnitType.AtomBomb:
      case UnitType.HydrogenBomb:
      case UnitType.MIRV:
      case UnitType.MIRVWarhead:
      case UnitType.TradeShip:
      case UnitType.Train:
        info = {};
        break;
      case UnitType.Tank:
        info = { maxHealth: groundUnitStats(type).maxHealth };
        break;
      case UnitType.Destroyer:
      case UnitType.Submarine:
        info = { maxHealth: navalUnitStats(type).maxHealth };
        break;
      case UnitType.ReconDrone:
      case UnitType.Fighter:
      case UnitType.CombatDrone:
      case UnitType.Bomber:
        info = { maxHealth: airUnitStats(type).maxHealth };
        break;
      default:
        assertNever(type);
    }

    this.unitInfoCache.set(type, info);
    return info;
  }

  private hasInfiniteTroopsFor(player: PlayerLike): boolean {
    if (this.infiniteTroops()) return true;
    return (
      (this._gameConfig.hostCheats?.infiniteTroops ?? false) &&
      player.isLobbyCreator()
    );
  }
  deletionMarkDuration(): Tick {
    return 30 * 10;
  }

  deleteUnitCooldown(): Tick {
    return 30 * 10;
  }
  allianceRequestDuration(): Tick {
    return 20 * 10;
  }
  allianceDuration(): Tick {
    // Host can set a custom alliance duration in minutes (1-15); 0 disables
    // alliances (see disableAlliances). Falls back to the 5 minute default.
    const m = this._gameConfig.customAllianceDuration;
    if (typeof m === "number" && m > 0) return m * 60 * 10;
    return 300 * 10; // 5 minutes.
  }

  // The win bar in tenths of a percent (800 = 80.0%). Integer math, so the
  // sim's check is exact; a host can set the base to any tenth (see
  // GameConfig.winThresholdTenths).
  percentageTilesOwnedToWinTenths(elapsedGameSeconds: number): number {
    const base =
      this._gameConfig.winThresholdTenths ?? PERCENT_TILES_OWNED_TO_WIN * 10;
    const sd = this.overtimeConfig();
    if (!sd.enabled) {
      return base;
    }
    // Whole seconds only: elapsedGameSeconds is ticks/10 and can carry a
    // fractional part. The bar moves in WHOLE percentage points (one step
    // every 60/dropPercentPerMinute seconds), so the HUD shows exactly the
    // integer the sim checks — and integer math is trivially deterministic.
    const secondsPastStart =
      Math.floor(elapsedGameSeconds) - sd.startMinutes * 60;
    if (secondsPastStart <= 0) {
      return base;
    }
    return Math.max(
      0,
      base - Math.floor((secondsPastStart * sd.dropPercentPerMinute) / 60) * 10,
    );
  }

  // The same bar as a percentage, for display (80, or 75.5 for a custom one).
  percentageTilesOwnedToWin(elapsedGameSeconds: number): number {
    return this.percentageTilesOwnedToWinTenths(elapsedGameSeconds) / 10;
  }
  armyLimitWarningThreshold(): number {
    return 0.8;
  }
  numSpawnPhaseTurns(): number {
    if (this._gameConfig.gameType === GameType.Singleplayer) {
      return 100;
    }
    if (this.isRandomSpawn()) {
      return 150;
    }
    return 200;
  }

  maxTroops(player: PlayerLike): number {
    return this.troopCap(player, true);
  }

  /** maxTroops without what cities add */
  maxTroopsWithoutCities(player: PlayerLike): number {
    return this.troopCap(player, false);
  }

  private troopCap(player: PlayerLike, withCities: boolean): number {
    const cityTroops = withCities
      ? player
          .units(UnitType.City)
          .filter((u) => !u.isUnderConstruction())
          .map((city) => city.level())
          .reduce((a, b) => a + b, 0) * this.cityTroopIncrease()
      : 0;
    const maxTroops =
      player.type() === PlayerType.Human && this.hasInfiniteTroopsFor(player)
        ? 1_000_000_000
        : // A city adds the same whatever the country; only land counts more
          // or less.
          (2 *
            (pow(player.numTilesOwned(), 0.6) * 1000 + 50000) *
            this.countryTroops(player) +
            cityTroops) *
          this.techs(player).troops;

    // The tutorial's nation and tribe never spend troops on attacks: at their
    // usual cap they'd bank more than a new player could beat.
    if (this._gameConfig.tutorial && player.type() !== PlayerType.Human) {
      return maxTroops * 0.1;
    }

    if (player.type() === PlayerType.Bot) {
      return maxTroops / 3;
    }

    if (player.type() === PlayerType.Human) {
      return maxTroops;
    }

    switch (this._gameConfig.difficulty) {
      case Difficulty.Easy:
        return maxTroops * 0.5;
      case Difficulty.Medium:
        return maxTroops * 0.75;
      case Difficulty.Hard:
        return maxTroops * 1; // Like humans
      case Difficulty.Impossible:
        return maxTroops * 1.25;
      default:
        assertNever(this._gameConfig.difficulty);
    }
  }

  troopIncreaseRate(player: PlayerLike): number {
    const max = this.maxTroops(player);

    let toAdd = 10 + pow(player.troops(), 0.73) / 4;

    const ratio = 1 - player.troops() / max;
    toAdd *= ratio;
    toAdd *=
      this.gamePace() *
      (this.countryOf(player)?.growth ?? 1) *
      this.techs(player).growth *
      this.points(player).growth;

    if (player.type() === PlayerType.Bot) {
      toAdd *= 0.5;
    }

    if (player.type() === PlayerType.Nation) {
      switch (this._gameConfig.difficulty) {
        case Difficulty.Easy:
          toAdd *= 0.9;
          break;
        case Difficulty.Medium:
          toAdd *= 0.95;
          break;
        case Difficulty.Hard:
          toAdd *= 1; // Like humans
          break;
        case Difficulty.Impossible:
          toAdd *= 1.05;
          break;
        default:
          assertNever(this._gameConfig.difficulty);
      }
    }

    return Math.min(player.troops() + toAdd, max) - player.troops();
  }

  nukeMagnitudes(unitType: UnitType): NukeMagnitude {
    switch (unitType) {
      case UnitType.MIRVWarhead:
        return { inner: 12, outer: 18 };
      case UnitType.AtomBomb:
        // The onboarding tutorial's nukes hurt without wiping out a new
        // player's small territory.
        if (this._gameConfig.tutorial) return { inner: 8, outer: 16 };
        return { inner: 12, outer: 30 };
      case UnitType.HydrogenBomb:
        return { inner: 80, outer: 100 };
    }
    throw new Error(`Unknown nuke type: ${unitType}`);
  }

  // Weighted tiles of a player's territory (inner circle 1, outer ring 0.5)
  // a nuke must cover before it breaks the alliance.
  nukeAllianceBreakThreshold(unitType: UnitType): number {
    return unitType === UnitType.HydrogenBomb ? 1000 : 150;
  }

  samRange(level: number): number {
    // rational growth function (level 1 = 70, level 5 just above hydro range, asymptotically approaches 150)
    return this.maxSamRange() - 480 / (level + 5);
  }

  maxSamRange(): number {
    return 150;
  }

  structureMinDist(): number {
    return 15;
  }

  /** Max-health boost per veterancy level, as an integer percent of base max
   *  health. Integer-only to keep the engine deterministic (no float constants). */
  warshipVeterancyHealthBonus(): number {
    return 20;
  }

  allianceExtensionPromptOffset(): number {
    return 300; // 30 seconds before expiration
  }
}
