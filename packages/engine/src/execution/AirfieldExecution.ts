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
 * Lenno War airfield. It does nothing by itself: planes are built, repaired and
 * rearmed at it (AirBases.ts, AirUnitExecution).
 */
export class AirfieldExecution implements Execution {
  constructor(private airfield: Unit) {}

  init(): void {}

  tick(): void {}

  isActive(): boolean {
    return this.airfield.isActive();
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return AirfieldExecutionSnapshot.write({
      airfield: w.unit(this.airfield),
    });
  }

  restoreSnapshot(s: AirfieldState, r: SnapshotReader): void {
    this.airfield = r.unit(s.airfield);
  }
}

const AirfieldStateSchema = z.object({ airfield: zRef() });
type AirfieldState = z.infer<typeof AirfieldStateSchema>;

export const AirfieldExecutionSnapshot = execSnapshotType({
  name: "Airfield",
  version: 1,
  schema: AirfieldStateSchema,
  cls: () => AirfieldExecution,
});
