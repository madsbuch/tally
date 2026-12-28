/**
 * "What if I have…": add a coffee, a drink, a meal or a run, slide it through
 * the next hours, and see what it does — here in words, and as a second line
 * on the curves below. Nothing is logged.
 */
import type { BodySnapshot } from "../lib/body";
import { CAFFEINE_SLEEP_MG, GRAMS_PER_DRINK } from "../lib/bodyModel";
import { PLAN_AHEAD_H, PLAN_KINDS, PLAN_KIND_LIST } from "../lib/bodyPlan";
import type { PlanItem, PlanKind, PlanOutcome } from "../lib/bodyPlan";
import { LIVER_KETOSIS } from "../lib/storeModels";
import InfoButton from "./InfoButton";
import { clockDay } from "./BodyCharts";

const SLOT_MS = 15 * 60_000;
const SLOTS = (PLAN_AHEAD_H * 3_600_000) / SLOT_MS;

/** Slot 0 is now; the rest are the clock's quarters after it. */
function atOfSlot(slot: number, now: number): number {
  return slot === 0 ? now : (Math.floor(now / SLOT_MS) + slot) * SLOT_MS;
}
function slotOf(at: number, now: number): number {
  return Math.min(SLOTS, Math.max(0, Math.round(at / SLOT_MS) - Math.floor(now / SLOT_MS)));
}

interface Line {
  glyph: string;
  text: string;
  /** Costs sleep, or the plan otherwise works against bedtime. */
  warn?: boolean;
}

function linesOf(plan: PlanOutcome, snap: BodySnapshot, bedAt: number | null): Line[] {
  const now = snap.at;
  const out: Line[] = [];
  const c = plan.caffeine;
  if (c) {
    const before = snap.caffeine.belowSleepAt;
    const when =
      c.belowSleepAt == null
        ? `Over ${CAFFEINE_SLEEP_MG} mg for the next two days`
        : c.belowSleepAt <= now
          ? `Stays under ${CAFFEINE_SLEEP_MG} mg`
          : `Under ${CAFFEINE_SLEEP_MG} mg at ${clockDay(c.belowSleepAt, now)}` +
            (before != null && before > now && before !== c.belowSleepAt ? ` instead of ${clockDay(before, now)}` : "");
    const late = bedAt != null && (c.belowSleepAt == null || c.belowSleepAt > bedAt);
    out.push({
      glyph: "☕",
      text: `${when}${c.atBedMg != null ? `, with ${Math.round(c.atBedMg)} mg in you at bedtime` : ""}.`,
      warn: late,
    });
  }
  const d = plan.digestion;
  if (d) {
    const left = d.atBedKcal != null && d.atBedKcal >= 1;
    const before = snap.digestion.clearAt;
    out.push({
      glyph: "🍝",
      text:
        `Digested at ${clockDay(d.clearAt, now)}` +
        (before > now ? ` instead of ${clockDay(before, now)}` : "") +
        (left ? `, with ${Math.round(d.atBedKcal ?? 0)} kcal to go at bedtime` : "") +
        ".",
      warn: left,
    });
  }
  const a = plan.alcohol;
  if (a) {
    const left = a.atBedG != null && a.atBedG >= 1 ? a.atBedG / GRAMS_PER_DRINK : 0;
    out.push({
      glyph: "🍷",
      text:
        (a.goneAt == null ? "Not cleared within two days" : `Cleared at ${clockDay(a.goneAt, now)}`) +
        (left > 0 ? `, with ${left.toFixed(1)} drinks in you at bedtime` : "") +
        ".",
      warn: left > 0,
    });
  }
  const g = plan.glycogen;
  if (g) {
    const pct = Math.round(LIVER_KETOSIS * 100);
    const moved = g.lowFrom !== g.lowFromBefore;
    out.push({
      glyph: "🍞",
      text:
        g.lowFrom == null
          ? `Liver stays over ${pct}% or comes back over it within the next day.`
          : g.lowFrom <= now
            ? `Liver stays under ${pct}%.`
            : `Liver under ${pct}% from ${clockDay(g.lowFrom, now)}` +
              (moved
                ? g.lowFromBefore == null
                  ? ", which it wouldn't be otherwise"
                  : g.lowFromBefore > now
                    ? ` instead of ${clockDay(g.lowFromBefore, now)}`
                    : ", back over it until then"
                : "") +
              ".",
    });
    if (g.muscleAfterRun != null) {
      out.push({
        glyph: "🏃",
        text:
          `Muscle at ${Math.round(g.muscleAfterRun * 100)}% after the run` +
          (g.muscleBefore != null ? `, ${Math.round(g.muscleBefore * 100)}% without it` : "") +
          ".",
      });
    }
  }
  return out;
}

