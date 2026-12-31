/**
 * Your own nights: deep sleep against the caffeine still in you at bedtime,
 * a dot a night, and what nights with coffee or drinks in you came to
 * against the ones without (lib/bodyNights.ts).
 */
import { useState } from "react";
import { CAFFEINE_SLEEP_MG, GRAMS_PER_DRINK } from "../lib/bodyModel";
import { NIGHTS, metricOf } from "../lib/bodyNights";
import type { NightComparison, NightPatterns } from "../lib/bodyNights";
import InfoButton from "./InfoButton";
import { dayLabel } from "./BodyCharts";

function hm(min: number): string {
  const total = Math.round(min);
  const h = Math.floor(total / 60);
  return h > 0 ? `${h} h ${String(total % 60).padStart(2, "0")}` : `${total} min`;
}

function verdictOf(c: NightComparison, metric: string): string {
  const diff = Math.abs(Math.round(c.diff ?? 0));
  if (c.verdict === "few") return `Can't tell yet: it takes ${NIGHTS.min} nights of each.`;
  if (c.verdict === "same") return `No clear difference in ${metric} so far.`;
  return `${hm(diff)} ${c.verdict} ${metric}.`;
}

function Comparison({
  glyph,
  withLabel,
  withoutLabel,
  c,
  metric,
  max,
  color,
}: {
  glyph: string;
  withLabel: string;
  withoutLabel: string;
  c: NightComparison;
  metric: string;
  max: number;
  color: string;
}) {
  const rows = [
    { label: withLabel, g: c.with },
    { label: withoutLabel, g: c.without },
  ];
  return (
    <div className="nights-compare" style={{ "--level": color }}>
      <div className="nights-verdict">
        {glyph} {verdictOf(c, metric)}
      </div>
      {rows.map((r) => (
        <div key={r.label} className="nights-row">
          <span>{r.label}</span>
          <div className="tank">
            <div className="tank-fill" style={{ width: `${((r.g.mean ?? 0) / max) * 100}%` }} />
          </div>
          <span className="nights-value">{r.g.mean == null ? "–" : hm(r.g.mean)}</span>
          <span className="nights-count">
            {r.g.n} {r.g.n === 1 ? "night" : "nights"}
          </span>
        </div>
      ))}
    </div>
  );
}

// Spec: BODY-10
// Spec: BODY-33
export default function NightsCard({ patterns: p }: { patterns: NightPatterns }) {
  const [picked, setPicked] = useState<string | null>(null);
  const metric = p.metric === "deep" ? "deep sleep" : "sleep";
  const values = p.nights.map((n) => metricOf(n, p.metric) ?? 0);
  const yStep = p.metric === "deep" ? 30 : 120;
  const yMax = Math.max(yStep, Math.ceil((Math.max(0, ...values) * 1.05) / yStep) * yStep);
  const xMax = Math.max(CAFFEINE_SLEEP_MG * 2, Math.ceil((Math.max(0, ...p.nights.map((n) => n.caffeineMg)) * 1.05) / 50) * 50);
  const x = (mg: number) => `${(mg / xMax) * 100}%`;
  const y = (min: number) => `${100 - (min / yMax) * 100}%`;
  const night = p.nights.find((n) => n.day === picked) ?? null;
  const anyDrinks = p.nights.some((n) => n.alcoholG >= NIGHTS.alcoholG);
  const barMax = Math.max(1, ...[p.caffeine, p.alcohol].flatMap((c) => [c.with.mean ?? 0, c.without.mean ?? 0]));

  return (
    <div className="card level-card">
      <div className="card-title" style={{ display: "flex", alignItems: "center", gap: 2, margin: 0 }}>
        🌙 Your nights
        <InfoButton title="Your nights">
          <p>
            Each dot is a night from the last {NIGHTS.windowDays} days: how much
            caffeine was still in you when you fell asleep, and how much {metric} you
            got. Below, the averages for nights with and without.
          </p>
          <p>
            It only calls something a difference with at least {NIGHTS.min} nights of
            each, and when it&apos;s larger than chance would usually explain. Even then
            it&apos;s a pattern and not proof: late coffee and drinks tend to come on
            days that differ in other ways too.
          </p>
          <p>
            Nights after a day with nothing logged are left out, since no entry
            doesn&apos;t mean no coffee. To test it properly, ask the coach to set up an
            experiment.
          </p>
        </InfoButton>
      </div>
      {p.nights.length === 0 ? (
        <div className="muted small level-caption">
          No nights to compare yet. It needs synced sleep and the day before it logged.
        </div>
      ) : (
        <>
          <div className="nights-ylabel">{metric}, by caffeine at bedtime</div>
          <div className="nights-chart">
            <div className="nights-yaxis">
              {[yMax, yMax / 2, 0].map((v) => (
                <span key={v} style={{ top: y(v) }}>
                  {hm(v)}
                </span>
              ))}
            </div>
            <div className="nights-plot">
              {[yMax, yMax / 2, 0].map((v) => (
                <i key={v} className="nights-grid" style={{ top: y(v) }} />
              ))}
              <i className="nights-line" style={{ left: x(CAFFEINE_SLEEP_MG) }} />
              {p.nights.map((n) => (
                <button
                  key={n.day}
                  type="button"
                  className={`nights-dot${n.alcoholG >= NIGHTS.alcoholG ? " nights-dot-drinks" : ""}${n.day === picked ? " nights-dot-on" : ""}`}
                  style={{ left: x(n.caffeineMg), top: y(metricOf(n, p.metric) ?? 0) }}
                  aria-label={`${dayLabel(n.day)}: ${Math.round(n.caffeineMg)} mg, ${hm(metricOf(n, p.metric) ?? 0)}`}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") setPicked(n.day);
                  }}
                  onFocus={() => setPicked(n.day)}
                  onClick={() => setPicked(n.day)}
                />
              ))}
            </div>
          </div>
          <div className="nights-xaxis">
            {[0, CAFFEINE_SLEEP_MG, xMax].map((mg) => (
              <span key={mg} style={{ left: x(mg) }}>
                {mg} mg
              </span>
            ))}
          </div>
          {anyDrinks && (
            <div className="level-legend">
              <span>
                <i className="nights-key" />
                no alcohol
              </span>
              <span>
                <i className="nights-key nights-key-drinks" />
                alcohol in you
              </span>
            </div>
          )}
          <div className="muted small nights-picked">
            {night
              ? `${dayLabel(night.day)}: ${Math.round(night.caffeineMg)} mg caffeine` +
                (night.alcoholG >= NIGHTS.alcoholG ? `, ${(night.alcoholG / GRAMS_PER_DRINK).toFixed(1)} drinks` : "") +
                ` at bedtime, ${hm(metricOf(night, p.metric) ?? 0)} ${metric}` +
                (p.metric === "deep" ? ` of ${hm(night.sleepMin)}.` : ".")
              : "Tap a night to see it."}
          </div>
          <Comparison
            glyph="☕"
            withLabel={`${CAFFEINE_SLEEP_MG} mg or more`}
            withoutLabel="Less"
            c={p.caffeine}
            metric={metric}
            max={barMax}
            color="var(--caffeine)"
          />
          <Comparison
            glyph="🍷"
            withLabel="Alcohol in you"
            withoutLabel="None"
            c={p.alcohol}
            metric={metric}
            max={barMax}
            color="var(--alcohol)"
          />
        </>
      )}
    </div>
  );
}
