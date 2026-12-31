/**
 * The Body tab's calorie card, at two zoom levels: today, entry by entry, and
 * the last tracked days, a point a day (lib/calorieWeek.ts).
 */
import { useState } from "react";
import type { BodySnapshot } from "../lib/body";
import { CALORIE_WINDOW_DAYS, startOf } from "../lib/calorieWeek";
import type { CalorieWeek } from "../lib/calorieWeek";
import { useGo } from "../lib/navigation";
import { readLine } from "../lib/chartRead";
import { Forecast, SegPicker, atTime, clock, dayLabel } from "./BodyCharts";
import ChartProbe from "./ChartProbe";
import { Head } from "../screens/BodyStores";

const W = 300;
const H = 110;

const round10 = (v: number) => Math.round(v / 10) * 10;
const fmt = (v: number) => Math.abs(round10(v)).toLocaleString(undefined, { maximumFractionDigits: 0 });
const signed = (v: number) => (round10(v) === 0 ? "0" : `${v < 0 ? "−" : "+"}${fmt(v)}`);
const side = (v: number) => (round10(v) === 0 ? "even" : `${fmt(v)} ${v < 0 ? "banked" : "over"}`);
/** Banked is green, over amber; even stays the text's own. */
const tone = (v: number) => (round10(v) === 0 ? "var(--text)" : v < 0 ? "var(--accent)" : "var(--warn)");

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
    <div className="level-chart" style={{ "--level": tone(week.now) }}>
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
              <path d={line} className="level-line" vectorEffect="non-scaling-stroke" />
              <path d={ahead} className="level-line-future" vectorEffect="non-scaling-stroke" />
            </g>
          ))}
          <line x1={0} x2={W} y1={limit} y2={limit} className="level-threshold" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="level-threshold-label day-limit" style={{ top: `calc(${(limit / H) * 100}% ${week.before > 0 ? "+ 3px" : "- 15px"})` }}>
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

// Spec: BODY-33
/**
 * A point a day: green under the line, amber over it, dashed to tonight if
 * nothing more is eaten. As tall as the day's curve, labels and all, so
 * switching between the two moves nothing under them.
 */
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
    <div className="level-chart" style={{ "--level": tone(week.now) }}>
      <div className="level-plot week-plot week-long">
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
              <path d={path(0, n)} className="level-line" vectorEffect="non-scaling-stroke" />
              <path d={path(n, n + 1)} className="level-line-future" vectorEffect="non-scaling-stroke" />
            </g>
          ))}
          <line x1={0} x2={W} y1={zero} y2={zero} className="level-threshold" vectorEffect="non-scaling-stroke" />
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
            <b style={{ color: tone(d.result) }}>{signed(d.result)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

// Spec: BODY-22
// Spec: BODY-24
// Spec: BODY-25
// Spec: BODY-26
// Spec: BODY-30
/** Where the balance goes with nothing more eaten: back on target, or where midnight leaves it. */
function tonightWords(week: CalorieWeek, now: number): string {
  if (week.now > 0 && week.tonight <= 0 && week.burnPerHour > 0) {
    return `Left alone: back on target ${atTime(now + (week.now / week.burnPerHour) * HOUR, now)}`;
  }
  return `Left alone: ${side(week.tonight)} at midnight`;
}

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
        value={week ? <span style={{ color: tone(week.now) }}>{fmt(week.now)}</span> : ""}
        unit={!week ? "" : round10(week.now) === 0 ? " kcal" : ` ${week.now > 0 ? "over" : "banked"}`}
        spend={
          week && today
            ? {
                pace: <>{target} kcal/d</>,
                means: <>Your daily target comes off evenly, about {Math.round(week.burnPerHour)} kcal an hour.</>,
              }
            : undefined
        }
        info={
          <>
            <p>
              Food moves the balance up and exercise moves it down. Your daily
              target{week ? `, ${target} kcal,` : ""} comes off evenly over 24 hours
              {week ? `, ${Math.round(week.burnPerHour)} an hour` : ""}. On the dotted line you&apos;re averaging your
              target; what&apos;s under it, you&apos;ve banked. So a light Monday or a long run makes room
              for the weekend.
            </p>
            <p>
              It goes back up to {CALORIE_WINDOW_DAYS} days and stops at the last
              incomplete one: marked with &ldquo;Incomplete tracking&rdquo; in the
              Diary, or with nothing logged (unless you fasted all day).
            </p>
            <p>
              <b>Today</b> starts where those days left you at midnight.{" "}
              <b>Week</b> has a point a day; the number under each is what that
              day did. The dashed part is where it goes with nothing more eaten.
            </p>
            <p>
              The number is lowest in the morning, after a night of burning and
              no food. Tap a chart, or slide along it, to read a value.
            </p>
          </>
        }
      >
        {week && today && <Forecast>{tonightWords(week, snap.at)}</Forecast>}
      </Head>
      {week && today ? (
        <>
          <SegPicker options={ZOOMS} value={zoom} onChange={setZoom} format={(z) => (z === 1 ? "Today" : "Week")} />
          {zoom === 1 ? <DayCurve week={week} now={snap.at} /> : <WeekCurve week={week} />}
        </>
      ) : snap.profile.calorieTarget != null ? (
        <div className="muted small level-caption">Today is marked as incomplete tracking.</div>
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
