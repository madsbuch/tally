/**
 * The rest of the stores: everything on the Body tab beyond caffeine, alcohol,
 * creatine and vitamin D (those are in lib/bodyModel.ts).
 *
 * Three clocks again:
 *
 * - Hours to days: glycogen, the carbohydrate kept in liver and muscle. Carbs
 *   fill it, the liver gives its own up between meals, workouts drain the
 *   muscle. When the liver runs low the body turns to fat and ketones rise —
 *   the model predicts them too, which is how a ketone meter can check it,
 *   correct it, and over time teach it how fast this liver empties.
 * - Weeks to months: the omega-3 index, ferritin (stored iron), beta-alanine's
 *   muscle carnosine, and a handful of vitamin and mineral reserves.
 * - Training and sleep: fitness against fatigue from workouts, and sleep debt
 *   from synced nights. Not nutrients, but the same shape — something that
 *   builds up and drains away.
 *
 * Like the rest, every rate, half-life and dose response is one measured in
 * people, and each constant names its study: population figures, not
 * measurements of you. Where a blood test or meter reading exists, it pins
 * the model; where it doesn't, the cards say they're estimates.
 *
 * Pure functions only; lib/body.ts feeds them.
 */
import { DAY_MS, DEFAULT_WEIGHT_KG, HOUR_MS } from "./bodyModel";
import type { Dose, Point } from "./bodyModel";
import { must } from "./must";

// ---------------------------------------------------------------------------
// Shared: bands, and a level that follows intake over weeks
// ---------------------------------------------------------------------------

/** A named range on a gauge: everything under `upTo` that isn't in an earlier one. */
export interface Band {
  upTo: number;
  key: string;
  label: string;
  /** How it reads: drives the colour. */
  tone: "bad" | "warn" | "ok" | "good";
}

export function bandOf<B extends Band>(bands: readonly B[], v: number): B {
  return bands.find((b) => v < b.upTo) ?? must(bands[bands.length - 1], "band");
}

/**
 * Days with nothing logged at all are skipped (the level holds), so a day
 * you forgot to log doesn't read as a day you ate none of it. `null` = skip.
 */
export type DailyIntake = (number | null)[];

/** Mean of the logged days in `days`, or 0 when none were. */
export function meanLogged(days: DailyIntake): number {
  const logged = days.filter((d): d is number => d != null);
  return logged.length ? logged.reduce((a, b) => a + b, 0) / logged.length : 0;
}

/**
 * A level that moves toward `steady(intake)` with the given half-life, day
 * by day. It starts where the first month's intake would have kept it — the
 * diary can't see further back, and assuming the past looked like the start
 * beats assuming it was empty.
 */
export function follow(
  days: DailyIntake,
  halfLifeDays: number,
  steady: (perDay: number) => number,
  start?: number,
): number[] {
  const keep = Math.pow(0.5, 1 / halfLifeDays);
  let level = start ?? steady(meanLogged(days.slice(0, 30)));
  return days.map((d) => {
    if (d != null) level = level * keep + (1 - keep) * steady(d);
    return level;
  });
}

// ---------------------------------------------------------------------------
// Omega-3 index
// ---------------------------------------------------------------------------

/**
 * EPA + DHA as a share of the fatty acids in red-cell membranes — what an
 * omega-3 index test measures. Red cells live about 120 days, so it follows
 * intake over months.
 *
 * Where a steady daily amount settles it is the dose-response Flock et al.
 * measured (2013, J Am Heart Assoc: 115 adults on 0 to 1.8 g a day for five
 * months): from 4.3%, a rise of 0.24 + 4.35·g − 0.90·g² points, so the first
 * gram does the most. The fit ends at 1.8 g; past its top (9.8% at 2.4 g a
 * day) the index is held there. Walker et al. (2019, AJCN: 1422 people in 14
 * trials) found the same bend, and that body weight added nothing once the
 * dose was known.
 *
 * What counts is the amount over the week, not the day it was eaten: fish
 * twice a week raised the index as much as the same EPA + DHA in daily
 * capsules (Harris et al. 2007, AJCN). So each day's dose is the mean of the
 * week up to it, and the index follows where that would settle with a
 * half-life of 35 days — a new steady state in about five months, as Flock
 * allowed for it.
 */
// Spec: BODY-34
export const OMEGA3 = {
  /** The index of people who eat little fish (Flock: 4.3 ± 0.1%). */
  baselinePct: 4.3,
  /** Points it settles higher at g a day: intercept + perG·g + perG2·g² (Flock, table 6). */
  rise: { intercept: 0.24, perG: 4.35, perG2: -0.9 },
  /** Days a dose is averaged over. */
  intakeDays: 7,
  halfLifeDays: 35,
  scaleMax: 12,
} as const;

export const OMEGA3_BANDS: readonly Band[] = [
  { upTo: 4, key: "low", label: "Low", tone: "bad" },
  { upTo: 8, key: "mid", label: "Intermediate", tone: "warn" },
  { upTo: Infinity, key: "target", label: "On target", tone: "good" },
];
export const OMEGA3_TARGET = 8;

/** g a day past which the fit's curve turns down: more settles it no higher. */
const OMEGA3_TOP_G = OMEGA3.rise.perG / (-2 * OMEGA3.rise.perG2);

/** Points the index settles above its baseline at a steady `gPerDay`. */
export function omega3Rise(gPerDay: number): number {
  const g = Math.min(OMEGA3_TOP_G, Math.max(0, gPerDay));
  return OMEGA3.rise.intercept + OMEGA3.rise.perG * g + OMEGA3.rise.perG2 * g * g;
}

export function omega3Steady(gPerDay: number): number {
  return OMEGA3.baselinePct + omega3Rise(gPerDay);
}

/** g of EPA + DHA a day that settle the index at `pct`; null when no amount does. */
export function omega3GramsFor(pct: number, offset = 0): number | null {
  const { intercept, perG, perG2 } = OMEGA3.rise;
  const need = pct - offset - OMEGA3.baselinePct - intercept;
  if (need <= 0) return 0;
  const under = perG * perG + 4 * perG2 * need;
  return under < 0 ? null : (perG - Math.sqrt(under)) / (-2 * perG2);
}

/** Each logged day as the mean of the logged days in the week up to it. */
function weekMeans(days: DailyIntake): DailyIntake {
  return days.map((d, i) => (d == null ? null : meanLogged(days.slice(Math.max(0, i - OMEGA3.intakeDays + 1), i + 1))));
}

