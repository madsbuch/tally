import { deleteSetting, getSetting, setSetting, todayStr } from "./db";
import { isOneOf } from "./guards";
import { SETTING_KEYS } from "./types";

// Spec: SET-3
export const SEXES = ["male", "female"] as const;
export type Sex = (typeof SEXES)[number];

/** What a height and an age may be; anything else isn't kept. */
export const HEIGHT_CM = { min: 100, max: 250 } as const;
export const AGE_YEARS = { min: 10, max: 120 } as const;

/** What the person has said about their body; null where they haven't. */
export interface Person {
  sex: Sex | null;
  heightCm: number | null;
  ageYears: number | null;
}

export const NOBODY: Person = { sex: null, heightCm: null, ageYears: null };

function ymd(day: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // A real calendar day: the 31st of February doesn't come back as itself.
  const back = new Date(Date.UTC(y, mo - 1, d));
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return [y, mo, d];
}

// Spec: SET-4
/**
 * The day to count an age from: `today`, `years` back. An age set on the
 * 29th of February counts from the 28th in the years without one.
 */
export function ageFromDay(years: number, today: string): string | null {
  const t = ymd(today);
  if (!t || !Number.isInteger(years)) return null;
  const [y, m, d] = t;
  const lastOfMonth = new Date(Date.UTC(y - years, m, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(y - years).padStart(4, "0")}-${pad(m)}-${pad(Math.min(d, lastOfMonth))}`;
}

// Spec: SET-4
/** Whole years from `from` to `today`; null for a day that isn't one, or an age nobody has. */
export function ageOn(from: string, today: string): number | null {
  const s = ymd(from);
  const t = ymd(today);
  if (!s || !t) return null;
  const before = t[1] < s[1] || (t[1] === s[1] && t[2] < s[2]);
  const years = t[0] - s[0] - (before ? 1 : 0);
  return years >= AGE_YEARS.min && years <= AGE_YEARS.max ? years : null;
}

/** A height worth keeping, in whole cm; null for anything else. */
export function heightOf(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return null;
  const cm = Math.round(n);
  return cm >= HEIGHT_CM.min && cm <= HEIGHT_CM.max ? cm : null;
}

/** An age worth keeping, in whole years; null for anything else. */
export function ageOf(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return null;
  const years = Math.floor(n);
  return years >= AGE_YEARS.min && years <= AGE_YEARS.max ? years : null;
}

// Spec: SET-3
/** Sex, height and age as Settings holds them, on local day `today`. */
export async function loadPerson(today = todayStr()): Promise<Person> {
  const [sex, height, from] = await Promise.all([
    getSetting(SETTING_KEYS.sex),
    getSetting(SETTING_KEYS.heightCm),
    getSetting(SETTING_KEYS.ageFrom),
  ]);
  return {
    sex: isOneOf(SEXES, sex) ? sex : null,
    heightCm: heightOf(height),
    ageYears: from ? ageOn(from, today) : null,
  };
}

// Spec: SET-3
/**
 * Set what `patch` names (null clears it) and leave the rest. Throws on a
 * value that can't be kept, having changed nothing.
 */
export async function savePerson(patch: Partial<Person>, today = todayStr()): Promise<Person> {
  const writes: (() => Promise<void>)[] = [];
  if (patch.sex !== undefined) {
    const sex = patch.sex;
    if (sex !== null && !isOneOf(SEXES, sex)) throw new Error(`sex must be one of ${SEXES.join(", ")}`);
    writes.push(() => (sex === null ? deleteSetting(SETTING_KEYS.sex) : setSetting(SETTING_KEYS.sex, sex)));
  }
  if (patch.heightCm !== undefined) {
    const cm = patch.heightCm === null ? null : heightOf(patch.heightCm);
    if (patch.heightCm !== null && cm === null) {
      throw new Error(`height must be ${HEIGHT_CM.min} to ${HEIGHT_CM.max} cm`);
    }
    writes.push(() =>
      cm === null ? deleteSetting(SETTING_KEYS.heightCm) : setSetting(SETTING_KEYS.heightCm, String(cm)),
    );
  }
  if (patch.ageYears !== undefined) {
    const years = patch.ageYears === null ? null : ageOf(patch.ageYears);
    const from = years === null ? null : ageFromDay(years, today);
    if (patch.ageYears !== null && from === null) {
      throw new Error(`age must be ${AGE_YEARS.min} to ${AGE_YEARS.max} years`);
    }
    // The age already shown stays counted from its own day: setting 38 again
    // half a year on mustn't push the next birthday back.
    const kept = years === null ? null : await getSetting(SETTING_KEYS.ageFrom);
    const same = kept != null && ageOn(kept, today) === years;
    if (!same) {
      writes.push(() =>
        from === null ? deleteSetting(SETTING_KEYS.ageFrom) : setSetting(SETTING_KEYS.ageFrom, from),
      );
    }
  }
  for (const write of writes) await write();
  return loadPerson(today);
}
