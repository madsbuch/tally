/**
 * The Body tab's other stores: the protein and cardio goals, beta-alanine, the omega-3 index, ferritin and
 * the vitamin reserves next to creatine and vitamin D; then glycogen, training
 * load and sleep debt, each in its own section. The numbers come from
 * lib/body.ts; the models and their sources are in lib/storeModels.ts.
 */
import { useState } from "react";
import type { ReactNode } from "react";
import type { BodySnapshot } from "../lib/body";
import {
  BETA_ALANINE,
  BETA_ALANINE_WORKING,
  DRAIN_FIT_MIN_READINGS,
  FERRITIN,
  FERRITIN_BANDS,
  GLYCOGEN,
  GOAL_STORE_ROOM,
  KETONES,
  LIVER_KETOSIS,
  liverFast,
  loadHalfLifeDays,
  OMEGA3,
  omega3Rise,
  OMEGA3_BANDS,
  OMEGA3_TARGET,
  RESERVE_CAP,
  SLEEP,
  SLEEP_BANDS,
  TRAINING,
  TRAINING_BANDS,
  LOAD_FOCUS,
} from "../lib/storeModels";
import { must } from "../lib/must";
import { CARDIO_MIN_AVG_HR } from "../lib/exerciseGoals";
import { STORE_DAYS_SHOWN, STRENGTH_WEEKLY_SESSIONS } from "../lib/movement";
import type { FilledStore } from "../lib/movement";
import { formatAmount } from "../lib/nutrients";
import { useGo } from "../lib/navigation";
import InfoButton, { InfoSheet } from "../components/InfoButton";
import AskCoach from "../components/AskCoach";
import {
  BandGauge,
  Forecast,
  atTime,
  LevelCurve,
  MultiSpark,
  SegPicker,
  SpendShapeIcon,
  StoreBar,
  StoreCourse,
  TONE_COLOR,
  clock,
  clockDay,
  dayLabel,
} from "../components/BodyCharts";
import type { SpendShape } from "../components/BodyCharts";
import { daysUntilUnder, shownAhead, steadyUnderAt } from "../lib/forecast";
import { shiftDay } from "../lib/daystamp";
import { todayStr } from "../lib/db";
import ChartProbe from "../components/ChartProbe";
import { nearestIndex } from "../lib/chartRead";
import { CARDIO_SHOWN_DAYS, DAY_MS, SLEEP_SHOWN_NIGHTS, STORE_SHOWN_DAYS } from "../lib/body";

type Snap = BodySnapshot;

// Spec: BODY-29
/**
 * How a store is spent, for the head of its card. Which of the two it is
 * decides both the drawing and what the figure is, so a card can't pair one
 * with the other's:
 *  - `pace`: spent at a pace that doesn't depend on how much is there. The
 *    straight line, and the pace (`tail`: that pace holds while there's
 *    plenty and slows once little is left; the line bends into a tail).
 *  - `halfLife`: spent slower the less there is, halving at a fixed interval.
 *    The curve, and the half-life, marked t½ (`floor`: it halves toward a
 *    floor, not to empty).
 * `means` says it in a sentence.
 */
export type Spend = { means: ReactNode } & ({ pace: ReactNode; tail?: true } | { halfLife: ReactNode; floor?: true });

function spendShape(spend: Spend): SpendShape {
  if ("pace" in spend) return spend.tail ? "tailing" : "steady";
  return spend.floor ? "toward" : "slowing";
}

function spendFigure(spend: Spend): ReactNode {
  return "pace" in spend ? spend.pace : <>t½ {spend.halfLife}</>;
}

// Spec: BODY-29
// Spec: BODY-33
/**
 * How something is spent, as the small mark after its name: the drawing and
 * its figure alone. It is also the way to everything there is to say about it
 * in words, which opens over the page: what the figure means, what the card
 * reads now (`children`), then its help (`about`).
 */
function SpendPill({
  title,
  spend,
  about,
  children,
}: {
  title: string;
  spend: Spend;
  about: ReactNode;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="spend-pill" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="visually-hidden">About {title.toLowerCase()}: </span>
        <SpendShapeIcon shape={spendShape(spend)} />
        <span>{spendFigure(spend)}</span>
      </button>
      {open && (
        <InfoSheet title={title} onClose={() => setOpen(false)}>
          <div className="spend-now">
            <div className="spend-figure">
              <SpendShapeIcon shape={spendShape(spend)} />
              <span>{spendFigure(spend)}</span>
            </div>
            <div className="spend-means">{spend.means}</div>
            {children}
          </div>
          {about}
        </InfoSheet>
      )}
    </>
  );
}

// Spec: BODY-29
/**
 * A store card's head: the title with, right after it, how the store is
 * spent; the reading on the right. That mark opens what the card says in
 * words (its children) and its help; a card with nothing spent has an ⓘ for
 * its help instead.
 */
export function Head({
  title,
  info,
  value,
  unit,
  tone,
  under,
  spend,
  children,
}: {
  title: string;
  info: ReactNode;
  value: ReactNode;
  unit: string;
  /** Colours the reading by how it stands, in place of a label under it. */
  tone?: keyof typeof TONE_COLOR | undefined;
  /** The same reading in other units, small, under it. */
  under?: ReactNode;
  spend?: Spend | undefined;
  children?: ReactNode;
}) {
  const name = title.replace(/^\S+\s/, "");
  return (
    <div className="level-head">
      <div className="card-title level-lead">
        <span>{title}</span>
        {spend ? (
          <SpendPill title={name} spend={spend} about={info}>
            {children}
          </SpendPill>
        ) : (
          <InfoButton title={name}>{info}</InfoButton>
        )}
      </div>
      <div className="level-value" style={tone ? { color: TONE_COLOR[tone] } : undefined}>
        {value}
        <span className="level-unit">{unit}</span>
        {under && <div className="level-sub">{under}</div>}
      </div>
    </div>
  );
}

/** How a store stands, in a word, in the colour that goes with it. */
export function Status({ label, tone, extra }: { label: string; tone: keyof typeof TONE_COLOR; extra?: string }) {
  return (
    <div className="store-status" style={{ color: TONE_COLOR[tone] }}>
      {label}
      {extra && <span className="muted"> · {extra}</span>}
    </div>
  );
}

