/**
 * The weight to lose as a savings account: what's saved so far next to what
 * the scale says, the last week against the daily target, the days to close,
 * and the stores moving fills. The rules are in lib/savings.ts.
 */
import { useCallback, useEffect, useState } from "react";
import InfoButton from "../components/InfoButton";
import { MultiSpark, StoreBar, dayLabel } from "../components/BodyCharts";
import { CardioCard, Head } from "./BodyStores";
import { loadBodySnapshot } from "../lib/body";
import type { BodySnapshot } from "../lib/body";
import { todayStr } from "../lib/db";
import { DIARY_TABLES, onTablesChanged } from "../lib/live";
import { useUp, useUpLabel } from "../lib/navigation";
import {
  ACCOUNT_DAYS,
  KCAL_PER_KG,
  MAX_DAY_SAVING,
  STEPS_DAILY,
  STORE_DAYS_SHOWN,
  STRENGTH_WEEKLY_SESSIONS,
  loadMovement,
  loadSavings,
  setDayClosed,
  setSavingsGoal,
} from "../lib/savings";
import type { FilledStore, MovementStores, Savings, SavingsDay } from "../lib/savings";
import { GOAL_STORE_ROOM } from "../lib/storeModels";

const int = (v: number) => Math.round(v).toLocaleString(undefined, { maximumFractionDigits: 0 });
const round10 = (v: number) => Math.round(v / 10) * 10;
const kg = (v: number) => `${v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;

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

// Spec: SAV-1
// Spec: SAV-5
function SavingsCard({ s }: { s: Savings }) {
  const saved = s.saved / KCAL_PER_KG;
  const scale = s.scaleKg[s.scaleKg.length - 1] ?? null;
  // The scale's line starts at its first week's average, and holds over days without a weight.
  let last = 0;
  const scaleLine = s.scaleKg.map((v) => (last = v ?? last));
  return (
    <div className="card level-card">
      <Head
        title="🐷 Savings"
        value={int(round10(s.saved))}
        unit={` of ${int(s.goalKcal)}`}
        info={
          <>
            <p>
              Losing {kg(s.plan.kg)} means burning about {int(s.goalKcal)} kcal more
              than you eat: roughly {int(KCAL_PER_KG)} for each kilo.
            </p>
            <p>
              A closed day pays in what your watch says you burned, all day, less
              what you ate, up to {int(MAX_DAY_SAVING)} kcal. An open day pays in
              nothing, because something may be missing. If you logged more than
              you burned, that&apos;s taken out either way.
            </p>
            <p>
              The scale is the check: a week&apos;s average now against the week
              you started. If it stays behind the savings, some food isn&apos;t
              logged or the watch counts too much. Water alone can move it a kilo.
            </p>
          </>
        }
      />
      <div className="tank-wrap savings-tank" style={{ "--level": "var(--accent)" }}>
        <div className="tank">
          <div className="tank-fill" style={{ width: `${Math.min(1, Math.max(0, s.saved / s.goalKcal)) * 100}%` }} />
        </div>
      </div>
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

// Spec: SAV-6
function AccountCard({ s }: { s: Savings }) {
  if (s.account == null || s.days.length === 0) return null;
  const v = round10(s.account);
  const days = s.days.slice(-ACCOUNT_DAYS);
  const peak = Math.max(300, ...days.map((d) => Math.abs(d.account)));
  return (
    <div className="card level-card">
      <Head
        title="🍽️ This week"
        value={<span style={{ color: v === 0 ? "var(--text)" : v < 0 ? "var(--accent)" : "var(--warn)" }}>{int(Math.abs(v))}</span>}
        unit={v === 0 ? " kcal" : v < 0 ? " banked" : " over"}
        info={
          <>
            <p>
              Your last {ACCOUNT_DAYS} finished days against your daily target, with
              exercise taken off. Down is banked, up is over.
            </p>
            <p>
              A dash is a day that isn&apos;t closed: it banks nothing. A day over
              target counts, closed or not.
            </p>
          </>
        }
      />
      <div className="account-bars">
        {days.map((d) => {
          const r = round10(d.account);
          const color = r < 0 ? "var(--accent)" : "var(--warn)";
          const size = `${(Math.abs(d.account) / peak) * 50}%`;
          return (
            <div key={d.day}>
              <div className="account-plot">
                {r !== 0 && (
                  <i style={{ background: color, height: size, ...(r < 0 ? { top: "50%" } : { bottom: "50%" }) }} />
                )}
              </div>
              <span>{dayLabel(d.day).split(" ")[0]}</span>
              <b style={r === 0 ? undefined : { color }}>
                {r === 0 ? (d.closed ? "0" : "–") : `${r < 0 ? "−" : "+"}${int(Math.abs(r))}`}
              </b>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DayRow({ d, onToggle }: { d: SavingsDay; onToggle: () => void }) {
  const r = round10(d.saved);
  return (
    <div className="close-row">
      <div>
        <div>{dayLabel(d.day)}</div>
        <div className="muted small">
          ate {int(d.eaten)} · burned {d.burned == null ? "unknown" : int(d.burned)}
        </div>
      </div>
      {(d.closed || r < 0) && (
        <b style={{ color: r < 0 ? "var(--warn)" : "var(--accent)" }}>{r < 0 ? `−${int(-r)}` : `+${int(r)}`}</b>
      )}
      <button type="button" className={`btn btn-sm${d.closed ? " btn-ghost" : ""}`} aria-pressed={d.closed} onClick={onToggle}>
        {d.closed ? "✓ Closed" : "Close day"}
      </button>
    </div>
  );
}

// Spec: SAV-3
function DaysCard({ s, onToggle }: { s: Savings; onToggle: (day: string, closed: boolean) => void }) {
  const [all, setAll] = useState(false);
  const newest = [...s.days].reverse();
  const shown = all ? newest : newest.slice(0, ACCOUNT_DAYS);
  return (
    <div className="card level-card">
      <div className="card-title" style={{ display: "flex", alignItems: "center", gap: 2 }}>
        📒 Days
        <InfoButton title="Days">
          <p>
            Close a day when everything you ate is logged. Only closed days pay
            into your savings. Forgot something? Leave it open: it costs you
            nothing but that day.
          </p>
          <p>
            Tap a closed day to open it again. Today pays in at midnight, when
            the watch has the whole day.
          </p>
        </InfoButton>
      </div>
      <div className="close-row">
        <div>
          <div>Today</div>
          <div className="muted small">
            ate {int(s.today.eaten)}
            {s.today.closed && " · pays in at midnight"}
          </div>
        </div>
        <button
          type="button"
          className={`btn btn-sm${s.today.closed ? " btn-ghost" : ""}`}
          aria-pressed={s.today.closed}
          onClick={() => onToggle(s.today.day, !s.today.closed)}
        >
          {s.today.closed ? "✓ Closed" : "Close day"}
        </button>
      </div>
      {shown.map((d) => (
        <DayRow key={d.day} d={d} onToggle={() => onToggle(d.day, !d.closed)} />
      ))}
      {newest.length > shown.length && (
        <button type="button" className="btn btn-ghost store-link" onClick={() => setAll(true)}>
          Earlier days
        </button>
      )}
    </div>
  );
}

// Spec: SAV-7
function MoveCard({ title, store, color, unit, text }: { title: string; store: FilledStore; color: string; unit: string; text: string }) {
  const say = (v: number) => (store.goal < 10 ? v.toLocaleString(undefined, { maximumFractionDigits: 1 }) : int(v));
  return (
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
  );
}

export default function SavingsPage() {
  const [data, setData] = useState<{ snap: BodySnapshot; savings: Savings | null; move: MovementStores } | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const up = useUp("/body");
  const upLabel = useUpLabel("Body", "/body");

  const load = useCallback(async () => {
    const now = Date.now();
    try {
      const { snap, profile } = await loadBodySnapshot(new Date(now));
      const [savings, move] = await Promise.all([loadSavings(profile, now), loadMovement(now)]);
      setData({ snap, savings, move });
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
      <button type="button" className="btn btn-ghost btn-sm" style={{ marginBottom: 10 }} onClick={up}>
        ‹ {upLabel}
      </button>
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
              <SavingsCard s={s} />
              <AccountCard s={s} />
              <DaysCard s={s} onToggle={(day, closed) => void setDayClosed(day, closed)} />
            </>
          )}
          <div className="section-title">Moving</div>
          <CardioCard snap={data.snap} />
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
