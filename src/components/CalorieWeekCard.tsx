/** The Body tab's calorie card: the last tracked days as one balance (lib/calorieWeek.ts). */
import type { BodySnapshot } from "../lib/body";
import { CALORIE_LOOKBACK_DAYS, CALORIE_WINDOW_DAYS } from "../lib/calorieWeek";
import type { CalorieWeek } from "../lib/calorieWeek";
import { useGo } from "../lib/navigation";
import { Head } from "../screens/BodyStores";

const W = 300;
const H = 110;

const round10 = (v: number) => Math.round(v / 10) * 10;
const fmt = (v: number) => Math.abs(round10(v)).toLocaleString(undefined, { maximumFractionDigits: 0 });
const signed = (v: number) => (round10(v) === 0 ? "0" : `${v < 0 ? "−" : "+"}${fmt(v)}`);
const side = (v: number) => (round10(v) === 0 ? "even" : `${fmt(v)} ${v < 0 ? "under" : "over"}`);

function weekday(day: string): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: "short" });
}

/** A point a day: green under the line, amber over it, dashed to where tonight is heading. */
function WeekCurve({ week }: { week: CalorieWeek }) {
  const n = week.days.length;
  const values = [0, ...week.days.map((d) => d.balance)];
  const pad = Math.max(200, (Math.max(...values) - Math.min(...values)) * 0.08);
  const top = Math.max(...values) + pad;
  const bottom = Math.min(...values) - pad;
  const x = (v: number) => (v / n) * W;
  const y = (v: number) => ((top - v) / (top - bottom)) * H;
  const zero = y(0);
  const path = (from: number, to: number) =>
    values
      .slice(from, to + 1)
      .map((v, i) => `${i === 0 ? "M" : "L"}${x(from + i).toFixed(1)},${y(v).toFixed(1)}`)
      .join("");
  const area = (from: number, to: number) => `${path(from, to)}L${x(to)},${zero}L${x(from)},${zero}Z`;
  return (
    <div className="level-chart" style={{ "--level": "var(--text)" }}>
      <div className="level-plot week-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
          <clipPath id="calories-over">
            <rect x={0} y={0} width={W} height={zero} />
          </clipPath>
          <clipPath id="calories-under">
            <rect x={0} y={zero} width={W} height={H - zero} />
          </clipPath>
          {week.days.slice(1).map((d, i) => (
            <line key={d.day} x1={x(i + 1)} x2={x(i + 1)} y1={0} y2={H} className="week-day" vectorEffect="non-scaling-stroke" />
          ))}
          {(["over", "under"] as const).map((s) => (
            <g key={s} clipPath={`url(#calories-${s})`} className={`week-${s}`}>
              <path d={area(0, n - 1)} />
              <path d={area(n - 1, n)} className="week-ahead" />
            </g>
          ))}
          <line x1={0} x2={W} y1={zero} y2={zero} className="level-threshold" vectorEffect="non-scaling-stroke" />
          <path d={path(0, n - 1)} className="level-line" vectorEffect="non-scaling-stroke" />
          <path d={path(n - 1, n)} className="level-line-future" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="level-dot" style={{ left: "100%", top: `${(y(week.tonight) / H) * 100}%` }} />
      </div>
      <div className="week-days">
        {week.days.map((d, i) => (
          <span key={d.day}>
            {i === n - 1 ? "Today" : weekday(d.day)}
            <b>{signed(d.result)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

// Spec: BODY-22
// Spec: BODY-24
// Spec: BODY-25
export default function CalorieWeekCard({ snap }: { snap: BodySnapshot }) {
  const go = useGo();
  const week = snap.calories;
  const today = week?.days[week.days.length - 1];
  const target = week ? week.target.toLocaleString() : "";
  return (
    <div className="card level-card">
      <Head
        title="🍽️ Calories"
        value={week ? (round10(week.tonight) === 0 ? "0" : `~${fmt(week.tonight)}`) : ""}
        unit={week ? ` ${week.tonight > 0 && round10(week.tonight) !== 0 ? "over" : "under"} tonight` : ""}
        info={
          <>
            <p>
              Your last {CALORIE_WINDOW_DAYS} tracked days as one balance. Food
              moves it up, exercise moves it down, and every day takes your
              daily target{week ? `, ${target} kcal,` : ""} off. On the dotted line you&apos;re averaging the target; under
              it, less.
            </p>
            <p>
              So a light Monday or a long run makes room for the weekend. The
              number under each day is what that day did to the balance.
            </p>
            <p>
              The dashed part is today, going by what you&apos;ve had and what you usually
              eat from this time on. The big number is where that leaves you
              tonight.
            </p>
            <p>
              Days with nothing logged, or marked as incomplete, are left out,
              and nothing older than {CALORIE_LOOKBACK_DAYS} days counts. When a
              day turns more than a week old it drops off. Workouts count by
              their recorded calories.
            </p>
          </>
        }
      />
      {week && today ? (
        <>
          <div className="muted small level-caption">
            {week.days.length > 1 && `${side(week.before)} before today. `.replace(/^e/, "E")}
            {`${fmt(today.eaten)} eaten so far`}
            {today.burned >= 5 && `, ${fmt(today.burned)} exercised`}.{" "}
            {week.restFrom === "usual"
              ? `You usually eat ${fmt(week.restOfDay)} more after this time.`
              : `Tonight assumes you eat to your ${target}.`}
          </div>
          <WeekCurve week={week} />
        </>
      ) : (
        <>
          <div className="muted small level-caption">Set a daily calorie target to see your week against it.</div>
          <button type="button" className="btn btn-ghost store-link" onClick={() => go("/settings/goals")}>
            Set a target →
          </button>
        </>
      )}
    </div>
  );
}
