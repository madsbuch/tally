import { must } from "./must";
/**
 * What's in you right now, from what you've logged.
 *
 * Four things, on two clocks. Caffeine and alcohol come and go within a day:
 * they're absorbed and then cleared — caffeine by halves (a half-life),
 * alcohol at a steady rate while there's plenty, which is why a fifth beer
 * takes as long to clear as the first, and slower once little is left.
 * Creatine and vitamin D build up over weeks: a store that fills with every
 * dose and slowly drains when the doses stop, so a single day barely moves
 * them. Vitamin D also rides on the seasons — sun fills it in summer and
 * winter drains it — so its estimate starts from a seasonal baseline and a
 * blood test, when there is one, shifts that to the person.
 *
 * Every rate, half-life and dose response here is one measured in people;
 * each constant names the study it comes from. They are population figures,
 * not measurements of you: people clear caffeine anywhere from 3 to 10 hours
 * (hence the setting), alcohol by ±30%, and nobody's creatine store is known
 * without a muscle biopsy.
 *
 * Pure functions only; lib/body.ts feeds them from the diary.
 */

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

/** One intake: when (epoch ms) and how much (mg, g or µg — the substance's unit). */
export interface Dose {
  at: number;
  amount: number;
}

export interface Point {
  t: number;
  amount: number;
}

// ---------------------------------------------------------------------------
// Hours: caffeine and alcohol
// ---------------------------------------------------------------------------

export type Elimination =
  /** Clears a fixed fraction per hour: halves every `halfLifeH`. */
  | { kind: "half-life"; halfLifeH: number }
  /** Clears a fixed amount per hour, whatever is there. */
  | { kind: "steady"; perHour: number }
  /**
   * Clears by enzymes that fill up (Michaelis-Menten): `maxPerHour` while
   * there is plenty, half that when `halfAt` is left, and by halves below it.
   */
  | { kind: "saturable"; maxPerHour: number; halfAt: number };

export interface Kinetics {
  /** Half-life of the gut-to-blood step. */
  absorbHalfLifeH: number;
  /** Share of a dose that reaches the blood; all of it when left out. */
  absorbedShare?: number;
  elimination: Elimination;
}

export const STEP_MS = 5 * 60_000;

/**
 * Caffeine: studies of healthy adults average a half-life of 4 to 6 hours
 * (Grzegorzewski 2021 pools them at 5.4 h); the setting overrides it.
 */
export const DEFAULT_CAFFEINE_HALF_LIFE_H = 5;
export const CAFFEINE_HALF_LIVES = [3, 4, 5, 6, 7] as const;
/**
 * Caffeine's absorption rate, 0.064 a minute (Csajka 2005), as a half-life in
 * hours: about 11 minutes, which puts the peak just under an hour after a
 * cup, where coffee's is measured.
 */
export const CAFFEINE_ABSORB_HALF_LIFE_H = Math.LN2 / 0.064 / 60;
// Spec: BODY-6
/**
 * A line worth drawing so "when can I sleep" has an answer. No study gives a
 * threshold in mg left at bedtime: worked back from the trials, sleep was
 * measurably worse with roughly 30 to 75 mg still in the body (Gardiner 2023
 * and 2025, Landolt 1995, Baur 2024), and this sits in the middle.
 */
export const CAFFEINE_SLEEP_MG = 50;

export function caffeineKinetics(halfLifeH = DEFAULT_CAFFEINE_HALF_LIFE_H): Kinetics {
  return { absorbHalfLifeH: CAFFEINE_ABSORB_HALF_LIFE_H, elimination: { kind: "half-life", halfLifeH } };
}

/** Body weight assumed when none has been synced or logged. */
export const DEFAULT_WEIGHT_KG = 75;
/** One Danish "genstand": 12 g of ethanol. */
export const GRAMS_PER_DRINK = 12;

// Spec: BODY-34
/** What the models need to know of a body; null or left out where it isn't set. */
export interface Build {
  weightKg: number;
  sex?: "male" | "female" | null;
  heightCm?: number | null;
  ageYears?: number | null;
}