/** The index day by day, and for `ahead` more days with no EPA + DHA at all. */
export function omega3Index(days: DailyIntake, ahead = 0): number[] {
  const start = omega3Steady(meanLogged(weekMeans(days).slice(0, 30)));
  const on = [...days, ...Array.from({ length: ahead }, () => 0)];
  return follow(weekMeans(on), OMEGA3.halfLifeDays, omega3Steady, start);
}

// ---------------------------------------------------------------------------
// Ferritin
// ---------------------------------------------------------------------------

/**
 * Ferritin (µg/L) tracks the iron kept in store: each µg/L is roughly 8 mg
 * of it. The body absorbs more iron when the store is low and less when it's
 * full (hepcidin), which is what keeps most people from running empty or
 * filling up.
 *
 * How much of the iron in a diet gets in at a given ferritin is from the
 * model Fairweather-Tait et al. fitted to British and Irish adults (2017,
 * AJCN; the model is Dainty et al. 2014): at 15, 30 and 60 µg/L, 22.3, 16.3
 * and 11.6% in men, 27.2, 17.2 and 10.6% in women before the menopause, 18.4,
 * 12.7 and 10.5% after it. Between those it runs straight on a log-log
 * scale, and beyond them it keeps the nearest stretch's slope (to no more
 * than 40%, the most the fit considered). Kept up above 60 µg/L, that slope
 * settles each group at its own diet close to where the surveys found it:
 * men around 110 µg/L on 13.6 mg a day, women around 35 on 10.3.
 *
 * What the store loses a day is what Hunt et al. measured with an iron
 * tracer (2009, AJCN; medians): 1.18 mg in men, 1.58 in menstruating women,
 * 0.99 after the menopause, taken here to be from 51. Periods differ a lot
 * (0.65 to 4.88 mg), and blood donation adds to it; the app knows neither.
 *
 * The least certain card: iron absorption depends on what it's eaten with,
 * and not every logged food has its iron estimated.
 */
// Spec: BODY-34
export const FERRITIN = {
  mgPerUgL: 8,
  /** Ferritin, µg/L, at which the share absorbed is given. */
  absorbAt: [15, 30, 60],
  groups: {
    men: { absorbed: [0.223, 0.163, 0.116], lossMgPerDay: 1.18 },
    women: { absorbed: [0.272, 0.172, 0.106], lossMgPerDay: 1.58 },
    womenAfter: { absorbed: [0.184, 0.127, 0.105], lossMgPerDay: 0.99 },
    /** Sex not known: midway between men and menstruating women. */
    anyone: { absorbed: [0.2475, 0.1675, 0.111], lossMgPerDay: 1.38 },
  },
  absorbMax: 0.4,
  /** From this age a woman is taken to be past the menopause. */
  afterAge: 51,
  scaleMax: 300,
} as const;

export type IronGroup = keyof typeof FERRITIN.groups;

/** Whose absorption and losses apply; a woman of unknown age is taken to menstruate. */
export function ironGroup(sex?: "male" | "female" | null, ageYears?: number | null): IronGroup {
  if (sex === "male") return "men";
  if (sex === "female") return ageYears != null && ageYears >= FERRITIN.afterAge ? "womenAfter" : "women";
  return "anyone";
}

export const FERRITIN_BANDS: readonly Band[] = [
  { upTo: 30, key: "low", label: "Low", tone: "bad" },
  { upTo: 50, key: "borderline", label: "Borderline", tone: "warn" },
  { upTo: 200, key: "good", label: "Good", tone: "good" },
  { upTo: 300, key: "upper", label: "Upper normal", tone: "ok" },
  { upTo: Infinity, key: "high", label: "High", tone: "warn" },
];

/** The stretch of the absorption curve `ferritin` is on: a point on it and its log-log slope. */
function ironStretch(group: IronGroup, upper: boolean): { at: number; share: number; slope: number } {
  const [f0, f1, f2] = FERRITIN.absorbAt;
  const [a0, a1, a2] = FERRITIN.groups[group].absorbed;
  return upper
    ? { at: f1, share: a1, slope: Math.log(a2 / a1) / Math.log(f2 / f1) }
    : { at: f1, share: a1, slope: Math.log(a1 / a0) / Math.log(f1 / f0) };
}

/** Share of the iron eaten that is absorbed at this ferritin. */
export function ironAbsorbedShare(ferritin: number, group: IronGroup = "anyone"): number {
  const f = Math.max(1, ferritin);
  const { at, share, slope } = ironStretch(group, f > FERRITIN.absorbAt[1]);
  return Math.min(FERRITIN.absorbMax, share * Math.pow(f / at, slope));
}

/** Where ferritin settles at a steady daily iron intake. */
export function ferritinSteady(mgPerDay: number, group: IronGroup = "anyone"): number {
  // Absorbed = loss, solved for ferritin on each stretch of the curve.
  const need = FERRITIN.groups[group].lossMgPerDay / Math.max(1e-6, mgPerDay);
  if (need >= FERRITIN.absorbMax) return 5;
  const upper = need < FERRITIN.groups[group].absorbed[1];
  const { at, share, slope } = ironStretch(group, upper);
  return Math.min(600, Math.max(5, at * Math.pow(need / share, 1 / slope)));
}

/** mg of iron a day that settle ferritin at `target`. */
export function ironFor(target: number, group: IronGroup = "anyone"): number {
  return FERRITIN.groups[group].lossMgPerDay / ironAbsorbedShare(target, group);
}

/**
 * Ferritin day by day. `start` is the level on day 0 (a blood test, or where
 * the first month's intake settles); `pinAt` re-sets it to a test result on
 * that index.
 */
export function ferritinSeries(
  days: DailyIntake,
  group: IronGroup = "anyone",
  start?: number,
  pinAt?: { i: number; value: number },
): number[] {
  const loss = FERRITIN.groups[group].lossMgPerDay;
  let f = start ?? ferritinSteady(meanLogged(days.slice(0, 30)), group);
  return days.map((mg, i) => {
    if (mg != null) f = Math.max(1, f + (Math.max(0, mg) * ironAbsorbedShare(f, group) - loss) / FERRITIN.mgPerUgL);
    if (pinAt && i === pinAt.i) f = pinAt.value;
    return f;
  });
}

// ---------------------------------------------------------------------------
// Beta-alanine
// ---------------------------------------------------------------------------

/**
 * Beta-alanine raises muscle carnosine, the buffer behind the "burn" in
 * hard 1–4 minute efforts. Shown as a share of the most it rises: on 6.4 g a
 * day for 24 weeks it peaked 115% up, on average (Saunders et al. 2017).
 *
 * Each gram fills a fixed fraction of the room that's left, and the store
 * halves in about 50 days once it stops. That reproduces the biopsies: 3.2
 * and 6.4 g a day for four weeks gave +42% and +64% (Harris et al. 2006;
 * here +41% and +65%), and 4 g a day rising to 6.4 gave +59% at four weeks
 * and +80% at ten (Hill et al. 2007; here +59% and +82%).
 */
