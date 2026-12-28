/**
 * The Body tab's calorie card, at two zoom levels: today, entry by entry, and
 * the last tracked days, a point a day (lib/calorieWeek.ts).
 */
import { useState } from "react";
import type { BodySnapshot } from "../lib/body";
import { CALORIE_LOOKBACK_DAYS, CALORIE_WINDOW_DAYS, startOf } from "../lib/calorieWeek";
import type { CalorieWeek } from "../lib/calorieWeek";
import { useGo } from "../lib/navigation";
import { readLine } from "../lib/chartRead";
import { SegPicker, clock, dayLabel } from "./BodyCharts";
import ChartProbe from "./ChartProbe";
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

const HOUR = 3_600_000;
/** Today, midnight to midnight: burning down by the hour, a step for each entry, dashed to tonight if nothing more is eaten. */
function DayCurve({ week, now }: { week: CalorieWeek; now: number }) {
  const midnight = startOf(week.days[week.days.length - 1]?.day ?? "");
  const x = (t: number) => Math.min(1, Math.max(0, (t - midnight) / (24 * HOUR))) * W;
  const values = [0, week.tonight, ...week.todayCurve.map((c) => c.kcal)];
  const pad = Math.max(200, (Math.max(...values) - Math.min(...values)) * 0.12);
  const top = Math.max(...values) + pad;
  const bottom = Math.min(...values) - pad;
  const y = (v: number) => ((top - v) / (top - bottom)) * H;
  const line = week.todayCurve.map((c, i) => `${i === 0 ? "M" : "L"}${x(c.t).toFixed(1)},${y(c.kcal).toFixed(1)}`).join("");
  const nx = x(now).toFixed(1);
  const ahead = `M${nx},${y(week.now).toFixed(1)}L${W},${y(week.tonight).toFixed(1)}`;
  const limit = y(0);
  return (
    <div className="level-chart" style={{ "--level": "var(--text)" }}>
      <div className="level-plot week-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
          <clipPath id="day-over">
            <rect x={0} y={0} width={W} height={limit} />
          </clipPath>
          <clipPath id="day-under">
            <rect x={0} y={limit} width={W} height={H - limit} />
          </clipPath>
          {(["over", "under"] as const).map((s) => (
            <g key={s} clipPath={`url(#day-${s})`} className={`week-${s}`}>
              <path d={`${line}L${nx},${limit}L0,${limit}Z`} />
              <path d={`${ahead}L${W},${limit}L${nx},${limit}Z`} className="week-ahead" />
            </g>
          ))}
          <line x1={0} x2={W} y1={limit} y2={limit} className="level-threshold" vectorEffect="non-scaling-stroke" />
          <path d={line} className="level-line" vectorEffect="non-scaling-stroke" />
          <path d={ahead} className="level-line-future" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="level-threshold-label day-limit" style={{ top: `calc(${(limit / H) * 100}% - 15px)` }}>
          {week.target.toLocaleString()} a day
        </span>
        <span className="level-dot" style={{ left: `${(x(now) / W) * 100}%`, top: `${(y(week.now) / H) * 100}%` }} />
        <ChartProbe
          read={(share) => {
            const t = midnight + share * 24 * HOUR;
            const end = midnight + 24 * HOUR;
            const v = readLine([...week.todayCurve.map((c) => ({ x: c.t, v: c.kcal })), { x: end, v: week.tonight }], t);
            return v == null ? null : { x: share, when: t === end ? "midnight" : clock(t), values: [{ text: side(v), y: y(v) / H }] };
          }}
        />
      </div>
      <div className="level-ticks week-plot">
        {[6, 12, 18].map((h) => (
          <span key={h} style={{ left: `${(h / 24) * 100}%` }}>
            {clock(midnight + h * HOUR)}
          </span>
        ))}
      </div>
    </div>
  );
}

const ZOOMS = [1, CALORIE_WINDOW_DAYS] as const;

