/**
 * The weight to lose as a savings account. Top to bottom: the goal and the
 * kilo being filled (the jar), then the two ways to pay in: closing out a day
 * (the bank) and claiming workouts. The rules are in lib/savings.ts.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { MultiSpark, dayLabel } from "../components/BodyCharts";
import { workoutGlyph } from "../components/EntryBits";
import { Head } from "./BodyStores";
import { todayStr } from "../lib/db";
import CoinJar from "../components/CoinJar";
import { DIARY_TABLES, onTablesChanged } from "../lib/live";
import {
  COIN_KCAL,
  KCAL_PER_KG,
  SCALE_SLACK_KG,
  claimWeighIn,
  loadSavings,
  claimWorkout,
  setDayClosed,
  setSavingsGoal,
  takeSeen,
} from "../lib/savings";
import type { Savings } from "../lib/savings";

const int = (v: number) => Math.round(v).toLocaleString(undefined, { maximumFractionDigits: 0 });
const round10 = (v: number) => Math.round(v / 10) * 10;
const kg = (v: number) => `${v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;

/** Counts from one value to the next as the coins fall. */
function useCountUp(from: number, to: number): number {
  const [v, setV] = useState(from);
  useEffect(() => {
    const start = performance.now();
    let id = 0;
    const step = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / 1500));
      setV(from + (to - from) * (1 - (1 - p) ** 3));
      if (p < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [from, to]);
  return v;
}

