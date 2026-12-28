/**
 * The Body tab's calorie card, at two zoom levels: today, entry by entry, and
 * the last tracked days, a point a day (lib/calorieWeek.ts).
 */
import { useState } from "react";
import type { BodySnapshot } from "../lib/body";
import { CALORIE_LOOKBACK_DAYS, CALORIE_WINDOW_DAYS, startOf } from "../lib/calorieWeek";
import type { CalorieWeek } from "../lib/calorieWeek";
import { useGo } from "../lib/navigation";
import { SegPicker, clock } from "./BodyCharts";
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
/** Smaller than this moves nothing you'd see (black coffee, a pill), kcal. */
const SHOWN_KCAL = 5;

/** Today from its first hour: a step for each entry, dashed to where the day is heading. */
function DayCurve({ week, now }: { week: CalorieWeek; now: number }) {
  const midnight = startOf(week.days[week.days.length - 1]?.day ?? "");
  const first = Math.min(6, ...week.items.map((e) => Math.floor((e.at - midnight) / HOUR)));
  const start = Math.max(0, first);
  const x = (t: number) => (Math.min(24 - start, Math.max(0, (t - midnight) / HOUR - start)) / (24 - start)) * W;
  // Each entry is a corner: along to its time, then up or down by it.
  const corners: { t: number; kcal: number }[] = [{ t: midnight + start * HOUR, kcal: 0 }];
  let level = 0;
  for (const e of week.items) {
    corners.push({ t: e.at, kcal: level });
    level += e.kcal;
    corners.push({ t: e.at, kcal: level });
  }
  corners.push({ t: now, kcal: level });
  const end = level + week.restOfDay;
  const values = [...corners.map((c) => c.kcal), end];
  const top = Math.max(week.target, ...values) * 1.12;
  const bottom = Math.min(0, ...values) * 1.12;
  const y = (v: number) => ((top - v) / (top - bottom)) * H;
  const line = corners.map((c, i) => `${i === 0 ? "M" : "L"}${x(c.t).toFixed(1)},${y(c.kcal).toFixed(1)}`).join("");
  const nx = x(now).toFixed(1);
  const ahead = `M${nx},${y(level).toFixed(1)}L${W},${y(end).toFixed(1)}`;
  const limit = y(week.target);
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
              <path d={`${line}L${nx},${y(0)}L0,${y(0)}Z`} />
              <path d={`${ahead}L${W},${y(0)}L${nx},${y(0)}Z`} className="week-ahead" />
            </g>
          ))}
          <line x1={0} x2={W} y1={limit} y2={limit} className="level-threshold" vectorEffect="non-scaling-stroke" />
          <path d={line} className="level-line" vectorEffect="non-scaling-stroke" />
          <path d={ahead} className="level-line-future" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="level-threshold-label day-limit" style={{ top: `calc(${(limit / H) * 100}% - 15px)` }}>
          {week.target.toLocaleString()}
        </span>
        <span className="level-dot" style={{ left: `${(x(now) / W) * 100}%`, top: `${(y(level) / H) * 100}%` }} />
      </div>
      <div className="level-ticks week-plot">
        {[6, 12, 18]
          .filter((h) => h > start)
          .map((h) => (
            <span key={h} style={{ left: `${((h - start) / (24 - start)) * 100}%` }}>
              {clock(midnight + h * HOUR)}
            </span>
          ))}
      </div>
    </div>
  );
}

// Spec: BODY-26
/** What moved today, newest first as in the Diary; tapping one opens it. */
function DayItems({ week }: { week: CalorieWeek }) {
  const go = useGo();
  const shown = week.items.filter((e) => Math.abs(e.kcal) >= SHOWN_KCAL).reverse();
  if (shown.length === 0) return null;
  return (
    <div className="day-items">
      {shown.map((e, i) => {
        const entry = e.entry;
        return (
          <button key={entry?.path ?? i} type="button" className="day-item" disabled={!entry} onClick={() => entry && go(entry.path)}>
            <span aria-hidden>{entry?.glyph ?? "💊"}</span>
            <span className="day-item-title">{entry?.title ?? "Supplement"}</span>
            <span className="day-item-time">{clock(e.at)}</span>
            <b className={e.kcal < 0 ? "day-item-down" : undefined}>{`${e.kcal < 0 ? "−" : "+"}${Math.abs(Math.round(e.kcal)).toLocaleString()}`}</b>
          </button>
        );
      })}
    </div>
  );
}

const ZOOMS = [1, CALORIE_WINDOW_DAYS] as const;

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

const signedNet = (v: number) => `${Math.round(v) < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString()}`;

/** Where today is heading, and what that does to the week. */
function dayCaption(week: CalorieWeek): string {
  const today = week.days[week.days.length - 1];
  const result = today?.result ?? 0;
  const target = week.target.toLocaleString();
  const day =
    week.restFrom === "usual"
      ? `Heading for about ${fmt(week.target + result)}: ${round10(result) === 0 ? "right on" : `${side(result)}`} your ${target}.`
      : `A few more tracked days and this shows where today is heading.`;
  return week.days.length > 1 ? `${day} The week would be ${side(week.tonight)} tonight.` : day;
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
        value={!week || !today ? "" : zoom === 1 ? signedNet(today.eaten - today.burned) : round10(week.tonight) === 0 ? "0" : `~${fmt(week.tonight)}`}
        unit={!week ? "" : zoom === 1 ? " kcal today" : ` ${round10(week.tonight) > 0 ? "over" : "under"} tonight`}
        info={
          <>
            <p>
              <b>Today</b>: every entry in the diary, food up and exercise
              down. The dotted line is your daily target, and the dashed part
              is what you usually eat from this time on.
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
              There the dashed part is today, and the big number is where it
              leaves you tonight.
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
          <SegPicker options={ZOOMS} value={zoom} onChange={setZoom} format={(z) => (z === 1 ? "Today" : "Week")} />
          {zoom === 1 ? (
            <>
              <div className="muted small level-caption day-caption">{dayCaption(week)}</div>
              <DayCurve week={week} now={snap.at} />
              <DayItems week={week} />
            </>
          ) : (
            <>
              <div className="muted small level-caption day-caption">
                {week.days.length > 1 && `${side(week.before)} before today. `.replace(/^e/, "E")}
                {`${fmt(today.eaten)} eaten so far`}
                {today.burned >= 5 && `, ${fmt(today.burned)} exercised`}.{" "}
                {week.restFrom === "usual"
                  ? `You usually eat ${fmt(week.restOfDay)} more after this time.`
                  : `Tonight assumes you eat to your ${target}.`}
              </div>
              <WeekCurve week={week} />
            </>
          )}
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