// Spec: BODY-34
export const BETA_ALANINE = {
  /** Fraction of the remaining room each gram fills. */
  perGram: 0.006,
  halfLifeDays: 50,
  /** Carnosine rise, %, at a full store. */
  maxRisePct: 115,
};
/** Roughly where studies start seeing the benefit: +40% carnosine. */
export const BETA_ALANINE_WORKING = 0.35;

export function betaAlanineStore(dailyGrams: number[]): number[] {
  const keep = Math.pow(0.5, 1 / BETA_ALANINE.halfLifeDays);
  let s = 0;
  return dailyGrams.map((g) => {
    const fill = 1 - Math.exp(-BETA_ALANINE.perGram * Math.max(0, g));
    s = Math.min(1, s * keep + (1 - s * keep) * fill);
    return s;
  });
}

// ---------------------------------------------------------------------------
// Vitamin and mineral reserves
// ---------------------------------------------------------------------------

/**
 * Smaller reserves, one row each: how full, where 100% is what meeting the
 * daily reference intake keeps it at. Each follows intake with the half-life
 * of the body's own store of it, as tracer and depletion studies found it:
 *
 * - Folate: tissue folate, mostly in the liver, has a mean residence time of
 *   124 days at 400 µg a day and 212 at 200 (Gregory et al. 1998, J Nutr),
 *   119 days in Lin et al. 2004 (AJCN): half-lives of 82 to 147 days.
 * - Iodine: the thyroid's iodine, half-life 80 days (the ICRP's reference
 *   value; 66 ± 6 days measured by Kramer et al. 2002).
 * - B12: 0.13% of the body's store is lost a day (five studies pooled, Doets
 *   et al. 2013, Ann Nutr Metab): a half-life of about 530 days.
 * - Vitamin A: about 0.5% of the liver's store a day; half-life 154 days
 *   (75 to 241) in men on a diet without it (Sauberlich et al. 1974).
 * - Vitamin E: nearly all of it is in body fat, which turns it over with a
 *   half-life of 184 ± 48 days (Novotny et al. 2012, J Nutr).
 * - Vitamin K: a pool smaller than a day's intake, turned over in about
 *   1.5 days (Olson et al. 2002, Br J Nutr; the liver's fell to a quarter in
 *   three days in Usui et al. 1990).
 *
 * The reference intakes are the US ones (IOM), which for vitamins A and K
 * differ between men and women.
 */
export interface ReserveDef {
  key: "folate_ug" | "iodine_ug" | "vitamin_b12_ug" | "vitamin_a_ug" | "vitamin_e_mg" | "vitamin_k_ug";
  label: string;
  glyph: string;
  /** Daily reference intake; a man's where a woman's differs. */
  ref: number;
  /** A woman's, where it differs. */
  refFemale?: number;
  halfLifeDays: number;
  where: string;
}

export const RESERVES: ReserveDef[] = [
  { key: "folate_ug", label: "Folate", glyph: "🥬", ref: 400, halfLifeDays: 100, where: "the liver and other tissues, for months" },
  { key: "iodine_ug", label: "Iodine", glyph: "🧂", ref: 150, halfLifeDays: 80, where: "the thyroid, for months" },
  { key: "vitamin_b12_ug", label: "B12", glyph: "🥩", ref: 2.4, halfLifeDays: 530, where: "the liver, for years" },
  {
    key: "vitamin_a_ug",
    label: "Vitamin A",
    glyph: "🥕",
    ref: 900,
    refFemale: 700,
    halfLifeDays: 150,
    where: "the liver, for months to years",
  },
  { key: "vitamin_e_mg", label: "Vitamin E", glyph: "🌻", ref: 15, halfLifeDays: 184, where: "body fat, for years" },
  {
    key: "vitamin_k_ug",
    label: "Vitamin K",
    glyph: "🥦",
    ref: 120,
    refFemale: 90,
    halfLifeDays: 1.5,
    where: "barely at all: a day or two",
  },
];

/** The daily reference intake for this person; a man's where the sex isn't known. */
export function reserveRef(def: ReserveDef, sex: "male" | "female" | null): number {
  return sex === "female" ? (def.refFemale ?? def.ref) : def.ref;
}

/**
 * Vitamin B12 gets in two ways: carried by intrinsic factor, which takes up
 * about half of a small dose and no more than about 1.5 µg from one meal, and
 * by plain diffusion, about 1.2% of whatever is there (EFSA 2015; the Nordic
 * Nutrition Recommendations 2023). That is why B12 pills hold 250 to 1000 µg.
 * The carrier needs four to six hours before it takes up more.
 */
export const B12 = {
  carriedShare: 0.5,
  carriedMaxUg: 1.5,
  diffusedShare: 0.012,
  /** What's taken within this of a meal's first dose is part of that meal. */
  mealHours: 4,
} as const;

/** µg of B12 absorbed from `ug` taken at one meal. */
export function b12Absorbed(ug: number): number {
  const d = Math.max(0, ug);
  return Math.min(B12.carriedShare * d, B12.carriedMaxUg) + B12.diffusedShare * d;
}

/**
 * B12 as the reserve counts it, per local day: each meal's dose in the µg of
 * ordinary food that would get as much absorbed, so food counts in full and a
 * pill for the little of it that gets in.
 */
export function b12Counted(doses: { at: number; amount: number; day: string }[]): Map<string, number> {
  const perUg = B12.carriedShare + B12.diffusedShare;
  const byDay = new Map<string, number>();
  let meal: { from: number; day: string; ug: number } | null = null;
  const close = () => {
    if (meal) byDay.set(meal.day, (byDay.get(meal.day) ?? 0) + b12Absorbed(meal.ug) / perUg);
  };
  for (const d of [...doses].sort((a, b) => a.at - b.at)) {
    if (!(d.amount > 0)) continue;
    if (meal && d.at - meal.from < B12.mealHours * 3_600_000) meal.ug += d.amount;
    else {
      close();
      meal = { from: d.at, day: d.day, ug: d.amount };
    }
  }
  close();
  return byDay;
}

/** Above this a reserve is just full; more doesn't show. */
export const RESERVE_CAP = 1.5;

