/**
 * The Body tab's drawing kit: hourly curves, store bars, banded gauges and
 * the small pickers inside info sheets. Shared by BodyPage and BodyStores.
 */
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { STORE_SHOWN_DAYS } from "../lib/body";
import type { HourlyLevel } from "../lib/body";
import type { Point } from "../lib/bodyModel";
import { shiftDay } from "../lib/daystamp";
import { todayStr } from "../lib/db";
import { nearestIndex, readLine } from "../lib/chartRead";
import type { Band } from "../lib/storeModels";
import ChartProbe from "./ChartProbe";
import type { ChartReading } from "./ChartProbe";

/** A number that glides to its new value instead of jumping. */
export function useGlide(target: number, ms = 700): number {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      const v = origin + (target - origin) * eased;
      from.current = v;
      setShown(v);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return shown;
}

export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** "22:10", or "tomorrow 01:30" when it's past midnight. */
export function clockDay(ms: number, now: number): string {
  const day = todayStr(new Date(ms));
  const today = todayStr(new Date(now));
  if (day === today) return clock(ms);
  if (day === shiftDay(today, 1)) return `tomorrow ${clock(ms)}`;
  return new Date(ms).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

/** "at 22:10" today, else "tomorrow 01:30" or "Thu 13:00". */
export function atTime(ms: number, now: number): string {
  return todayStr(new Date(ms)) === todayStr(new Date(now)) ? `at ${clock(ms)}` : clockDay(ms, now);
}

/** "Thu 12 Nov" for a local "YYYY-MM-DD". */
export function dayLabel(day: string): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/** A history's reading: the day nearest, the point at `today` being today (the last, by default). */
function dayReading(
  share: number,
  count: number,
  values: (i: number) => ChartReading["values"],
  today = count - 1,
): ChartReading {
  const i = nearestIndex(count, share);
  const ago = today - i;
  return {
    x: count > 1 ? i / (count - 1) : 0,
    when: ago === 0 ? "today" : dayLabel(shiftDay(todayStr(), -ago)),
    values: values(i),
  };
}

// Spec: BODY-29
/**
 * The shape of a store's course with nothing coming in: a straight line where
 * it's spent at the same pace however much is there ("steady"), that line
 * bending into a tail where the pace holds while there's plenty and slows
 * once little is left ("tailing"), a curve where it's spent slower the less
 * there is ("slowing"), and that curve resting on a floor where it settles at
 * one ("toward").
 */
export type SpendShape = "steady" | "tailing" | "slowing" | "toward";

const SPEND_PATH: Record<SpendShape, string> = {
  steady: "M2,2L22,12",
  tailing: "M2,1.5L12.5,9.6C14.8,11.4 17.5,12.3 22,12.5",
  slowing: "M2,1C6,9 11,12 22,12.5",
  toward: "M2,1C6,7 11,8.6 22,9",
};

/** A shape, small. */
export function SpendShapeIcon({ shape }: { shape: SpendShape }) {
  return (
    <svg className="spend-shape" viewBox="0 0 24 14" aria-hidden>
      {shape === "toward" && <line x1={2} x2={22} y1={11.5} y2={11.5} className="spend-floor" />}
      <path d={SPEND_PATH[shape]} />
    </svg>
  );
}

// Spec: BODY-30
/** A store's course with nothing more taken in, in words, marked dashed like the chart's part ahead. */
export function Forecast({ children }: { children: ReactNode }) {
  return (
    <div className="forecast-line">
      <svg className="spend-shape" viewBox="0 0 24 14" aria-hidden>
        <path d="M2,7H22" />
      </svg>
      <span>{children}</span>
    </div>
  );
}

/**
 * A day-by-day history and the days ahead of it, on one x axis: where each
 * point goes, the path of each part, and where today is (0..100).
 */
function daySpark(series: number[], ahead: number[], yOf: (v: number) => number) {
  const total = series.length + ahead.length;
  const xOf = (i: number) => (i / Math.max(1, total - 1)) * 100;
  const pts = (vs: number[], from: number) => vs.map((v, i) => `${xOf(from + i).toFixed(1)},${yOf(v).toFixed(1)}`).join(" ");
  const last = series[series.length - 1];
  return {
    total,
    todayX: xOf(series.length - 1),
    past: pts(series, 0),
    future: ahead.length && last != null ? pts([last, ...ahead], series.length - 1) : "",
    at: (i: number) => (i < series.length ? series[i] : ahead[i - series.length]) ?? 0,
  };
}

/** Under a day-by-day chart: how far back, today where it falls, and how far ahead (in `unit`s). */
function DayAxis({
  since,
  todayX,
  ahead,
  unit = "days",
  middle,
}: {
  since: string;
  todayX: number;
  ahead: number;
  unit?: string | undefined;
  middle?: ReactNode;
}) {
  if (ahead === 0) {
    return (
      <div className="level-axis">
        <span>{since}</span>
        {middle}
        <span>today</span>
      </div>
    );
  }
  return (
    <div className="level-axis level-axis-ahead">
      <span>{since}</span>
      <span className="axis-today" style={{ left: `${todayX}%` }}>
        today
      </span>
      {middle}
      <span>
        in {ahead} {unit}
      </span>
    </div>
  );
}

const VB_W = 300;
const VB_H = 100;

/**
 * The curve: solid up to now, a fainter dashed forecast after. It draws in
 * from the left on first show, and the now-dot breathes — the level is
 * changing while you look at it.
 */
export function LevelCurve({
  level,
  now,
  color,
  threshold,
  thresholdLabel,
  glyph,
  minScale,
  marks = [],
  overlay,
  read,
}: {
  level: HourlyLevel;
  now: number;
  color: string;
  threshold?: number;
  thresholdLabel?: string;
  glyph: string;
  minScale: number;
  /** Other moments to flag on the curve (a meter reading), with their own glyph. */
  marks?: { at: number; glyph: string; title: string }[];
  /**
   * A second, thinner line on its own scale (0..`max` over the chart's
   * height), with measured values as dots against it — what the model
   * expected next to what a meter showed.
   */
  overlay?: {
    series: Point[];
    max: number;
    color: string;
    dots: { at: number; value: number; title: string }[];
    read: (v: number) => string;
  };
  /** A value as the reader sees it when tapping the curve: "42 mg". */
  read: (v: number) => string;
}) {
  const { series, from, to, doses } = level;
  const peak = Math.max(minScale, threshold != null ? threshold * 1.6 : 0, ...series.map((p) => p.amount));
  const yMax = peak * 1.12;
  const x = (t: number) => ((t - from) / (to - from)) * VB_W;
  const y = (v: number) => VB_H - (v / yMax) * VB_H;

  const past = series.filter((p) => p.t <= now);
  const future = series.filter((p) => p.t >= now);
  const line = (pts: typeof series) =>
    pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.amount).toFixed(1)}`).join("");
  const area = (pts: typeof series) => {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (!first || !last) return "";
    return `${line(pts)}L${x(last.t).toFixed(1)},${VB_H}L${x(first.t).toFixed(1)},${VB_H}Z`;
  };
  const oy = (v: number) => VB_H - (Math.min(v, overlay?.max ?? 1) / (overlay?.max ?? 1)) * VB_H * 0.92;
  const overlayLine = (pts: Point[]) =>
    pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${oy(p.amount).toFixed(1)}`).join("");
  const nowPoint = past[past.length - 1];
  const nowX = (x(now) / VB_W) * 100;
  const nowY = nowPoint ? (y(nowPoint.amount) / VB_H) * 100 : 100;

  return (
    <div className="level-chart" style={{ "--level": color }}>
      <div className="level-plot">
        <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" aria-hidden>
          {threshold != null && (
            <line
              x1={0}
              x2={VB_W}
              y1={y(threshold)}
              y2={y(threshold)}
              className="level-threshold"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <g className="level-reveal">
            <path d={area(future)} className="level-area-future" />
            <path d={line(future)} className="level-line-future" vectorEffect="non-scaling-stroke" />
            <path d={area(past)} className="level-area" />
            <path d={line(past)} className="level-line" vectorEffect="non-scaling-stroke" />
            {overlay && (
              <>
                <path
                  d={overlayLine(overlay.series.filter((p) => p.t <= now))}
                  className="level-overlay"
                  style={{ stroke: overlay.color }}
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={overlayLine(overlay.series.filter((p) => p.t >= now))}
                  className="level-overlay level-overlay-future"
                  style={{ stroke: overlay.color }}
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
          </g>
          <line
            x1={x(now)}
            x2={x(now)}
            y1={0}
            y2={VB_H}
            className="level-now-line"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {threshold != null && thresholdLabel && (
          <span
            className="level-threshold-label"
            style={{ top: `calc(${(y(threshold) / VB_H) * 100}% - 15px)` }}
          >
            {thresholdLabel}
          </span>
        )}
        <span className="level-dot" style={{ left: `${nowX}%`, top: `${nowY}%` }} />
        {doses.map((d) => (
          <span
            key={d.at}
            className="level-dose"
            style={{ left: `${(x(d.at) / VB_W) * 100}%` }}
            title={`${clock(d.at)}`}
          >
            {glyph}
          </span>
        ))}
        {overlay?.dots.map((d) => (
          <span
            key={`o${d.at}`}
            className="level-overlay-dot"
            style={{
              left: `${(x(d.at) / VB_W) * 100}%`,
              top: `${(oy(d.value) / VB_H) * 100}%`,
              borderColor: overlay.color,
            }}
            title={d.title}
          />
        ))}
        {marks.map((mk) => (
          <span
            key={`m${mk.at}`}
            className="level-dose"
            style={{ left: `${(x(mk.at) / VB_W) * 100}%` }}
            title={mk.title}
          >
            {mk.glyph}
          </span>
        ))}
        <ChartProbe
          read={(share) => {
            const t = from + share * (to - from);
            const at = (pts: Point[]) => readLine(pts.map((p) => ({ x: p.t, v: p.amount })), t);
            const v = at(series);
            const o = overlay ? at(overlay.series) : null;
            if (v == null) return null;
            const values = [{ text: read(v), y: y(v) / VB_H, color }];
            if (overlay && o != null) values.push({ text: overlay.read(o), y: oy(o) / VB_H, color: overlay.color });
            return { x: share, when: clockDay(t, now), values };
          }}
        />
      </div>
      <div className="level-ticks">
        {hourTicks(from, to, now).map((t) => (
          <span key={t} style={{ left: `${(x(t) / VB_W) * 100}%` }}>
            {new Date(t).getHours() === 0 ? "midnight" : clock(t)}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Every six hours on the clock (00, 06, 12, 18) inside the window — a fixed
 * grid reads faster than "8 h ago" — or every twelve on a chart longer than
 * a day and a bit (glycogen's two days), leaving out any that would crowd
 * "now" (the line itself) or the chart's edges.
 */
export function hourTicks(from: number, to: number, now: number): number[] {
  const out: number[] = [];
  const step = to - from > 30 * 3_600_000 ? 12 : 6;
  const d = new Date(from);
  d.setMinutes(0, 0, 0);
  d.setHours(Math.ceil(d.getHours() / step) * step);
  const margin = (to - from) * 0.06;
  for (let t = d.getTime(); t <= to; t += step * 3_600_000) {
    if (t - from < margin || to - t < margin || Math.abs(t - now) < margin) continue;
    out.push(t);
  }
  return out;
}

/** A store that fills over weeks: a tank bar, and its last two months. */
export function StoreBar({
  fraction,
  series,
  color,
  threshold,
  thresholdLabel,
  scaleMax,
  since,
  ahead = [],
  read,
}: {
  fraction: number;
  series: number[];
  /** The days after today with nothing more taken in, drawn dashed. */
  ahead?: number[];
  color: string;
  /** A line across bar and history, as a fraction of `scaleMax`. */
  threshold?: number;
  thresholdLabel?: string;
  /** Top of the history's scale; defaults to its own peak. */
  scaleMax?: number;
  /** Left end of the history's axis. */
  since?: string;
  /** A value of `series` in words: "82%". */
  read: (v: number) => string;
}) {
  // Starts empty and fills to where it is, so the eye reads it as a level.
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(fraction));
    return () => cancelAnimationFrame(id);
  }, [fraction]);
  return (
    <div style={{ "--level": color }}>
      <div className="tank-wrap">
        <div className="tank">
          <div className="tank-fill" style={{ width: `${Math.min(1, Math.max(0, shown)) * 100}%` }} />
        </div>
        {threshold != null && (
          <span className="tank-mark" style={{ left: `${threshold * 100}%` }}>
            {thresholdLabel && <span className="tank-mark-label">{thresholdLabel}</span>}
          </span>
        )}
      </div>
      <StoreCourse series={series} ahead={ahead} threshold={threshold} scaleMax={scaleMax} since={since} read={read} />
    </div>
  );
}

/**
 * A store's days as a line: its history solid, the days ahead with nothing
 * more taken in dashed, over an axis saying how far each reaches. Drawn in
 * `--level`.
 */
export function StoreCourse({
  series,
  ahead = [],
  threshold,
  scaleMax,
  since = `${STORE_SHOWN_DAYS} days ago`,
  read,
}: {
  series: number[];
  ahead?: number[];
  /** A line across the history, as a fraction of `scaleMax`. */
  threshold?: number | undefined;
  /** Top of the scale; defaults to the line's own peak. */
  scaleMax?: number | undefined;
  /** Left end of the axis. */
  since?: string | undefined;
  /** A value of `series` in words: "82%". */
  read: (v: number) => string;
}) {
  const peak = Math.max(...series, ...ahead, 0);
  const max = scaleMax ?? Math.max(1e-9, peak);
  const yOf = (v: number) => 30 - (v / max) * 28;
  const spark = daySpark(series, ahead, yOf);
  // A store that has never held anything has no history to draw, and no course ahead.
  const drawn = peak > 1e-6;
  return (
    <>
      {drawn && (
        <div className="spark-plot">
          <svg className="store-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden>
            {threshold != null && (
              <line
                x1={0}
                x2={100}
                y1={yOf(threshold * max)}
                y2={yOf(threshold * max)}
                className="level-threshold"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <SparkLines spark={spark} height={30} />
          </svg>
          <ChartProbe
            read={(share) =>
              dayReading(
                share,
                spark.total,
                (i) => {
                  const v = spark.at(i);
                  return [{ text: read(v), y: yOf(v) / 30 }];
                },
                series.length - 1,
              )
            }
          />
        </div>
      )}
      <DayAxis since={since} todayX={spark.todayX} ahead={drawn ? ahead.length : 0} />
    </>
  );
}

/** A history solid, the days ahead dashed, and a line at today between them (once, where several share a chart). */
function SparkLines({
  spark,
  height,
  style,
  today = true,
}: {
  spark: ReturnType<typeof daySpark>;
  height: number;
  style?: CSSProperties;
  today?: boolean;
}) {
  return (
    <>
      <polyline points={spark.past} style={style} vectorEffect="non-scaling-stroke" />
      {spark.future && (
        <>
          <polyline points={spark.future} style={style} className="spark-ahead" vectorEffect="non-scaling-stroke" />
          {today && (
            <line x1={spark.todayX} x2={spark.todayX} y1={0} y2={height} className="level-now-line" vectorEffect="non-scaling-stroke" />
          )}
        </>
      )}
    </>
  );
}

/** How a band reads, as a colour. */
export const TONE_COLOR: Record<Band["tone"], string> = {
  bad: "var(--danger)",
  warn: "var(--warn)",
  ok: "var(--vitd)",
  good: "var(--accent)",
};

/**
 * A level on a fixed scale with its bands tinted behind it — vitamin D in
 * nmol/L, ferritin in µg/L — ticks at the cut-offs, and the last two months
 * underneath with lines at the ones that matter most.
 */
export function BandGauge({
  value,
  scaleMax,
  bands,
  ticks,
  lines = [],
  series,
  band,
  since,
  unit,
  ahead = [],
  format = (n) => String(n),
  read,
}: {
  value: number;
  scaleMax: number;
  bands: readonly Band[];
  /** Values to tick on the bar. */
  ticks: number[];
  /** Values to draw across the history. */
  lines?: number[];
  series: number[];
  /** The band `value` is in: colours the fill. */
  band: Band;
  since?: string;
  /** What a step of `series` is, when not a day: "nights". */
  unit?: string;
  /** The days after today with nothing more taken in, drawn dashed. */
  ahead?: number[];
  format?: (n: number) => string;
  /** A value of `series` in words, unit and all: "64 nmol/L". */
  read: (n: number) => string;
}) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(value));
    return () => cancelAnimationFrame(id);
  }, [value]);
  const pct = (n: number) => `${(Math.min(scaleMax, Math.max(0, n)) / scaleMax) * 100}%`;
  const yOf = (n: number) => 30 - (Math.min(scaleMax, Math.max(0, n)) / scaleMax) * 28;
  const spark = daySpark(series, ahead, yOf);
  let from = 0;
  const segs = bands
    .map((b) => {
      const seg = { key: b.key, tone: b.tone, from, to: Math.min(scaleMax, b.upTo) };
      from = seg.to;
      return seg;
    })
    .filter((b) => b.to > b.from);
  return (
    <div style={{ "--level": TONE_COLOR[band.tone] }}>
      <div className="tank-wrap">
        <div className="tank band-tank">
          {segs.map((b) => (
            <div
              key={b.key}
              className={`band-seg band-seg-${b.tone}`}
              style={{ left: pct(b.from), width: `calc(${pct(b.to)} - ${pct(b.from)})` }}
            />
          ))}
          <div className="tank-fill" style={{ width: pct(shown) }} />
        </div>
        {ticks.map((n) => (
          <span key={n} className="tank-mark" style={{ left: pct(n) }}>
            <span className="tank-mark-label">{format(n)}</span>
          </span>
        ))}
      </div>
      {series.length > 1 && (
        <div className="spark-plot">
          <svg className="store-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden>
            {lines.map((n) => (
              <line
                key={n}
                x1={0}
                x2={100}
                y1={yOf(n)}
                y2={yOf(n)}
                className="level-threshold"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <SparkLines spark={spark} height={30} />
          </svg>
          <ChartProbe
            read={(share) =>
              dayReading(
                share,
                spark.total,
                (i) => {
                  const v = spark.at(i);
                  return [{ text: read(v), y: yOf(v) / 30 }];
                },
                series.length - 1,
              )
            }
          />
        </div>
      )}
      <DayAxis since={since ?? `${STORE_SHOWN_DAYS} days ago`} todayX={spark.todayX} ahead={ahead.length} unit={unit} />
    </div>
  );
}

/** Several histories on one small chart, each its own colour (fitness vs fatigue). */
export function MultiSpark({
  lines,
  since,
  read,
}: {
  /** Told apart by colour: dashes are for the days ahead. */
  lines: { values: number[]; ahead?: number[]; color: string; label: string }[];
  since: string;
  read: (v: number) => string;
}) {
  const max = Math.max(1e-6, ...lines.flatMap((l) => [...l.values, ...(l.ahead ?? [])]));
  const yOf = (v: number) => 40 - (v / max) * 37;
  const sparks = lines.map((l) => daySpark(l.values, l.ahead ?? [], yOf));
  const back = Math.max(0, ...lines.map((l) => l.values.length));
  const ahead = Math.max(0, ...lines.map((l) => l.ahead?.length ?? 0));
  const todayX = sparks[0]?.todayX ?? 100;
  const legend = (
    <span className="multi-spark-legend">
      {lines.map((l) => (
        <span key={l.label}>
          <i style={{ background: l.color }} /> {l.label}
        </span>
      ))}
    </span>
  );
  return (
    <div>
      <div className="spark-plot">
        <svg className="store-spark multi-spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden>
          {lines.map((l, i) => {
            const spark = sparks[i];
            return spark && <SparkLines key={l.label} spark={spark} height={40} style={{ stroke: l.color }} today={i === 0} />;
          })}
        </svg>
        <ChartProbe
          read={(share) =>
            dayReading(
              share,
              back + ahead,
              (i) =>
                lines.map((l, j) => {
                  const v = sparks[j]?.at(i) ?? 0;
                  return { text: `${l.label} ${read(v)}`, y: yOf(v) / 40, color: l.color };
                }),
              back - 1,
            )
          }
        />
      </div>
      <DayAxis since={since} todayX={todayX} ahead={ahead} middle={ahead ? undefined : legend} />
      {ahead > 0 && <div className="level-axis multi-spark-below">{legend}</div>}
    </div>
  );
}

/** A row of choices, as in the caffeine half-life picker. */
export function SegPicker<T extends number>({
  options,
  value,
  onChange,
  format,
}: {
  options: readonly T[];
  value: number;
  onChange: (v: T) => void;
  format: (v: T) => string;
}) {
  return (
    <div className="seg" style={{ marginTop: 8 }}>
      {options.map((o) => (
        <button
          key={o}
          className={`seg-item${value === o ? " seg-item-active" : ""}`}
          onClick={() => onChange(o)}
        >
          {format(o)}
        </button>
      ))}
    </div>
  );
}
