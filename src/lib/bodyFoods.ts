/**
 * What to eat about a low store: foods this person has logged themselves,
 * with how often each would have to be eaten to close the gap between what
 * they take in and what the store needs.
 */
import { DAY_MS, VITAMIN_D_ENOUGH } from "./bodyModel";
import { epaDhaOf } from "./body";
import type { BodySnapshot, Intake } from "./body";
import { entryGlyph } from "./icons";
import { OMEGA3_TARGET } from "./storeModels";
import type { ReserveDef } from "./storeModels";
import type { FoodEntry, NutrientKey } from "./types";

// Spec: BODY-13
export const FOODS_WINDOW_DAYS = 90;
/** More often than this and it isn't a way to close the gap. */
const MAX_PER_WEEK = 14;
const SHOWN = 3;

export interface FoodHint {
  /** The newest entry of it, to open. */
  entryId: string;
  title: string;
  glyph: string;
  /** Average amount of the nutrient in one serving. */
  amount: number;
  /** Times logged in the window. */
  count: number;
  /** Servings a week that close the gap on their own. */
  perWeek: number;
}

export interface StoreHints {
  key: NutrientKey;
  /** Intake missing, per day. */
  gap: number;
  foods: FoodHint[];
}

/** Hints by store; a store that needs nothing has no entry. */
export type FoodHints = Partial<Record<NutrientKey, StoreHints>>;

const nameOf = (title: string) => title.trim().toLowerCase().replace(/\s+/g, " ");

/** The logged foods richest in something, as far as they can close `gap` a day. */
export function foodsFor(
  entries: FoodEntry[],
  gap: number,
  now: number,
  valueOf: (e: FoodEntry) => number | undefined,
  /** What of a serving counts, where the gut caps it (B12). */
  effective: (amount: number) => number = (v) => v,
): FoodHint[] {
  const groups = new Map<string, { newest: FoodEntry; amounts: number[] }>();
  for (const e of entries) {
    const at = Date.parse(e.eaten_at);
    if (at > now || at <= now - FOODS_WINDOW_DAYS * DAY_MS) continue;
    const key = nameOf(e.title);
    const g = groups.get(key);
    const v = valueOf(e);
    // An entry without an estimate says nothing about the food; a zero does.
    const amounts = v != null && isFinite(v) ? [v] : [];
    if (!g) groups.set(key, { newest: e, amounts });
    else {
      g.amounts.push(...amounts);
      if (e.eaten_at > g.newest.eaten_at) g.newest = e;
    }
  }
  return [...groups.values()]
    .flatMap(({ newest, amounts }) => {
      const amount = amounts.reduce((a, b) => a + b, 0) / Math.max(1, amounts.length);
      const counts = effective(amount);
      const perWeek = counts > 0 ? Math.ceil((gap * 7) / counts) : Infinity;
      if (perWeek > MAX_PER_WEEK) return [];
      return [{
        entryId: newest.id,
        title: newest.title,
        glyph: entryGlyph(newest.icon, newest.title, "meal"),
        amount,
        count: amounts.length,
        perWeek,
      }];
    })
    .sort((a, b) => a.perWeek - b.perWeek || b.amount - a.amount)
    .slice(0, SHOWN);
}

/** What each low store is short of a day, and the foods that would make it up. */
export function foodHints(intake: Intake, snap: BodySnapshot): FoodHints {
  const out: FoodHints = {};
  // Nothing in the diary is no intake to call too small.
  if (intake.entries.length === 0) return out;
  const put = (
    key: NutrientKey,
    low: boolean,
    gap: number,
    valueOf: (e: FoodEntry) => number | undefined,
    effective?: (amount: number) => number,
  ) => {
    if (low && gap > 0) out[key] = { key, gap, foods: foodsFor(intake.entries, gap, snap.at, valueOf, effective) };
  };
  const { vitaminD: d, omega3: o, ferritin: f } = snap;
  put("vitamin_d_ug", d.level < VITAMIN_D_ENOUGH || d.projected < VITAMIN_D_ENOUGH, d.ugForEnough - d.avg30, (e) => e.nutrients.vitamin_d_ug);
  put("epa_dha_g", o.index < OMEGA3_TARGET, o.gramsForTarget - o.avg30, (e) => epaDhaOf(e, e.nutrients));
  put("iron_mg", f.level < 50, f.ironForGood - f.avg30, (e) => e.nutrients.iron_mg);
  for (const r of snap.reserves) {
    const def: ReserveDef = r.def;
    put(def.key, r.band.key !== "full", def.ref - r.counted30, (e) => e.nutrients[def.key], def.effective);
  }
  return out;
}