export const RESERVE_BANDS: readonly Band[] = [
  { upTo: 0.5, key: "low", label: "Low", tone: "bad" },
  { upTo: 0.9, key: "part", label: "Partly full", tone: "warn" },
  { upTo: Infinity, key: "full", label: "Full", tone: "good" },
];

/** A reserve, 0..RESERVE_CAP of full, day by day, against a daily reference of `ref`. */
export function reserveSeries(def: ReserveDef, days: DailyIntake, ref = def.ref): number[] {
  return follow(days, def.halfLifeDays, (amount) => Math.min(RESERVE_CAP, amount / ref));
}

// ---------------------------------------------------------------------------
// Glycogen
// ---------------------------------------------------------------------------

/**
 * Carbohydrate stored as glycogen: about 1.45 g per kg of body weight in the
 * liver (~100 g), which keeps blood sugar up between meals, and about 6 g per
 * kg in muscle, which only the muscle itself can use.
 *
 * The liver's course through a fast is the one Rothman et al. followed with
 * 13C NMR (1991, Science; the figures as Roden, Petersen & Shulman give them,
 * 2001): 396 mmol/L four hours after a meal ("full" here), 251 at 15 hours;
 * 4.3 µmol of glucose per kg a minute given up over the first 22 hours, 1.7
 * from there to 46 hours and 0.3 from there to 64, by when 83% of it is
 * gone. The first hours go faster than that average: 5.8 µmol per kg a
 * minute from 5 to 12 hours after a meal (Petersen et al. 1996), the same
 * fall Taylor et al. (1996, J Clin Invest) saw once a meal's peak had
 * passed. Taken by how full the liver is, not by the clock, that is four
 * paces: 5.8 down to 63% of full, what is left of the 22-hour average down
 * to 48%, 1.7 down to 21%, and 0.3 below. From the start most of the glucose
 * the body gets through is made new: the 4.3 was 36% of it.
 *
 * Every 15 minutes: eaten carbs are absorbed, half of what's left every 1.3
 * hours, which puts the liver's peak four and a half to five hours after a
 * meal, where Taylor measured it. While they cover what the body gets
 * through, the liver gives up nothing and stores 19% of what comes in
 * (Taylor: a mixed meal after a night's fast); while they cover part of it,
 * the liver gives up the rest's share of its pace. Workouts burn
 * carbohydrate, more of it the harder they are (van Loon et al. 2001, J
 * Physiol: fat gave 55% of the energy at 40% of maximal power, 49% at 55%
 * and 24% at 75%, and about a quarter of the carbohydrate came from the
 * blood), mostly out of the muscle. With the liver under half, ketones
 * climb.
 *
 * Muscle holds more in men, who carry more of it: 38% of body weight against
 * 31% in women (Janssen et al. 2000, J Appl Physiol), at about 17 g per kg of
 * muscle. It only moves two ways: a workout takes carbohydrate out of it,
 * and carbs beyond what the body gets through and the liver stores put it
 * back — faster the emptier it is (a drained muscle pulls glucose in on its
 * own for a few hours, and stays more sensitive to insulin for a day), so a
 * hard session is made good in about a day of eating plenty of carbs and two
 * of eating normally. Rest and fasting leave it alone: muscle can't hand its
 * glycogen back to the blood.
 */
// Spec: BODY-34
export const GLYCOGEN = {
  /** A full liver, g per kg of body weight. */
  liverPerKg: 1.45,
  /** A full muscle store, g per kg of body weight. */
  musclePerKg: { male: 6.6, female: 5.3, anyone: 6 },
  absorbHalfLifeH: 1.3,
  /** Glucose the body gets through, g per kg an hour (11.9 µmol per kg a minute). */
  demandGPerKgH: 0.129,
  /**
   * What the liver gives up with nothing coming in, g per kg an hour, by how
   * full it is: each pace holds while it's over that share (5.8, 3.3, 1.7
   * and 0.3 µmol per kg a minute).
   */
  liverPaces: [
    { over: 0.63, gPerKgH: 0.0564 },
    { over: 0.48, gPerKgH: 0.0317 },
    { over: 0.21, gPerKgH: 0.0165 },
    { over: 0, gPerKgH: 0.0029 },
  ],
  /** Share of the carbohydrate coming in that the liver stores. */
  liverShare: 0.19,
  /** Fastest muscle can refill, g/h: when it's full, and the extra when empty. */
  muscleMaxGPerH: 8,
  muscleMaxExtraGPerH: 16,
  /** Share of workout energy from carbohydrate, by intensity. */
  carbShareHard: 0.75,
  carbShareZone2: 0.5,
  /** For a whole session Garmin called low aerobic / anaerobic, with no zone minutes. */
  carbShareLow: 0.45,
  carbShareAnaerobic: 0.8,
  /** Share of workout carbohydrate that comes out of the blood (liver). */
  workoutFromLiver: 0.2,
  /** Workouts with no duration are taken as this long, min. */
  defaultWorkoutMin: 45,
  stepMs: 15 * 60_000,
} as const;
/** Under this share of liver glycogen, ketones are expected to rise. */
export const LIVER_KETOSIS = 0.5;

/** Whose muscle: a man's, a woman's, or the midpoint. */
type Sex = "male" | "female" | null | undefined;

/** A full liver, g. */
export function liverCapG(weightKg: number): number {
  return GLYCOGEN.liverPerKg * weightKg;
}

/** A full muscle store, g. */
export function muscleCapG(weightKg: number, sex?: Sex): number {
  return GLYCOGEN.musclePerKg[sex ?? "anyone"] * weightKg;
}

/** g an hour the liver gives up with nothing coming in, at this fullness (0–1). */
export function liverPaceGPerH(full: number, weightKg: number, drain = 1): number {
  if (full <= 0) return 0;
  const pace = GLYCOGEN.liverPaces.find((p) => full > p.over) ?? GLYCOGEN.liverPaces[3];
  return pace.gPerKgH * weightKg * drain;
}

/** One of the liver's paces: g an hour, the share of full it holds down to, and how long a full liver takes to get there. */
export interface LiverPace {
  perHour: number;
  over: number;
  hoursFromFull: number;
}

/** The liver with nothing coming in, in figures: its four paces, fullest first. */
export function liverFast(weightKg: number, drain = 1): [LiverPace, LiverPace, LiverPace, LiverPace] {
  const cap = liverCapG(weightKg);
  const [a, b, c, d] = GLYCOGEN.liverPaces;
  const pace = (p: { over: number; gPerKgH: number }, from: number, hoursBefore: number): LiverPace => {
    const perHour = p.gPerKgH * weightKg * drain;
    return { perHour, over: p.over, hoursFromFull: hoursBefore + ((from - p.over) * cap) / perHour };
  };
  const first = pace(a, 1, 0);
  const second = pace(b, a.over, first.hoursFromFull);
  const third = pace(c, b.over, second.hoursFromFull);
  return [first, second, third, pace(d, c.over, third.hoursFromFull)];
}

