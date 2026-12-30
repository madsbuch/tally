import { useEffect, useRef, useState } from "react";
import { AGE_YEARS, HEIGHT_CM, SEXES, ageOf, heightOf, loadPerson, savePerson } from "../lib/person";
import type { Person, Sex } from "../lib/person";
import SettingsFolder from "../components/SettingsFolder";

const SEX_LABEL: Record<Sex, string> = { male: "Male", female: "Female" };
type Field = keyof Person;

// Spec: SET-1
// Spec: SET-3
/** Settings → You: sex, height and age. */
export default function SettingsYouPage() {
  const [loading, setLoading] = useState(true);
  const [sex, setSex] = useState<Sex | null>(null);
  const [height, setHeight] = useState("");
  const [age, setAge] = useState("");
  const [saved, setSaved] = useState<Field | null>(null);
  const savedTimer = useRef<number | null>(null);
  /** What the database holds, to tell a change from a field merely left. */
  const kept = useRef<Person>({ sex: null, heightCm: null, ageYears: null });
  const booted = useRef(false);

  function show(p: Person) {
    kept.current = p;
    setSex(p.sex);
    setHeight(p.heightCm == null ? "" : String(p.heightCm));
    setAge(p.ageYears == null ? "" : String(p.ageYears));
  }

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void loadPerson()
      .then(show)
      .finally(() => setLoading(false));
    return () => {
      if (savedTimer.current != null) window.clearTimeout(savedTimer.current);
    };
  }, []);

  async function save(field: Field, patch: Partial<Person>) {
    show(await savePerson(patch));
    setSaved(field);
    if (savedTimer.current != null) window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setSaved(null), 1500);
  }

  function commitHeight() {
    const cm = height.trim() === "" ? null : heightOf(height);
    // Something that isn't a height: put back what was there.
    if (height.trim() !== "" && cm === null) return show(kept.current);
    if (cm === kept.current.heightCm) return show(kept.current);
    void save("heightCm", { heightCm: cm });
  }

  function commitAge() {
    const years = age.trim() === "" ? null : ageOf(age);
    if (age.trim() !== "" && years === null) return show(kept.current);
    if (years === kept.current.ageYears) return show(kept.current);
    void save("ageYears", { ageYears: years });
  }

  const savedChip = (field: Field) =>
    saved === field && (
      <span className="chip chip-accent" style={{ flex: "0 0 auto" }}>
        Saved
      </span>
    );

  if (loading) {
    return (
      <SettingsFolder title="You">
        <div className="empty">
          <div className="spinner" style={{ margin: "0 auto" }} />
        </div>
      </SettingsFolder>
    );
  }

  return (
    <SettingsFolder title="You">
      <div className="card">
        <div className="field">
          <div className="label" id="you-sex">
            Sex
          </div>
          <div className="input-row" style={{ alignItems: "center" }}>
            <div className="seg" role="group" aria-labelledby="you-sex">
              {SEXES.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`seg-item${sex === s ? " seg-item-active" : ""}`}
                  aria-pressed={sex === s}
                  // Tapping the one that's set unsets it.
                  onClick={() => void save("sex", { sex: sex === s ? null : s })}
                >
                  {SEX_LABEL[s]}
                </button>
              ))}
            </div>
            {savedChip("sex")}
          </div>
        </div>

        <div className="field">
          <label className="label" htmlFor="you-height">
            Height (cm)
          </label>
          <div className="input-row" style={{ alignItems: "center" }}>
            <input
              id="you-height"
              className="input"
              type="number"
              min={HEIGHT_CM.min}
              max={HEIGHT_CM.max}
              step={1}
              inputMode="numeric"
              value={height}
              onChange={(e) => setHeight(e.target.value)}
              onBlur={commitHeight}
            />
            {savedChip("heightCm")}
          </div>
        </div>

        <div className="field" style={{ marginBottom: 0 }}>
          <label className="label" htmlFor="you-age">
            Age
          </label>
          <div className="input-row" style={{ alignItems: "center" }}>
            <input
              id="you-age"
              className="input"
              type="number"
              min={AGE_YEARS.min}
              max={AGE_YEARS.max}
              step={1}
              inputMode="numeric"
              value={age}
              onChange={(e) => setAge(e.target.value)}
              onBlur={commitAge}
            />
            {savedChip("ageYears")}
          </div>
        </div>
      </div>
    </SettingsFolder>
  );
}
