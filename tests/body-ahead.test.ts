import { beforeAll, describe, expect, test } from "bun:test";
import { must } from "./helpers";
import { sqlite } from "./testDb";

// The Body tab's what-if, last cup, own-nights comparison and goal stores,
// through the real loader (lib/body.ts) on a real database.
const db = await import("../src/lib/db");
const body = await import("../src/lib/body");
const plan = await import("../src/lib/bodyPlan");
const nights = await import("../src/lib/bodyNights");
const model = await import("../src/lib/bodyModel");
const models = await import("../src/lib/storeModels");
const { shiftDay } = await import("../src/lib/daystamp");
const { newId } = await import("../src/lib/ids");

const NOW = Date.parse("2026-11-20T11:00:00.000Z"); // 12:00 in Copenhagen
const HOUR = 3_600_000;

const eat = (title: string, eaten_at: string, nutrients: Record<string, number>) =>
  db.addFoodEntry({ eaten_at, title, description: null, photo_path: null, nutrients, model_id: null, icon: null });

/** A night that ended on `day`, asleep from 23:00 local (22:00 UTC). */
function sleep(day: string, deep: number | null, start = "22:00", min = 480) {
  const from = `${shiftDay(day, -1)}T${start}:00.000Z`;
  const to = new Date(Date.parse(from) + min * 60_000).toISOString();
  sqlite
    .query(
      `INSERT INTO sleep_sessions (id, started_at, ended_at, duration_min, deep_min, awake_min, day, tz_offset_min, external_id)
       VALUES (?, ?, ?, ?, ?, 0, ?, 60, ?)`,
    )
    .run(newId("sleep_sessions"), from, to, min, deep, day, day);
}

async function load() {
  const profile = { ...(await body.loadProfile()), weightKg: 80, caffeineHalfLifeH: 5 };
  const intake = await body.loadIntake(body.intakeStartDay(profile, "2026-11-20"), "2026-11-21");
  return { profile, intake, snap: body.snapshotOf(intake, profile, NOW) };
}

beforeAll(async () => {
  sqlite.exec("DELETE FROM food_entries; DELETE FROM sleep_sessions; DELETE FROM workouts;");
  for (let i = 1; i <= 16; i++) {
    const day = shiftDay("2026-11-20", -i);
    await eat("Morning coffee", `${day}T07:00:00.000Z`, { caffeine_mg: 100, carbs_g: 0 });
    // Every other day a late one, and less deep sleep the night after.
    if (i % 2 === 0) await eat("Late coffee", `${day}T18:00:00.000Z`, { caffeine_mg: 200 });
    sleep(shiftDay(day, 1), i % 2 === 0 ? 50 + (i % 3) : 90 + (i % 3));
  }
  // A night after a day with nothing in the diary.
  sleep("2026-10-20", 200);
  await eat("Salmon", "2026-11-10T18:00:00.000Z", { epa_dha_g: 2, vitamin_d_ug: 12, calories: 500 });
  await eat("salmon ", "2026-11-03T18:00:00.000Z", { epa_dha_g: 3, vitamin_d_ug: 16, calories: 500 });
  await eat("Toast", "2026-11-12T08:00:00.000Z", { vitamin_d_ug: 0.05, iron_mg: 1, carbs_g: 30 });
});

describe("what if", () => {
  // Spec: BODY-8
  // Spec: BODY-9
  test("a planned coffee lifts the curve from its own time and writes nothing", async () => {
    const { intake, profile, snap } = await load();
    const before = sqlite.query("SELECT count(*) n FROM food_entries").get();
    const at = NOW + 3 * HOUR;
    const out = plan.planOutcome(intake, profile, snap, [{ id: 1, kind: "coffee", amount: 200, at }], NOW + 11 * HOUR);
    const c = must(out.caffeine, "caffeine");
    const plain = snap.caffeine.series.filter((p) => p.t >= NOW);
    const level = (pts: { t: number; amount: number }[], t: number) => must(pts.find((p) => p.t >= t), "point").amount;
    expect(level(c.series, at - HOUR)).toBeCloseTo(level(plain, at - HOUR), 1);
    expect(level(c.series, at + 2 * HOUR)).toBeGreaterThan(level(plain, at + 2 * HOUR) + 100);
    expect(c.atBedMg).toBeGreaterThan(50);
    expect(out.alcohol).toBeNull();
    expect(out.glycogen).toBeNull();
    expect(sqlite.query("SELECT count(*) n FROM food_entries").get()).toEqual(before);
  });

  test("a run takes muscle glycogen; a meal keeps the liver up; a drink has to clear", async () => {
    const { intake, profile, snap } = await load();
    const run = plan.planOutcome(intake, profile, snap, [{ id: 1, kind: "run", amount: 60, at: NOW + HOUR }], null);
    const g = must(run.glycogen, "glycogen");
    expect(must(g.muscleAfterRun, "after")).toBeLessThan(must(g.muscleBefore, "before"));
    // No meals to go by, so the planned one has an ordinary meal's carbs: 150 g.
    const plain = { ...intake, calories: [], carbs: [] };
    const meal = plan.planOutcome(plain, profile, snap, [{ id: 1, kind: "meal", amount: 1500, at: NOW }], null);
    const last = (pts: { amount: number }[]) => must(pts[pts.length - 1], "last").amount;
    expect(last(must(meal.glycogen, "glycogen").series)).toBeGreaterThan(last(snap.glycogen.curve.series));
    const drink = plan.planOutcome(intake, profile, snap, [{ id: 1, kind: "drink", amount: 2, at: NOW }], null);
    expect(must(drink.alcohol?.goneAt, "gone")).toBeGreaterThan(NOW + HOUR);
  });
});

