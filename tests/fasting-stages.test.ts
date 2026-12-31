// Spec: FST-7
// The fasting stages, held to what was measured in people and to the liver model on the same page.
import { describe, expect, test } from "bun:test";
import { must } from "./helpers";
import { FASTING_STAGES, fastingStageIndex } from "../src/lib/fasting";
import { simulateGlycogen } from "../src/lib/storeModels";
import type { Dose } from "../src/lib/bodyModel";

const H = 3_600_000;
const T0 = Date.UTC(2026, 0, 1, 7);

const stageAt = (hours: number) => must(FASTING_STAGES[fastingStageIndex(hours)], `a stage at ${hours} h`);

/** Two days of three 90 g carb meals at 75 kg, then nothing: the liver model's fast. */
function fasted() {
  const carbs: Dose[] = [];
  for (let d = 0; d < 2; d++) for (const h of [1, 6, 12]) carbs.push({ at: T0 + d * 24 * H + h * H, amount: 90 });
  const lastMeal = must(carbs.at(-1), "last meal").at;
  const { points } = simulateGlycogen({
    carbs,
    workouts: [],
    readings: [],
    fromMs: T0,
    toMs: lastMeal + 72 * H,
    warmupFromMs: T0,
    weightKg: 75,
  });
  const at = (hours: number) => must(points.filter((p) => p.t <= lastMeal + hours * H).pop(), `a point at ${hours} h`);
  const ketosisAt = (must(points.find((p) => p.t > lastMeal && p.ketone >= 0.5), "ketosis").t - lastMeal) / H;
  return { at, ketosisAt };
}

describe("fasting stages", () => {
  test("run on from the meal without a gap", () => {
    expect(must(FASTING_STAGES[0], "first stage").fromH).toBe(0);
    FASTING_STAGES.forEach((stage, i) => {
      const next = FASTING_STAGES[i + 1];
      expect(stage.toH).toBe(next ? next.fromH : null);
    });
  });

  test("none is named for what was only found in animals", () => {
    for (const stage of FASTING_STAGES) expect(stage.title).not.toMatch(/autophagy|renewal|stem/i);
  });

  test("ketosis is where it was measured: 21 hours in, give or take three", () => {
    // Deru 2021: 0.5 mmol/L reached at 21.07 h (SD 2.95).
    const stage = stageAt(21.07);
    expect(stage.title).toBe("Ketosis");
    expect(Math.abs(stage.fromH - (21.07 - 2.95))).toBeLessThan(0.25);
    expect(Math.abs(must(stage.toH, "end of ketosis") - (21.07 + 2.95))).toBeLessThan(0.25);
  });

  test("say of the liver what the liver model on the page shows", () => {
    const { at, ketosisAt } = fasted();
    // "Still holds about two-thirds of its glycogen" (Rothman 1991: 63% left at 15 h).
    expect(stageAt(15).title).toBe("Fat burning");
    expect(Math.abs(at(15).liver - 0.63)).toBeLessThan(0.05);
    // "About half gone", and ketones pass 0.5 mmol/L in the same stage.
    expect(stageAt(ketosisAt).title).toBe("Ketosis");
    expect(Math.abs(at(22).liver - 0.5)).toBeLessThan(0.05);
    // "A sixth left at 64 hours" (Rothman: down 83%).
    expect(stageAt(64).title).toBe("Running on fat");
    expect(Math.abs(at(64).liver - 0.17)).toBeLessThan(0.03);
  });
});
