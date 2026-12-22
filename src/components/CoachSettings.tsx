/**
 * Coach stance: what it pushes for, and how it talks.
 *
 * Priorities are a ranked list rather than a set, because a coach with six
 * equal goals has none — the order is what the model uses to break ties.
 * Everything here is what the user declared. What the coach worked out for
 * itself — its memory and manuals — lives on the Coach tab, beside the chats.
 */
import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_STANCE,
  LENGTH_LABELS,
  TONE_LABELS,
  loadCoachStance,
  saveCoachStance,
} from "../lib/coach";
import type { CoachLength, CoachStance, CoachTone } from "../lib/coach";
import { useGo } from "../lib/navigation";

const TONES: readonly CoachTone[] = ["gentle", "straight", "tough"];
const LENGTHS: readonly CoachLength[] = ["brief", "normal", "thorough"];
const MAX_IMPERATIVES = 5;
const MAX_AVOID = 10;

/** An ordered list of short strings with add, remove and promote. */
function RankedList({
  items,
  max,
  placeholder,
  ordered,
  onChange,
}: {
  items: string[];
  max: number;
  placeholder: string;
  ordered: boolean;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");

  function add() {
    const t = draft.trim();
    if (!t || items.length >= max) return;
    setDraft("");
    onChange([...items, t]);
  }

  return (
    <>
      {items.length > 0 && (
        <div className="list" style={{ marginBottom: 8 }}>
          {items.map((item, i) => (
            <div key={`${item}-${i}`} className="list-row">
              <div className="row-main">
                <div className="row-title" style={{ whiteSpace: "normal" }}>
                  {ordered ? `${i + 1}. ${item}` : item}
                </div>
              </div>
              {ordered && i > 0 && (
                <button
                  className="btn btn-ghost btn-sm"
                  aria-label={`Move "${item}" up`}
                  onClick={() => {
                    const next = [...items];
                    const [moved] = next.splice(i, 1);
                    if (moved !== undefined) next.splice(i - 1, 0, moved);
                    onChange(next);
                  }}
                >
                  ↑
                </button>
              )}
              <button
                className="btn btn-ghost btn-sm"
                aria-label={`Remove "${item}"`}
                onClick={() => onChange(items.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
      {items.length < max && (
        <div className="input-row" style={{ alignItems: "center" }}>
          <input
            className="input"
            value={draft}
            placeholder={placeholder}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <button
            className="btn btn-sm"
            style={{ flex: "0 0 auto" }}
            disabled={!draft.trim()}
            onClick={add}
          >
            Add
          </button>
        </div>
      )}
    </>
  );
}

export default function CoachSettings() {
  const [stance, setStance] = useState<CoachStance>(DEFAULT_STANCE);
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<number | null>(null);
  const go = useGo();

  useEffect(() => {
    void loadCoachStance().then((s) => {
      setStance(s);
      setLoaded(true);
    });
    return () => {
      if (savedTimer.current != null) window.clearTimeout(savedTimer.current);
    };
  }, []);

  function flashSaved() {
    setSaved(true);
    if (savedTimer.current != null) window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setSaved(false), 1500);
  }

  /** Persist immediately — every control here is a discrete choice. */
  function commit(next: CoachStance) {
    setStance(next);
    void saveCoachStance(next).then(flashSaved);
  }

  if (!loaded) return null;

  return (
    <>
      <div className="section-title" style={{ display: "flex", justifyContent: "space-between" }}>
        <span>How it coaches</span>
        {saved && <span className="chip chip-accent">Saved</span>}
      </div>

      <div className="card">
        <h2 className="card-title">What you want from it</h2>
        <p className="muted small" style={{ margin: "0 0 10px" }}>
          In priority order: the top one wins when two pull against each other.
          A coach chasing five things at once isn&apos;t coaching.
        </p>
        <RankedList
          items={stance.imperatives}
          max={MAX_IMPERATIVES}
          ordered
          placeholder="e.g. Get to 150 g protein a day"
          onChange={(imperatives) => commit({ ...stance, imperatives })}
        />
      </div>

      <div className="card">
        <h2 className="card-title">How it talks</h2>
        <div className="field">
          <label className="label">Tone</label>
          <div className="seg">
            {TONES.map((t) => (
              <button
                key={t}
                className={`seg-item${stance.tone === t ? " seg-item-active" : ""}`}
                onClick={() => commit({ ...stance, tone: t })}
              >
                {TONE_LABELS[t]}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label className="label">Length</label>
          <div className="seg">
            {LENGTHS.map((l) => (
              <button
                key={l}
                className={`seg-item${stance.length === l ? " seg-item-active" : ""}`}
                onClick={() => commit({ ...stance, length: l })}
              >
                {LENGTH_LABELS[l]}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="coach-language">
            Language
          </label>
          <input
            id="coach-language"
            className="input"
            placeholder="Follows whatever you write"
            value={stance.language}
            onChange={(e) => setStance({ ...stance, language: e.target.value })}
            onBlur={() => commit({ ...stance, language: stance.language.trim() })}
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label className="label" htmlFor="coach-notes">
            Anything else, in your words
          </label>
          <textarea
            id="coach-notes"
            className="input"
            rows={3}
            placeholder="e.g. I train fasted in the mornings, don't suggest breakfast."
            value={stance.notes}
            onChange={(e) => setStance({ ...stance, notes: e.target.value })}
            onBlur={() => commit({ ...stance, notes: stance.notes.trim() })}
          />
        </div>
      </div>

      <div className="card">
        <h2 className="card-title">Never bring up</h2>
        <p className="muted small" style={{ margin: "0 0 10px" }}>
          Subjects it must not raise, however relevant the data looks. It still
          answers if you ask directly.
        </p>
        <RankedList
          items={stance.avoid}
          max={MAX_AVOID}
          ordered={false}
          placeholder="e.g. my weight"
          onChange={(avoid) => commit({ ...stance, avoid })}
        />
      </div>

      {/* Memory used to be listed here; it lives on the Coach tab now. */}
      <button
        className="list-row chat-suggestion"
        style={{ marginBottom: 10 }}
        onClick={() => go("/assistant/memory")}
      >
        <div className="row-main">
          <div className="row-title">🧠 What it remembers</div>
          <div className="row-sub">Memory and manuals are on the Coach tab</div>
        </div>
        <div className="row-end">›</div>
      </button>
    </>
  );
}
