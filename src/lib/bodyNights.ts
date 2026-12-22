/**
 * What coffee and drinks do to THIS person's sleep: each night's deep sleep
 * next to the caffeine and alcohol still in them when they fell asleep.
 *
 * A comparison of nights they happened to have, not an experiment, so it is
 * slow to claim anything: few nights or a difference chance could explain
 * reads as "can't tell yet".
 */
import { CAFFEINE_SLEEP_MG, DAY_MS } from "./bodyModel";
import { levelsAt } from "./body";
import type { BodyProfile, Intake, Night } from "./body";
import { shiftDay } from "./daystamp";

export const NIGHTS = {
  // Spec: BODY-10
  windowDays: 60,
  // Spec: BODY-12
  /** Nights needed on each side before a difference is called one. */
  min: 5,
  /** Standard errors apart the two averages have to be. */
  clearAt: 2.3,
  /** Grams of alcohol that count as still having some in you. */
  alcoholG: 1,
};

export interface NightLevel extends Night {
  caffeineMg: number;
  alcoholG: number;
}

export type NightMetric = "deep" | "sleep";

export interface NightGroup {
  n: number;
  /** Average minutes; null with no nights. */
  mean: number | null;
}

export interface NightComparison {
  /** Nights with it (over the line, or any alcohol), and the rest. */
  with: NightGroup;
  without: NightGroup;
  /** with − without, minutes; null when either side is empty. */
  diff: number | null;
  /** few = too few nights to say; same = no more than chance; else a real difference. */
  verdict: "few" | "same" | "less" | "more";
}

export interface NightPatterns {
  metric: NightMetric;
  /** Newest last, only nights the metric is known for. */
  nights: NightLevel[];
  caffeine: NightComparison;
  alcohol: NightComparison;
}

export function metricOf(n: Night, metric: NightMetric): number | null {
  return metric === "deep" ? n.deepMin : n.sleepMin;
}

function stats(v: number[]): { n: number; mean: number; varOfMean: number } {
  const n = v.length;
  const mean = n === 0 ? 0 : v.reduce((a, b) => a + b, 0) / n;
  const variance = n < 2 ? 0 : v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1);
  return { n, mean, varOfMean: n === 0 ? 0 : variance / n };
}

export function compareNights(withIt: number[], withoutIt: number[]): NightComparison {
  const a = stats(withIt);
  const b = stats(withoutIt);
  const groups = {
    with: { n: a.n, mean: a.n ? a.mean : null },
    without: { n: b.n, mean: b.n ? b.mean : null },
  };
  if (a.n === 0 || b.n === 0) return { ...groups, diff: null, verdict: "few" };
  const diff = a.mean - b.mean;
  if (a.n < NIGHTS.min || b.n < NIGHTS.min) return { ...groups, diff, verdict: "few" };
  const clear = Math.abs(diff) > NIGHTS.clearAt * Math.sqrt(a.varOfMean + b.varOfMean);
  return { ...groups, diff, verdict: !clear ? "same" : diff < 0 ? "less" : "more" };
}

export function nightPatterns(intake: Intake, profile: BodyProfile, now: number): NightPatterns {
  const usable = intake.nights.filter(
    (n) =>
      n.at <= now &&
      n.at > now - NIGHTS.windowDays * DAY_MS &&
      // Spec: BODY-11
      // Nothing logged isn't no coffee: the day before has to be in the diary.
      intake.loggedDays.has(shiftDay(n.day, -1)),
  );
  const levels = levelsAt(intake, profile, usable.map((n) => n.at));
  const all: NightLevel[] = usable.map((n, i) => ({
    ...n,
    caffeineMg: levels[i]?.caffeineMg ?? 0,
    alcoholG: levels[i]?.alcoholG ?? 0,
  }));
  const staged = all.filter((n) => n.deepMin != null);
  // Deep sleep is where caffeine and alcohol show; without stages, time asleep.
  const metric: NightMetric = staged.length > 0 && staged.length * 2 >= all.length ? "deep" : "sleep";
  const nights = (metric === "deep" ? staged : all).sort((a, b) => a.at - b.at);
  const values = (keep: (n: NightLevel) => boolean) =>
    nights.filter(keep).flatMap((n) => metricOf(n, metric) ?? []);
  const wired = (n: NightLevel) => n.caffeineMg >= CAFFEINE_SLEEP_MG;
  const drank = (n: NightLevel) => n.alcoholG >= NIGHTS.alcoholG;
  return {
    metric,
    nights,
    caffeine: compareNights(values(wired), values((n) => !wired(n))),
    alcohol: compareNights(values(drank), values((n) => !drank(n))),
  };
}
