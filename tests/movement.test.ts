import { expect, test } from "bun:test";
import { isStrength } from "../src/lib/movement";

// Spec: SAV-7
test("strength goes by Garmin's type, the icon or the title", () => {
  expect(isStrength({ title: "Styrketræning", icon: null }, null)).toBe(true);
  expect(isStrength({ title: "Tirsdag", icon: null }, "strength_training")).toBe(true);
  expect(isStrength({ title: "Løb", icon: "run" }, "running")).toBe(false);
});
