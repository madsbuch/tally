import { beforeAll, describe, expect, test } from "bun:test";
import { must } from "./helpers";
import { sqlite } from "./testDb";

// The Body tab's last cup, calorie balance, own-nights comparison and goal stores,
// through the real loader (lib/body.ts) on a real database.
const db = await import("../src/lib/db");
const body = await import("../src/lib/body");
const bedtime = await import("../src/lib/bodyBedtime");
const nights = await import("../src/lib/bodyNights");
const model = await import("../src/lib/bodyModel");
const { SETTING_KEYS } = await import("../src/lib/types");
const week = await import("../src/lib/calorieWeek");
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

describe("last cup", () => {
  // Spec: BODY-6
  test("the time it gives fits, and ten minutes later doesn't", async () => {
    const { intake, profile } = await load();
    const bed = must(bedtime.nextBedtime(intake.nights, NOW), "bedtime");
    expect(new Date(bed).toISOString()).toBe("2026-11-20T22:00:00.000Z");
    const cup = bedtime.lastCup(intake, profile, NOW, 100, bed);
    const at = must(cup.at, "a time");
    const bedMg = (t: number) =>
      model.levelAt([...body.recentDoses(intake.caffeine, NOW), { at: t, amount: 100 }], model.caffeineKinetics(5), bed);
    expect(at).toBeGreaterThan(NOW);
    expect(bedMg(at)).toBeLessThan(50);
    expect(bedMg(at + 10 * 60_000)).toBeGreaterThan(49);
    expect(bedtime.lastCup(intake, profile, NOW, 400, bed).at).toBeNull();
  });

  // Spec: BODY-7
  test("bedtimes either side of midnight meet at midnight; two nights aren't enough", () => {
    const night = (iso: string) => ({ day: "", at: Date.parse(iso), offsetMin: 60, sleepMin: 480, deepMin: null });
    const some = [night("2026-11-18T22:30:00.000Z"), night("2026-11-17T23:30:00.000Z")];
    expect(bedtime.nextBedtime(some, NOW)).toBeNull();
    const bed = bedtime.nextBedtime([...some, night("2026-11-16T23:00:00.000Z")], NOW);
    expect(new Date(must(bed, "bed")).toISOString()).toBe("2026-11-20T23:00:00.000Z");
  });

  test("a usual cup is the middle of the logged ones", async () => {
    const { intake } = await load();
    expect(bedtime.usualCupMg(intake, NOW)).toBe(100);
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

  // Spec: BODY-20
  // Spec: BODY-21
  test("the last meal is clear by bed, and a later one isn't", async () => {
    await eat("Brunch", "2026-11-20T10:00:00.000Z", { calories: 740, carbs_g: 31 });
    const { intake, snap } = await load();
    expect(snap.digestion.now).toBeCloseTo(590);
    expect(snap.digestion.clearAt).toBeCloseTo(NOW + (590 / 150) * HOUR, -1);
    const bed = NOW + 11 * HOUR;
    const meal = bedtime.lastMeal(intake, NOW, 600, bed);
    const at = must(meal.at, "a time");
    expect(at).toBe(bed - 4 * HOUR);
    const left = (kcal: number, t: number) =>
      must(model.digestingAt([...body.recentDoses(body.mealDoses(intake), NOW), { at: t, amount: kcal }], [bed])[0], "kcal");
    expect(left(600, at)).toBeCloseTo(0);
    expect(left(600, at + HOUR)).toBeCloseTo(150);

    // Too late for a whole one: what still fits now does.
    const soon = NOW + 5 * HOUR;
    const late = bedtime.lastMeal(intake, NOW, 600, soon);
    expect(late.at).toBeNull();
    expect(late.roomNow).toBeCloseTo(750 - 590);
  });

  test("a usual meal is the middle of the logged ones, snacks aside", async () => {
    const { intake } = await load();
    expect(bedtime.usualMealKcal(intake, NOW)).toBe(500);
    expect(bedtime.usualMealKcal({ ...intake, calories: [] }, NOW)).toBe(600);
  });
});

describe("calories over the tracked days", () => {
  const today = "2026-11-20";
  const at = (day: string, hour: number) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00`).getTime();
  const meal = (back: number, hour: number, kcal: number) => {
    const day = shiftDay(today, -back);
    return { day, at: at(day, hour), kcal };
  };
  const input = (eaten: ReturnType<typeof meal>[], burned: ReturnType<typeof meal>[] = []) => ({
    eaten,
    burned,
    tracked: (d: string) => eaten.some((e) => e.day === d),
    target: 2000,
  });

  // Spec: BODY-22
  test("light days and exercise make room for heavy ones", () => {
    const w = week.calorieWeek(
      input([meal(3, 12, 1700), meal(2, 12, 1650), meal(1, 12, 2500), meal(0, 9, 700)], [meal(2, 18, 300)]),
      today,
      NOW,
    );
    expect(w.days.map((d) => Math.round(d.result)).slice(0, 3)).toEqual([-300, -650, 500]);
    expect(w.before).toBeCloseTo(-450);
    // Today starts there, falls 83 an hour and steps up at breakfast.
    expect(w.burnPerHour).toBeCloseTo(2000 / 24);
    expect(w.now).toBeCloseTo(-450 + 700 - 1000);
    const steps = w.todayCurve.map((p) => Math.round(p.kcal));
    expect(steps).toEqual([-450, -1200, -500, -750]);
    // Nothing more goes in by itself: it only falls from here.
    expect(w.tonight).toBeCloseTo(-750 - 1000);
    // Too few days to say what's usual.
    expect(w.usualRest).toBeNull();
  });

  // Spec: BODY-22
  // Spec: BODY-23
  test("untracked days are left out, seven count, and old ones don't", () => {
    const w = week.calorieWeek(input([1, 3, 4, 5, 6, 7, 8, 9].map((b) => meal(b, 12, 2100)), [meal(2, 12, 900)]), today, NOW);
    expect(w.days).toHaveLength(7);
    expect(w.days.map((d) => d.day)).not.toContain(shiftDay(today, -2));
    expect(w.before).toBeCloseTo(600);
    expect(week.calorieWeek(input([meal(15, 12, 5000)]), today, NOW).before).toBe(0);
  });

  // Spec: BODY-24
  test("what's usually eaten after this time is known, and not drawn in", () => {
    const eaten = [1, 2, 3, 4, 5].flatMap((b) => [meal(b, 9, 500), meal(b, 19, 1400 + b * 100)]);
    const w = week.calorieWeek(input([...eaten, meal(0, 9, 600)]), today, NOW);
    expect(w.usualRest).toBe(1700);
    expect(w.tonight).toBeCloseTo(w.before + 600 - 2000);
  });

  // Spec: BODY-23
  test("a day marked incomplete, or with only a supplement, isn't tracked", async () => {
    sqlite.exec("DELETE FROM food_entries;");
    // Another file may have left its own.
    const had = await db.getSetting(SETTING_KEYS.calorieTarget);
    await db.setSetting(SETTING_KEYS.calorieTarget, "2000");
    await eat("Feast", "2026-11-18T11:00:00.000Z", { calories: 3000 });
    await eat("Creatine", "2026-11-19T11:00:00.000Z", { creatine_g: 5, calories: 0 });
    expect(must((await load()).snap.calories, "week").before).toBeCloseTo(1000);
    // Spec: BODY-26
    await eat("Lunch", "2026-11-20T10:30:00.000Z", { calories: 500 });
    await db.addWorkout({
      performed_at: "2026-11-20T09:00:00.000Z", title: "Ride", description: null, calories_burned: 250,
      duration_min: 30, photo_path: null, icon: null, avg_hr: null,
    });
    const curve = must((await load()).snap.calories, "week").todayCurve.map((p) => p.kcal);
    const stepAt = (i: number) => must(curve[i + 1], "after") - must(curve[i], "before");
    expect(stepAt(1)).toBeCloseTo(-250);
    expect(stepAt(3)).toBeCloseTo(500);
    // However little is logged, only the mark leaves a day out. A fast across midnight
    // doesn't make an empty day a fasted one; one over the whole day does.
    const counted = async () => must((await load()).snap.calories, "week").days.map((d) => d.day);
    await eat("Only a snack", "2026-11-17T11:00:00.000Z", { calories: 900 });
    await eat("A light day", "2026-11-16T11:00:00.000Z", { calories: 1100 });
    const fast = (id: string, from: string, to: string) =>
      sqlite.query("INSERT INTO fasts (id, started_at, ended_at, goal_hours) VALUES (?, ?, ?, 16)").run(id, from, to);
    const overnight = newId("fasts");
    const whole = newId("fasts");
    fast(overnight, "2026-11-14T19:00:00.000Z", "2026-11-15T11:00:00.000Z");
    fast(whole, "2026-11-12T19:00:00.000Z", "2026-11-14T06:00:00.000Z");
    const days = await counted();
    await db.setDayIncomplete("2026-11-17", true);
    const marked = await counted();
    await db.setDayIncomplete("2026-11-17", false);
    sqlite.query("DELETE FROM fasts WHERE id IN (?, ?)").run(overnight, whole);
    expect(days).toEqual(["2026-11-13", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-20"]);
    expect(marked).toEqual(days.filter((d) => d !== "2026-11-17"));
    sqlite.exec("DELETE FROM food_entries WHERE title IN ('Only a snack', 'A light day')");
    await db.setDayIncomplete("2026-11-18", true);
    expect(must((await load()).snap.calories, "week").days).toHaveLength(1);
    await db.setDayIncomplete("2026-11-18", false);
    await db.deleteSetting(SETTING_KEYS.calorieTarget);
    expect((await load()).snap.calories).toBeNull();
    if (had != null) await db.setSetting(SETTING_KEYS.calorieTarget, had);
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
  test("the levels follow what's logged, every day counting", async () => {
    sqlite.exec("DELETE FROM food_entries; DELETE FROM workouts;");
    // Nothing logged ever: on the baseline when the day began, half of it gone by noon.
    expect((await load()).snap.protein).toMatchObject({ goal: 150, now: 75 });

    // Local midnight on the 18th: on target that day. Nothing logged on the 19th
    // is nothing eaten: empty at midnight, and still when the brioche goes in.
    await eat("All of it", "2026-11-17T23:00:00.000Z", { protein_g: 150 });
    await eat("Brioche", "2026-11-20T09:00:00.000Z", { protein_g: 40 });
    expect((await load()).snap.protein.now).toBeCloseTo(40 - 2 * (150 / 24));
    await eat("The 19th", "2026-11-18T23:00:00.000Z", { protein_g: 150 });
    await eat("Dinner to come", "2026-11-20T18:00:00.000Z", { protein_g: 50 });
    expect((await load()).snap.protein.now).toBeCloseTo(150 - 75 + 40);

    // A day 30 g short leaves it 30 lower, marked incomplete or not.
    sqlite.exec("UPDATE food_entries SET nutrients = '{\"protein_g\":120}' WHERE title = 'The 19th'");
    expect((await load()).snap.protein.now).toBeCloseTo(150 - 75 + 40 - 30);
    await db.setDayIncomplete("2026-11-19", true);
    const marked = (await load()).snap.protein.now;
    await db.setDayIncomplete("2026-11-19", false);
    expect(marked).toBeCloseTo(150 - 75 + 40 - 30);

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
  });

  // Spec: BODY-28
  test("the coach is told what the charts show, and no amount to make up", async () => {
    const { executeAssistantTool } = await import("../src/lib/assistant");
    const raw = await executeAssistantTool("query_body_levels", { at: "2026-11-20 12:00" });
    const { snap } = await load();
    expect(raw).toContain(`"protein":{"g":${Math.round(snap.protein.now)},"baseline_g":150}`);
    expect(raw).toContain(`"cardio":{"min":${Math.round(snap.cardio.now)},"baseline_min":300}`);
    expect(raw).not.toMatch(/more_today|earlier_days/);
  });
});
