import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import { hasTech, TECHS } from "@openfront/engine-lib/configuration/Research";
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
 * A player picks the tech to work towards (null: none). ResearchExecution
 * then researches the branch up to it; what is running already is finished
 * first.
 */
export class SetResearchExecution implements Execution {
  constructor(
    private player: Player,
    private goal: number | null,
  ) {}

  init(mg: Game): void {
    if (!mg.config().researchMode()) return;
    if (this.player.type() === PlayerType.Bot || !this.player.isAlive()) return;
    const research = this.player.research();
    if (this.goal === null) {
      research.goal = null;
      return;
    }
    if (TECHS[this.goal] === undefined) return;
    if (hasTech(research.techs, this.goal)) return;
    research.goal = this.goal;
  }

  tick(): void {}

  isActive(): boolean {
    return false;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return SetResearchExecutionSnapshot.write({
      player: w.player(this.player),
      goal: this.goal,
    });
  }

  restoreSnapshot(s: SetResearchState, r: SnapshotReader): void {
    this.player = r.player(s.player);
    this.goal = s.goal;
  }
}

// goal is untrusted intent data (validated in init), so any number.
const SetResearchStateSchema = z.object({
  player: zPlayerRef(),
  goal: zNum().nullable(),
});
type SetResearchState = z.infer<typeof SetResearchStateSchema>;

export const SetResearchExecutionSnapshot = execSnapshotType({
  name: "SetResearch",
  version: 1,
  schema: SetResearchStateSchema,
  cls: () => SetResearchExecution,
});
