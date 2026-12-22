import {
  Difficulty,
  Duos,
  GameMapType,
  GameMode,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  GameSpeedSchema,
  MAX_BOTS,
  TeamCountConfigSchema,
} from "@openfront/engine-api/Schemas";
import { DOOMSDAY_CLOCK_SPEEDS } from "@openfront/engine-lib/game/DoomsdayClock";
import { z } from "zod";
import type { UserSettings } from "./UserSettings";

export const LOBBY_PRESETS_KEY = "settings.lobbyPresets";
export const MAX_PRESET_NAME_LENGTH = 50;

export const LobbyPresetConfigSchema = z.object({
  gameMap: z.enum(GameMapType),
  useRandomMap: z.boolean().optional(),
  compactMap: z.boolean().optional(),
  difficulty: z.enum(Difficulty),
  gameMode: z.enum(GameMode),
  teamCount: TeamCountConfigSchema,
  bots: z.number().int().min(0).max(MAX_BOTS),
  nations: z
    .union([
      z.number().int().min(0).max(400),
      z.literal("default"),
      z.literal("disabled"),
    ])
    .optional(),
  infiniteGold: z.boolean().optional(),
  donateGold: z.boolean().optional(),
  infiniteTroops: z.boolean().optional(),
  donateTroops: z.boolean().optional(),
  instantBuild: z.boolean().optional(),
  randomSpawn: z.boolean().optional(),
  maxTimer: z.boolean().optional(),
  maxTimerValue: z.number().int().min(1).max(120).optional(),
  disabledUnits: z.enum(UnitType).array().optional(),
  goldMultiplier: z.boolean().optional(),
  goldMultiplierValue: z.number().min(0.1).max(1000).optional(),
  startingGold: z.boolean().optional(),
  startingGoldValue: z.number().min(0.1).max(1000).optional(),
  customAlliances: z.boolean().optional(),
  customAllianceMinutes: z.number().int().min(0).max(15).optional(),
  waterNukes: z.boolean().optional(),
  doomsdayClock: z.boolean().optional(),
  doomsdayClockSpeed: z.enum(DOOMSDAY_CLOCK_SPEEDS).optional(),
  doomsdaySuddenDeathMinutes: z.number().int().min(0).max(120).optional(),
  gameSpeed: GameSpeedSchema.optional(),
  countryMode: z.boolean().optional(),
  research: z.boolean().optional(),
  overtime: z.boolean().optional(),
  overtimeStartMinutes: z.number().int().min(1).max(120).optional(),

  // Host-specific options
  spawnImmunity: z.boolean().optional(),
  spawnImmunityDurationMinutes: z.number().int().min(0).max(120).optional(),
  playerLimit: z.boolean().optional(),
  playerLimitValue: z.number().int().min(2).max(1000).optional(),
  startDelayValue: z.number().int().min(0).max(600).optional(),
  anonymizeNames: z.boolean().optional(),
  whitelistEnabled: z.boolean().optional(),
  allowedPublicIds: z.string().optional(),
  hostCheatsEnabled: z.boolean().optional(),
  hostCheatInfiniteGold: z.boolean().optional(),
  hostCheatInfiniteTroops: z.boolean().optional(),
  hostCheatGoldMultiplier: z.boolean().optional(),
  hostCheatGoldMultiplierValue: z.number().min(0.1).max(1000).optional(),
  hostCheatStartingGold: z.boolean().optional(),
  hostCheatStartingGoldValue: z.number().min(0.1).max(1000).optional(),
});

export type LobbyPresetConfig = z.infer<typeof LobbyPresetConfigSchema>;

export const LobbyPresetSchema = z.object({
  name: z.string().trim().min(1).max(MAX_PRESET_NAME_LENGTH),
  createdAt: z.number().optional(),
  config: LobbyPresetConfigSchema,
});

export type LobbyPreset = z.infer<typeof LobbyPresetSchema>;

