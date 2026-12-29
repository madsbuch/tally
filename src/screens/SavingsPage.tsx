/**
 * The weight to lose as a savings account: what's saved so far next to what
 * the scale says, and the stores moving
 * fills. The day's bank is emptied into the jar here. The rules are in lib/savings.ts.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { MultiSpark, StoreBar, dayLabel } from "../components/BodyCharts";
import { CardioCard, Head } from "./BodyStores";
import { loadBodySnapshot } from "../lib/body";
import type { BodySnapshot, GoalStore } from "../lib/body";
import { todayStr } from "../lib/db";
import CoinJar, { COIN_KCAL, KiloCoins } from "../components/CoinJar";
import { DIARY_TABLES, onTablesChanged } from "../lib/live";
import {
  KCAL_PER_KG,
  MAX_DAY_SAVING,
  STEPS_DAILY,
  STORE_DAYS_SHOWN,
  STRENGTH_WEEKLY_SESSIONS,
  loadMovement,
  loadSavings,
  setDayClosed,
  setSavingsGoal,
  takeSeen,
} from "../lib/savings";
import type { FilledStore, MovementStores, Savings } from "../lib/savings";
import { GOAL_STORE_ROOM } from "../lib/storeModels";

const int = (v: number) => Math.round(v).toLocaleString(undefined, { maximumFractionDigits: 0 });
const round10 = (v: number) => Math.round(v / 10) * 10;
const kg = (v: number) => `${v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;

/** A store at its baseline or over lights up. */
const lit = (g: GoalStore) => (g.now >= g.goal ? "move move-lit" : "move");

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

function GoalForm({ savings, onDone }: { savings: Savings | null; onDone: () => void }) {
  const today = todayStr();
  const [amount, setAmount] = useState(savings ? String(savings.plan.kg) : "");
  const [start, setStart] = useState(savings?.plan.startDay ?? today);
  const value = Number(amount.replace(",", "."));
  const ok = Number.isFinite(value) && value > 0 && value <= 100 && start !== "" && start <= today;
  return (
    <div className="card level-card">
      <div className="card-title">🐷 Savings goal</div>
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
    </div>
  );
}

/** Coins seen flying from the bank, and how long until they reach the jar, ms. */
const FLYING = 9;
const FLIGHT_MS = 650;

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
  const [flight, setFlight] = useState<{ dx: number; dy: number } | null>(null);
  const pig = useRef<HTMLSpanElement>(null);
  const all = [...s.days, s.today];
  const at = Math.max(0, all.findIndex((d) => d.day === day));
  const d = all[at] ?? s.today;
  const inBank = d.closed ? 0 : round10(d.bank);

  const close = () => {
    const a = pig.current?.getBoundingClientRect();
    const b = jar.current?.getBoundingClientRect();
    if (a && b && inBank > 0) {
      setFlight({ dx: b.left + b.width / 2 - (a.left + a.width / 2), dy: b.top - a.top });
      onFly();
    }
    void setDayClosed(d.day, true);
  };
  const move = (by: number) => {
    setFlight(null);
    setDay(all[at + by]?.day ?? day);
  };
  return (
    <div className="bank">
      <div className="bank-day">
        <button type="button" className="btn btn-ghost btn-sm" aria-label="Day before" disabled={at === 0} onClick={() => move(-1)}>
          ‹
        </button>
        <span>{d.day === s.today.day ? "Today" : dayLabel(d.day)}</span>
        <button type="button" className="btn btn-ghost btn-sm" aria-label="Day after" disabled={at === all.length - 1} onClick={() => move(1)}>
          ›
        </button>
      </div>
      <div className="bank-main">
        <span ref={pig} className={`bank-pig${flight ? " bank-pig-out" : ""}`}>
          🐷
          {flight &&
            Array.from({ length: FLYING }, (_, i) => (
              <i key={i} className="bank-x" style={{ "--dx": `${flight.dx}px`, animationDelay: `${i * 35}ms` }}>
                <i style={{ "--dy": `${flight.dy - 30}px`, animationDelay: `${i * 35}ms` }} />
              </i>
            ))}
        </span>
        <div>
          <b style={{ color: inBank < 0 ? "var(--warn)" : undefined }}>
            {d.closed ? "Closed out" : inBank < 0 ? `${int(-inBank)} over` : `${int(inBank)} in the bank`}
          </b>
          <span>
            ate {int(d.eaten)} · burned {d.burned == null ? "unknown" : int(d.burned)}
          </span>
        </div>
        {!d.closed && (
          <button type="button" className="btn btn-primary btn-sm" onClick={close}>
            Close out
          </button>
        )}
      </div>
    </div>
  );
}