/**
 * Blood β-ketones, as the liver's glycogen predicts them. With a full liver
 * they sit at a fed baseline; as it empties they climb toward a ceiling that
 * is higher the emptier it is, slowly. Set to what fasts have measured:
 * 0.5 mmol/L reached 21 hours in, 19 mmol/L·h under the curve of the first
 * 36, and 0.5 reached three and a half hours sooner when the fast starts
 * with a treadmill session (Deru et al. 2021, Med Sci Sports Exerc), then
 * about 1.5–2.5 at two days and 3–4 at three, levelling off at 6 to 7 after
 * weeks (Cahill's starvation curves). Carbs coming in shut ketone production
 * off within a couple of hours, well before the liver has refilled.
 *
 * This is what makes a meter reading a check on the model rather than just a
 * correction to it: the model says what the strip should show, the strip says
 * what it did, and the gap is what the personal drain rate is fitted from.
 */
export const KETONES = {
  baseMmol: 0.1,
  /** Where they would level off with the liver empty. */
  maxMmol: 7,
  riseTauH: 60,
  fallTauH: 2,
};

export interface WorkoutBurn {
  /** Epoch ms it started. */
  at: number;
  durationMin: number | null;
  kcal: number;
  zone2Min: number | null;
  /** Garmin's training load for the activity, when the watch recorded it. */
  garminLoad?: number | null;
  /** Which kind of load it was, when Garmin's numbers say (see focusOf). */
  focus?: LoadFocus | null;
}

export interface MeterReading {
  at: number;
  /** mmol/L. */
  value: number;
}

/**
 * One sitting at the meter: a ketone strip, a glucose strip, or both taken
 * together (within half an hour). mmol/L.
 */
export interface FuelReading {
  at: number;
  ketone: number | null;
  glucose: number | null;
}

export interface GlycogenPoint {
  t: number;
  /** 0..1 of a full store. */
  liver: number;
  muscle: number;
  /** Predicted blood ketones, mmol/L. */
  ketone: number;
}

/** What a reading did to the model when it arrived. */
export interface ReadingCheck {
  reading: FuelReading;
  /** Ketones the model expected at that moment, mmol/L. */
  predictedKetone: number;
  /** Liver, 0..1, before and after the reading was taken into account. */
  liverBefore: number;
  liverAfter: number;
}

/** How a muscle store reads, by how full it is. */
export const MUSCLE_BANDS: readonly Band[] = [
  { upTo: 0.3, key: "low", label: "Low: hard efforts will fade early", tone: "bad" },
  { upTo: 0.5, key: "drawn", label: "Drawn down", tone: "warn" },
  { upTo: 0.8, key: "ready", label: "Ready for a normal session", tone: "ok" },
  { upTo: Infinity, key: "full", label: "Topped up", tone: "good" },
];

/** Share of a workout's energy that comes from carbohydrate. */
export function carbShareOf(w: WorkoutBurn, min: number): number {
  const g = GLYCOGEN;
  if (w.zone2Min == null && w.focus === "low") return g.carbShareLow;
  if (w.zone2Min == null && w.focus === "anaerobic") return g.carbShareAnaerobic;
  const z2 = Math.min(min, Math.max(0, w.zone2Min ?? 0));
  const hard: number = w.focus === "anaerobic" ? g.carbShareAnaerobic : g.carbShareHard;
  return (z2 * g.carbShareZone2 + (min - z2) * hard) / min;
}

/** Grams of carbohydrate a workout takes out of muscle (the rest is the liver's). */
export function muscleCostG(w: WorkoutBurn): number {
  const min = w.durationMin && w.durationMin > 0 ? w.durationMin : GLYCOGEN.defaultWorkoutMin;
  return ((Math.max(0, w.kcal) * carbShareOf(w, min)) / 4) * (1 - GLYCOGEN.workoutFromLiver);
}

/** Linear interpolation through `pts` (x ascending), flat beyond the ends. */
function interp(pts: readonly (readonly [number, number])[], x: number): number {
  const first = must(pts[0], "point");
  if (x <= first[0]) return first[1];
  let [x0, y0] = first;
  for (const [x1, y1] of pts) {
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    [x0, y0] = [x1, y1];
  }
  return y0;
}

/**
 * The most liver (0..1) a ketone reading of at least 0.3 mmol/L allows: where
 * the liver is when a fast from full shows that much.
 */
const LIVER_CEILING = [
  [0.3, 0.62],
  [0.5, 0.53],
  [1, 0.39],
  [1.5, 0.29],
  [2, 0.21],
  [3, 0.17],
  [4, 0.12],
] as const;
/** The least liver (0..1) a ketone reading under 0.3 mmol/L allows. */
const LIVER_FLOOR = [
  [0, 0.6],
  [0.3, 0.5],
] as const;

/** A workout this recently can raise ketones by itself. */
const POST_WORKOUT_H = 3;

/**
 * What a reading says about the liver: a ceiling or a floor (0..1), and how
 * far to trust it (0..1 — the share of the way the model moves to meet it).
 *
 * Ketones carry the signal. Glucose can't on its own — the body holds it
 * steady whether the liver is full or half empty — but taken with the ketone
 * strip it says how much to believe it: raised ketones with low glucose is
 * the fasting picture and counts in full; raised ketones with high glucose is
 * something else (a meal just eaten, MCT oil, ketone salts) and counts for
 * less. A workout in the last few hours raises ketones too, so it also takes
 * some weight off. A glucose strip alone only speaks when it reads low: the
 * liver isn't keeping up, so it's probably near empty.
 */
export function liverEvidence(
  r: FuelReading,
  hoursSinceWorkout: number | null = null,
): { ceiling?: number; floor?: number; weight: number } | null {
  const k = r.ketone;
  const g = r.glucose;
  if (k == null) {
    return g != null && g < 3.9 ? { ceiling: 0.25, weight: 0.5 } : null;
  }
  if (k < 0.3) {
    return { floor: interp(LIVER_FLOOR, k), weight: g != null && g >= 4.4 ? 1 : 0.8 };
  }
  let weight = g == null ? 0.8 : g < 4.4 ? 1 : g > 6 ? 0.4 : 0.8;
  if (hoursSinceWorkout != null && hoursSinceWorkout < POST_WORKOUT_H) weight *= 0.7;
  return { ceiling: interp(LIVER_CEILING, k), weight };
}