/** "tomorrow", "by Thu", "by Jan 12", "in ~10 months": `days` from today. */
export function onDay(days: number): string {
  if (days === 1) return "tomorrow";
  const day = shiftDay(todayStr(), days);
  if (days < 7) return `by ${weekdayOf(day)}`;
  if (days > 60) return `in ~${Math.round(days / 30.4)} months`;
  return `by ${shortDay(day)}`;
}

/** "Jan 12" for a local "YYYY-MM-DD". */
export function shortDay(day: string): string {
  return localDate(day).toLocaleDateString([], { day: "numeric", month: "short" });
}

function weekdayOf(day: string): string {
  return localDate(day).toLocaleDateString([], { weekday: "short" });
}

function localDate(day: string): Date {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

// Spec: BODY-30
/**
 * Where a day-by-day store goes with nothing more taken in: when it gets under
 * each of `lines` it's over now (`[value, "how it reads"]`), or that it's
 * still over the first in a year. Null when it's under them all.
 */
function crossings(now: number, ahead: number[], lines: [number, string][]): string | null {
  const bits = lines
    .filter(([v]) => now >= v)
    .map(([v, label]) => {
      const d = daysUntilUnder(now, ahead, v);
      if (d == null) return `over ${label} all year`;
      return label === "empty" ? `empty ${onDay(d)}` : `under ${label} ${onDay(d)}`;
    });
  return bits.length ? bits.join(" · ") : null;
}

/** The same as a card's forecast line: "Left alone: under 50 by Jan 12". */
export function nothingMore(now: number, ahead: number[], lines: [number, string][]): string | null {
  const words = crossings(now, ahead, lines);
  return words && `Left alone: ${words}`;
}

/** Of `lines` (highest first), the first `now` is over, alone: the one it would cross next. */
export function nextLine(now: number, lines: [number, string][]): [number, string][] {
  const line = lines.find(([v]) => now >= v);
  return line ? [line] : [];
}

/** "Add a blood test →": the way to pin a lab-anchored store. */
export function LabLink() {
  const go = useGo();
  return (
    <button type="button" className="btn btn-ghost store-link" onClick={() => go("/assistant/library")}>
      Add a blood test →
    </button>
  );
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

// Spec: BODY-14
// Spec: BODY-16
export function ProteinCard({ snap }: { snap: Snap }) {
  const p = snap.protein;
  const goal = Math.round(p.goal);
  const perMs = p.goal / DAY_MS;
  const under = steadyUnderAt(p.now, perMs, p.goal, snap.at);
  const empty = steadyUnderAt(p.now, perMs, 0, snap.at);
  return (
    <div className="card level-card">
      <Head
        title="🥩 Protein"
        value={Math.round(p.now)}
        unit=" g"
        info={
          <>
            <p>
              Your protein goal as a store. You spend {goal} g a day, a little
              every hour, and what you eat fills it back up. The line is your
              baseline, {goal} g: eat your goal and you end the day on it.
            </p>
            <p>
              It dips overnight and climbs as you eat. What a day falls short
              or goes over carries on to the next, up to one day&apos;s goal
              either way. A day with nothing logged counts as nothing
              eaten.
            </p>
            <p>
              This is a way of keeping count, not a measurement: the body
              doesn&apos;t keep a tank of protein.
            </p>
          </>
        }
        spend={{
          pace: <>{goal} g/d</>,
          means: <>Your goal is spent evenly, a little every hour: {goal} g a day.</>,
        }}
      >
        {empty != null && (
          <Forecast>
            Left alone: {under != null && `under baseline ${atTime(under, snap.at)} · `}
            empty {atTime(empty, snap.at)}
          </Forecast>
        )}
      </Head>
      <LevelCurve
        level={{ ...p, doses: p.doses.filter((d) => d.amount >= PROTEIN_MARK_G) }}
        now={snap.at}
        color="var(--series-3)"
        threshold={p.goal}
        thresholdLabel="baseline"
        glyph="🥩"
        minScale={p.goal}
        read={(v) => `${Math.round(v)} g`}
      />
    </div>
  );
}

/** Less protein than this in an entry isn't marked on the curve. */
const PROTEIN_MARK_G = 10;

// Spec: BODY-15
// Spec: BODY-16
export function CardioCard({ snap }: { snap: Snap }) {
  const c = snap.cardio;
  const goal = Math.round(c.goal);
  const forecast = nothingMore(c.now, c.ahead, [
    [c.goal, "baseline"],
    [1e-9, "empty"],
  ]);
  return (
    <div className="card level-card">
      <Head
        title="🏃 Cardio"
        value={Math.round(c.now)}
        unit=" min"
        info={
          <>
            <p>
              Your cardio goal as a store. You spend {goal} minutes a week,
              about {Math.round(c.goal / 7)} a day, and every cardio workout
              fills it by its full duration. The line is your baseline,{" "}
              {goal} minutes: keep up with your goal and you stay around it.
            </p>
            <p>
              What you fall short or go over carries on, up to one
              week&apos;s goal either way.
            </p>
            <p>
              A workout counts as cardio when its average heart rate is above{" "}
              {CARDIO_MIN_AVG_HR} bpm, or when you say so with the Cardio
              switch on its page.
            </p>
          </>
        }
        spend={{
          pace: <>{goal} min/week</>,
          means: (
            <>
              Your goal is spent evenly: {goal} minutes a week, about {Math.round(c.goal / 7)} a day.
            </>
          ),
        }}
      >
        {forecast && <Forecast>{forecast}</Forecast>}
      </Head>
      <StoreBar
        fraction={c.now / (c.goal * GOAL_STORE_ROOM)}
        series={c.series}
        ahead={c.ahead.slice(0, shownAhead(CARDIO_SHOWN_DAYS))}
        color="var(--series-2)"
        threshold={1 / GOAL_STORE_ROOM}
        thresholdLabel="baseline"
        scaleMax={c.goal * GOAL_STORE_ROOM}
        since={`${CARDIO_SHOWN_DAYS} days ago`}
        read={(v) => `${Math.round(v)} min`}
      />
    </div>
  );
}

// Spec: SAV-7
export function StrengthCard({ store }: { store: FilledStore }) {
  const say = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 1 });
  const forecast = nothingMore(store.now, store.ahead, [
    [store.goal, "baseline"],
    [1e-9, "empty"],
  ]);
  return (
    <div className="card level-card">
      <Head
        title="🏋️ Strength"
        value={say(store.now)}
        unit=" sessions"
        info={
          <>
            <p>
              Strength sessions, {STRENGTH_WEEKLY_SESSIONS} a week. Each one counts
              the same, however long it took.
            </p>
            <p>
              It drains by a week&apos;s goal every week, and holds up to two. The
              line is the baseline: keep up and you stay around it.
            </p>
          </>
        }
        spend={{
          pace: <>{STRENGTH_WEEKLY_SESSIONS}/week</>,
          means: <>It drains evenly, by {STRENGTH_WEEKLY_SESSIONS} sessions a week.</>,
        }}
      >
        {forecast && <Forecast>{forecast}</Forecast>}
      </Head>
      <StoreBar
        fraction={store.now / (store.goal * GOAL_STORE_ROOM)}
        series={store.series}
        ahead={store.ahead.slice(0, shownAhead(STORE_DAYS_SHOWN))}
        color="var(--series-3)"
        threshold={1 / GOAL_STORE_ROOM}
        thresholdLabel="baseline"
        scaleMax={store.goal * GOAL_STORE_ROOM}
        since={`${STORE_DAYS_SHOWN} days ago`}
        read={(v) => `${say(v)} sessions`}
      />
    </div>
  );
}

