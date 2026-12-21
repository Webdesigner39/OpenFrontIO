import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { zRandom } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { placeCountries, startCountries } from "../game/CountryStart";
import { Execution, Game } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

/**
 * Nations mode: puts the countries on the map as the spawn phase begins, and
 * once it is over builds them up (game/CountryStart.ts).
 */
export class CountryStartExecution implements Execution {
  private mg: Game;
  private placed = false;
  private active = true;

  constructor(private random: PseudoRandom) {}

  init(mg: Game): void {
    this.mg = mg;
  }

  tick(): void {
    if (!this.placed) {
      this.placed = true;
      placeCountries(this.mg);
    }
    if (this.mg.inSpawnPhase()) return;
    startCountries(this.mg, this.random);
    this.active = false;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return CountryStartExecutionSnapshot.write({
      initialized: this.mg !== undefined,
      placed: this.placed,
      active: this.active,
      random: w.random(this.random),
    });
  }

  restoreSnapshot(s: CountryStartState, r: SnapshotReader): void {
    if (s.initialized) this.mg = r.game;
    this.placed = s.placed;
    this.active = s.active;
    this.random = r.random(s.random);
  }
}

const CountryStartStateSchema = z.object({
  initialized: z.boolean(),
  placed: z.boolean(),
  active: z.boolean(),
  random: zRandom(),
});
type CountryStartState = z.infer<typeof CountryStartStateSchema>;

export const CountryStartExecutionSnapshot = execSnapshotType({
  name: "CountryStart",
  version: 1,
  schema: CountryStartStateSchema,
  cls: () => CountryStartExecution,
});
