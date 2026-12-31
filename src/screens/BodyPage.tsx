/**
 * The Body tab: what's in you right now, then fasting.
 *
 * Caffeine and alcohol get a curve — where the day's doses have taken you and
 * where they'll take you if nothing else goes in — because the question
 * people bring is about the future: when can I sleep, when is it out of me.
 * Calories get one too, over the last tracked days (lib/calorieWeek.ts).
 * Creatine and vitamin D move over weeks, so they get a store instead: how
 * full, and which way it's heading. Vitamin D, omega-3 and ferritin are shown
 * as estimated blood levels against the usual cut-offs, because "enough?" is
 * the question. The protein and cardio goals are stores too: spent at the
 * goal's rate, filled by what's logged. Then glycogen, training load and sleep debt (BodyStores.tsx),
 * and fasting.
 *
 * Low stores have a button to ask the coach, and the nights card holds coffee
 * and drinks against the sleep that followed.
 *
 * All of it is read from the diary (lib/body.ts); nothing here is logged.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { setSetting } from "../lib/db";
import { SETTING_KEYS } from "../lib/types";
import {
  intakeStartDay,
  loadIntake,
  loadProfile,
  snapshotOf,
} from "../lib/body";
import type { BodyProfile, BodySnapshot, Intake } from "../lib/body";
import {
  CAFFEINE_HALF_LIVES,
  CAFFEINE_SLEEP_MG,
  CREATINE,
  CREATINE_WORKING,
  GRAMS_PER_DRINK,
  VITAMIN_D,
  VITAMIN_D_BANDS,
  VITAMIN_D_ENOUGH,
  VITAMIN_D_TARGET,
  vitaminDRise,
} from "../lib/bodyModel";
import { shiftDay } from "../lib/daystamp";
import { todayStr } from "../lib/db";
import {
  BandGauge,
  Forecast,
  atTime,
  LevelCurve,
  SegPicker,
  StoreBar,
  dayLabel,
  useGlide,
} from "../components/BodyCharts";
import {
  BetaAlanineCard,
  CardioCard,
  StrengthCard,
  FerritinCard,
  GlycogenCard,
  Head,
  LabLink,
  nextLine,
  nothingMore,
  shortDay,
  Omega3Card,
  ProteinCard,
  ReservesCard,
  SleepCard,
  Status,
  TrainingCard,
} from "./BodyStores";
import FastingSection from "./FastingSection";
import NightsCard from "../components/NightsCard";
import CalorieWeekCard from "../components/CalorieWeekCard";
import AskCoach from "../components/AskCoach";
import { nightPatterns } from "../lib/bodyNights";
import { loadStrength } from "../lib/movement";
import type { FilledStore } from "../lib/movement";
import { DIARY_TABLES, onTablesChanged } from "../lib/live";
import { shownAhead } from "../lib/forecast";
import { STORE_SHOWN_DAYS } from "../lib/body";

const WORKING_PCT = Math.round(CREATINE_WORKING * 100);

/** What the vitamin D number means and what to do about it, for the card's help. */
function vitaminDAdvice(v: BodySnapshot["vitaminD"]): string {
  let advice: string;
  if (v.level < VITAMIN_D_ENOUGH || v.projected < VITAMIN_D_ENOUGH) {
    advice = `Not enough stored. About ${Math.ceil(v.ugForEnough)} µg a day keeps you over ${VITAMIN_D_ENOUGH} through winter.`;
  } else if (v.avg30 + 0.5 < v.ugForEnough) {
    advice = `Enough for now, but winter will drain it. About ${Math.ceil(v.ugForEnough)} µg a day keeps you over ${VITAMIN_D_ENOUGH}.`;
  } else if (v.level < VITAMIN_D_TARGET) {
    advice = `Enough stored. ${Math.ceil(v.ugForTarget)} µg a day would keep you over ${VITAMIN_D_TARGET}, the higher target, all winter.`;
  } else if (v.level < 150) {
    advice = "Well stocked.";
  } else {
    advice = "Higher than it needs to be. There's no gain past 150.";
  }
  return advice;
}

// Spec: BODY-30
/** Where vitamin D goes with none taken: under the next line it's over. */
function vitaminDForecast(v: BodySnapshot["vitaminD"]): string | null {
  return nothingMore(
    v.level,
    v.ahead,
    nextLine(v.level, [
      [VITAMIN_D_TARGET, String(VITAMIN_D_TARGET)],
      [VITAMIN_D_ENOUGH, String(VITAMIN_D_ENOUGH)],
      [30, "30"],
    ]),
  );
}

