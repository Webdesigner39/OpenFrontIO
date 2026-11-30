import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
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
 * Lenno War: sends the player's selected tanks to a land tile. Like
 * MoveWarshipExecution it only sets the target; TankExecution plans the
 * route and drives.
 */
export class MoveTankExecution implements Execution {
  constructor(
    private owner: Player,
    private unitIds: number[],
    private position: TileRef,
  ) {}

  init(mg: Game, _ticks: number): void {
    if (!mg.isValidRef(this.position)) {
      console.warn(`MoveTankExecution: position ${this.position} not valid`);
      return;
    }
    if (!mg.isLand(this.position) || mg.isImpassable(this.position)) {
      return;
    }
    const tanks = new Map(
      this.owner.units(UnitType.Tank).map((u) => [u.id(), u]),
    );
    for (const unitId of new Set(this.unitIds)) {
      const tank = tanks.get(unitId);
      if (tank === undefined || !tank.isActive()) continue;
      tank.setTargetTile(this.position);
      tank.touch(); // send the new target to clients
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
    return MoveTankExecutionSnapshot.write({
      owner: w.player(this.owner),
      unitIds: [...this.unitIds],
      position: this.position,
    });
  }

  restoreSnapshot(s: MoveTankState, r: SnapshotReader): void {
    this.owner = r.player(s.owner);
    this.unitIds = s.unitIds;
    this.position = s.position;
  }
}

// position is untrusted intent data (validated in init), so any number.
const MoveTankStateSchema = z.object({
  owner: zPlayerRef(),
  unitIds: z.array(zNum()),
  position: zNum(),
});
type MoveTankState = z.infer<typeof MoveTankStateSchema>;

export const MoveTankExecutionSnapshot = execSnapshotType({
  name: "MoveTank",
  version: 1,
  schema: MoveTankStateSchema,
  cls: () => MoveTankExecution,
});