function GoalForm({
  savings,
  onDone,
  onCancel,
}: {
  savings: Savings | null;
  onDone: () => void;
  onCancel?: (() => void) | undefined;
}) {
  const today = todayStr();
  const [amount, setAmount] = useState(savings ? String(savings.plan.kg) : "");
  const [start, setStart] = useState(savings?.plan.startDay ?? today);
  const value = Number(amount.replace(",", "."));
  const ok = Number.isFinite(value) && value > 0 && value <= 100 && start !== "" && start <= today;
  return (
    <div className="card level-card">
      <div className="card-title">🎯 Savings goal</div>
      <p className="muted savings-intro">
        How many kilos do you want to lose? Each one is about {int(KCAL_PER_KG)} kcal to save up: days you
        close out and workouts you claim pay into it.
      </p>
      <div className="input-row" style={{ marginTop: 12 }}>
        <label>
          <span className="label">Kilos to lose</span>
          <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          <span className="label">Since</span>
          <input className="input" type="date" max={today} value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
      </div>
      <button
        type="button"
        className="btn btn-primary btn-block"
        style={{ marginTop: 12 }}
        disabled={!ok}
        onClick={() => void setSavingsGoal(value, start).then(onDone)}
      >
        {ok ? `Save up ${int(value * KCAL_PER_KG)} kcal` : "Save up"}
      </button>
      {onCancel && (
        <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  );
}

/** Coins seen flying into the jar, and how long until they reach it, ms. */
const FLYING = 9;
const FLIGHT_MS = 650;

/** Coins from wherever `origin` is to the jar's mouth. */
function useFlight(jar: RefObject<HTMLDivElement | null>, onFly: () => void) {
  const origin = useRef<HTMLSpanElement>(null);
  const [flight, setFlight] = useState<{ dx: number; dy: number } | null>(null);
  const fly = () => {
    const a = origin.current?.getBoundingClientRect();
    const b = jar.current?.getBoundingClientRect();
    if (!a || !b) return;
    setFlight({ dx: b.left + b.width / 2 - (a.left + a.width / 2), dy: b.top - a.top });
    onFly();
  };
  const coins =
    flight &&
    Array.from({ length: FLYING }, (_, i) => (
      <i key={i} className="bank-x" style={{ "--dx": `${flight.dx}px`, animationDelay: `${i * 35}ms` }}>
        <i style={{ "--dy": `${flight.dy - 30}px`, animationDelay: `${i * 35}ms` }} />
      </i>
    ));
  return { origin, fly, coins, land: () => setFlight(null) };
}

// Spec: SAV-12
// Spec: SAV-14
/** What there is to claim, one at a time: workouts, newest first, then a weigh-in ahead of the jar. */
function Claims({ s, jar, onFly }: { s: Savings; jar: RefObject<HTMLDivElement | null>; onFly: () => void }) {
  const { origin, fly, coins } = useFlight(jar, onFly);
  const [flights, setFlights] = useState(0);
  const next = s.claims[0];
  const more = s.claims.length - 1;
  const claim = next
    ? {
        glyph: workoutGlyph(next.workout),
        title: next.workout.title,
        text: `${next.day === s.today.day ? "Today" : dayLabel(next.day)}${more > 0 ? ` · ${more} more` : ""}`,
        kcal: next.workout.calories_burned,
        take: () => claimWorkout(next.workout.id),
      }
    : s.weighIn > 0
      ? {
          glyph: "⚖️",
          title: "Weigh-in",
          text: "The difference, as calories",
          kcal: s.weighIn,
          take: () => claimWeighIn(s.today.day, s.weighIn),
        }
      : null;
  // Stays while the last one's coins are in the air.
  if (!claim && flights === 0) return null;
  return (
    <div className="card">
      <div className="savings-step">
        <b>{next ? "Claim your workouts" : "Claim your weigh-in"}</b>
        <span>
          {next
            ? "Exercise isn't in the day's bank: each workout pays in what it burned."
            : "The scale says you've lost more than the jar holds."}
        </span>
      </div>
      <div className="bank-main">
        <span ref={origin} className="bank-glyph">
          {claim?.glyph ?? "💪"}
          <span key={flights}>{coins}</span>
        </span>
        <div>
          <b>{claim?.title ?? "All claimed"}</b>
          <span>{claim?.text ?? "It's all in the jar"}</span>
        </div>
        {claim && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setFlights((n) => n + 1);
              fly();
              void claim.take();
            }}
          >
            +{int(round10(claim.kcal))} kcal
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The day to close out: today, but in the morning the day before, when that
 * was left open. The arrows reach the others.
 */
function dayToClose(s: Savings): string {
  const yesterday = s.days[s.days.length - 1];
  return yesterday && !yesterday.closed && new Date().getHours() < 12 ? yesterday.day : s.today.day;
}

// Spec: SAV-3
// Spec: SAV-11
function Bank({ s, jar, onFly }: { s: Savings; jar: RefObject<HTMLDivElement | null>; onFly: () => void }) {
  const [day, setDay] = useState(() => dayToClose(s));
  const { origin, fly, coins, land } = useFlight(jar, onFly);
  const all = [...s.days, s.today];
  const at = Math.max(0, all.findIndex((d) => d.day === day));
  const d = all[at] ?? s.today;
  const inBank = d.closed ? 0 : round10(d.bank);

  const close = () => {
    if (inBank > 0) fly();
    void setDayClosed(d.day, true);
  };
  const move = (by: number) => {
    land();
    setDay(all[at + by]?.day ?? day);
  };
  const dayName = d.day === s.today.day ? "today" : dayLabel(d.day);
  return (
    <div className="card">
      <div className="savings-step">
        <b>Close out the day</b>
        <span>Once everything you ate is logged, the day pays into the jar.</span>
      </div>
      <div className="bank-day">
        <button type="button" className="btn btn-ghost btn-sm" aria-label="Day before" disabled={at === 0} onClick={() => move(-1)}>
          ‹
        </button>
        <span>{d.day === s.today.day ? "Today" : dayName}</span>
        <button type="button" className="btn btn-ghost btn-sm" aria-label="Day after" disabled={at === all.length - 1} onClick={() => move(1)}>
          ›
        </button>
      </div>
      {d.rate == null ? (
        <p className="muted bank-none">
          To know what you burn at rest, Tally needs Garmin or a weight.
        </p>
      ) : (
        <div className="bank-sum">
          <div>
            <b>{int(d.rate)}</b>
            <span>burned at rest</span>
          </div>
          <i>−</i>
          <div>
            <b>{int(d.eaten)}</b>
            <span>eaten</span>
          </div>
          <i>=</i>
          <div className={d.bank < 0 ? "bank-over" : undefined}>
            <b>
              <span ref={origin} className="bank-coin">
                {coins}
              </span>
              {int(round10(Math.abs(d.bank)))}
            </b>
            {/* Spec: SAV-4 */}
            <span>
              {d.bank >= 0 ? (d.closed ? "paid in" : "in the bank") : d.closed || d.day === s.today.day ? "over" : "over, taken out"}
            </span>
          </div>
        </div>
      )}
      {d.closed ? (
        <div className="bank-done">✓ Closed out {dayName}</div>
      ) : (
        d.rate != null && (
          <button type="button" className="btn btn-primary btn-block" onClick={close}>
            {inBank > 0 ? `Close out ${dayName} · +${int(inBank)} kcal` : `Close out ${dayName}`}
          </button>
        )
      )}
    </div>
  );
}

const number = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 1 });

// Spec: SAV-1
// Spec: SAV-9
/** The goal, and the kilo filling up now as a jar of coins. */
function JarCard({
  s,
  from,
  jar,
  wait,
  onChange,
}: {
  s: Savings;
  from: number;
  jar: RefObject<HTMLDivElement | null>;
  wait: number;
  onChange: () => void;
}) {
  const counted = useCountUp(from, s.saved);
  const done = s.saved >= s.goalKcal;
  const kilos = Math.ceil(s.plan.kg);
  const kilo = Math.min(kilos, Math.floor(Math.max(0, s.saved) / KCAL_PER_KG) + 1);
  const toNext = KCAL_PER_KG - (Math.max(0, s.saved) % KCAL_PER_KG);
  const share = Math.min(1, Math.max(0, s.saved / s.goalKcal));
  return (
    <div className="card level-card">
      <Head
        title="🪙 Savings"
        value={int(round10(counted))}
        unit={` of ${int(s.goalKcal)} kcal`}
        info={
          <>
            <p>
              Losing {kg(s.plan.kg)} means burning about {int(s.goalKcal)} kcal more
              than you eat: roughly {int(KCAL_PER_KG)} for each kilo. The jar is the
              kilo you&apos;re on; each coin is {COIN_KCAL} kcal.
            </p>
            <p>
              Two things pay in. Closing out a day pays what your body burns at rest
              less what you ate; close it once everything is logged. Food you log
              after that is taken back out. Each workout pays what it burned, when
              you claim it.
            </p>
            <p>
              A day left open pays in nothing, because food may be missing. If you
              ate more than you burn at rest, the pig digs that up either way. To
              open a day again, delete its &ldquo;Closed out&rdquo; line in the Diary.
            </p>
            <p>
              Your weight comes from Garmin or Health Connect, as a week&apos;s
              average. When you&apos;ve lost more than the jar says, you can claim the
              difference. When you gain, or the scale lags behind, the pig digs until
              the jar is within {kg(SCALE_SLACK_KG)} of what you&apos;ve lost. Once the
              scale catches up, the coins come back.
            </p>
          </>
        }
      />
      <div className="savings-goal">
        <div className="savings-bar">
          <i style={{ width: `${share * 100}%` }} />
        </div>
        <span>
          Losing {number(s.plan.kg)} kg since {dayLabel(s.plan.startDay)} ·{" "}
          <button type="button" className="link-btn" onClick={onChange}>
            Change
          </button>
        </span>
      </div>
      <div className="jar-row">
        <div ref={jar}>
          <CoinJar key={s.saved} from={from} to={s.saved} wait={wait} />
        </div>
        <div className="jar-side">
          <div>
            {done ? (
              <>
                <b>🎉</b>
                <span>Goal reached</span>
              </>
            ) : (
              <>
                <span>
                  Kilo {kilo} of {number(s.plan.kg)}
                </span>
                <b>{int(round10(toNext))}</b>
                <span>kcal to fill the jar</span>
              </>
            )}
          </div>
          {/* Spec: SAV-10 */}
          <div className={s.streak > 0 ? "flame-on" : "flame-off"}>
            <b>
              <i className="flame">🔥</i> {s.streak}
            </b>
            <span>{s.streak === 1 ? "day closed" : "days closed in a row"}</span>
          </div>
        </div>
      </div>
      {/* Spec: SAV-15 */}
      {s.dug >= COIN_KCAL && (
        <div className="bank bank-main">
          <span className="bank-glyph">🐖</span>
          <div>
            <b>{int(round10(s.dug))} kcal dug up</b>
            <span>The scale hasn&apos;t caught up with the jar. They come back when it does.</span>
          </div>
        </div>
      )}
      {s.days.length > 1 && (
        <div className="savings-chart">
          <div className="savings-step">
            <span>Saved so far: {kg(s.savedKg[s.savedKg.length - 1] ?? 0)}</span>
          </div>
          <MultiSpark
            lines={[{ values: s.savedKg, color: "var(--accent)", label: "Saved" }]}
            since={dayLabel(s.plan.startDay)}
            read={kg}
          />
        </div>
      )}
    </div>
  );
}

function SavingsCards({ s, from, onChange }: { s: Savings; from: number; onChange: () => void }) {
  const jar = useRef<HTMLDivElement>(null);
  const [flown, setFlown] = useState(false);
  const onFly = () => setFlown(true);
  return (
    <>
      <JarCard s={s} from={from} jar={jar} wait={flown ? FLIGHT_MS : 0} onChange={onChange} />
      <Bank s={s} jar={jar} onFly={onFly} />
      <Claims s={s} jar={jar} onFly={onFly} />
    </>
  );
}

export default function SavingsPage() {
  const [data, setData] = useState<{ savings: Savings | null; from: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      const savings = await loadSavings(Date.now());
      const seen = savings ? await takeSeen(savings.saved) : 0;
      // Nothing new in the savings: leave the coins that are falling alone.
      setData((old) => ({ savings, from: old?.savings?.saved === savings?.saved ? (old?.from ?? seen) : seen }));
      setFailed(false);
    } catch (e) {
      console.warn("Savings failed to load", e);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    return onTablesChanged([...DIARY_TABLES, "settings"], () => void load());
  }, [load]);

  const s = data?.savings ?? null;
  return (
    <div className="page">
      <header className="page-header">
        <h1 className="page-title">Savings</h1>
      </header>
      {failed ? (
        <div className="empty">Couldn&apos;t load your savings.</div>
      ) : !data ? (
        <div className="empty" style={{ display: "flex", justifyContent: "center" }}>
          <span className="spinner" />
        </div>
      ) : (
        <>
          {!s || editing ? (
            <GoalForm savings={s} onDone={() => setEditing(false)} onCancel={s ? () => setEditing(false) : undefined} />
          ) : (
            <SavingsCards s={s} from={data.from} onChange={() => setEditing(true)} />
          )}
        </>
      )}
    </div>
  );
}
