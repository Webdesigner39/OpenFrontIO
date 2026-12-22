import { zRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Unit } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

/**
 * Lenno War university. It does nothing by itself: ResearchExecution counts
 * the finished ones when it hands out research points.
 */
export class UniversityExecution implements Execution {
  constructor(private university: Unit) {}

  init(): void {}

  tick(): void {}

  isActive(): boolean {
    return this.university.isActive();
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return UniversityExecutionSnapshot.write({
      university: w.unit(this.university),
    });
  }

  restoreSnapshot(s: UniversityState, r: SnapshotReader): void {
    this.university = r.unit(s.university);
  }
}

const UniversityStateSchema = z.object({ university: zRef() });
type UniversityState = z.infer<typeof UniversityStateSchema>;

export const UniversityExecutionSnapshot = execSnapshotType({
  name: "University",
  version: 1,
  schema: UniversityStateSchema,
  cls: () => UniversityExecution,
});
