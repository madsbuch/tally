/** The Body tab's digestion card: food as a load that clears, like caffeine. */
import type { BodySnapshot } from "../lib/body";
import { DIGESTION_KCAL_PER_H } from "../lib/bodyModel";
import type { LastMeal, PlanOutcome } from "../lib/bodyPlan";
import { Head } from "../screens/BodyStores";
import { LevelCurve, clockDay, useGlide } from "./BodyCharts";

/** Smaller than this isn't marked on the curve, kcal. */
const MARK_KCAL = 50;

// Spec: BODY-21
/** When the last meal of the day should be, in a line. */
function lastMealCaption(m: LastMeal, now: number): string {
  const bed = `bed around ${clockDay(m.bedAt, now)}`;
  if (m.at != null) return `Last ${m.kcal} kcal meal by ${clockDay(m.at, now)}, for ${bed}.`;
  const room = Math.floor(m.roomNow / 10) * 10;
  return room >= MARK_KCAL ? `Up to ${room} kcal now is still clear by ${bed}.` : `Anything more won't be clear by ${bed}.`;
}

// Spec: BODY-20
export default function DigestionCard({
  snap,
  meal,
  plan,
}: {
  snap: BodySnapshot;
  meal: LastMeal | null;
  plan?: PlanOutcome["digestion"] | undefined;
}) {
  const d = snap.digestion;
  const kcal = useGlide(d.now);
  return (
    <div className="card level-card">
      <Head
        title="🍝 Digesting"
        value={Math.round(kcal)}
        unit=" kcal"
        info={
          <>
            <p>
              How much of what you&apos;ve eaten your body is still working
              through. The stomach empties at a fairly steady rate, here{" "}
              {DIGESTION_KCAL_PER_H} kcal an hour, so half the meal is done in
              half the time.
            </p>
            <p>
              The last meal is the latest your usual one can go in and still be
              clear by the time you usually fall asleep (🌙 on the curve).
            </p>
            <p>
              The rate is an average: fat and fibre slow it down, and people
              differ. Use it to compare meals, not to tell the time.
            </p>
          </>
        }
      />
      <div className="muted small level-caption">
        {d.clearAt <= snap.at ? "Clear." : `Clear at ${clockDay(d.clearAt, snap.at)}.`}
        {meal && ` ${lastMealCaption(meal, snap.at)}`}
      </div>
      <LevelCurve
        level={{ ...d, doses: d.doses.filter((x) => x.amount >= MARK_KCAL) }}
        now={snap.at}
        color="var(--series-1)"
        glyph="🍝"
        minScale={600}
        marks={meal && meal.bedAt <= d.to ? [{ at: meal.bedAt, glyph: "🌙", title: "Usual bedtime" }] : []}
        plan={plan}
      />
    </div>
  );
}