/**
 * Alcohol, by the population model of Büsker 2023 (72 people, three studies):
 * absorbed at a first-order rate, cleared by enzymes that saturate. The
 * figures are the ones for drinking with or after food, which is also where
 * the forensic average of 0.15 g/L an hour lands (Jones 2010); on an empty
 * stomach the top rate is 1.39 times lower and absorption 2.5 times faster.
 */
export const ALCOHOL = {
  /**
   * Most the body clears, g per kg body weight an hour: 8.77 g/h for the
   * model's 75 kg subject. Per kg it comes out the same in men and women
   * (Dettling 2007: both clear 5 g an hour per kg of liver).
   */
  maxGPerKgH: 8.77 / 75,
  /** Blood concentration at which clearance runs at half that, g/L. */
  halfAtGPerL: 0.0849,
  /** Absorption rate after a meal, per hour. */
  absorbPerH: 1.45,
  /** Share of a swallowed dose that reaches the blood. */
  absorbedShare: 0.944,
  /** g/L of blood → ‰, which is g per kg of blood (blood weighs 1.055 kg/L). */
  bloodKgPerL: 1.055,
  /** Under this the card's ‰ reads 0.00: cleared. */
  clearedPromille: 0.005,
} as const;

/**
 * Body water and the blood it stands for, by the forensic standard
 * (ANSI/ASB Best Practice Recommendation 122, 2024): Watson's body-water
 * equations from sex, age, height and weight, over the water share of blood.
 * Without the measures they need, the middle of the standard's ranges of
 * litres per kg.
 */
export const BODY_WATER = {
  male: { base: 2.447, perYear: -0.09516, perCm: 0.1074, perKg: 0.3362, bloodWater: 0.825, minL: 30, perKgAlone: 0.705 },
  female: { base: -2.097, perYear: 0, perCm: 0.1069, perKg: 0.2466, bloodWater: 0.838, minL: 23, perKgAlone: 0.58 },
  /** Sex not set: the middle of the range for anyone. */
  perKgAnyone: 0.63,
} as const;

// Spec: BODY-34
/** Litres alcohol spreads through, as blood: grams over this is g/L of blood. */
export function alcoholVolumeL(body: Build): number {
  if (!body.sex) return BODY_WATER.perKgAnyone * body.weightKg;
  const w = BODY_WATER[body.sex];
  const needsAge = w.perYear !== 0;
  if (body.heightCm == null || (needsAge && body.ageYears == null)) return w.perKgAlone * body.weightKg;
  const water = w.base + w.perYear * (body.ageYears ?? 0) + w.perCm * body.heightCm + w.perKg * body.weightKg;
  return Math.max(w.minL, water) / w.bloodWater;
}

/** Grams an hour the body clears at most. */
export function alcoholMaxPerHour(body: Build): number {
  return ALCOHOL.maxGPerKgH * body.weightKg;
}

// Spec: BODY-3
export function alcoholKinetics(body: Build = { weightKg: DEFAULT_WEIGHT_KG }): Kinetics {
  return {
    absorbHalfLifeH: Math.LN2 / ALCOHOL.absorbPerH,
    absorbedShare: ALCOHOL.absorbedShare,
    elimination: {
      kind: "saturable",
      maxPerHour: alcoholMaxPerHour(body),
      halfAt: ALCOHOL.halfAtGPerL * alcoholVolumeL(body),
    },
  };
}

/** Blood alcohol in ‰ (g per kg of blood) for grams in the body. */
export function promille(grams: number, body: Build = { weightKg: DEFAULT_WEIGHT_KG }): number {
  return grams / alcoholVolumeL(body) / ALCOHOL.bloodKgPerL;
}

/** Grams in the body under which the ‰ reads 0.00. */
export function alcoholClearedG(body: Build = { weightKg: DEFAULT_WEIGHT_KG }): number {
  return ALCOHOL.clearedPromille * ALCOHOL.bloodKgPerL * alcoholVolumeL(body);
}

