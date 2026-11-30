import {
  Duos,
  GameMapType,
  GameMode,
} from "@openfront/engine-api/game/GameTypes";
import { describe, expect, it } from "vitest";
import {
  BUILTIN_LOBBY_PRESETS,
  isBuiltinPreset,
  LobbyPreset,
  LobbyPresetSchema,
  withBuiltinPresets,
} from "../../src/client/LobbyPresets";

const userPreset = (name: string): LobbyPreset => ({
  name,
  config: {
    gameMap: GameMapType.Asia,
    difficulty: BUILTIN_LOBBY_PRESETS[0].config.difficulty,
    gameMode: GameMode.FFA,
    teamCount: 2,
    bots: 10,
  },
});

describe("Lenno War built-in lobby presets", () => {
  it("are all valid presets", () => {
    for (const preset of BUILTIN_LOBBY_PRESETS) {
      expect(LobbyPresetSchema.safeParse(preset).success, preset.name).toBe(
        true,
      );
    }
  });

  it("include 2v2 on Europe and the world map, slow and without bots", () => {
    const duos = BUILTIN_LOBBY_PRESETS.filter(
      (p) => p.config.gameMode === GameMode.Team && p.config.teamCount === Duos,
    );
    const duoMaps = new Set(duos.map((p) => p.config.gameMap));
    expect(duoMaps.has(GameMapType.Europe)).toBe(true);
    expect(duoMaps.has(GameMapType.World)).toBe(true);
    for (const p of BUILTIN_LOBBY_PRESETS) {
      expect(p.config.gameSpeed).toBe("slow");
      expect(p.config.bots).toBe(0);
    }
  });

  it("battle royale presets use the zone with Sudden Death", () => {
    const br = BUILTIN_LOBBY_PRESETS.filter((p) =>
      p.name.includes("Battle Royale"),
    );
    expect(br.length).toBeGreaterThanOrEqual(3);
    for (const p of br) {
      expect(p.config.doomsdayClock).toBe(true);
      expect(p.config.doomsdaySuddenDeathMinutes).toBeGreaterThan(0);
      // Sudden Death must come before the fallback timer ends the round.
      expect(p.config.doomsdaySuddenDeathMinutes).toBeLessThan(
        p.config.maxTimerValue ?? Infinity,
      );
    }
  });

  it("are listed before the player's own presets", () => {
    const list = withBuiltinPresets([userPreset("Mine")]);
    expect(list.slice(0, BUILTIN_LOBBY_PRESETS.length)).toEqual(
      BUILTIN_LOBBY_PRESETS,
    );
    expect(list[list.length - 1].name).toBe("Mine");
  });

  it("hide a saved preset that reuses a built-in name", () => {
    const clash = userPreset(BUILTIN_LOBBY_PRESETS[0].name.toUpperCase());
    const list = withBuiltinPresets([clash]);
    expect(list).toHaveLength(BUILTIN_LOBBY_PRESETS.length);
    expect(list[0]).toBe(BUILTIN_LOBBY_PRESETS[0]);
  });

  it("are recognised by name, ignoring case and spaces", () => {
    const name = BUILTIN_LOBBY_PRESETS[1].name;
    expect(isBuiltinPreset(name)).toBe(true);
    expect(isBuiltinPreset(`  ${name.toLowerCase()} `)).toBe(true);
    expect(isBuiltinPreset("Mine")).toBe(false);
  });
});
