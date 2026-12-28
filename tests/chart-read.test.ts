import { expect, test } from "bun:test";
import { nearestIndex, readLine } from "../src/lib/chartRead";

// Spec: BODY-27
test("a tap reads the line between its points, and a step as what it became", () => {
  const line = [{ x: 0, v: 0 }, { x: 10, v: -100 }, { x: 10, v: 400 }, { x: 20, v: 300 }];
  expect(readLine(line, 5)).toBe(-50);
  expect(readLine(line, 10)).toBe(400);
  expect(readLine(line, 15)).toBe(350);
  expect(readLine(line, 20)).toBe(300);
  expect(readLine(line, -1)).toBeNull();
  expect(readLine(line, 21)).toBeNull();
  expect(readLine([], 0)).toBeNull();
});

test("a tap on a history lands on the nearest day, inside it", () => {
  expect(nearestIndex(60, 0)).toBe(0);
  expect(nearestIndex(60, 1)).toBe(59);
  expect(nearestIndex(3, 0.6)).toBe(1);
  expect(nearestIndex(1, 0.5)).toBe(0);
});
