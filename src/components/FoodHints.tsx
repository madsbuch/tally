/** Foods from your own diary that would fill a low store (lib/bodyFoods.ts). */
import type { StoreHints } from "../lib/bodyFoods";
import { FOODS_WINDOW_DAYS } from "../lib/bodyFoods";
import { useGo } from "../lib/navigation";
import { formatAmount, nutrientDef } from "../lib/nutrients";

/** The stores nothing in the diary would fill, in one line. */
export function NoFoods({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  return (
    <div className="food-hints muted small">
      {names.join(", ")}: nothing you&apos;ve logged in the last {FOODS_WINDOW_DAYS} days has enough to close the
      gap.
    </div>
  );
}

// Spec: BODY-13
export default function FoodHints({ hints, label }: { hints: StoreHints | undefined; label?: string }) {
  const go = useGo();
  if (!hints) return null;
  const name = label ?? nutrientDef(hints.key).label;
  if (hints.foods.length === 0) return <NoFoods names={[name]} />;
  return (
    <div className="food-hints">
      <div className="food-hints-title">
        {name}: any one of these, on top of what you eat now, closes the gap
      </div>
      {hints.foods.map((f) => (
        <button key={f.entryId} type="button" className="food-hint" onClick={() => go(`/entry/meal/${f.entryId}`)}>
          <span aria-hidden>{f.glyph}</span>
          <span className="food-hint-main">
            <span className="food-hint-name">{f.title}</span>
            <span className="food-hint-sub">
              {formatAmount(hints.key, f.amount)} each · logged {f.count === 1 ? "once" : `${f.count} times`}
            </span>
          </span>
          <span className="food-hint-week">{f.perWeek}× a week</span>
        </button>
      ))}
    </div>
  );
}
