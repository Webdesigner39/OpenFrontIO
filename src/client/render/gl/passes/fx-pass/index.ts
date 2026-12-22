/**
 * FxPass — orchestrates three independent GPU effect sub-passes:
 *   1. FxSpritePass    — animated sprite atlas (explosions, dust, conquest)
 *   2. FxShockwavePass — procedural rings for nuke/SAM events
 *   3. FxAttackRingPass — persistent rings at transport ship targets
 *
 * Spawn events that produce both a sprite and a shockwave (nukes, SAM
 * interceptions) are coordinated here so each sub-pass stays self-contained.
 */

import { BOMB } from "@openfront/engine-lib/configuration/AirUnits";
import type { Config } from "@openfront/engine-lib/configuration/Config";
import type {
  AttackRingInput,
  ConquestFx,
  DeadUnitFx,
  RendererConfig,
  UnitState,
} from "../../../types";
import {
  UT_ARTILLERY,
  UT_DESTROYER,
  UT_INFANTRY,
  UT_SHELL,
  UT_SUBMARINE,
  UT_RECON_DRONE,
  UT_FIGHTER,
  UT_COMBAT_DRONE,
  UT_BOMBER,
  UT_TANK,
  UT_TRADE_SHIP,
  UT_TRANSPORT,
  UT_WARSHIP,
} from "../../../types";
import type { RenderSettings } from "../../RenderSettings";
import { GLContextLostError } from "../../utils/GlUtils";
import { FxAttackRingPass } from "./FxAttackRingPass";
import { nukeExplosionRadius } from "./FxSettings";
import {
  calculateExplosionDurationMs,
  FxShockwavePass,
} from "./FxShockwavePass";
import { FxSpritePass } from "./FxSpritePass";

export type { AttackRingInput } from "../../../types";
export { calculateExplosionDurationMs };

// What FxPass calls on each sub-pass. A sub-pass whose program fails to build
// is replaced by a no-op of the same shape (see buildOptional).
type SpritePass = Pick<
  FxSpritePass,
  | "spawnFxForUnit"
  | "applyRailroadDust"
  | "spawnDust"
  | "applyConquestEvents"
  | "tick"
  | "draw"
  | "setTimeFn"
  | "clear"
  | "dispose"
>;
type ShockwavePass = Pick<
  FxShockwavePass,
  | "pushNukeShockwave"
  | "pushSAMShockwave"
  | "pushFireball"
  | "pushRipple"
  | "tick"
  | "draw"
  | "setTimeFn"
  | "clear"
  | "dispose"
>;
type AttackRingPass = Pick<
  FxAttackRingPass,
  "update" | "tick" | "draw" | "clear" | "dispose"
>;

// Lenno War: fireball per destroyed unit type (radius in tiles).
const DEATH_BLASTS: Readonly<Record<string, { radius: number; ms: number }>> = {
  [UT_SHELL]: { radius: 3.5, ms: 420 },
  [UT_INFANTRY]: { radius: 4, ms: 500 },
  [UT_TANK]: { radius: 9, ms: 850 },
  [UT_ARTILLERY]: { radius: 8, ms: 800 },
  [UT_TRANSPORT]: { radius: 6, ms: 600 },
  [UT_WARSHIP]: { radius: 12, ms: 1000 },
  [UT_DESTROYER]: { radius: 10, ms: 900 },
  [UT_SUBMARINE]: { radius: 8, ms: 900 },
  [UT_RECON_DRONE]: { radius: 5, ms: 600 },
  [UT_FIGHTER]: { radius: 8, ms: 800 },
  [UT_COMBAT_DRONE]: { radius: 6, ms: 700 },
  [UT_BOMBER]: { radius: 11, ms: 1000 },
};

const GROUND_TYPES: ReadonlySet<string> = new Set([
  UT_TANK,
  UT_INFANTRY,
  UT_ARTILLERY,
]);

const SHIP_TYPES: ReadonlySet<string> = new Set([
  UT_WARSHIP,
  UT_DESTROYER,
  UT_TRANSPORT,
  UT_TRADE_SHIP,
]);

const noop = () => {};
const NOOP_SPRITE_PASS: SpritePass = {
  spawnFxForUnit: noop,
  applyRailroadDust: noop,
  spawnDust: noop,
  applyConquestEvents: noop,
  tick: noop,
  draw: noop,
  setTimeFn: noop,
  clear: noop,
  dispose: noop,
};
const NOOP_SHOCKWAVE_PASS: ShockwavePass = {
  pushNukeShockwave: noop,
  pushSAMShockwave: noop,
  pushFireball: noop,
  pushRipple: noop,
  tick: noop,
  draw: noop,
  setTimeFn: noop,
  clear: noop,
  dispose: noop,
};
const NOOP_ATTACK_RING_PASS: AttackRingPass = {
  update: noop,
  tick: noop,
  draw: noop,
  clear: noop,
  dispose: noop,
};

/**
 * Build a cosmetic sub-pass, or fall back to a no-op when its shader program
 * won't compile or link. Some drivers (Adreno 6xx/7xx under ANGLE) reject a
 * program with no info log; a player without explosions can still play, one
 * whose renderer setup threw cannot. The failure is still logged, so
 * telemetry keeps naming the program. A lost context is not a shader problem
 * and nothing else would draw either, so that one still propagates.
 */
function buildOptional<T>(build: () => T, fallback: T): T {
  try {
    return build();
  } catch (e) {
    if (e instanceof GLContextLostError) throw e;
    console.error(e);
    return fallback;
  }
}