export interface GlycogenInput {
  /** Net carbs eaten, g. */
  carbs: Dose[];
  workouts: WorkoutBurn[];
  readings: FuelReading[];
  fromMs: number;
  toMs: number;
  /** Where the simulation starts, before the window opens. */
  warmupFromMs: number;
  weightKg?: number;
  sex?: "male" | "female" | null;
  /**
   * How fast this liver empties against the textbook's (1 = the same): the
   * personal number fitDrain works out from past readings.
   */
  drain?: number;
  /** False runs it blind to the readings: what the model alone would say. */
  pin?: boolean;
  /** From when to add up what went in and out of muscle (default: `fromMs`). */
  ledgerFromMs?: number;
}

export interface GlycogenRun {
  points: GlycogenPoint[];
  /** Each reading inside the window, with what the model expected. */
  checks: ReadingCheck[];
  /** Grams workouts took out of muscle and carbs put back, since `ledgerFromMs`. */
  muscleBurnedG: number;
  muscleRefilledG: number;
  /** A full muscle store and a full liver, g. */
  muscleCapG: number;
  liverCapG: number;
}

/**
 * Glycogen and the ketones it predicts from `fromMs` to `toMs`, every 15
 * minutes. Starts at `warmupFromMs` at a typical fed state, so the window
 * opens on something carbs and workouts have already shaped.
 *
 * A reading pulls the liver toward what it implies (liverEvidence) and sets
 * the ketone level to what the strip showed.
 */
export function simulateGlycogen(input: GlycogenInput): GlycogenRun {
  const { fromMs, toMs, warmupFromMs, weightKg = DEFAULT_WEIGHT_KG, drain = 1, pin = true } = input;
  const g = GLYCOGEN;
  const stepH = g.stepMs / HOUR_MS;
  const liverCap = liverCapG(weightKg);
  const muscleCap = muscleCapG(weightKg, input.sex);
  const absorbed = 1 - Math.pow(0.5, stepH / g.absorbHalfLifeH);
  const rise = 1 - Math.exp(-stepH / KETONES.riseTauH);
  const fall = 1 - Math.exp(-stepH / KETONES.fallTauH);

  const doses = input.carbs.filter((d) => d.amount > 0 && d.at <= toMs).sort((a, b) => a.at - b.at);
  const reads = pin ? input.readings.filter((r) => r.at <= toMs).sort((a, b) => a.at - b.at) : [];
  // Per-step carbohydrate burn from workouts, spread over each one.
  const burns = input.workouts
    .map((w) => {
      const min = w.durationMin && w.durationMin > 0 ? w.durationMin : g.defaultWorkoutMin;
      const carbG = (Math.max(0, w.kcal) * carbShareOf(w, min)) / 4;
      return { start: w.at, end: w.at + min * 60_000, perStep: (carbG * g.stepMs) / (min * 60_000) };
    })
    .sort((a, b) => a.start - b.start);

  let t = Math.min(warmupFromMs, fromMs);
  t = fromMs - Math.ceil((fromMs - t) / g.stepMs) * g.stepMs;
  let gut = 0;
  let liver = 0.7 * liverCap;
  let muscle = 0.8 * muscleCap;
  let ketone = KETONES.baseMmol;
  let di = 0;
  let ri = 0;
  /** First workout that hasn't ended yet, and the end of the last that has. */
  let bi = 0;
  let lastWorkoutEnd: number | null = null;
  const points: GlycogenPoint[] = [];
  const checks: ReadingCheck[] = [];
  const ledgerFrom = input.ledgerFromMs ?? fromMs;
  let muscleBurnedG = 0;
  let muscleRefilledG = 0;
  for (; t <= toMs; t += g.stepMs) {
    for (let d = doses[di]; d && d.at <= t; d = doses[++di]) gut += d.amount;
    for (let b = burns[bi]; b && b.end <= t; b = burns[++bi]) lastWorkoutEnd = Math.max(lastWorkoutEnd ?? 0, b.end);
    for (let r = reads[ri]; r && r.at <= t; r = reads[++ri]) {
      const before = liver / liverCap;
      const sinceWorkout =
        (burns[bi]?.start ?? Infinity) <= r.at
          ? 0
          : lastWorkoutEnd != null
            ? (r.at - lastWorkoutEnd) / HOUR_MS
            : null;
      const ev = liverEvidence(r, sinceWorkout);
      if (ev) {
        const target =
          ev.ceiling != null ? Math.min(before, ev.ceiling) : Math.max(before, ev.floor ?? before);
        liver = (before + (target - before) * ev.weight) * liverCap;
      }
      if (r.at >= fromMs) {
        checks.push({ reading: r, predictedKetone: ketone, liverBefore: before, liverAfter: liver / liverCap });
      }
      if (r.ketone != null) ketone = r.ketone;
    }
    if (t >= fromMs) points.push({ t, liver: liver / liverCap, muscle: muscle / muscleCap, ketone });

    const inflow = gut * absorbed;
    gut -= inflow;
    const demand = g.demandGPerKgH * weightKg * stepH;
    /** How much of what the body gets through the gut is covering, 0–1. */
    const covered = Math.min(1, inflow / demand);
    // The liver stores its share of what comes in, and gives up its own pace
    // for the share of the body's glucose the gut isn't covering.
    const toLiver = Math.min(inflow * g.liverShare, liverCap - liver);
    liver = Math.max(0, liver + toLiver - liverPaceGPerH(liver / liverCap, weightKg, drain) * stepH * (1 - covered));
    // Muscle takes from what's left beyond that.
    const room = 1 - muscle / muscleCap;
    const toMuscle = Math.min(
      Math.max(0, inflow - demand - toLiver),
      (g.muscleMaxGPerH + g.muscleMaxExtraGPerH * room) * stepH,
      muscleCap - muscle,
    );
    muscle += toMuscle;
    if (t >= ledgerFrom) muscleRefilledG += toMuscle;
    for (let i = bi; i < burns.length; i++) {
      const b = burns[i];
      if (!b || b.start > t) break;
      if (t >= b.end) continue;
      const fromLiver = b.perStep * g.workoutFromLiver;
      const fromMuscle = b.perStep - fromLiver;
      const m = Math.min(muscle, fromMuscle);
      muscle -= m;
      if (t >= ledgerFrom) muscleBurnedG += m;
      liver = Math.max(0, liver - fromLiver - (fromMuscle - m));
    }

    const lf = liver / liverCap;
    const goal = KETONES.baseMmol + (KETONES.maxMmol - KETONES.baseMmol) * (1 - lf) * (1 - covered);
    ketone += (goal - ketone) * (goal > ketone ? rise : fall);
  }
  return { points, checks, muscleBurnedG, muscleRefilledG, muscleCapG: muscleCap, liverCapG: liverCap };
}

