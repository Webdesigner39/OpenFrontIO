import { TileRef } from "@openfront/engine-api/game/GameMap";
import { GroundUnits } from "@openfront/engine-api/game/GameTypes";
import { zNum, zPlayerRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

/**
 * Lenno War: sends the player's selected ground units (tanks, infantry,
 * artillery) to a land tile. Like MoveWarshipExecution it only sets the
 * target; GroundUnitExecution plans the route and drives.
 */
export class MoveGroundUnitsExecution implements Execution {
  constructor(
    private owner: Player,
    private unitIds: number[],
    private position: TileRef,
  ) {}

  init(mg: Game, _ticks: number): void {
    if (!mg.isValidRef(this.position)) {
      console.warn(
        `MoveGroundUnitsExecution: position ${this.position} not valid`,
      );
      return;
    }
    if (!mg.isLand(this.position) || mg.isImpassable(this.position)) {
      return;
    }
    const units = new Map(
      this.owner.units(GroundUnits.types).map((u) => [u.id(), u]),
    );
    for (const unitId of new Set(this.unitIds)) {
      const unit = units.get(unitId);
      if (unit === undefined || !unit.isActive()) continue;
      unit.setTargetTile(this.position);
      unit.touch(); // send the new target to clients
    }
  }

  tick(_ticks: number): void {}

  isActive(): boolean {
    return false;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return MoveGroundUnitsExecutionSnapshot.write({
      owner: w.player(this.owner),
      unitIds: [...this.unitIds],
      position: this.position,
    });
  }

  restoreSnapshot(s: MoveGroundUnitsState, r: SnapshotReader): void {
    this.owner = r.player(s.owner);
    this.unitIds = s.unitIds;
    this.position = s.position;
  }
}

// position is untrusted intent data (validated in init), so any number.
const MoveGroundUnitsStateSchema = z.object({
  owner: zPlayerRef(),
  unitIds: z.array(zNum()),
  position: zNum(),
});
type MoveGroundUnitsState = z.infer<typeof MoveGroundUnitsStateSchema>;

export const MoveGroundUnitsExecutionSnapshot = execSnapshotType({
  name: "MoveGroundUnits",
  version: 1,
  schema: MoveGroundUnitsStateSchema,
  cls: () => MoveGroundUnitsExecution,
});
