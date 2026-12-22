/**
 * How many moves a unit gets this tick at `speed` times its usual pace: 1 at
 * normal speed, at 1.5 alternately 1 and 2. Exact over time and without any
 * state to keep.
 */
export function movesThisTick(tick: number, speed: number): number {
  return Math.floor(tick * speed) - Math.floor((tick - 1) * speed);
}
