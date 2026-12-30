/**
 * The Body tab's one explanation of how stores are spent. Many stores share a
 * shape, so each shape is told once, with the stores spent that way and their
 * rates; the cards only show the shape and the rate.
 */
import type { ReactNode } from "react";
import type { BodySnapshot } from "../lib/body";
import { ALCOHOL_CLEARANCE_G_PER_KG_H, CREATINE, VITAMIN_D } from "../lib/bodyModel";
import { BETA_ALANINE, FERRITIN, GLYCOGEN, OMEGA3, SLEEP, TRAINING } from "../lib/storeModels";
import { STEPS_DAILY, STRENGTH_WEEKLY_SESSIONS } from "../lib/movement";
import { SpendShapeIcon } from "./BodyCharts";
import type { SpendShape } from "./BodyCharts";

const int = (v: number) => Math.round(v).toLocaleString();

interface Group {
  shape: SpendShape;
  title: string;
  text: ReactNode;
  stores: [string, string][];
}

function groupsOf(snap: BodySnapshot): Group[] {
  const p = snap.profile;
  const halfLife = (days: number) => Math.round(days * Math.LN2);
  const calories: [string, string][] = snap.calories ? [["Calories", `${int(snap.calories.target)} kcal a day`]] : [];
  return [
    {
      shape: "steady",
      title: "Steady",
      text: "The same amount goes every hour, however much is in it, until it's empty. Only what you add fills it.",
      stores: [
        ...calories,
        ["Alcohol", `${int(p.weightKg * ALCOHOL_CLEARANCE_G_PER_KG_H)} g an hour`],
        ["Protein", `${int(snap.protein.goal)} g a day`],
        ["Cardio", `${int(snap.cardio.goal)} min a week`],
        ["Strength", `${STRENGTH_WEEKLY_SESSIONS} sessions a week`],
        ["Steps", `${int(STEPS_DAILY)} a day`],
        ["Ferritin", `${FERRITIN.lossMgPerDay} mg of iron a day`],
      ],
    },
    {
      shape: "halving",
      title: "Halving",
      text:
        "Half of what's there goes in each half-life, so a full store drops fast and a low one slowly; it never " +
        "quite reaches empty. The liver is close to this: it gives less as it empties.",
      stores: [
        ["Caffeine", `${p.caffeineHalfLifeH} h`],
        ["Liver glycogen", `~${GLYCOGEN.demandGPerH} g an hour, slowing`],
        ["Sleep debt", `${SLEEP.halfLifeNights} nights`],
        ["Training load", `acute ${halfLife(TRAINING.fatigueDays)} days, chronic ${halfLife(TRAINING.fitnessDays)}`],
        ["Creatine", `${CREATINE.halfLifeDays} days`],
        ["Beta-alanine", `${BETA_ALANINE.halfLifeDays} days`],
        ...snap.reserves.map((r): [string, string] => [r.def.label, `${r.def.halfLifeDays} days`]),
      ],
    },
    {
      shape: "toward",
      title: "Halving toward a floor",
      text:
        "Halves the same way, but toward the level the body keeps with none taken in, not toward empty. " +
        "For vitamin D that level is the sun's, so it moves with the season.",
      stores: [
        ["Vitamin D", `${VITAMIN_D.halfLifeDays} days, toward the season's level`],
        ["Omega-3 index", `${OMEGA3.halfLifeDays} days, toward ${Math.max(1, OMEGA3.baselinePct + snap.omega3.offset).toFixed(1)}%`],
      ],
    },
    {
      shape: "used",
      title: "Only by use",
      text: "Nothing drains it over time: a workout takes some out, and it stays put otherwise.",
      stores: [["Muscle glycogen", "workouts"]],
    },
  ];
}

// Spec: BODY-29
// Spec: BODY-30
export default function SpendGuide({
  snap,
  open,
  onToggle,
}: {
  snap: BodySnapshot;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="spend-guide">
      <button type="button" className="spend-guide-head" aria-expanded={open} onClick={onToggle}>
        <span>How the stores are spent</span>
        <span aria-hidden>{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="spend-guide-body">
          {groupsOf(snap).map((g) => (
            <section key={g.shape} id={`spend-${g.shape}`} className="spend-group">
              <h3>
                <SpendShapeIcon shape={g.shape} /> {g.title}
              </h3>
              <p>{g.text}</p>
              <dl>
                {g.stores.map(([name, rate]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{rate}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <section className="spend-group">
            <h3>
              <svg className="spend-shape" viewBox="0 0 24 14" aria-hidden>
                <path d="M2,7H22" className="spend-dashed" />
              </svg>{" "}
              Nothing more
            </h3>
            <p>
              The dashed line and the &ldquo;Nothing more&rdquo; line on a card are where the store goes if nothing
              more is taken in, by its own shape alone. No guess at what you&apos;ll eat, take or do. A line that
              starts &ldquo;At…&rdquo; is a second forecast, for the amount it names.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