export default function BodyPage() {
  const [intake, setIntake] = useState<Intake | null>(null);
  const [profile, setProfile] = useState<BodyProfile | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [strength, setStrength] = useState<FilledStore | null>(null);

  const load = useCallback(async () => {
    const today = todayStr();
    const p = await loadProfile();
    const i = await loadIntake(intakeStartDay(p, today), shiftDay(today, 1));
    setIntake(i);
    setProfile(p);
    setNow(Date.now());
    setStrength(await loadStrength(Date.now()));
  }, []);

  useEffect(() => {
    void load();
    return onTablesChanged([...DIARY_TABLES, "settings"], () => void load());
  }, [load]);

  // The levels move by the minute; re-read them from what's already loaded.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const snap = useMemo(
    () => (intake && profile ? snapshotOf(intake, profile, now) : null),
    [intake, profile, now],
  );

  const patterns = useMemo(
    () => (intake && profile ? nightPatterns(intake, profile, Date.now()) : null),
    [intake, profile],
  );

  const caffeineMg = useGlide(snap?.caffeine.now ?? 0);
  const alcoholG = useGlide(snap?.alcohol.now ?? 0);
  // Spec: BODY-30
  const creatineForecast =
    snap && nothingMore(snap.creatine.fraction, snap.creatine.ahead, [[CREATINE_WORKING, `${WORKING_PCT}%`]]);
  const vitaminDAhead = snap && vitaminDForecast(snap.vitaminD);
  const alcoholPerH = snap && Math.round(snap.alcohol.perHour);
  const alcoholIn = snap != null && snap.alcohol.now >= snap.alcohol.clearedG;
  const sunOnly = VITAMIN_D.baseline[snap?.profile.sex ?? "anyone"];

  async function changeSleepNeed(h: number) {
    await setSetting(SETTING_KEYS.sleepNeed, String(h));
    setProfile((p) => (p ? { ...p, sleepNeedH: h } : p));
  }

  async function changeHalfLife(h: number) {
    await setSetting(SETTING_KEYS.caffeineHalfLife, String(h));
    setProfile((p) => (p ? { ...p, caffeineHalfLifeH: h } : p));
  }

  return (
    <div className="page">
      <header className="page-header">
        <h1 className="page-title">Body</h1>
        <span className="page-sub">What&apos;s in you right now</span>
      </header>

      {!snap ? (
        <div className="empty" style={{ display: "flex", justifyContent: "center" }}>
          <span className="spinner" />
        </div>
      ) : (
        <>
          <div className="card level-card">
            <Head
              title="☕ Caffeine"
              value={Math.round(caffeineMg)}
              unit=" mg"
              spend={{
                halfLife: <>{snap.profile.caffeineHalfLifeH} h</>,
                means: <>The caffeine in your body halves every {snap.profile.caffeineHalfLifeH} hours.</>,
              }}
              info={
                <>
                  <p>
                    Worked out from the caffeine in what you&apos;ve logged: each
                    dose is absorbed over the best part of an hour, then halves
                    every {snap.profile.caffeineHalfLifeH} hours.
                  </p>
                  <p>
                    Most adults clear it in 3 to 7 hours: faster for smokers, about
                    twice as slow on the pill or when pregnant. If late coffee keeps
                    you up, yours is probably on the long side. Your half-life:
                  </p>
                  <SegPicker
                    options={CAFFEINE_HALF_LIVES}
                    value={snap.profile.caffeineHalfLifeH}
                    onChange={(h) => void changeHalfLife(h)}
                    format={(h) => `${h} h`}
                  />
                  <p>
                    No study gives a threshold for sleep. Worked back from the
                    trials, it was measurably worse with roughly 30 to 75 mg still
                    in the body, and the line at {CAFFEINE_SLEEP_MG} mg sits in the
                    middle. &ldquo;Your nights&rdquo;, under Sleep, shows whether it
                    does for you.
                  </p>
                </>
              }
            >
              {snap.caffeine.belowSleepAt == null ? (
                <Forecast>Left alone: over {CAFFEINE_SLEEP_MG} mg for two days</Forecast>
              ) : (
                snap.caffeine.belowSleepAt > now && (
                  <Forecast>
                    Left alone: under {CAFFEINE_SLEEP_MG} mg {atTime(snap.caffeine.belowSleepAt, now)}
                  </Forecast>
                )
              )}
            </Head>
            <LevelCurve
              level={snap.caffeine}
              now={now}
              color="var(--caffeine)"
              threshold={CAFFEINE_SLEEP_MG}
              thresholdLabel={`sleep · ${CAFFEINE_SLEEP_MG} mg`}
              glyph="☕"
              minScale={60}
              read={(v) => `${Math.round(v)} mg`}
            />
          </div>

          <CalorieWeekCard snap={snap} />

          <div className="card level-card">
            <Head
              title="🍷 Alcohol"
              value={(alcoholG / GRAMS_PER_DRINK).toFixed(1)}
              unit=" drinks"
              under={
                alcoholIn && (
                  <>
                    {Math.round(snap.alcohol.now)} g · ~{snap.alcohol.promille.toFixed(2)} ‰
                  </>
                )
              }
              spend={{
                tail: true,
                pace: <>{alcoholPerH} g/h</>,
                means: (
                  <>
                    While there&apos;s plenty in you, alcohol clears at about {alcoholPerH} g an hour at your weight,
                    however much there is. The last few grams go slower.
                  </>
                ),
              }}
              info={
                <>
                  <p>
                    Worked out from the alcohol in what you&apos;ve logged. Unlike
                    caffeine it clears at a steady pace while there&apos;s plenty,
                    about {alcoholPerH} g an hour at {Math.round(snap.profile.weightKg)} kg
                    {snap.profile.weightKnown ? "" : " (assumed, no weight synced)"},
                    which is why the fifth drink takes as long to clear as the
                    first. Under about a third of a drink it goes by halves, every
                    20 minutes or so.
                  </p>
                  <p>
                    One drink (genstand) is {GRAMS_PER_DRINK} g. The ‰ spreads what&apos;s
                    in you over your body water, worked out from{" "}
                    {snap.profile.sex && snap.profile.heightCm != null
                      ? "your sex, height, age and weight"
                      : snap.profile.sex
                        ? "your sex and weight (your height and age in Settings make it closer)"
                        : "your weight (your sex, height and age in Settings make it closer)"}
                    . The pace is the one measured with food: on an empty stomach
                    it is about a quarter slower, and people differ by a fifth or
                    more. Never use it to decide whether you can drive.
                  </p>
                </>
              }
            >
              {alcoholIn && (
                <Forecast>
                  Left alone: cleared{" "}
                  {snap.alcohol.goneAt == null ? "in over two days" : atTime(snap.alcohol.goneAt, now)}
                </Forecast>
              )}
            </Head>
            {(snap.alcohol.doses.length > 0 || alcoholIn) && (
              <LevelCurve
                level={snap.alcohol}
                now={now}
                color="var(--alcohol)"
                glyph="🍷"
                minScale={GRAMS_PER_DRINK}
                read={(v) => `${v.toFixed(1)} g`}
              />
            )}
          </div>
        </>
      )}

      {snap && (
        <>
          <div className="section-title">Stores</div>
          <ProteinCard snap={snap} />
          <CardioCard snap={snap} />
          {strength && <StrengthCard store={strength} />}

          <div className="card level-card">
            <Head
              title="💪 Creatine"
              value={Math.round(snap.creatine.fraction * 100)}
              unit="% full"
              spend={{
                halfLife: <>{CREATINE.halfLifeDays} d</>,
                means: <>With no more taken, the store halves every {CREATINE.halfLifeDays} days.</>,
              }}
              info={
                <>
                  <p>
                    Creatine works by filling up the store in your muscles, which
                    takes weeks, so this shows how full that store is, not what
                    you took today. Only creatine taken as a supplement counts; meat
                    keeps the baseline you start from.
                  </p>
                  <p>
                    By the biopsy studies: 3 g a day fills it in about four weeks,
                    5 g in about two, a 20 g loading week in six days, and 2 g a
                    day then keeps it full. Stop, and half of what you built up is
                    gone in about {CREATINE.halfLifeDays} days. The line at{" "}
                    {WORKING_PCT}% is roughly where it&apos;s working: the card tells
                    you until when you stay over it if you stopped today. An
                    average model: nobody&apos;s store is measured without a biopsy.
                  </p>
                </>
              }
            >
              {snap.creatine.lastDay == null && <div className="pace-line">No creatine logged in the last four months.</div>}
              {creatineForecast && <Forecast>{creatineForecast}</Forecast>}
              {snap.creatine.lastDay != null && snap.creatine.fraction < CREATINE_WORKING && (
                // Spec: BODY-31
                <div className="pace-line">
                  At 5 g a day: over {WORKING_PCT}% in {snap.creatine.daysToWorking} days
                </div>
              )}
            </Head>
            <StoreBar
              fraction={snap.creatine.fraction}
              series={snap.creatine.series}
              ahead={snap.creatine.ahead.slice(0, shownAhead(STORE_SHOWN_DAYS))}
              color="var(--accent)"
              threshold={CREATINE_WORKING}
              thresholdLabel={`${WORKING_PCT}%`}
              scaleMax={1}
              read={(v) => `${Math.round(v * 100)}%`}
            />
          </div>

          <BetaAlanineCard snap={snap} />

          <div className="card level-card">
            <Head
              title="☀️ Vitamin D"
              value={`${snap.vitaminD.test ? "" : "~"}${Math.round(snap.vitaminD.level)}`}
              unit=" nmol/L"
              tone={snap.vitaminD.band.tone}
              spend={{
                floor: true,
                halfLife: <>{VITAMIN_D.halfLifeDays} d</>,
                means: (
                  <>
                    Half of what you take is gone in {VITAMIN_D.halfLifeDays} days. With none, the level would sit
                    around {Math.round(snap.vitaminD.baseline)} at this time of year.
                  </>
                ),
              }}
              info={
                <>
                  <p>
                    Your estimated blood level of 25(OH)D, the stored form, and
                    what a blood test measures. Under {30} nmol/L is a deficiency,{" "}
                    {VITAMIN_D_ENOUGH} is enough for most people, and{" "}
                    {VITAMIN_D_TARGET} is the higher target some guidelines aim for.
                    Past 150 there&apos;s nothing more to gain.
                  </p>
                  <p>
                    It starts from where Danes who take no supplement sit at this
                    time of year (around {Math.round(sunOnly.mean + sunOnly.swing)} in late
                    summer, {Math.round(sunOnly.mean - sunOnly.swing)} by late winter, when the
                    sun is too low to make any) and adds what you&apos;ve logged over
                    the {VITAMIN_D.foodUgPerDay} µg a day an ordinary diet has. The
                    first µg do the most: 10 µg a day holds it about{" "}
                    {Math.round(vitaminDRise(10))} nmol/L higher, 20 µg about{" "}
                    {Math.round(vitaminDRise(20))}, 50 µg about {Math.round(vitaminDRise(50))}.
                    Half of it is gone {VITAMIN_D.halfLifeDays} days after you stop.
                  </p>
                  <p>
                    Sun habits, skin and weight move people a lot from the average,
                    so the best thing you can do is photograph a blood test into the
                    Library: the newest one with a vitamin D value (up to a year
                    old) sets where you are, and the model carries it forward.
                  </p>
                  <p>
                    {vitaminDAdvice(snap.vitaminD)}
                    {snap.vitaminD.contribution >= 1 &&
                      ` What you've logged adds about ${Math.round(snap.vitaminD.contribution)} nmol/L.`}
                  </p>
                  {snap.vitaminD.test && (
                    <p>
                      Using your test from {dayLabel(snap.vitaminD.test.day)}:{" "}
                      {Math.round(snap.vitaminD.test.value)} nmol/L, which puts you{" "}
                      {Math.abs(Math.round(snap.vitaminD.offset))} nmol/L{" "}
                      {snap.vitaminD.offset >= 0 ? "above" : "below"} the average.
                    </p>
                  )}
                </>
              }
            >
              <Status label={snap.vitaminD.band.label} tone={snap.vitaminD.band.tone} />
              {vitaminDAhead && <Forecast>{vitaminDAhead}</Forecast>}
              {snap.vitaminD.avg30 >= 0.1 && (
                // Spec: BODY-31
                <div className="pace-line">
                  At {snap.vitaminD.avg30.toFixed(1)} µg a day: ~{Math.round(snap.vitaminD.projected)} by{" "}
                  {shortDay(snap.vitaminD.projectedDay)}
                </div>
              )}
            </Head>
            <BandGauge
              value={snap.vitaminD.level}
              scaleMax={150}
              read={(v) => `${Math.round(v)} nmol/L`}
              bands={VITAMIN_D_BANDS}
              ticks={[30, VITAMIN_D_ENOUGH, VITAMIN_D_TARGET]}
              lines={[VITAMIN_D_ENOUGH]}
              series={snap.vitaminD.series}
              ahead={snap.vitaminD.ahead.slice(0, shownAhead(STORE_SHOWN_DAYS))}
              band={snap.vitaminD.band}
            />
            <div className="store-links">
              {(snap.vitaminD.level < VITAMIN_D_ENOUGH || snap.vitaminD.projected < VITAMIN_D_ENOUGH) && (
                <AskCoach
                  question={
                    `The Body tab puts my vitamin D at ${Math.round(snap.vitaminD.level)} nmol/L, ` +
                    `heading for ${Math.round(snap.vitaminD.projected)} by ${dayLabel(snap.vitaminD.projectedDay)}. What should I do about it?`
                  }
                />
              )}
              {!snap.vitaminD.test && <LabLink />}
            </div>
          </div>

          <Omega3Card snap={snap} />
          <FerritinCard snap={snap} />
          <ReservesCard snap={snap} />

          <div className="section-title">Fuel</div>
          <GlycogenCard snap={snap} />

          <div className="section-title">Training</div>
          <TrainingCard snap={snap} />

          <div className="section-title">Sleep</div>
          <SleepCard snap={snap} onNeed={(h) => void changeSleepNeed(h)} />
          {patterns && <NightsCard patterns={patterns} />}
        </>
      )}

      <FastingSection />
    </div>
  );
}
