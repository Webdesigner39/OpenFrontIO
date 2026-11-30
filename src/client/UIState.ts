import { PlayerBuildableUnitType } from "@openfront/engine-api/game/GameTypes";

export interface UIState {
  preventStacking?: boolean;
  attackRatio: number;
  ghostStructure: PlayerBuildableUnitType | null;
  rocketDirectionUp: boolean;
  upgradeMultiplier: number;
  /**
   * Lenno War: asked first when the player left-clicks land. Returns true
   * when the click was used for tanks (select one, or send the selected
   * ones there), so it does not also start an attack. Set by
   * WarshipSelectionController.
   */
  onLandClick?: (tile: number) => boolean;
}