/** First point at or after `fromMs` where the liver is under `threshold`, or null. */
export function liverBelowAt(points: GlycogenPoint[], fromMs: number, threshold = LIVER_KETOSIS): number | null {
  for (const p of points) if (p.t >= fromMs && p.liver < threshold) return p.t;
  return null;
}

export function liverSeries(points: GlycogenPoint[]): Point[] {
  return points.map((p) => ({ t: p.t, amount: p.liver * 100 }));
}

export function ketoneSeries(points: GlycogenPoint[]): Point[] {
  return points.map((p) => ({ t: p.t, amount: p.ketone }));
}

/** The personal drain rate, and how many readings it was fitted to. */
export interface DrainFit {
  /** Against the textbook: 1.2 = this liver empties 20% faster. */
  drain: number;
  used: number;
}

/** Drain rates tried, slowest to fastest. */
const DRAIN_CANDIDATES = [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6];
/** Fewer ketone readings than this say too little to fit anything to. */
export const DRAIN_FIT_MIN_READINGS = 3;
/** How hard the fit is held to the textbook: a few readings barely move it. */
const DRAIN_PRIOR = 1.5;

/**
 * How fast this person's liver empties, from their own ketone readings: the
 * model is run blind over the history at each candidate rate, and the one
 * whose predicted ketones sit closest to what the meter showed wins — held
 * toward the textbook, so it takes several readings that agree to move it.
 * Errors are compared on a log scale (0.1 against 0.4 matters as much as 1
 * against 3).
 *
 * `readings` should only be ones the diary can account for: a reading after
 * days with nothing logged looks like a fast to the model when it wasn't.
 * Null with too few of them.
 */
export function fitDrain(input: Omit<GlycogenInput, "readings" | "drain" | "pin">, readings: FuelReading[]): DrainFit | null {
  const used = readings.filter(
    (r): r is FuelReading & { ketone: number } => r.ketone != null && r.at >= input.fromMs && r.at <= input.toMs,
  );
  if (used.length < DRAIN_FIT_MIN_READINGS) return null;
  const squash = (k: number) => Math.log(Math.max(0, k) + 0.2);
  let best = 1;
  let bestCost = Infinity;
  for (const drain of DRAIN_CANDIDATES) {
    const { points } = simulateGlycogen({ ...input, readings: [], drain, pin: false });
    const first = points[0];
    if (!first) return null;
    let cost = DRAIN_PRIOR * Math.log(drain) ** 2;
    for (const r of used) {
      const p = points[Math.min(points.length - 1, Math.max(0, Math.round((r.at - first.t) / GLYCOGEN.stepMs)))];
      if (!p) continue;
      cost += (squash(p.ketone) - squash(r.ketone)) ** 2;
    }
    // Ties go to the rate nearest the textbook.
    if (cost < bestCost - 1e-9 || (Math.abs(cost - bestCost) <= 1e-9 && Math.abs(drain - 1) < Math.abs(best - 1))) {
      best = drain;
      bestCost = cost;
    }
  }
  return { drain: best, used: used.length };
}

// ---------------------------------------------------------------------------
// Training load
// ---------------------------------------------------------------------------

/**
 * Fitness and fatigue, the way Garmin reads them: each day's training load
 * folds into a long average (4 weeks, "chronic") and a short one (1 week,
 * "acute"). A workout's load is Garmin's own — its heart-rate based training
 * load for the activity, the number the watch adds up — and a workout that
 * has none (logged by hand) counts by its energy instead, in tens of kcal: a
 * one-hour 600 kcal ride is 60, which sits on roughly the same scale.
 *
 * The averages lean toward the newest days, weighted as Williams et al.
 * proposed for this ratio (2017, Br J Sports Med): today's load counts for
 * 2 ÷ (days + 1) of the average, what was there for the rest. That makes
 * them 7- and 28-day averages in the sense a plain one is; unfed, they halve
 * in about 2.4 and 9.7 days.
 *
 * Both are kept as daily averages; times 7 they read as Garmin's weekly acute
 * and chronic load. Their ratio (acute ÷ chronic) is the readable part: 0.8–1.3
 * is building steadily, over 1.5 is a jump the body hasn't been prepared for,
 * under 0.8 is easing off. Injuries were likelier after such jumps in team
 * sports, most clearly with these weighted averages (Murray et al. 2017, Br J
 * Sports Med); that steering by the ratio prevents any has not been shown
 * (Impellizzeri et al. 2020).
 */
// Spec: BODY-34
export const TRAINING = {
  /** Garmin's chronic load window. */
  fitnessDays: 28,
  fatigueDays: 7,
  kcalPerLoad: 10,
  /** Under this fitness (daily load) there isn't enough history to read a ratio. */
  minFitness: 5,
  /** Daily averages × this = Garmin's weekly acute/chronic load. */
  weekly: 7,
};

export const TRAINING_BANDS: readonly Band[] = [
  { upTo: 0.8, key: "easing", label: "Easing off", tone: "ok" },
  { upTo: 1.3, key: "building", label: "Building", tone: "good" },
  { upTo: 1.5, key: "pushing", label: "Pushing", tone: "warn" },
  { upTo: Infinity, key: "spike", label: "Spike", tone: "bad" },
];

/** The share of an average over `days` that a new day's load takes. */
export function loadWeight(days: number): number {
  return 2 / (days + 1);
}

/** Days such an average takes to halve with nothing coming in. */
export function loadHalfLifeDays(days: number): number {
  return Math.LN2 / -Math.log(1 - loadWeight(days));
}

export interface TrainingDay {
  fitness: number;
  fatigue: number;
}

/** Fitness and fatigue after each day of `dailyLoad`, from `start` (none, by default). */
export function trainingLoad(dailyLoad: number[], start: TrainingDay = { fitness: 0, fatigue: 0 }): TrainingDay[] {
  const kf = loadWeight(TRAINING.fitnessDays);
  const ka = loadWeight(TRAINING.fatigueDays);
  let { fitness, fatigue } = start;
  return dailyLoad.map((l) => {
    fitness += (l - fitness) * kf;
    fatigue += (l - fatigue) * ka;
    return { fitness, fatigue };
  });
}

/** A workout's training load: Garmin's when it has one, else its energy. */
export function loadOf(w: WorkoutBurn): number {
  if (w.garminLoad != null && isFinite(w.garminLoad)) return Math.max(0, w.garminLoad);
  return Math.max(0, w.kcal) / TRAINING.kcalPerLoad;
}