// Spec: SAV-1
// Spec: SAV-5
function SavingsCard({ s, from }: { s: Savings; from: number }) {
  const jar = useRef<HTMLDivElement>(null);
  const [flown, setFlown] = useState(false);
  const counted = useCountUp(from, s.saved);
  const toNext = KCAL_PER_KG - (Math.max(0, s.saved) % KCAL_PER_KG);
  const done = s.saved >= s.goalKcal;
  const saved = s.saved / KCAL_PER_KG;
  const scale = s.scaleKg[s.scaleKg.length - 1] ?? null;
  // The scale's line starts at its first week's average, and holds over days without a weight.
  let last = 0;
  const scaleLine = s.scaleKg.map((v) => (last = v ?? last));
  return (
    <div className="card level-card">
      <Head
        title="🐷 Savings"
        value={int(round10(counted))}
        unit={` of ${int(s.goalKcal)}`}
        info={
          <>
            <p>
              Losing {kg(s.plan.kg)} means burning about {int(s.goalKcal)} kcal more
              than you eat: roughly {int(KCAL_PER_KG)} for each kilo.
            </p>
            <p>
              The bank holds what your watch says you burned in a day, less what
              you ate, up to {int(MAX_DAY_SAVING)} kcal. Close out the day when
              everything is logged, and it goes into the jar. What you burn after
              that follows by itself.
            </p>
            <p>
              A day left open pays in nothing, because something may be missing. If
              you logged more than you burned, that&apos;s taken out either way. To
              open a day again, delete its &ldquo;Closed out&rdquo; line in the
              Diary.
            </p>
            <p>
              Each coin is {COIN_KCAL} kcal and a full jar is a kilo.
            </p>
            <p>
              The scale is the check: a week&apos;s average now against the week
              you started. If it stays behind the savings, some food isn&apos;t
              logged or the watch counts too much. Water alone can move it a kilo.
            </p>
          </>
        }
      />
      <div className="jar-row">
        <div ref={jar}>
          <CoinJar key={s.saved} from={from} to={s.saved} wait={flown ? FLIGHT_MS : 0} />
        </div>
        <div className="jar-side">
          <div>
            <b>{done ? "🎉" : int(round10(toNext))}</b>
            <span>{done ? "goal reached" : "to the next kilo"}</span>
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
      <Bank s={s} jar={jar} onFly={() => setFlown(true)} />
      <KiloCoins from={from} to={s.saved} kg={s.plan.kg} />
      <div className="savings-pair">
        <div>
          <b style={{ color: "var(--accent)" }}>{kg(saved)}</b>
          <span>saved</span>
        </div>
        <div>
          <b>{scale == null ? "–" : kg(scale)}</b>
          <span>lost on the scale</span>
        </div>
        <div>
          <b>{kg(s.plan.kg)}</b>
          <span>goal</span>
        </div>
      </div>
      {s.days.length > 1 && (
        <div className="savings-chart">
          <MultiSpark
            lines={[
              { values: s.savedKg, color: "var(--accent)", label: "Saved" },
              ...(scale == null ? [] : [{ values: scaleLine, color: "var(--muted)", label: "Scale", dashed: true }]),
            ]}
            since={dayLabel(s.plan.startDay)}
            read={kg}
          />
        </div>
      )}
    </div>
  );
}

// Spec: SAV-7
function MoveCard({ title, store, color, unit, text }: { title: string; store: FilledStore; color: string; unit: string; text: string }) {
  const say = (v: number) => (store.goal < 10 ? v.toLocaleString(undefined, { maximumFractionDigits: 1 }) : int(v));
  return (
    <div className={lit(store)}>
    <div className="card level-card">
      <Head
        title={title}
        value={say(store.now)}
        unit={` ${unit}`}
        info={
          <>
            <p>{text}</p>
            <p>
              It drains by a week&apos;s goal every week, and holds up to two. The
              line is the baseline: keep up and you stay around it.
            </p>
          </>
        }
      />
      <StoreBar
        fraction={store.now / (store.goal * GOAL_STORE_ROOM)}
        series={store.series}
        color={color}
        threshold={1 / GOAL_STORE_ROOM}
        thresholdLabel="baseline"
        scaleMax={store.goal * GOAL_STORE_ROOM}
        since={`${STORE_DAYS_SHOWN} days ago`}
        read={(v) => `${say(v)} ${unit}`}
      />
    </div>
    </div>
  );
}

export default function SavingsPage() {
  const [data, setData] = useState<{ snap: BodySnapshot; savings: Savings | null; from: number; move: MovementStores } | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const now = Date.now();
    try {
      const [{ snap }, savings, move] = await Promise.all([loadBodySnapshot(new Date(now)), loadSavings(now), loadMovement(now)]);
      const seen = savings ? await takeSeen(savings.saved) : 0;
      // Nothing new in the savings: leave the coins that are falling alone.
      setData((old) => ({ snap, savings, move, from: old?.savings?.saved === savings?.saved ? (old?.from ?? seen) : seen }));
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
            <GoalForm savings={s} onDone={() => setEditing(false)} />
          ) : (
            <>
              <SavingsCard s={s} from={data.from} />
            </>
          )}
          <div className="section-title">Moving</div>
          <div className={lit(data.snap.cardio)}>
            <CardioCard snap={data.snap} />
          </div>
          <MoveCard
            title="🏋️ Strength"
            store={data.move.strength}
            color="var(--series-3)"
            unit="sessions"
            text={`Strength sessions, ${STRENGTH_WEEKLY_SESSIONS} a week. Each one counts the same, however long it took.`}
          />
          <MoveCard
            title="👟 Steps"
            store={data.move.steps}
            color="var(--series-1)"
            unit="steps"
            text={`Every step your watch counts, ${int(STEPS_DAILY)} a day. Long walks fill it, recorded as a workout or not.`}
          />
          {s && !editing && (
            <button type="button" className="btn btn-ghost btn-block" onClick={() => setEditing(true)}>
              Change goal
            </button>
          )}
        </>
      )}
    </div>
  );
}
