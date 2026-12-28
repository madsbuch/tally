/** Reading a value off a chart's line: what it says at a point someone tapped. */

/**
 * A line's value at `x`, between the points either side. `points` go left to
 * right; where two share an x (a step), it's the later one. Null outside them.
 */
export function readLine(points: readonly { x: number; v: number }[], x: number): number | null {
  const after = points.findIndex((p) => p.x > x);
  const a = points[after === -1 ? points.length - 1 : after - 1];
  if (!a) return null;
  if (after === -1) return a.x === x ? a.v : null;
  const b = points[after];
  return b ? a.v + ((b.v - a.v) * (x - a.x)) / (b.x - a.x) : null;
}

/** Which of `count` evenly spaced points is nearest a place 0..1 across the chart. */
export function nearestIndex(count: number, share: number): number {
  return Math.max(0, Math.min(count - 1, Math.round(share * (count - 1))));
}