describe("last cup", () => {
  // Spec: BODY-6
  test("the time it gives fits, and ten minutes later doesn't", async () => {
    const { intake, profile } = await load();
    const bed = must(plan.nextBedtime(intake.nights, NOW), "bedtime");
    expect(new Date(bed).toISOString()).toBe("2026-11-20T22:00:00.000Z");
    const cup = plan.lastCup(intake, profile, NOW, 100, bed);
    const at = must(cup.at, "a time");
    const { snap } = await load();
    const bedMg = (t: number) =>
      must(plan.planOutcome(intake, profile, snap, [{ id: 1, kind: "coffee", amount: 100, at: t }], bed).caffeine?.atBedMg, "mg");
    expect(at).toBeGreaterThan(NOW);
    expect(bedMg(at)).toBeLessThan(50);
    expect(bedMg(at + 10 * 60_000)).toBeGreaterThan(49);
    expect(plan.lastCup(intake, profile, NOW, 400, bed).at).toBeNull();
  });

  // Spec: BODY-7
  test("bedtimes either side of midnight meet at midnight; two nights aren't enough", () => {
    const night = (iso: string) => ({ day: "", at: Date.parse(iso), offsetMin: 60, sleepMin: 480, deepMin: null });
    const some = [night("2026-11-18T22:30:00.000Z"), night("2026-11-17T23:30:00.000Z")];
    expect(plan.nextBedtime(some, NOW)).toBeNull();
    const bed = plan.nextBedtime([...some, night("2026-11-16T23:00:00.000Z")], NOW);
    expect(new Date(must(bed, "bed")).toISOString()).toBe("2026-11-20T23:00:00.000Z");
  });

  test("a usual cup is the middle of the logged ones", async () => {
    const { intake } = await load();
    expect(plan.usualCupMg(intake, NOW)).toBe(100);
  });
});

describe("your nights", () => {
  // Spec: BODY-10
  // Spec: BODY-11
  test("late-coffee nights show less deep sleep; an unlogged day's night is out", async () => {
    const { intake, profile } = await load();
    const p = nights.nightPatterns(intake, profile, NOW);
    expect(p.metric).toBe("deep");
    expect(p.nights.length).toBe(16);
    expect(p.caffeine.with.n).toBe(8);
    expect(p.caffeine.verdict).toBe("less");
    expect(must(p.caffeine.diff, "diff")).toBeCloseTo(-40, -1);
    expect(p.alcohol.verdict).toBe("few");
  });

  // Spec: BODY-12
  test("few nights or a noisy difference isn't called one", () => {
    expect(nights.compareNights([10, 10, 10, 10], [90, 90, 90, 90, 90]).verdict).toBe("few");
    expect(nights.compareNights([40, 90, 60, 100, 55], [50, 95, 70, 105, 60]).verdict).toBe("same");
  });
});

describe("digestion", () => {
  // Spec: BODY-20
  test("clears at a steady rate, so twice the food takes twice as long", () => {
    expect(model.digestingAt([{ at: 0, amount: 600 }], [0, 2 * HOUR, 4 * HOUR, 9 * HOUR])).toEqual([600, 300, 0, 0]);
    expect(model.digestedBy([{ at: 0, amount: 600 }], 0)).toBe(4 * HOUR);
    expect(model.digestedBy([{ at: 0, amount: 1200 }], 0)).toBe(8 * HOUR);
    // A meal on top of one still going waits its turn.
    expect(model.digestedBy([{ at: 2 * HOUR, amount: 300 }, { at: 0, amount: 600 }], 0)).toBe(6 * HOUR);
  });

  // Spec: BODY-8
  // Spec: BODY-20
  // Spec: BODY-21
  test("the last meal is clear by bed, and a later one isn't", async () => {
    await eat("Brunch", "2026-11-20T10:00:00.000Z", { calories: 740, carbs_g: 31 });
    const { intake, profile, snap } = await load();
    expect(snap.digestion.now).toBeCloseTo(590);
    expect(snap.digestion.clearAt).toBeCloseTo(NOW + (590 / 150) * HOUR, -1);
    const bed = NOW + 11 * HOUR;
    const meal = plan.lastMeal(intake, NOW, 600, bed);
    const at = must(meal.at, "a time");
    expect(at).toBe(bed - 4 * HOUR);
    const left = (kcal: number, t: number) =>
      must(plan.planOutcome(intake, profile, snap, [{ id: 1, kind: "meal", amount: kcal, at: t }], bed).digestion?.atBedKcal, "kcal");
    expect(left(600, at)).toBeCloseTo(0);
    expect(left(600, at + HOUR)).toBeCloseTo(150);

    // Too late for a whole one: what still fits now does.
    const soon = NOW + 5 * HOUR;
    const late = plan.lastMeal(intake, NOW, 600, soon);
    expect(late.at).toBeNull();
    expect(late.roomNow).toBeCloseTo(750 - 590);
  });

  test("a usual meal is the middle of the logged ones, snacks aside", async () => {
    const { intake } = await load();
    expect(plan.usualMealKcal(intake, NOW)).toBe(500);
    expect(plan.usualMealKcal({ ...intake, calories: [] }, NOW)).toBe(600);
  });
});