export function BetaAlanineCard({ snap }: { snap: Snap }) {
  const b = snap.betaAlanine;
  const working = Math.round(BETA_ALANINE_WORKING * BETA_ALANINE.maxRisePct);
  const forecast = nothingMore(b.fraction, b.ahead, [[BETA_ALANINE_WORKING, `+${working}%`]]);
  return (
    <div className="card level-card">
      <Head
        title="⚡ Beta-alanine"
        value={Math.round(b.fraction * 100)}
        unit="% loaded"
        info={
          <>
            <p>
              Beta-alanine builds up carnosine in your muscles, the buffer
              behind the burn in hard efforts of one to four minutes. Like
              creatine it works by filling a store, not by the day&apos;s dose.
            </p>
            <p>
              In biopsies, 3.2 g a day (split, to avoid the tingle) raised
              carnosine about 40% in four weeks, 6.4 g about 60%, and about 80%
              by ten. Stop and it drifts back over three to four months. 100%
              here is the most it rose on 6.4 g a day for half a year, about
              +{BETA_ALANINE.maxRisePct}%; the line marks +{working}%, roughly
              where studies see the benefit. Logged as beta_alanine_g on a
              supplement or pre-workout.
            </p>
          </>
        }
        spend={{
          halfLife: <>{BETA_ALANINE.halfLifeDays} d</>,
          means: (
            <>
              With no more taken, the carnosine you&apos;ve built up halves every {BETA_ALANINE.halfLifeDays} days.
            </>
          ),
        }}
      >
        <div className="pace-line">
          {b.lastDay == null
            ? "No beta-alanine logged in the last four months."
            : `About +${Math.round(b.fraction * BETA_ALANINE.maxRisePct)}% carnosine · ${b.avg7.toFixed(1)} g a day this week`}
        </div>
        {forecast && <Forecast>{forecast}</Forecast>}
      </Head>
      <StoreBar
        fraction={b.fraction}
        series={b.series}
        ahead={b.ahead.slice(0, shownAhead(STORE_SHOWN_DAYS))}
        color="var(--accent)"
        threshold={BETA_ALANINE_WORKING}
        thresholdLabel={`+${working}%`}
        scaleMax={1}
        read={(v) => `${Math.round(v * 100)}%`}
      />
    </div>
  );
}

export function Omega3Card({ snap }: { snap: Snap }) {
  const o = snap.omega3;
  // Spec: BODY-31
  const pace = o.avg30 >= 0.05 ? `At ${o.avg30.toFixed(2)} g a day: settles at ${o.settles.toFixed(1)}%` : null;
  const forecast = nothingMore(o.index, o.ahead, nextLine(o.index, [[OMEGA3_TARGET, `${OMEGA3_TARGET}%`], [4, "4%"]]));
  return (
    <div className="card level-card">
      <Head
        title="🐟 Omega-3 index"
        value={`${o.test ? "" : "~"}${o.index.toFixed(1)}`}
        unit="%"
        tone={o.band.tone}
        info={
          <>
            <p>
              The share of EPA and DHA (the marine omega-3s) in your red
              blood cells. Under 4% is linked to higher heart risk, 8% and over
              is the usual target. Red cells live about four months, so it moves
              slowly.
            </p>
            <p>
              People who eat little fish sit around {OMEGA3.baselinePct}%. The
              first gram does the most: half a gram a day of EPA + DHA settles
              it about {omega3Rise(0.5).toFixed(1)} points higher, 1 g about{" "}
              {omega3Rise(1).toFixed(1)}, 2 g about {omega3Rise(2).toFixed(1)}.
              Plant omega-3 (flax, chia, walnuts) is ALA and barely counts. A
              portion of salmon has roughly 1.5–2 g; a standard fish-oil
              capsule 0.3 g.
            </p>
            {o.index < OMEGA3_TARGET && o.gramsForTarget != null && (
              <p>
                About {o.gramsForTarget.toFixed(1)} g EPA + DHA a day would settle it at {OMEGA3_TARGET}%.
              </p>
            )}
            <p>
              An omega-3 index test (a finger-prick kit) photographed into the
              Library pins it.
              {o.test &&
                ` Using your test from ${dayLabel(o.test.day)}: ${o.test.value.toFixed(1)}%.`}
            </p>
          </>
        }
        spend={{
          floor: true,
          halfLife: <>{OMEGA3.halfLifeDays} d</>,
          means: (
            <>
              Half of what you take is gone in {OMEGA3.halfLifeDays} days. With none, the index settles around{" "}
              {o.floor.toFixed(1)}%.
            </>
          ),
        }}
      >
        <Status label={o.band.label} tone={o.band.tone} />
        {forecast && <Forecast>{forecast}</Forecast>}
        {pace && <div className="pace-line">{pace}</div>}
      </Head>
      <BandGauge
        ahead={o.ahead.slice(0, shownAhead(STORE_SHOWN_DAYS))}
        value={o.index}
        scaleMax={OMEGA3.scaleMax}
        bands={OMEGA3_BANDS}
        ticks={[4, OMEGA3_TARGET]}
        lines={[OMEGA3_TARGET]}
        series={o.series}
        band={o.band}
        format={(n) => `${n}%`}
        read={(v) => `${v.toFixed(1)}%`}
      />
      <div className="store-links">
        {o.index < OMEGA3_TARGET && (
          <AskCoach
            question={`The Body tab puts my omega-3 index at ${o.index.toFixed(1)}%, under the ${OMEGA3_TARGET}% target. What should I do about it?`}
          />
        )}
        {!o.test && <LabLink />}
      </div>
    </div>
  );
}