/** A point a day: green under the line, amber over it, dashed to tonight if nothing more is eaten. */
function WeekCurve({ week }: { week: CalorieWeek }) {
  const n = week.days.length;
  const nowX = n - 1 + week.nowShare;
  const points = [{ x: 0, v: 0 }, ...week.days.map((d, i) => ({ x: i === n - 1 ? nowX : i + 1, v: d.balance })), { x: n, v: week.tonight }];
  const values = points.map((p) => p.v);
  const pad = Math.max(200, (Math.max(...values) - Math.min(...values)) * 0.08);
  const top = Math.max(...values) + pad;
  const bottom = Math.min(...values) - pad;
  const x = (v: number) => (v / n) * W;
  const y = (v: number) => ((top - v) / (top - bottom)) * H;
  const zero = y(0);
  const path = (from: number, to: number) =>
    points
      .slice(from, to + 1)
      .map((p, i) => `${i === 0 ? "M" : "L"}${x(p.x).toFixed(1)},${y(p.v).toFixed(1)}`)
      .join("");
  const area = (from: number, to: number) => `${path(from, to)}L${x(points[to]?.x ?? n)},${zero}L${x(points[from]?.x ?? 0)},${zero}Z`;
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
              <path d={area(0, n)} />
              <path d={area(n, n + 1)} className="week-ahead" />
            </g>
          ))}
          <line x1={0} x2={W} y1={zero} y2={zero} className="level-threshold" vectorEffect="non-scaling-stroke" />
          <path d={path(0, n)} className="level-line" vectorEffect="non-scaling-stroke" />
          <path d={path(n, n + 1)} className="level-line-future" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="level-dot" style={{ left: `${(nowX / n) * 100}%`, top: `${(y(week.now) / H) * 100}%` }} />
        <ChartProbe
          read={(share) => {
            // A tap anywhere in a day's column reads how that day ended.
            const i = Math.min(n - 1, Math.floor(share * n));
            const ahead = i === n - 1 && share * n > nowX;
            const p = points[ahead ? n + 1 : i + 1];
            if (!p) return null;
            const when = ahead ? "midnight" : i === n - 1 ? "now" : `after ${dayLabel(week.days[i]?.day ?? "")}`;
            return { x: p.x / n, when, values: [{ text: side(p.v), y: y(p.v) / H }] };
          }}
        />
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

/** Where the day ends if the rest of it goes as usual; how that's worked out is behind the ⓘ. */
function tonightCaption(week: CalorieWeek): string {
  return week.usualRest == null ? "" : `Usually ${side(week.tonight + week.usualRest)} by midnight.`;
}

// Spec: BODY-22
// Spec: BODY-24
// Spec: BODY-25
// Spec: BODY-26
export default function CalorieWeekCard({ snap }: { snap: BodySnapshot }) {
  const go = useGo();
  const [zoom, setZoom] = useState<number>(1);
  const week = snap.calories;
  const today = week?.days[week.days.length - 1];
  const target = week ? week.target.toLocaleString() : "";
  return (
    <div className="card level-card">
      <Head
        title="🍽️ Calories"
        value={week ? fmt(week.now) : ""}
        unit={week ? ` ${round10(week.now) > 0 ? "over" : "under"} now` : ""}
        info={
          <>
            <p>
              <b>Today</b>: the last stretch of the week, close up. Your daily
              target is spread over 24 hours as the rate you burn, so the line
              falls by itself{week ? `, ${Math.round(week.burnPerHour)} kcal an hour` : ""}. Food moves it up and
              exercise down. The dashed part is where it goes if you eat nothing
              more. &ldquo;Usually&rdquo; adds what you tend to eat after this
              time of day, from your last four weeks.
            </p>
            <p>
              <b>Week</b>: your last {CALORIE_WINDOW_DAYS} tracked days as one balance. Food
              moves it up, exercise moves it down, and every day takes your
              daily target{week ? `, ${target} kcal,` : ""} off. On the dotted
              line you&apos;re averaging the target; under it, less.
            </p>
            <p>
              So a light Monday or a long run makes room for the weekend. The
              number under each day is what that day did to the balance.
            </p>
            <p>
              The big number is where you are now, the same in both views. It
              looks its best in the morning, after a night of burning and no
              food.
            </p>
            <p>Tap a chart, or slide along it, to read a value.</p>
            <p>
              Only fully tracked days count. A day is left out when it&apos;s
              marked as incomplete in the Diary, when less than half your target
              is logged on it, or when it&apos;s more than {CALORIE_LOOKBACK_DAYS} days
              old. A whole day of fasting counts. Workouts count by their
              recorded calories.
            </p>
          </>
        }
      />
      {week && today ? (
        <>
          <SegPicker options={ZOOMS} value={zoom} onChange={setZoom} format={(z) => (z === 1 ? "Today" : "Week")} />
          <div className="muted small level-caption day-caption">{tonightCaption(week)}</div>
          {zoom === 1 ? <DayCurve week={week} now={snap.at} /> : <WeekCurve week={week} />}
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