/**
 * Amount in the body every `stepMs` from `fromMs` to `toMs` (inclusive).
 *
 * Simulated rather than solved: two compartments — swallowed but not yet
 * absorbed, and in the blood — stepped forward in time. The same loop serves
 * every elimination kind, and neither steady nor saturable clearance has a
 * tidy closed form once doses overlap.
 */
export function simulate(
  doses: Dose[],
  k: Kinetics,
  fromMs: number,
  toMs: number,
  stepMs = STEP_MS,
): Point[] {
  const sorted = doses.filter((d) => d.amount > 0 && isFinite(d.at)).sort((a, b) => a.at - b.at);
  const stepH = stepMs / HOUR_MS;
  const absorbed = 1 - Math.pow(0.5, stepH / k.absorbHalfLifeH);
  const e = k.elimination;
  const share = k.absorbedShare ?? 1;
  // What's left of `blood` after one step. A saturable step is exact at both
  // ends: a fixed amount while there's plenty, by halves when there's little.
  const cleared = (blood: number): number =>
    e.kind === "half-life"
      ? blood * Math.pow(0.5, stepH / e.halfLifeH)
      : e.kind === "steady"
        ? blood - e.perHour * stepH
        : blood * Math.exp((-e.maxPerHour * stepH) / (e.halfAt + blood));

  // Start where the first dose went in, so earlier doses have had their
  // effect by the time the window opens.
  const first = sorted[0];
  let t = first ? Math.min(first.at, fromMs) : fromMs;
  t = fromMs - Math.ceil((fromMs - t) / stepMs) * stepMs;
  let gut = 0;
  let blood = 0;
  let i = 0;
  const out: Point[] = [];
  for (; t <= toMs; t += stepMs) {
    for (let d = sorted[i]; d && d.at <= t; d = sorted[++i]) gut += d.amount * share;
    if (t >= fromMs) out.push({ t, amount: blood });
    const moved = gut * absorbed;
    gut -= moved;
    blood = Math.max(0, cleared(blood) + moved);
  }
  return out;
}

/** The amount at one moment. */
export function levelAt(doses: Dose[], k: Kinetics, atMs: number): number {
  return simulate(doses, k, atMs, atMs)[0]?.amount ?? 0;
}

/**
 * The first moment after `fromMs` the level is under `threshold` and stays
 * there (nothing still being absorbed pushes it back up), within `horizonH`.
 * `fromMs` itself when it already is; null when it isn't within the horizon.
 */
export function whenBelow(
  doses: Dose[],
  k: Kinetics,
  threshold: number,
  fromMs: number,
  horizonH = 48,
): number | null {
  const series = simulate(doses, k, fromMs, fromMs + horizonH * HOUR_MS);
  let found: number | null = null;
  for (const p of series) {
    if (p.amount >= threshold) found = null;
    else if (found == null) found = p.t;
  }
  return found;
}

// ---------------------------------------------------------------------------
// Weeks: creatine and vitamin D
// ---------------------------------------------------------------------------

/**
 * Creatine: extra stored in muscle above what diet alone keeps there.
 *
 * Held to the muscle biopsies of Hultman 1996: 20 g a day filled the store
 * in six days (about 20 g kept, a sixth of what was swallowed, and no more
 * on day six than on day five); 3 g a day got as far in 28 days, keeping 30%
 * of the first fortnight's doses; 2 g a day then held it; and after stopping,
 * a quarter of the extra was gone in two weeks and half in four.
 */
export const CREATINE = {
  /** Extra capacity, g per kg body weight (~22 g at 75 kg). */
  capacityPerKg: 0.3,
  /** Share of a dose the muscle keeps while there's room. */
  uptake: 0.35,
  /** Most the store can gain in a day, g. */
  maxPerDay: 4,
  /** Half-life of the extra store once doses stop, days. */
  halfLifeDays: 28,
};

