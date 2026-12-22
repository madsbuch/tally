import { beforeAll, describe, expect, test } from "bun:test";
import { must } from "./helpers";
import { sqlite } from "./testDb";

// The Body tab's what-if, last cup, own-nights comparison and food hints,
// through the real loader (lib/body.ts) on a real database.
const db = await import("../src/lib/db");
const body = await import("../src/lib/body");
const plan = await import("../src/lib/bodyPlan");
const nights = await import("../src/lib/bodyNights");
const foods = await import("../src/lib/bodyFoods");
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
    const meal = plan.planOutcome(intake, profile, snap, [{ id: 1, kind: "meal", amount: 150, at: NOW }], null);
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

describe("foods for a low store", () => {
  // Spec: BODY-13
  test("foods from the diary, merged by name, with servings that close the gap", async () => {
    const { intake, snap } = await load();
    const hints = foods.foodHints(intake, snap);
    const o = must(hints.epa_dha_g, "omega-3 hint");
    expect(o.foods).toHaveLength(1);
    const salmon = must(o.foods[0], "salmon");
    expect(salmon).toMatchObject({ title: "Salmon", amount: 2.5, count: 2 });
    expect(salmon.perWeek * salmon.amount).toBeGreaterThanOrEqual(o.gap * 7);
    // Toast's trace of vitamin D would take hundreds of servings.
    expect(hints.vitamin_d_ug?.foods.some((f) => f.title === "Toast")).toBe(false);
  });

  test("a store that's fine asks for nothing", async () => {
    const { intake, snap } = await load();
    const full = { ...snap, omega3: { ...snap.omega3, index: 9 } };
    expect(foods.foodHints(intake, full).epa_dha_g).toBeUndefined();
  });
});
