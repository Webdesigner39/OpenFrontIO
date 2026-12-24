import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  AirUnits,
  GroundUnits,
  NavalUnits,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  AA_GUNS,
  airUnitDamageVs,
  airUnitStats,
  isAaGun,
} from "@openfront/engine-lib/configuration/AirUnits";
import {
  groundUnitDamageVs,
  groundUnitStats,
} from "@openfront/engine-lib/configuration/GroundUnits";
import {
  navalUnitDamageVs,
  navalUnitStats,
} from "@openfront/engine-lib/configuration/NavalUnits";
import { TRENCH } from "@openfront/engine-lib/configuration/Trenches";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import {
  zInt,
  zPlayerRef,
  zRandom,
  zRef,
  zTile,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player, Unit } from "../game/Game";
import { PathFinding } from "../pathfinding/PathFinder";
import { PathStatus, SteppingPathFinder } from "../pathfinding/types";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import {
  AirPathFinderSchema,
  airPathFinderState,
  restoreAirPathFinder,
} from "../snapshot/PathfinderSnapshots";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

export class ShellExecution implements Execution {
  private active = true;
  private pathFinder: SteppingPathFinder<TileRef>;
  private shell: Unit | undefined;
  private mg: Game;
  private destroyAtTick: number = -1;
  private random: PseudoRandom;

  constructor(
    private spawn: TileRef,
    private _owner: Player,
    private ownerUnit: Unit,
    private target: Unit,
  ) {}

  init(mg: Game, ticks: number): void {
    this.pathFinder = PathFinding.Air(mg);
    this.mg = mg;
    this.random = new PseudoRandom(mg.ticks());
  }

  tick(ticks: number): void {
    this.shell ??= this._owner.buildUnit(UnitType.Shell, this.spawn, {});
    if (!this.shell.isActive()) {
      this.active = false;
      return;
    }
    if (
      !this.target.isActive() ||
      this.target.owner() === this.shell.owner() ||
      (this.destroyAtTick !== -1 && this.mg.ticks() >= this.destroyAtTick)
    ) {
      this.shell.delete(false);
      this.active = false;
      return;
    }

    if (this.destroyAtTick === -1 && !this.ownerUnit.isActive()) {
      this.destroyAtTick = this.mg.ticks() + this.mg.config().shellLifetime();
    }

    for (let i = 0; i < 3; i++) {
      const result = this.pathFinder.next(
        this.shell.tile(),
        this.target.tile(),
      );
      if (result.status === PathStatus.COMPLETE) {
        this.active = false;
        const targetType = this.target.type();
        const targetWasActive = this.target.isActive();
        this.target.modifyHealth(-this.effectOnTarget(), this._owner);
        // Award veterancy to the firing warship when this shell lands the
        // killing blow on an enemy warship or transport ship.
        if (
          targetWasActive &&
          !this.target.isActive() &&
          this.ownerUnit.isActive() &&
          this.ownerUnit.type() === UnitType.Warship
        ) {
          this.ownerUnit.recordKill(targetType);
        }
        this.shell.setReachedTarget();
        this.shell.delete(false);
        return;
      } else if (result.status === PathStatus.NEXT) {
        this.shell.move(result.node);
      }
    }
  }

  private effectOnTarget(): number {
    const { damage } = this.mg.config().unitInfo(UnitType.Shell);
    let baseDamage = damage ?? 250;
    // Lenno War: a ground unit's shot does its own damage, scaled by how well
    // it fares against the target's type (GroundUnits.ts).
    const shooter = this.ownerUnit.type();
    if (isAaGun(shooter) && AirUnits.has(this.target.type())) {
      baseDamage = AA_GUNS[shooter].damage;
    } else if (AirUnits.has(shooter)) {
      baseDamage = Math.round(
        airUnitStats(shooter).shotDamage *
          airUnitDamageVs(shooter, this.target.type()),
      );
    } else if (GroundUnits.has(shooter)) {
      baseDamage = Math.round(
        groundUnitStats(shooter).shotDamage *
          groundUnitDamageVs(shooter, this.target.type()),
      );
    } else if (shooter === UnitType.DefensePost) {
      baseDamage = TRENCH.gun.shotDamage;
    } else if (NavalUnits.has(shooter)) {
      baseDamage = Math.round(
        navalUnitStats(shooter).shotDamage *
          navalUnitDamageVs(shooter, this.target.type()),
      );
    }

    // Nations mode: some countries' units hit harder than others'.
    const config = this.mg.config();
    const country = config.countryOf(this.ownerUnit.owner());
    // So do researched weapons, and armor softens the blow.
    const weapon = config.techs(this.ownerUnit.owner()).damage[shooter] ?? 1;
    const armor =
      config.techs(this.target.owner()).damageTaken[this.target.type()] ?? 1;
    baseDamage = Math.round(
      baseDamage * (country?.damage?.[shooter] ?? 1) * weapon * armor,
    );

    const roll = this.random.nextInt(1, 6);
    let damageMultiplier = (roll - 1) * 25 + 200;

    // Veteran warships hit harder — scale the (integer) multiplier by the firing
    // unit's veterancy. Integer percent math keeps the engine float-free.
    const veterancy = this.ownerUnit.veterancy();
    if (veterancy > 0) {
      const bonusPercent = this.mg.config().warshipVeterancyShellDamageBonus();
      damageMultiplier = Math.floor(
        (damageMultiplier * (100 + veterancy * bonusPercent)) / 100,
      );
    }

    return Math.round((baseDamage / 250) * damageMultiplier);
  }

  public getEffectOnTargetForTesting(): number {
    return this.effectOnTarget();
  }

  isActive(): boolean {
    return this.active;
  }
  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return ShellExecutionSnapshot.write({
      active: this.active,
      // mg, the pathfinder and the PRNG are all set by init.
      init:
        this.mg === undefined
          ? null
          : {
              pathFinder: airPathFinderState(this.pathFinder),
              random: w.random(this.random),
            },
      shell: this.shell === undefined ? null : w.unit(this.shell),
      destroyAtTick: this.destroyAtTick,
      spawn: this.spawn,
      owner: w.player(this._owner),
      ownerUnit: w.unit(this.ownerUnit),
      target: w.unit(this.target),
    });
  }

  restoreSnapshot(s: ShellState, r: SnapshotReader): void {
    this.active = s.active;
    if (s.init !== null) {
      this.mg = r.game;
      this.pathFinder = restoreAirPathFinder(r.game, s.init.pathFinder);
      this.random = r.random(s.init.random);
    }
    if (s.shell !== null) this.shell = r.unit(s.shell);
    this.destroyAtTick = s.destroyAtTick;
    this.spawn = s.spawn;
    this._owner = r.player(s.owner);
    this.ownerUnit = r.unit(s.ownerUnit);
    this.target = r.unit(s.target);
  }
}

const ShellStateSchema = z.object({
  active: z.boolean(),
  init: z
    .object({ pathFinder: AirPathFinderSchema, random: zRandom() })
    .nullable(),
  shell: zRef().nullable(),
  destroyAtTick: zInt(),
  spawn: zTile(),
  owner: zPlayerRef(),
  ownerUnit: zRef(),
  target: zRef(),
});
type ShellState = z.infer<typeof ShellStateSchema>;

export const ShellExecutionSnapshot = execSnapshotType({
  name: "Shell",
  version: 1,
  schema: ShellStateSchema,
  cls: () => ShellExecution,
});