/** Vitamin D: 25(OH)D, the form a blood test measures. */
export const VITAMIN_D = {
  /** Half-life of 25(OH)D in the blood, days (EFSA 2016: 13 to 15). */
  halfLifeDays: 15,
  /**
   * nmol/L the level settles higher each time the daily intake grows e-fold.
   * From EFSA's 2016 regression of 83 trial arms run without sun, which puts
   * the level at 45, 57, 63, 68 and 83 nmol/L for 5, 10, 15, 20 and 50 µg a
   * day: the first µg do the most, and doubling the dose adds 11.
   */
  nmolPerLnUg: 16.3,
  /**
   * µg a day the baseline already has in it: the intake at which EFSA's line
   * gives the level Danes who take no supplement have at the end of winter.
   */
  foodUgPerDay: 3.5,
  /**
   * Where the level of Danish adults who take no supplement sits through the
   * year (Hansen 2018, 3092 people measured twice): men a median 36 nmol/L in
   * January to March and 66 in late August to October, women 43 and 70.
   * Sun, mostly: highest at the end of summer, lowest at the end of winter.
   * Each wave averages to those medians over the months they were sampled
   * in. Without a blood test this stands in for everything the diary can't
   * see.
   */
  baseline: {
    male: { mean: 52, swing: 17.2 },
    female: { mean: 57.4, swing: 15.5 },
    anyone: { mean: 54.7, swing: 16.3 },
  },
  /** Day of the year the baseline peaks (late August). */
  baselinePeakDoy: 240,
  /** ng/mL → nmol/L, for lab reports from places that use the former. */
  nmolPerNg: 2.496,
} as const;

type SexOrNot = "male" | "female" | null | undefined;

/**
 * What a 25(OH)D number means, by the usual cut-offs: under 30 nmol/L is a
 * deficiency, 50 is enough for bones (the Nordic and IOM line), 75 is the
 * higher target some guidelines aim for, and past 150 there is little more
 * to gain (harm starts well above, around 250).
 */
export const VITAMIN_D_BANDS = [
  { upTo: 30, key: "deficient", label: "Deficient", tone: "bad" },
  { upTo: 50, key: "low", label: "Low", tone: "warn" },
  { upTo: 75, key: "enough", label: "Enough", tone: "ok" },
  { upTo: 150, key: "good", label: "Good", tone: "good" },
  { upTo: Infinity, key: "high", label: "High", tone: "warn" },
] as const;
export type VitaminDBand = (typeof VITAMIN_D_BANDS)[number];
export const VITAMIN_D_ENOUGH = 50;
export const VITAMIN_D_TARGET = 75;

export function vitaminDBand(nmol: number): VitaminDBand {
  return VITAMIN_D_BANDS.find((b) => nmol < b.upTo) ?? must(VITAMIN_D_BANDS[VITAMIN_D_BANDS.length - 1], "band");
}