describe("goals as stores", () => {
  const DAY = 24 * HOUR;
  const daily = { goal: 150, periodMs: DAY };

  // Spec: BODY-14
  test("starts on the baseline, stays there at the goal, holds at most twice it", () => {
    expect(models.goalStoreAt([{ at: 0, amount: 150 }], daily, [0, DAY / 2, DAY])).toEqual([300, 225, 150]);
    expect(models.goalStoreAt([{ at: 0, amount: 400 }], daily, [0])).toEqual([300]);
    expect(models.goalStoreAt([], daily, [0, DAY])).toEqual([150, 150]);
  });

  // Spec: BODY-16
  test("empty is the floor", () => {
    const doses = [{ at: 10 * DAY, amount: 60 }, { at: 0, amount: 30 }];
    expect(models.goalStoreAt(doses, daily, [5 * DAY, 10 * DAY])).toEqual([0, 60]);
  });

  // Spec: BODY-14
  // Spec: BODY-15
  // Spec: BODY-16
  // Spec: BODY-19
  test("the amount shown ends the day on the baseline", async () => {
    sqlite.exec("DELETE FROM food_entries; DELETE FROM workouts;");
    // Nothing logged ever: the whole goal is still to eat today.
    const none = (await load()).snap;
    expect(none.protein.now).toBeCloseTo(75);
    expect(none.protein.needToday).toBeCloseTo(150);
    expect(none.cardio.needToday).toBeCloseTo(300 / 7);

    // Local midnight on the 18th: on target that day and the next.
    await eat("All of it", "2026-11-17T23:00:00.000Z", { protein_g: 150 });
    // Nothing logged on the 19th is nothing eaten: empty at midnight, and still
    // empty at 10:00 when the brioche goes in.
    await eat("Brioche", "2026-11-20T09:00:00.000Z", { protein_g: 40 });
    let p = (await load()).snap.protein;
    expect(p.needToday).toBeCloseTo(150 + 14 * (150 / 24) - 40);
    expect(p.fromBefore).toBeCloseTo(p.needToday - 110);
    await eat("The 19th", "2026-11-18T23:00:00.000Z", { protein_g: 150 });
    await eat("Dinner to come", "2026-11-20T18:00:00.000Z", { protein_g: 50 });
    p = (await load()).snap.protein;
    expect(p.now).toBeCloseTo(150 - 75 + 40);
    expect(p.needToday).toBeCloseTo(110);
    expect(p.fromBefore).toBeCloseTo(0);

    // A day 30 g short adds those 30, marked incomplete or not.
    sqlite.exec("UPDATE food_entries SET nutrients = '{\"protein_g\":120}' WHERE title = 'The 19th'");
    p = (await load()).snap.protein;
    expect(p.needToday).toBeCloseTo(140);
    expect(p.fromBefore).toBeCloseTo(30);
    await db.setDayIncomplete("2026-11-19", true);
    p = (await load()).snap.protein;
    await db.setDayIncomplete("2026-11-19", false);
    expect(p.needToday).toBeCloseTo(140);

    // Eating that much now does land on the baseline at midnight.
    const midnight = Date.parse("2026-11-20T23:00:00.000Z");
    const after = models.goalStoreAt([{ at: NOW, amount: p.needToday }], daily, [midnight]);
    expect(must(after[0], "level") - 150 + p.now).toBeCloseTo(150);

    const run = (performed_at: string, avg_hr: number, duration_min: number) =>
      db.addWorkout({
        performed_at, title: "Run", description: null, calories_burned: 500, duration_min,
        photo_path: null, icon: null, avg_hr,
      });
    await run("2026-11-19T11:00:00.000Z", 140, 70);
    await run("2026-11-19T15:00:00.000Z", 110, 70);
    const { cardio } = (await load()).snap;
    expect(cardio.goal).toBe(300);
    expect(cardio.now).toBeCloseTo(300 + 70 - (300 / 7) * 1.5);
    // Two days spend 600/7 minutes; the run covered 70 of them.
    expect(cardio.needToday).toBeCloseTo(600 / 7 - 70);
    expect(cardio.fromBefore).toBe(0);

    await run("2026-11-20T08:00:00.000Z", 140, 60);
    const more = (await load()).snap.cardio;
    expect(more.needToday).toBe(0);
    expect(must(more.aboveUntil, "sinks to the baseline")).toBeGreaterThan(NOW);
  });
});
