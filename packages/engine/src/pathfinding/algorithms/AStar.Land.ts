import { GameMap } from "@openfront/engine-api/game/GameMap";
import { DebugSpan } from "../../utilities/DebugSpan";
import { PathFinder } from "../types";
import { AStar, AStarAdapter } from "./AStar";

/**
 * Lenno War: paths for ground units (tanks). Land only, never impassable
 * terrain; built like AStarRail, and run on the minimap the same way.
 */
export class AStarLand implements PathFinder<number> {
  private readonly aStar: AStar;

  constructor(gameMap: GameMap) {
    this.aStar = new AStar({ adapter: new LandAdapter(gameMap) });
  }

  findPath(from: number | number[], to: number): number[] | null {
    return DebugSpan.wrap("AStar.Land:findPath", () =>
      this.aStar.findPath(from, to),
    );
  }
}

class LandAdapter implements AStarAdapter {
  private readonly width: number;
  private readonly _numNodes: number;
  // Same greedy weighting as the rail adapter: good-enough paths, fast.
  private readonly heuristicWeight = 2;
  private readonly directionChangePenalty = 1;

  constructor(private readonly gameMap: GameMap) {
    this.width = gameMap.width();
    this._numNodes = this.width * gameMap.height();
  }

  numNodes(): number {
    return this._numNodes;
  }

  maxNeighbors(): number {
    return 4;
  }

  maxPriority(): number {
    const height = this._numNodes / this.width;
    return (
      this.heuristicWeight *
      (this.width + height) *
      (1 + this.directionChangePenalty)
    );
  }

  private passable(tile: number): boolean {
    return this.gameMap.isLand(tile) && !this.gameMap.isImpassable(tile);
  }

  neighbors(node: number, buffer: Int32Array): number {
    let count = 0;
    const x = node % this.width;
    if (node >= this.width && this.passable(node - this.width)) {
      buffer[count++] = node - this.width;
    }
    if (
      node < this._numNodes - this.width &&
      this.passable(node + this.width)
    ) {
      buffer[count++] = node + this.width;
    }
    if (x !== 0 && this.passable(node - 1)) buffer[count++] = node - 1;
    if (x !== this.width - 1 && this.passable(node + 1)) {
      buffer[count++] = node + 1;
    }
    return count;
  }

  cost(from: number, to: number, prev?: number): number {
    if (prev !== undefined && from - prev !== to - from) {
      return 1 + this.directionChangePenalty;
    }
    return 1;
  }

  heuristic(node: number, goal: number): number {
    const nx = node % this.width;
    const ny = (node / this.width) | 0;
    const gx = goal % this.width;
    const gy = (goal / this.width) | 0;
    return this.heuristicWeight * (Math.abs(nx - gx) + Math.abs(ny - gy));
  }
}