function dayOfYear(ms: number): number {
  const d = new Date(ms);
  return (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / DAY_MS;
}

// Spec: BODY-34
/** The unsupplemented level for the time of year at `ms`, nmol/L. */
export function vitaminDBaseline(ms: number, sex?: SexOrNot): number {
  const wave = VITAMIN_D.baseline[sex ?? "anyone"];
  const angle = (2 * Math.PI * (dayOfYear(ms) - VITAMIN_D.baselinePeakDoy)) / 365;
  return wave.mean + wave.swing * Math.cos(angle);
}

/** The lowest the baseline gets: late winter. */
export function vitaminDBaselineLow(sex?: SexOrNot): number {
  const wave = VITAMIN_D.baseline[sex ?? "anyone"];
  return wave.mean - wave.swing;
}

/**
 * nmol/L a steady `ugPerDay` holds the level above the baseline. Nothing
 * until it passes what the baseline's own diet has in it.
 */
export function vitaminDRise(ugPerDay: number): number {
  return VITAMIN_D.nmolPerLnUg * Math.log(Math.max(1, ugPerDay / VITAMIN_D.foodUgPerDay));
}

/**
 * µg a day, food included, that keep the level at or over `target` even at
 * the bottom of winter, given how far this person sits from the average
 * (`offset`, from a blood test; 0 without one). 0 when sun alone gets there.
 */
export function vitaminDUgFor(target: number, offset = 0, sex?: SexOrNot): number {
  const short = target - vitaminDBaselineLow(sex) - offset;
  return short <= 0 ? 0 : VITAMIN_D.foodUgPerDay * Math.exp(short / VITAMIN_D.nmolPerLnUg);
}

/** Per-day totals: index 0 is the oldest day. */
export interface DailyStore {
  /** Value at the end of each day, oldest first. */
  series: number[];
  /** Today's value. */
  now: number;
}

/** Creatine store as a fraction 0..1 of full, day by day. */
export function creatineStore(dailyGrams: number[], weightKg = DEFAULT_WEIGHT_KG): DailyStore {
  const cap = CREATINE.capacityPerKg * weightKg;
  const keep = Math.pow(0.5, 1 / CREATINE.halfLifeDays);
  let store = 0;
  const series = dailyGrams.map((g) => {
    const gain = Math.min(CREATINE.maxPerDay, Math.max(0, g) * CREATINE.uptake);
    store = Math.min(cap, store * keep + gain);
    return store / cap;
  });
  return { series, now: series[series.length - 1] ?? 0 };
}

/**
 * Where the creatine store counts as working — the line the card draws, like
 * caffeine's sleep line. Studies see the benefit once the store is most of
 * the way to full; below that it's tapering off.
 */
export const CREATINE_WORKING = 0.7;

/**
 * Days from a store at `from` until it drops under `threshold` with no more
 * creatine. 0 when it's already under.
 */
export function creatineDaysUntilBelow(from: number, threshold = CREATINE_WORKING): number {
  if (from < threshold) return 0;
  const keep = Math.pow(0.5, 1 / CREATINE.halfLifeDays);
  return Math.floor(Math.log(threshold / from) / Math.log(keep)) + 1;
}

/**
 * Days until the creatine store is ≥ `target` full at `gramsPerDay`, or null
 * when that pace never gets there (within a year). 0 when it's there already.
 */
export function creatineDaysTo(
  from: number,
  gramsPerDay: number,
  target = 0.9,
  weightKg = DEFAULT_WEIGHT_KG,
): number | null {
  if (from >= target) return 0;
  const cap = CREATINE.capacityPerKg * weightKg;
  const keep = Math.pow(0.5, 1 / CREATINE.halfLifeDays);
  const gain = Math.min(CREATINE.maxPerDay, Math.max(0, gramsPerDay) * CREATINE.uptake);
  let store = from * cap;
  for (let d = 1; d <= 365; d++) {
    store = Math.min(cap, store * keep + gain);
    if (store / cap >= target) return d;
  }
  return null;
}

/**
 * The daily intake the blood level reflects, µg, day by day: recent days
 * count most and a day's share halves every half-life. Dosing daily, weekly
 * or monthly ends at the same level (Ish-Shalom 2008), so it is this
 * average, not any one day's dose, that the level follows.
 */
export function vitaminDIntake(dailyUg: number[]): DailyStore {
  const keep = Math.pow(0.5, 1 / VITAMIN_D.halfLifeDays);
  let level = 0;
  const series = dailyUg.map((ug) => {
    level = level * keep + (1 - keep) * Math.max(0, ug);
    return level;
  });
  return { series, now: series[series.length - 1] ?? 0 };
}

/**
 * How much logged vitamin D has raised the blood level, in nmol/L, day by
 * day. On top of sunlight and whatever the level was before — which the diary
 * can't see, so this is the part the logged intake accounts for, not the
 * level itself. A blood test is the only real number.
 */
export function vitaminDContribution(dailyUg: number[]): DailyStore {
  const series = vitaminDIntake(dailyUg).series.map(vitaminDRise);
  return { series, now: series[series.length - 1] ?? 0 };
}