// Lenno War: ready-made presets for rounds with friends, listed before the
// player's own saved ones. Slow pace plus overtime (the win bar starts
// dropping at 40 minutes) and a 60 minute timer aim for 45-60 minute rounds.
// The ★ keeps their names apart from presets a player saves.
const FRIENDS_ROUND = {
  difficulty: Difficulty.Medium,
  bots: 0,
  donateGold: true,
  donateTroops: true,
  gameSpeed: "slow",
  research: true,
  overtime: true,
  overtimeStartMinutes: 40,
  maxTimer: true,
  maxTimerValue: 60,
} as const satisfies Partial<LobbyPresetConfig>;

// Battle royale: the Doomsday Clock zone on its slow schedule (10 min grace,
// then waves up to 35% of the map at minute 45), Sudden Death at minute 50
// (only the territory leader survives) and the last side standing wins. The
// 60 minute timer is only a fallback. No overtime: the zone decides.
const BATTLE_ROYALE = {
  difficulty: Difficulty.Medium,
  bots: 0,
  gameSpeed: "slow",
  research: true,
  gameMode: GameMode.FFA,
  teamCount: 2,
  nations: "default",
  doomsdayClock: true,
  doomsdayClockSpeed: "slow",
  doomsdaySuddenDeathMinutes: 50,
  maxTimer: true,
  maxTimerValue: 60,
} as const satisfies Partial<LobbyPresetConfig>;

export const BUILTIN_LOBBY_PRESETS: readonly LobbyPreset[] = [
  {
    name: "★ 2v2 Europa",
    config: {
      ...FRIENDS_ROUND,
      gameMap: GameMapType.Europe,
      gameMode: GameMode.Team,
      teamCount: Duos,
      nations: "disabled",
    },
  },
  {
    name: "★ 2v2 Weltkarte",
    config: {
      ...FRIENDS_ROUND,
      gameMap: GameMapType.World,
      gameMode: GameMode.Team,
      teamCount: Duos,
      nations: "disabled",
    },
  },
  {
    name: "★ Nationen Europa",
    config: {
      ...FRIENDS_ROUND,
      gameMap: GameMapType.Europe,
      gameMode: GameMode.FFA,
      teamCount: 2,
      nations: "default",
      countryMode: true,
    },
  },
  {
    name: "★ Nationen Weltkarte",
    config: {
      ...FRIENDS_ROUND,
      gameMap: GameMapType.World,
      gameMode: GameMode.FFA,
      teamCount: 2,
      nations: "default",
      countryMode: true,
    },
  },
  {
    name: "★ Jeder gegen jeden Europa",
    config: {
      ...FRIENDS_ROUND,
      donateGold: false,
      donateTroops: false,
      gameMap: GameMapType.Europe,
      gameMode: GameMode.FFA,
      teamCount: 2,
      nations: "default",
    },
  },
  {
    name: "★ Jeder gegen jeden Weltkarte",
    config: {
      ...FRIENDS_ROUND,
      donateGold: false,
      donateTroops: false,
      gameMap: GameMapType.World,
      gameMode: GameMode.FFA,
      teamCount: 2,
      nations: "default",
    },
  },
  {
    name: "★ Battle Royale Europa",
    config: { ...BATTLE_ROYALE, gameMap: GameMapType.Europe },
  },
  {
    name: "★ Battle Royale Weltkarte",
    config: { ...BATTLE_ROYALE, gameMap: GameMapType.World },
  },
  {
    name: "★ Battle Royale 2v2 Weltkarte",
    config: {
      ...BATTLE_ROYALE,
      gameMap: GameMapType.World,
      gameMode: GameMode.Team,
      teamCount: Duos,
      nations: "disabled",
      donateGold: true,
      donateTroops: true,
    },
  },
];

/**
 * The presets a lobby offers: the built-in ones first, then the player's
 * own (a saved preset with a built-in's name is hidden behind it).
 */