export class FxPass {
  private spritePass: SpritePass;
  private shockwavePass: ShockwavePass;
  private attackRingPass: AttackRingPass;
  private mapW: number;
  private settings: RenderSettings;
  private timeFn: () => number = () => performance.now();
  /** Shells already given a muzzle flash. */
  private knownShells = new Set<number>();
  /** Bombers seen carrying a bomb: one that no longer does just dropped it. */
  private armedBombers = new Set<number>();
  private motionTick = 0;

  constructor(
    gl: WebGL2RenderingContext,
    header: RendererConfig,
    settings: RenderSettings,
    private config: Config,
  ) {
    this.mapW = header.mapWidth;
    this.settings = settings;
    this.spritePass = buildOptional(
      () => new FxSpritePass(gl, header, settings, config),
      NOOP_SPRITE_PASS,
    );
    this.shockwavePass = buildOptional(
      () => new FxShockwavePass(gl, settings),
      NOOP_SHOCKWAVE_PASS,
    );
    this.attackRingPass = buildOptional(
      () => new FxAttackRingPass(gl, settings),
      NOOP_ATTACK_RING_PASS,
    );
  }

  // -------------------------------------------------------------------------
  // Spawning — coordinated across sub-passes
  // -------------------------------------------------------------------------

  applyDeadUnits(deadUnits: DeadUnitFx[]): void {
    const now = this.timeFn();
    for (const unit of deadUnits) {
      const startMs = now - (unit.tickAge ?? 0) * this.config.msPerTick();
      this.spawnUnit(unit, startMs);
    }
  }

  private spawnUnit(unit: DeadUnitFx, now: number): void {
    const typeName = unit.unitType;
    const x = unit.pos % this.mapW;
    const y = (unit.pos - x) / this.mapW;

    const nukeRadius = nukeExplosionRadius(this.settings.fx, typeName);
    if (nukeRadius !== undefined) {
      if (unit.reachedTarget) {
        this.spritePass.spawnFxForUnit(unit, now);
        this.shockwavePass.pushNukeShockwave(x, y, nukeRadius, unit.explosion);
      } else {
        // SAM interception: sprite pass handles the SAM explosion sprite
        this.spritePass.spawnFxForUnit(unit, now);
        this.shockwavePass.pushSAMShockwave(x, y);
      }
      return;
    }

    // All other units: sprite effects, plus a fireball for combat losses.
    this.spritePass.spawnFxForUnit(unit, now);
    const blast = DEATH_BLASTS[typeName];
    if (blast !== undefined && (typeName !== UT_SHELL || unit.reachedTarget)) {
      this.shockwavePass.pushFireball(x, y, blast.radius, blast.ms, now);
    }
  }

  /**
   * Lenno War: effects of units on the move, once per game tick. Muzzle flash
   * where a new shell appears, dust behind ground units, wakes behind ships.
   * Submarines leave nothing: a wake would give a hidden one away.
   */
  applyUnitMotion(units: Map<number, UnitState>): void {
    this.motionTick++;
    const shells = new Set<number>();
    for (const unit of units.values()) {
      if (!unit.isActive) continue;
      const x = unit.pos % this.mapW;
      const y = (unit.pos - x) / this.mapW;
      if (unit.unitType === UT_SHELL) {
        shells.add(unit.id);
        if (!this.knownShells.has(unit.id)) {
          const fx = unit.lastPos % this.mapW;
          const fy = (unit.lastPos - fx) / this.mapW;
          this.shockwavePass.pushFireball(fx, fy, 2.2, 220);
        }
        continue;
      }
      if (unit.unitType === UT_BOMBER) {
        if (unit.loaded === true) {
          this.armedBombers.add(unit.id);
        } else if (this.armedBombers.delete(unit.id)) {
          this.shockwavePass.pushFireball(x, y, BOMB.radius * 2, 1100);
          this.shockwavePass.pushRipple(x, y, BOMB.radius * 2, 900);
          this.spritePass.spawnDust(x, y);
        }
        continue;
      }
      if (unit.pos === unit.lastPos) continue;
      // Spread over ticks by id, so a fleet doesn't pulse in step.
      const beat = this.motionTick + unit.id;
      const afloat = SHIP_TYPES.has(unit.unitType) || unit.loaded === true;
      if (GROUND_TYPES.has(unit.unitType) && !afloat) {
        if (beat % 4 === 0) this.spritePass.spawnDust(x, y);
      } else if (
        SHIP_TYPES.has(unit.unitType) ||
        GROUND_TYPES.has(unit.unitType)
      ) {
        if (beat % 3 === 0) this.shockwavePass.pushRipple(x, y, 5, 1400);
      }
    }
    this.knownShells = shells;
  }

  applyRailroadDust(tileRefs: number[]): void {
    this.spritePass.applyRailroadDust(tileRefs);
  }

  applyConquestEvents(events: ConquestFx[]): void {
    this.spritePass.applyConquestEvents(events);
  }

  updateAttackRings(rings: AttackRingInput[]): void {
    this.attackRingPass.update(rings);
  }

  // -------------------------------------------------------------------------
  // Per-frame
  // -------------------------------------------------------------------------

  tick(): void {
    this.spritePass.tick();
    this.shockwavePass.tick();
    this.attackRingPass.tick();
  }

  draw(cameraMatrix: Float32Array, zoom: number): void {
    this.spritePass.draw(cameraMatrix);
    this.shockwavePass.draw(cameraMatrix);
    this.attackRingPass.draw(cameraMatrix, zoom);
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  setTimeFn(fn: () => number): void {
    this.timeFn = fn;
    this.spritePass.setTimeFn(fn);
    this.shockwavePass.setTimeFn(fn);
  }

  clear(): void {
    this.knownShells.clear();
    this.spritePass.clear();
    this.shockwavePass.clear();
    this.attackRingPass.clear();
  }

  dispose(): void {
    this.spritePass.dispose();
    this.shockwavePass.dispose();
    this.attackRingPass.dispose();
  }
}