/**
 * Load focus: the kind of training a workout's load was, in Garmin's three
 * groups — low aerobic (easy, base), high aerobic (tempo to VO2 max) and
 * anaerobic (sprints, hard intervals). A balanced month has plenty of the
 * first, a good share of the second and some of the third.
 */
export type LoadFocus = "low" | "high" | "anaerobic";

export const LOAD_FOCUS: { key: LoadFocus; label: string }[] = [
  { key: "low", label: "Low aerobic" },
  { key: "high", label: "High aerobic" },
  { key: "anaerobic", label: "Anaerobic" },
];

/** Garmin's primary-benefit labels, by the group they train. */
const FOCUS_BY_LABEL: Record<string, LoadFocus> = {
  RECOVERY: "low",
  AEROBIC_BASE: "low",
  TEMPO: "high",
  LACTATE_THRESHOLD: "high",
  VO2MAX: "high",
  ANAEROBIC_CAPACITY: "anaerobic",
  SPRINT: "anaerobic",
};

/** Anaerobic Training Effect from which a session counts as anaerobic. */
const ANAEROBIC_TE = 2;

/**
 * Which group a workout's load goes in, from what Garmin said about it: its
 * primary-benefit label first (that's what Garmin itself goes by), then the
 * anaerobic Training Effect, then time in heart-rate zones (mostly zone 3 and
 * up is high aerobic), then the aerobic Training Effect. Null when there's
 * nothing to go on — a workout logged by hand.
 */
export function focusOf(g: {
  teLabel: string | null;
  aerobicTe: number | null;
  anaerobicTe: number | null;
  zoneSecs: number[] | null;
}): LoadFocus | null {
  const label = g.teLabel?.toUpperCase().replace(/_\d+$/, "");
  if (label) {
    const known = FOCUS_BY_LABEL[label];
    if (known) return known;
    if (label.startsWith("ANAEROBIC")) return "anaerobic";
  }
  if (g.anaerobicTe != null && g.anaerobicTe >= ANAEROBIC_TE) return "anaerobic";
  const zones = g.zoneSecs ?? [];
  const total = zones.reduce((a, b) => a + Math.max(0, b), 0);
  if (total > 0) {
    const hard = zones.slice(2).reduce((a, b) => a + Math.max(0, b), 0);
    return hard / total >= 0.5 ? "high" : "low";
  }
  if (g.aerobicTe != null) return g.aerobicTe >= 3 ? "high" : "low";
  return null;
}

/** Each group's load over the workouts given, plus what couldn't be placed. */
export function focusTotals(
  workouts: WorkoutBurn[],
): Record<LoadFocus, number> & { unplaced: number } {
  const out = { low: 0, high: 0, anaerobic: 0, unplaced: 0 };
  for (const w of workouts) {
    const l = loadOf(w);
    if (w.focus) out[w.focus] += l;
    else out.unplaced += l;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sleep debt
// ---------------------------------------------------------------------------

/**
 * Hours of sleep owed: each night short of your need adds to it, longer
 * nights pay it back, and old debt fades — a bad night three weeks ago isn't
 * still costing you. Nights with no sleep synced are left out rather than
 * counted as zero.
 *
 * This is the sleep debt of the unified model of performance (Ramakrishnan
 * 2016, Sleep), counted in hours: there debt rises and falls exponentially
 * with a time constant of 7 days (± 1.7; fitted to lapses of attention over
 * a week of 3, 5, 7 or 9 hours in bed, then checked against five other
 * studies), so it halves in just under five nights, and 8 hours a night
 * holds it at none: the default need. That model also lets nights over 8
 * hours bank a little credit; here the debt stops at none.
 */
// Spec: BODY-34
export const SLEEP = {
  defaultNeedH: 8,
  needs: [7, 7.5, 8, 8.5, 9] as const,
  /** Time constant of the debt's rise and fall, nights. */
  fadeNights: 7,
  /** Nights in which old debt halves: 4.85. */
  halfLifeNights: 7 * Math.LN2,
};

export const SLEEP_BANDS: readonly Band[] = [
  { upTo: 3, key: "rested", label: "Rested", tone: "good" },
  { upTo: 6, key: "some", label: "Some debt", tone: "ok" },
  { upTo: 10, key: "debt", label: "In debt", tone: "warn" },
  { upTo: Infinity, key: "heavy", label: "Heavy debt", tone: "bad" },
];

/** Debt in hours after each night; `null` nights (no data) only fade it. */
export function sleepDebt(nightsH: (number | null)[], needH: number): number[] {
  const keep = Math.exp(-1 / SLEEP.fadeNights);
  let debt = 0;
  return nightsH.map((h) => {
    debt *= keep;
    if (h != null) debt = Math.max(0, debt + needH - h);
    return debt;
  });
}

// ---------------------------------------------------------------------------
// Goals as stores: protein by the day, cardio by the week
// ---------------------------------------------------------------------------

/**
 * A goal seen as a store: `goal` is spent evenly over every `periodMs`, and
 * what's logged fills it. The baseline is one period's goal: meet the goal and
 * the store stays around it, fall short and it sinks by what's missing. It
 * holds twice that and stops at empty, so what's carried either way is at most
 * one period's goal.
 */
export interface GoalRate {
  goal: number;
  periodMs: number;
}

/** What the store can hold, in goals; the baseline is one. */
export const GOAL_STORE_ROOM = 2;

// Spec: BODY-14
// Spec: BODY-15
// Spec: BODY-16
// Spec: BODY-19
/**
 * What's in the store at each of `moments` (ascending). `doses` in any order.
 * Draining starts at `since`, or the first dose when that's earlier, and
 * never pauses: a day with nothing logged is a day with none.
 */
export function goalStoreAt(doses: Dose[], { goal, periodMs }: GoalRate, moments: number[], since = Infinity): number[] {
  const sorted = [...doses].sort((a, b) => a.at - b.at);
  let level = goal;
  let t = Math.min(since, sorted[0]?.at ?? Infinity);
  let next = 0;
  const drainTo = (at: number) => {
    if (at <= t) return;
    level = Math.max(0, level - (goal * (at - t)) / periodMs);
    t = at;
  };
  return moments.map((m) => {
    for (let d = sorted[next]; d && d.at <= m; d = sorted[++next]) {
      drainTo(d.at);
      level = Math.min(goal * GOAL_STORE_ROOM, level + d.amount);
    }
    drainTo(m);
    return level;
  });
}

export { DAY_MS };
