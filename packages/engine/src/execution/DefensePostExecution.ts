import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { TRENCH } from "@openfront/engine-lib/configuration/Trenches";
import { zInt, zRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { findClosestBy } from "@openfront/engine-lib/Util";
import { z } from "zod";
import { Execution, Game, Unit } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { ShellExecution } from "./ShellExecution";
import { shootAtPlanes } from "./utils/AirDefense";
import { digTrench } from "./utils/Trench";

/** Lenno War: a defense post is a trench; rules and numbers in Trenches.ts. */
export class DefensePostExecution implements Execution {
  private mg: Game;
  private active: boolean = true;

  private lastShellAttack = 0;

  constructor(private post: Unit) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    digTrench(mg, this.post);
  }

  tick(ticks: number): void {
    if (!this.post.isActive()) {
      this.active = false;
      return;
    }

    // Do nothing while the structure is under construction
    if (this.post.isUnderConstruction()) {
      return;
    }

    if (
      this.mg.config().techs(this.post.owner()).abilities.has("flak") ||
      !this.mg.config().researchMode()
    ) {
      shootAtPlanes(this.mg, this.post, ticks);
    }

    this.shootAtTanks(ticks);
  }

  /** From level 2 a trench has guns against tanks (Trenches.ts). */
  private shootAtTanks(ticks: number): void {
    const guns = this.post.level() - 1;
    if (guns < 1) return;
    if (ticks - this.lastShellAttack < TRENCH.gun.reloadTicks / guns) return;
    const owner = this.post.owner();
    const range = this.mg.config().techs(owner).range[UnitType.DefensePost];
    const tank = findClosestBy(
      this.mg.nearbyUnits(
        this.post.tile(),
        Math.round(TRENCH.gun.range * (range ?? 1)),
        UnitType.Tank,
      ),
      (entry) => entry.distSquared,
      ({ unit }) =>
        unit.isLoaded() !== true && owner.canAttackPlayer(unit.owner(), true),
    );
    if (tank === null) return;
    this.lastShellAttack = ticks;
    this.mg.addExecution(
      new ShellExecution(this.post.tile(), owner, this.post, tank.unit),
    );
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return DefensePostExecutionSnapshot.write({
      active: this.active,
      initialized: this.mg !== undefined,
      post: w.unit(this.post),
      lastShellAttack: this.lastShellAttack,
    });
  }

  restoreSnapshot(s: DefensePostState, r: SnapshotReader): void {
    this.active = s.active;
    if (s.initialized) this.mg = r.game;
    this.post = r.unit(s.post);
    this.lastShellAttack = s.lastShellAttack;
  }
}

const DefensePostStateSchema = z.object({
  active: z.boolean(),
  initialized: z.boolean(),
  post: zRef(),
  lastShellAttack: zInt(),
});
type DefensePostState = z.infer<typeof DefensePostStateSchema>;

export const DefensePostExecutionSnapshot = execSnapshotType({
  name: "DefensePost",
  version: 2,
  migrations: { 1: (d) => d }, // only dropped two fields
  schema: DefensePostStateSchema,
  cls: () => DefensePostExecution,
});