// Spec: BODY-8
// Spec: BODY-9
export default function WhatIf({
  items,
  onChange,
  plan,
  snap,
  bedAt,
  cupMg,
  mealKcal,
}: {
  items: PlanItem[];
  onChange: (next: PlanItem[]) => void;
  plan: PlanOutcome | null;
  snap: BodySnapshot;
  bedAt: number | null;
  /** What a new coffee starts at. */
  cupMg: number;
  /** What a new meal starts at. */
  mealKcal: number;
}) {
  const now = snap.at;
  const patch = (id: number, p: Partial<PlanItem>) => onChange(items.map((i) => (i.id === id ? { ...i, ...p } : i)));
  const add = (kind: PlanKind) =>
    onChange([
      ...items,
      {
        id: Math.max(0, ...items.map((i) => i.id)) + 1,
        kind,
        amount: kind === "coffee" ? cupMg : kind === "meal" ? mealKcal : PLAN_KINDS[kind].initial,
        at: now,
      },
    ]);

  return (
    <div className="card level-card">
      <div className="level-head">
        <div className="card-title" style={{ display: "flex", alignItems: "center", gap: 2 }}>
          What if I have…
          <InfoButton title="What if">
            <p>
              Try something out before you have it. Add it, slide it to a time in
              the next {PLAN_AHEAD_H} hours, and a solid line on the curves below
              shows where it takes you. The dashed line is where you&apos;re heading
              without it.
            </p>
            <p>
              A coffee starts at your usual cup and a meal at your usual size, with the
              carbs your food usually has. A run is one at an ordinary pace. Nothing here is logged, and it&apos;s gone when
              you leave the page.
            </p>
          </InfoButton>
        </div>
        {items.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([])}>
            Clear
          </button>
        )}
      </div>
      <div className="plan-add">
        {PLAN_KIND_LIST.map((k) => (
          <button key={k.kind} type="button" className="btn btn-sm" onClick={() => add(k.kind)}>
            {k.glyph} {k.label}
          </button>
        ))}
      </div>
      {items.map((i) => {
        const k = PLAN_KINDS[i.kind];
        const slot = slotOf(i.at, now);
        const when = slot === 0 ? "now" : clockDay(atOfSlot(slot, now), now);
        const step = (by: number) => patch(i.id, { amount: Math.min(k.max, Math.max(k.min, i.amount + by * k.step)) });
        return (
          <div key={i.id} className="plan-item">
            <div className="plan-row">
              <span className="plan-name">
                {k.glyph} {k.label}
              </span>
              <button type="button" className="plan-step" aria-label={`Less ${k.label.toLowerCase()}`} disabled={i.amount <= k.min} onClick={() => step(-1)}>
                −
              </button>
              <span className="plan-amount">
                {i.amount} {i.kind === "drink" && i.amount === 1 ? "drink" : k.unit}
              </span>
              <button type="button" className="plan-step" aria-label={`More ${k.label.toLowerCase()}`} disabled={i.amount >= k.max} onClick={() => step(1)}>
                +
              </button>
              <button
                type="button"
                className="plan-step plan-remove"
                aria-label={`Remove ${k.label.toLowerCase()}`}
                onClick={() => onChange(items.filter((o) => o.id !== i.id))}
              >
                ✕
              </button>
            </div>
            <div className="plan-row">
              <input
                type="range"
                className="plan-time"
                min={0}
                max={SLOTS}
                value={slot}
                aria-label={`When: ${k.label.toLowerCase()}`}
                aria-valuetext={when}
                onChange={(e) => patch(i.id, { at: atOfSlot(Number(e.target.value), now) })}
              />
              <span className="plan-when">{when}</span>
            </div>
          </div>
        );
      })}
      {plan && items.length > 0 && (
        <div className="plan-lines" aria-live="polite">
          {linesOf(plan, snap, bedAt).map((l) => (
            <div key={l.glyph} className="plan-line">
              <span aria-hidden>{l.glyph}</span>
              <span>
                {l.text}
                {l.warn && bedAt != null && (
                  <b className="plan-warn"> Too late for bed at {clockDay(bedAt, now)}.</b>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