export function withBuiltinPresets(userPresets: LobbyPreset[]): LobbyPreset[] {
  const builtinNames = new Set(
    BUILTIN_LOBBY_PRESETS.map((p) => p.name.toLowerCase()),
  );
  return [
    ...BUILTIN_LOBBY_PRESETS,
    ...userPresets.filter((p) => !builtinNames.has(p.name.toLowerCase())),
  ];
}

export function isBuiltinPreset(name: string): boolean {
  const key = name.trim().toLowerCase();
  return BUILTIN_LOBBY_PRESETS.some((p) => p.name.toLowerCase() === key);
}

/**
 * Safely parses raw JSON from storage into an array of validated LobbyPreset objects.
 * Returns an empty array if parsing fails, input is null/empty, or no valid presets exist.
 */
export function parseLobbyPresetsJson(rawJson: string | null): LobbyPreset[] {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    const valid: LobbyPreset[] = [];
    for (const item of parsed) {
      const result = LobbyPresetSchema.safeParse(item);
      if (result.success) {
        valid.push(result.data);
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function matchesPresetName(entry: unknown, name: string): boolean {
  if (!entry || typeof entry !== "object") return false;
  const entryName = (entry as { name?: unknown }).name;
  return (
    typeof entryName === "string" &&
    entryName.trim().toLowerCase() === name.toLowerCase()
  );
}

/**
 * Saves or updates a named lobby preset in user settings.
 * Trims and clamps the preset name, updates an existing preset (case-insensitive) or appends a new one,
 * operating on the raw stored array so presets that fail current validation and unknown fields are preserved.
 * Returns the updated valid preset list or null if saving fails.
 */
export function saveLobbyPreset(
  name: string,
  config: LobbyPresetConfig,
  userSettings: UserSettings,
): LobbyPreset[] | null {
  const trimmed = name.trim().slice(0, MAX_PRESET_NAME_LENGTH);
  if (!trimmed) return null;

  const raw =
    typeof userSettings.getRawLobbyPresets === "function"
      ? userSettings.getRawLobbyPresets()
      : userSettings.getLobbyPresets();

  const existingIndex = raw.findIndex((entry) =>
    matchesPresetName(entry, trimmed),
  );

  const existing = existingIndex >= 0 ? raw[existingIndex] : undefined;
  const existingCreatedAt =
    existing &&
    typeof existing === "object" &&
    typeof (existing as { createdAt?: unknown }).createdAt === "number"
      ? (existing as { createdAt: number }).createdAt
      : undefined;

  const updatedPreset: LobbyPreset = {
    name: trimmed,
    createdAt: existingCreatedAt ?? Date.now(),
    config,
  };

  let newRaw: unknown[];
  if (existingIndex >= 0) {
    newRaw = [...raw];
    newRaw[existingIndex] = updatedPreset;
  } else {
    newRaw = [...raw, updatedPreset];
  }

  const success = userSettings.setLobbyPresets(newRaw);
  return success ? userSettings.getLobbyPresets() : null;
}

/**
 * Deletes a named lobby preset from user settings (case-insensitive).
 * Removes only the entry matching the given name from the raw stored array so unrecognized presets are preserved.
 * Persists the updated preset list and returns the valid presets, or returns null if the deletion could not be saved.
 */
export function deleteLobbyPreset(
  name: string,
  userSettings: UserSettings,
): LobbyPreset[] | null {
  const trimmed = name.trim();
  if (!trimmed) return null;

  const raw =
    typeof userSettings.getRawLobbyPresets === "function"
      ? userSettings.getRawLobbyPresets()
      : userSettings.getLobbyPresets();

  const newRaw = raw.filter((entry) => !matchesPresetName(entry, trimmed));
  const success = userSettings.setLobbyPresets(newRaw);
  return success ? userSettings.getLobbyPresets() : null;
}
