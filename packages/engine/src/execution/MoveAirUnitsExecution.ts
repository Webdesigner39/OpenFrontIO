import { TileRef } from "@openfront/engine-api/game/GameMap";
import { AirUnits } from "@openfront/engine-api/game/GameTypes";
import { AirUnitType } from "@openfront/engine-lib/configuration/AirUnits";
import { zNum, zPlayerRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { airBases, inAirRange } from "../game/AirBases";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

/**
 * Lenno War: sends the player's selected planes to a tile. It only sets the
 * target, AirUnitExecution flies; planes that can't reach it stay.
 */
export class MoveAirUnitsExecution implements Execution {
  constructor(
    private owner: Player,
    private unitIds: number[],
    private position: TileRef,
  ) {}

  init(mg: Game, _ticks: number): void {
    if (!mg.isValidRef(this.position)) {
      console.warn(
        `MoveAirUnitsExecution: position ${this.position} not valid`,
      );
      return;
    }
    const bases = airBases(mg, this.owner);
    const units = new Map(
      this.owner.units(AirUnits.types).map((u) => [u.id(), u]),
    );
    for (const unitId of new Set(this.unitIds)) {
      const unit = units.get(unitId);
      if (unit === undefined || !unit.isActive()) continue;
      const type = unit.type() as AirUnitType;
      if (!inAirRange(mg, bases, type, this.position)) continue;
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
    return MoveAirUnitsExecutionSnapshot.write({
      owner: w.player(this.owner),
      unitIds: [...this.unitIds],
      position: this.position,
    });
  }

  restoreSnapshot(s: MoveAirUnitsState, r: SnapshotReader): void {
    this.owner = r.player(s.owner);
    this.unitIds = s.unitIds;
    this.position = s.position;
  }
}

// position is untrusted intent data (validated in init), so any number.
const MoveAirUnitsStateSchema = z.object({
  owner: zPlayerRef(),
  unitIds: z.array(zNum()),
  position: zNum(),
});
type MoveAirUnitsState = z.infer<typeof MoveAirUnitsStateSchema>;

export const MoveAirUnitsExecutionSnapshot = execSnapshotType({
  name: "MoveAirUnits",
  version: 1,
  schema: MoveAirUnitsStateSchema,
  cls: () => MoveAirUnitsExecution,
});