export function FerritinCard({ snap }: { snap: Snap }) {
  const f = snap.ferritin;
  // Spec: BODY-31
  const pace = f.avg30 > 0 ? `At ${f.avg30.toFixed(1)} mg a day: settles at ${Math.round(f.settles)}` : null;
  const forecast = nothingMore(f.level, f.ahead, nextLine(f.level, [[50, "50"], [30, "30"]]));
  // Spec: BODY-34
  const loss = Number(f.lossMgPerDay.toFixed(1));
  const [at15, at30, at60] = FERRITIN.groups[f.group].absorbed.map((a) => Math.round(a * 100));
  const lossWords = {
    men: "",
    women: ", typical periods included (they differ a lot)",
    womenAfter: "",
    anyone: ", midway between a man's and a menstruating woman's (your sex in Settings picks)",
  }[f.group];
  return (
    <div className="card level-card">
      <Head
        title="🩸 Ferritin"
        value={`${f.test ? "" : "~"}${Math.round(f.level)}`}
        unit=" µg/L"
        tone={f.band.tone}
        info={
          <>
            <p>
              Ferritin is how a blood test sees your stored iron: each µg/L is
              roughly {FERRITIN.mgPerUgL} mg in store. Under 30 is depleted,
              30–50 borderline (many feel it, especially athletes), 50–200 good.
            </p>
            <p>
              The body absorbs more iron when the store is low and less when
              it&apos;s full: about {at15}% of what you eat at a ferritin of
              15, {at30}% at 30, {at60}% at 60, less above. The store loses
              about {loss} mg a day{lossWords}, more with blood donation, which
              the app doesn&apos;t know. Iron from meat absorbs better than
              from plants, and tea or coffee with a meal cuts it.
            </p>
            {f.level < 50 && (
              <p>
                About {f.ironForGood.toFixed(0)} mg iron a day would settle it around 50
                {f.level < 30 ? ", but low ferritin has other causes too, worth a word with a doctor" : ""}.
              </p>
            )}
            <p>
              The least certain card: not every logged food has its iron
              estimated. A ferritin result in the Library pins it, and from then
              on it&apos;s only the drift since that test.
              {f.test && ` Using your test from ${dayLabel(f.test.day)}: ${Math.round(f.test.value)} µg/L.`}
            </p>
          </>
        }
        spend={{
          pace: <>{loss} mg iron/d</>,
          means: <>The store loses about {loss} mg of iron a day. Ferritin falls when you absorb less than that.</>,
        }}
      >
        <Status label={f.band.label} tone={f.band.tone} />
        {forecast && <Forecast>{forecast}</Forecast>}
        {pace && <div className="pace-line">{pace}</div>}
      </Head>
      <BandGauge
        ahead={f.ahead.slice(0, shownAhead(STORE_SHOWN_DAYS))}
        value={f.level}
        scaleMax={FERRITIN.scaleMax}
        read={(v) => `${Math.round(v)} µg/L`}
        bands={FERRITIN_BANDS}
        ticks={[30, 50, 200]}
        lines={[50]}
        series={f.series}
        band={f.band}
      />
      <div className="store-links">
        {f.level < 50 && (
          <AskCoach
            question={`The Body tab puts my ferritin at ${Math.round(f.level)} µg/L, which is low. What should I do about it?`}
          />
        )}
        {!f.test && <LabLink />}
      </div>
    </div>
  );
}

// Spec: BODY-32
/** One reserve: its name with how it's spent, which opens on the rest about it; its reading; its bar. */
function ReserveRow({ r }: { r: Snap["reserves"][number] }) {
  const shown = Math.min(RESERVE_CAP, r.fraction);
  const pct = (v: number) => `${Math.round(Math.min(RESERVE_CAP, v) * 100)}%`;
  // Spec: BODY-30
  const forecast = nothingMore(r.fraction, r.ahead, nextLine(r.fraction, [[0.9, "90%"], [0.5, "50%"]]));
  return (
    <div className="reserve" style={{ "--level": TONE_COLOR[r.band.tone] }}>
      <div className="reserve-row">
        <span className="reserve-label">
          {r.def.glyph} {r.def.label}
        </span>
        <SpendPill
          title={r.def.label}
          spend={{
            halfLife: <>{r.def.halfLifeDays} d</>,
            means: <>With none coming in, it halves every {r.def.halfLifeDays} days.</>,
          }}
          about={
            <p>
              Kept in {r.def.where}. Reference {formatAmount(r.def.key, r.ref)} a day.
            </p>
          }
        >
          <Status label={r.band.label} tone={r.band.tone} />
          {forecast && <Forecast>{forecast}</Forecast>}
          {r.avg30 > 0 && (
            // Spec: BODY-31
            <div className="pace-line">
              At {formatAmount(r.def.key, r.avg30)} a day: settles at {pct(r.avg30 / r.ref)}
            </div>
          )}
          {r.series.some((v) => v > 1e-6) && (
            // The sheet opens outside the row, so the line's colour goes with it.
            <div style={{ "--level": TONE_COLOR[r.band.tone] }}>
              <StoreCourse
                series={r.series}
                ahead={r.ahead.slice(0, shownAhead(STORE_SHOWN_DAYS))}
                threshold={1 / RESERVE_CAP}
                scaleMax={RESERVE_CAP}
                read={pct}
              />
            </div>
          )}
        </SpendPill>
        <span className="reserve-value">{pct(r.fraction)}</span>
      </div>
      <div className="tank-wrap reserve-tank">
        <div className="tank">
          <div className="tank-fill" style={{ width: `${(shown / RESERVE_CAP) * 100}%` }} />
        </div>
        <span className="tank-mark" style={{ left: `${(1 / RESERVE_CAP) * 100}%` }} />
      </div>
    </div>
  );
}

export function ReservesCard({ snap }: { snap: Snap }) {
  const low = snap.reserves.filter((r) => r.band.key !== "full");
  return (
    <div className="card level-card">
      <Head
        title="🧺 Reserves"
        value=""
        unit=""
        info={
          <>
            <p>
              Vitamins and minerals the body keeps a stock of. 100% is the
              store you&apos;d have from meeting the daily reference intake every
              day; the mark on each bar is that line. Days with nothing logged
              are skipped, not counted as zero.
            </p>
            <p>
              A rough guide only: many foods have no estimate for these, which
              makes the bars read low.
            </p>
          </>
        }
      />
      <div className="reserve-rows">
        {snap.reserves.map((r) => (
          <ReserveRow key={r.def.key} r={r} />
        ))}
      </div>
      {low.length > 0 && (
        <div className="store-links">
          <AskCoach
            question={`These reserves are low on the Body tab: ${low
              .map((r) => `${r.def.label} ${Math.round(r.fraction * 100)}%`)
              .join(", ")}. What should I do about it?`}
          />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fuel
// ---------------------------------------------------------------------------

/** "about 20% faster than" / "about 30% slower than" / null when it's the textbook's. */
function drainWords(drain: number): string | null {
  const pct = Math.round(Math.abs(drain - 1) * 100);
  if (pct === 0) return null;
  return `about ${pct}% ${drain > 1 ? "faster" : "slower"} than`;
}

export function GlycogenCard({ snap }: { snap: Snap }) {
  const g = snap.glycogen;
  const now = snap.at;
  const pct = Math.round(LIVER_KETOSIS * 100);
  // One line among what the card reads now; the rest is its help.
  let caption: string;
  if (!g.hasData) caption = "No carbs or workouts logged in the last few days.";
  else if (g.ketosisAt != null && g.ketosisAt <= now) caption = `Liver under half: ketones around ${g.ketone.toFixed(1)}.`;
  else if (g.ketosisAt != null) caption = "";
  else caption = "Plenty in the liver for the next day.";
  const forecast =
    g.hasData && g.ketosisAt != null && g.ketosisAt > now
      ? `Left alone: under ${pct}% ${atTime(g.ketosisAt, now)}`
      : null;

  // With nothing coming in: at the measured paces, or this liver's where ketone readings have fitted one.
  // Spec: BODY-34
  const [first, second, third] = liverFast(snap.profile.weightKg, g.fit?.drain ?? 1);
  const gh = (v: number) => Number(v.toFixed(1));
  const share = (v: number) => Math.round(v * 100);

  const hasReadings = g.checks.some((c) => c.reading.ketone != null);
  const ketonePeak = Math.max(
    3,
    ...g.ketoneCurve.map((p) => p.amount),
    ...g.checks.map((c) => c.reading.ketone ?? 0),
  );
  return (
    <div className="card level-card">
      <Head
        title="🍞 Glycogen"
        value={Math.round(g.liver * 100)}
        unit="% liver"
        info={<GlycogenInfo snap={snap} />}
        spend={{
          tail: true,
          pace: <>{gh(first.perHour)} g/h</>,
          means: (
            <>
              Between meals the liver gives up about {gh(first.perHour)} g an hour while it&apos;s over{" "}
              {share(first.over)}% full, {gh(second.perHour)} down to {share(second.over)}%, {gh(third.perHour)} down to{" "}
              {share(third.over)}%, and almost none below: by then the body makes its glucose new. Left alone, a full
              liver is half gone in about {Math.round(second.hoursFromFull)} hours. Muscle glycogen is only spent by
              workouts.
            </>
          ),
        }}
      >
        {forecast && <Forecast>{forecast}</Forecast>}
        {caption && <div className="pace-line">{caption}</div>}
      </Head>
      <LevelCurve
        level={g.curve}
        now={now}
        color="var(--vitd)"
        threshold={pct}
        thresholdLabel="ketosis"
        glyph="🍞"
        minScale={100}
        read={(v) => `${Math.round(v)}%`}
        overlay={{
          series: g.ketoneCurve,
          max: ketonePeak * 1.1,
          color: "var(--series-2)",
          read: (v) => `${v.toFixed(1)} mmol/L`,
          dots: g.checks
            .filter((c) => c.reading.ketone != null)
            .map((c) => ({
              at: c.reading.at,
              value: c.reading.ketone ?? 0,
              title:
                `${(c.reading.ketone ?? 0).toFixed(1)} mmol/L at ${clock(c.reading.at)}` +
                (c.reading.glucose != null ? `, glucose ${c.reading.glucose.toFixed(1)}` : ""),
            })),
        }}
      />
      <div className="level-legend">
        <span>
          <i style={{ "--key": "var(--vitd)" }} />
          liver
        </span>
        <span>
          <i style={{ "--key": "var(--series-2)" }} />
          ketones, expected
        </span>
        {hasReadings && (
          <span>
            <i className="dot" style={{ "--key": "var(--series-2)" }} />
            measured
          </span>
        )}
      </div>
      <MuscleSection snap={snap} />
    </div>
  );
}

/** A hard hour, for "what would a session cost": kcal, mostly from carbohydrate. */
const HARD_HOUR_KCAL = 600;

/**
 * The glycogen card's help: first what the model says about today, in
 * its own numbers — what the last reading did, the fitted drain rate, what
 * went in and out of muscle — then how it works.
 */
function GlycogenInfo({ snap }: { snap: Snap }) {
  const g = snap.glycogen;
  const now = snap.at;
  const pct = Math.round(LIVER_KETOSIS * 100);

  // The newest ketone strip on the chart, and what it did to the estimate.
  const check = [...g.checks].reverse().find((c) => c.reading.ketone != null);
  const k = g.lastKetone;
  let reading: string;
  if (check && check.reading.ketone != null) {
    const r = check.reading;
    const before = Math.round(check.liverBefore * 100);
    const after = Math.round(check.liverAfter * 100);
    reading =
      `Your ketone reading of ${check.reading.ketone.toFixed(1)} mmol/L at ${clockDay(r.at, now)}` +
      (r.glucose != null ? ` (glucose ${r.glucose.toFixed(1)})` : "") +
      `: the model expected ${check.predictedKetone.toFixed(1)}, ` +
      (Math.abs(after - before) < 2
        ? "so it left the liver where it was."
        : `so it moved the liver from ${before}% to ${after}%.`);
  } else if (k) {
    reading = `Your last ketone reading was ${k.value.toFixed(1)} mmol/L at ${clockDay(k.at, now)}.`;
  } else {
    reading = "No ketone reading in the last two days, so this is the model on its own.";
  }
  const words = g.fit ? drainWords(g.fit.drain) : null;
  const fit = !g.fit
    ? `Not enough ketone readings yet to fit your own liver (it takes ${DRAIN_FIT_MIN_READINGS} in two months), so it empties at the textbook's pace.`
    : words
      ? `Going by ${g.fit.used} of your readings, your liver empties ${words} the textbook's.`
      : `Your last ${g.fit.used} readings fit the textbook's pace.`;

  const days = Math.round((now - g.muscleSinceMs) / DAY_MS);
  const n = g.muscleWorkouts.length;
  const refilled = Math.round(g.muscleRefilledG);
  const short = Math.max(0, Math.round(g.muscleCapG - g.muscleG));
  const hardHourG = ((HARD_HOUR_KCAL * GLYCOGEN.carbShareHard) / 4) * (1 - GLYCOGEN.workoutFromLiver);
  const afterHard = Math.max(0, Math.round(((g.muscleG - hardHourG) / g.muscleCapG) * 100));
  return (
    <>
      <h3>Right now</h3>
      <p>
        <strong>Liver {Math.round(g.liver * 100)}%</strong>, about {Math.round(g.liver * g.liverCapG)} of{" "}
        {Math.round(g.liverCapG)} g. A ketone strip should read around{" "}
        <strong>{g.ketone.toFixed(1)} mmol/L</strong>.{" "}
        {g.ketosisAt == null
          ? `It stays over ${pct}% for the next day.`
          : g.ketosisAt <= now
            ? `It's under ${pct}%, where ketones climb.`
            : `With no more carbs it drops under ${pct}% around ${clockDay(g.ketosisAt, now)}.`}
      </p>
      <p>{reading}</p>
      <p>{fit}</p>
      <p>
        <strong>Muscle {Math.round(g.muscle * 100)}%</strong>, about {Math.round(g.muscleG)} of{" "}
        {Math.round(g.muscleCapG)} g. Over the last {days} days{" "}
        {n === 0
          ? "no workouts took from it"
          : `${n} workout${n === 1 ? "" : "s"} took about ${Math.round(g.muscleBurnedG)} g`}{" "}
        and carbs put back about {refilled} g.{" "}
        {short < 10
          ? "It's full: more carbs are burned, or stored as fat."
          : `It's about ${short} g short of full; a hard hour would take about ${Math.round(hardHourG)} g more, down to ${afterHard}%.`}
      </p>

      <h3>The liver</h3>
      <p>
        About {Math.round(g.liverCapG)} g of carbohydrate at your weight, which keeps your blood sugar up between
        meals. About a fifth of the net carbs you log goes into it. Between meals it empties the way fasting livers
        were measured to: a night leaves it about three-quarters full, a day under half, two days a fifth. From the start
        the body makes most of its glucose new. Under {pct}% ketones climb: that&apos;s the dotted line on the chart.
      </p>

      <h3>Your meter</h3>
      <p>
        The thin line is the ketone level the liver predicts (about {KETONES.baseMmol} mmol/L when it&apos;s
        stocked, climbing through a fast) and the rings are what your meter showed. A reading corrects the
        estimate: raised ketones pull the liver down, low ones lift it.
      </p>
      <p>
        A glucose strip taken alongside says how far to trust it. Raised ketones with low glucose is fasting and
        counts in full; with high glucose, or just after a workout, it&apos;s more likely something else and counts
        for less. Glucose alone only matters when it reads low.
      </p>
      <p>
        Your readings also teach it. With {DRAIN_FIT_MIN_READINGS} or more ketone readings in the last two months,
        on days the diary or a fast accounts for, the model works out how fast your own liver empties and uses that
        from then on. Readings during a fast say the most; an ordinary morning now and then keeps the baseline
        honest.
      </p>

      <h3>Muscle</h3>
      <p>
        About {GLYCOGEN.musclePerKg[snap.profile.sex ?? "anyone"]} g per kg of body weight, which only the muscle
        itself can use. It moves two ways. A workout takes carbohydrate out of it: about{" "}
        {Math.round(GLYCOGEN.carbShareZone2 * 100)}% of the energy in zone 2,{" "}
        {Math.round(GLYCOGEN.carbShareHard * 100)}% when it&apos;s hard, more for sprints. Carbs beyond what the body
        gets through and the liver stores put it back, faster the emptier it is: about a day of carb-heavy eating
        after a hard session, two of eating normally. Rest and fasting leave it alone.
      </p>
      <p>
        Nothing you can measure at home checks this one, so read it as full, ready, drawn down or low rather than to
        the percent. A workout on a day with nothing else logged isn&apos;t counted, because the meals that refilled
        it aren&apos;t there either.
      </p>

      <h3>On the chart</h3>
      <p>
        🍞 marks carbs, 🏃 workouts. The liver curve ahead assumes you eat nothing more. The muscle line covers the
        last {days} days.
      </p>
    </>
  );
}

/** Muscle glycogen under the liver's chart: how full, and the last few days of it. */
function MuscleSection({ snap }: { snap: Snap }) {
  const g = snap.glycogen;
  const days = Math.round((snap.at - g.muscleSinceMs) / DAY_MS);
  const values = g.muscleSeries;
  return (
    <div className="muscle-section" style={{ "--level": TONE_COLOR[g.muscleBand.tone] }}>
      <div className="muscle-head">
        <span className="muscle-title">Muscle</span>
        <span className="muscle-band">{g.muscleBand.label}</span>
        <span className="muscle-value">
          {Math.round(g.muscle * 100)}%
          <span className="muted"> · {Math.round(g.muscleG)} g</span>
        </span>
      </div>
      <div className="tank">
        <div className="tank-fill" style={{ width: `${Math.min(1, g.muscle) * 100}%` }} />
      </div>
      {values.length > 1 && (
        <>
          <div className="spark-plot">
            <svg className="store-spark muscle-spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden>
              <polyline
                points={values
                  .map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(1)},${(40 - v * 37).toFixed(1)}`)
                  .join(" ")}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <ChartProbe
              read={(share) => {
                const v = values[nearestIndex(values.length, share)] ?? 0;
                const at = g.muscleSinceMs + share * (snap.at - g.muscleSinceMs);
                return { x: share, when: clockDay(at, snap.at), values: [{ text: `${Math.round(v * 100)}%`, y: (40 - v * 37) / 40 }] };
              }}
            />
          </div>
          <div className="muscle-marks">
            {g.muscleWorkouts.map((w) => (
              <span
                key={w.at}
                style={{ left: `${((w.at - g.muscleSinceMs) / (snap.at - g.muscleSinceMs)) * 100}%` }}
                title={`${clockDay(w.at, snap.at)}: about ${Math.round(w.grams)} g`}
              >
                🏃
              </span>
            ))}
          </div>
          <div className="level-axis">
            <span>{days} days ago</span>
            <span>now</span>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Training
// ---------------------------------------------------------------------------

/** "MAINTAINING" → "Maintaining", "NO_STATUS" → "No status". */
function garminWord(v: string): string {
  const t = v.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Under this acute ÷ chronic, training is easing off. */
const EASING_RATIO = must(TRAINING_BANDS.find((b) => b.key === "easing"), "easing band").upTo;

export function TrainingCard({ snap }: { snap: Snap }) {
  const t = snap.training;
  const g = t.garmin;
  const fromGarmin = t.ratioFrom === "garmin" && g?.acute != null && g.chronic != null;
  const acute = fromGarmin ? (g?.acute ?? 0) : t.fatigue * TRAINING.weekly;
  const chronic = fromGarmin ? (g?.chronic ?? 0) : t.fitness * TRAINING.weekly;
  const uncounted = t.workouts28 - t.garminCounted;
  const chronicHalf = Math.round(loadHalfLifeDays(TRAINING.fitnessDays));
  const acuteHalf = Math.round(loadHalfLifeDays(TRAINING.fatigueDays));
  // Spec: BODY-30
  const easingAt = t.ratio != null && t.ratio >= EASING_RATIO ? t.ratioAhead.findIndex((r) => r != null && r < EASING_RATIO) : -1;
  const easing = easingAt < 0 ? null : easingAt + 1;
  const garminBits = g
    ? [
        g.status ? garminWord(g.status) : null,
        g.readiness != null
          ? `readiness ${Math.round(g.readiness)}${g.readinessLevel ? ` (${garminWord(g.readinessLevel).toLowerCase()})` : ""}`
          : null,
        g.hrvStatus ? `HRV ${garminWord(g.hrvStatus).toLowerCase()}` : null,
      ].filter((b): b is string => b != null)
    : [];
  return (
    <div className="card level-card">
      <Head
        title="🏃 Training load"
        value={t.ratio == null ? "–" : t.ratio.toFixed(2)}
        unit=" ratio"
        tone={t.band?.tone}
        info={
          <>
            <p>
              Each workout counts by Garmin&apos;s training load for it: the
              heart-rate based number your watch adds up. Acute load is the
              last week of it, chronic load the last four weeks, both as a
              weekly figure, the way Garmin shows them. A workout without a
              Garmin load counts by its energy instead (a one-hour 600 kcal
              ride is 60).
            </p>
            <p>
              The number is acute ÷ chronic. 0.8–1.3 is building steadily; over
              1.5 is a jump your body hasn&apos;t been prepared for (in team
              sports injuries were likelier after one, though nobody has shown
              that steering by the ratio prevents them); under 0.8 you&apos;re
              easing off (good before a race, losing fitness if it lasts).
            </p>
            <p>
              When Garmin has sent its own acute and chronic load (with the
              optional sign-in), the ratio is Garmin&apos;s; the chart is
              always worked out here from your workouts.
            </p>
            {uncounted > 0 && (
              <p>
                {uncounted} of {t.workouts28} workouts in the last 4 weeks had no Garmin load and count by their
                calories.
              </p>
            )}
          </>
        }
        spend={{
          halfLife: (
            <>
              {chronicHalf} &amp; {acuteHalf} d
            </>
          ),
          means: (
            <>
              With no training, chronic load halves in {chronicHalf} days and acute load in {acuteHalf}.
            </>
          ),
        }}
      >
        {t.band && (
          <Status label={t.band.label} tone={t.band.tone} extra={`${t.sessions7} workout${t.sessions7 === 1 ? "" : "s"} this week`} />
        )}
        <div className="pace-line">
          {t.ratio == null
            ? "Not enough training yet for a ratio."
            : `Acute ${Math.round(acute)} · chronic ${Math.round(chronic)}${fromGarmin ? " (Garmin)" : ""}`}
        </div>
        {garminBits.length > 0 && <div className="pace-line">Garmin: {garminBits.join(" · ")}</div>}
        {easing != null && <Forecast>Left alone: under {EASING_RATIO} {onDay(easing)}</Forecast>}
      </Head>
      <MultiSpark
        read={(v) => String(Math.round(v))}
        since="60 days ago"
        lines={[
          {
            values: t.fitnessSeries,
            ahead: t.fitnessAhead.slice(0, shownAhead(STORE_SHOWN_DAYS)),
            color: "var(--accent)",
            label: "chronic",
          },
          {
            values: t.fatigueSeries,
            ahead: t.fatigueAhead.slice(0, shownAhead(STORE_SHOWN_DAYS)),
            color: "var(--warn)",
            label: "acute",
          },
        ]}
      />
      <LoadFocusBars focus={t.focus} />
    </div>
  );
}

/**
 * Garmin's load-focus verdict in plain words: "AEROBIC_HIGH_SHORTAGE" →
 * "Short on high aerobic", "ANAEROBIC_FOCUS" → "Focused on anaerobic".
 */
function focusVerdict(phrase: string): string {
  const kind = phrase.startsWith("AEROBIC_HIGH")
    ? "high aerobic"
    : phrase.startsWith("AEROBIC_LOW")
      ? "low aerobic"
      : phrase.startsWith("ANAEROBIC")
        ? "anaerobic"
        : null;
  if (kind && phrase.endsWith("SHORTAGE")) return `Short on ${kind}`;
  if (kind && phrase.endsWith("FOCUS")) return `Focused on ${kind}`;
  return garminWord(phrase);
}

/**
 * The month's load by kind, one bar each. With Garmin's own split the target
 * range it set for each is shaded behind the bar; without, the bars show
 * each kind's share.
 */
function LoadFocusBars({ focus: f }: { focus: BodySnapshot["training"]["focus"] }) {
  const total = f.low + f.high + f.anaerobic;
  if (total <= 0) return null;
  const scale =
    Math.max(
      ...LOAD_FOCUS.map(({ key }) => Math.max(f[key], f.targets[key]?.max ?? 0)),
    ) * 1.1 || 1;
  const pct = (v: number) => `${Math.min(100, (v / scale) * 100)}%`;
  return (
    <div className="focus-block">
      <div className="focus-head">
        <span>Load focus · last 4 weeks{f.from === "garmin" ? " (Garmin)" : ""}</span>
        {f.feedback && <span className="focus-verdict">{focusVerdict(f.feedback)}</span>}
      </div>
      {LOAD_FOCUS.map(({ key, label }) => {
        const v = f[key];
        const target = f.targets[key];
        const under = target != null && v < target.min;
        const over = target != null && v > target.max;
        return (
          <div key={key} className="focus-row">
            <span className="focus-label">{label}</span>
            <span className="focus-track">
              {target && (
                <span
                  className="focus-target"
                  style={{ left: pct(target.min), width: `calc(${pct(target.max)} - ${pct(target.min)})` }}
                />
              )}
              <span
                className={`focus-fill focus-${key}${under || over ? " focus-off" : ""}`}
                style={{ width: pct(v) }}
              />
            </span>
            <span className="focus-value">
              {Math.round(v)}
              {target ? "" : <span className="faint"> · {Math.round((v / total) * 100)}%</span>}
            </span>
          </div>
        );
      })}
      <div className="faint small" style={{ marginTop: 4 }}>
        {f.targets.low || f.targets.high || f.targets.anaerobic
          ? "Shaded: the range Garmin aims you at for each."
          : "Sorted by what Garmin said each workout trained."}
        {f.unplaced > 0 &&
          ` ${Math.round(f.unplaced)} load from workouts without Garmin's detail isn't placed.`}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sleep
// ---------------------------------------------------------------------------

function hm(h: number): string {
  const total = Math.round(h * 60);
  return `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, "0")}`;
}

export function SleepCard({ snap, onNeed }: { snap: Snap; onNeed: (h: number) => void }) {
  const s = snap.sleep;
  const forecast = nothingMore(s.debtH, s.ahead, [[3, "3 h"]]);
  return (
    <div className="card level-card">
      <Head
        title="😴 Sleep debt"
        value={s.debtH.toFixed(1)}
        unit=" h"
        tone={s.band.tone}
        info={
          <>
            <p>
              Each night short of what you need adds to the debt; longer nights
              pay it back. Old debt fades (half of it in about{" "}
              {Math.round(SLEEP.halfLifeNights)} nights), so a bad night three weeks ago
              isn&apos;t still counting. Nights with no sleep synced are left out.
            </p>
            <p>How much sleep you need:</p>
            <SegPicker options={SLEEP.needs} value={s.needH} onChange={onNeed} format={(h) => `${h} h`} />
            <p>
              Most adults need 7–9 hours. If you wake without an alarm on holiday
              after a few days, that&apos;s about yours.
            </p>
          </>
        }
        spend={{
          halfLife: <>{Math.round(SLEEP.halfLifeNights)} nights</>,
          means: (
            <>
              Sleep you missed counts half as much after {Math.round(SLEEP.halfLifeNights)} nights. A night longer than your need
              pays it back.
            </>
          ),
        }}
      >
        <Status label={s.band.label} tone={s.band.tone} />
        <div className="pace-line">
          {s.nights14 === 0
            ? "No sleep synced in two weeks."
            : s.avg7H == null
              ? "No nights synced this week."
              : `${hm(s.avg7H)} a night this week, need ${s.needH} h`}
        </div>
        {forecast && <Forecast>{forecast}</Forecast>}
      </Head>
      <BandGauge
        value={s.debtH}
        scaleMax={15}
        bands={SLEEP_BANDS}
        ticks={[3, 6, 10]}
        lines={[6]}
        series={s.series}
        ahead={s.ahead.slice(0, shownAhead(SLEEP_SHOWN_NIGHTS))}
        band={s.band}
        since={`${SLEEP_SHOWN_NIGHTS} nights ago`}
        unit="nights"
        format={(n) => `${n} h`}
        read={(v) => `${v.toFixed(1)} h`}
      />
    </div>
  );
}
