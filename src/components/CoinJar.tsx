/**
 * The kilo being saved for, as a jar of coins: a coin per COIN_KCAL, so a full
 * jar is a kilo. What came in since the last look falls in; a tap shakes it.
 * A full jar bursts into confetti and starts over. When coins have to go out,
 * a pig hops in and digs them up.
 */
import { useState } from "react";
import { COIN_KCAL, KCAL_PER_KG } from "../lib/savings";

const PER_ROW = 7;
const JAR_COINS = KCAL_PER_KG / COIN_KCAL;
const R = 10;
const W = 170;
const H = 214;
const CONFETTI = 36;
const CONFETTI_COLORS = ["#f3c95b", "var(--accent)", "var(--series-2)", "var(--series-3)", "var(--alcohol)"];

/** Steady pseudo-randomness, so a coin always lies where it lay. */
const noise = (i: number) => {
  const x = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

const coinAt = (i: number) => {
  const row = Math.floor(i / PER_ROW);
  return {
    x: 26 + (i % PER_ROW) * 19 + (row % 2) * 4 + (noise(i) - 0.5) * 3,
    y: H - 18 - row * 15.5 + (noise(i + 500) - 0.5) * 3,
  };
};

function Coin({ i }: { i: number }) {
  const { x, y } = coinAt(i);
  return (
    <>
      <circle cx={x} cy={y} r={R} fill="url(#coin)" stroke="#a86f12" strokeWidth={0.8} />
      <circle cx={x} cy={y} r={R - 3.4} fill="none" stroke="#b97f1c" strokeWidth={0.9} opacity={0.65} />
    </>
  );
}

/** How long the pig takes to get in before it digs, and to get out after, ms. */
const PIG_IN_MS = 600;
const PIG_OUT_MS = 500;

const kilosIn = (kcal: number) => Math.floor(Math.max(0, kcal) / KCAL_PER_KG);
const coinsIn = (kcal: number) => Math.floor((Math.max(0, kcal) % KCAL_PER_KG) / COIN_KCAL);

// Spec: SAV-9
export default function CoinJar({ from, to, wait = 0 }: { from: number; to: number; wait?: number }) {
  // Coins on their way from the bank arrive first; fixed, or a change would restart the fall.
  const [delay] = useState(wait);
  const [shakes, setShakes] = useState(0);
  const filledAKilo = kilosIn(to) > kilosIn(from);
  const count = Math.min(JAR_COINS, coinsIn(to));
  const old = filledAKilo ? 0 : Math.min(count, coinsIn(from));
  const fresh = count - old;
  // However many there are, they're all in within a second and a half.
  const gap = Math.min(90, 1100 / Math.max(1, fresh));
  // Digging into the kilo below starts from a full jar.
  const before = kilosIn(from) > kilosIn(to) ? JAR_COINS : coinsIn(from);
  const out = to < from ? Math.max(0, Math.floor(before) - count) : 0;
  const digGap = Math.min(150, 1800 / Math.max(1, out));
  const digging = Math.max(800, out * digGap);
  const gain = Math.round((to - from) / 10) * 10;
  return (
    <button
      type="button"
      className="jar"
      aria-label={`${count} of ${JAR_COINS} coins towards the next kilo`}
      onClick={() => setShakes((n) => n + 1)}
    >
      {/* A new key restarts the shake. */}
      <svg key={shakes} viewBox={`0 0 ${W} ${H}`} className={shakes > 0 ? "jar-shaken" : ""} aria-hidden>
        <defs>
          <radialGradient id="coin" cx="35%" cy="30%" r="80%">
            <stop offset="0" stopColor="#ffe9a3" />
            <stop offset="0.55" stopColor="#f0c04a" />
            <stop offset="1" stopColor="#c98a1e" />
          </radialGradient>
          <clipPath id="jar-inside">
            <path d={`M8,-40H${W - 8}V${H - 26}Q${W - 8},${H - 4} ${W - 30},${H - 4}H30Q8,${H - 4} 8,${H - 26}Z`} />
          </clipPath>
        </defs>
        <g clipPath="url(#jar-inside)">
          {Array.from({ length: count }, (_, i) => {
            const falls = shakes === 0 && i >= old;
            return (
              <g
                key={i}
                className={falls ? "coin coin-falls" : "coin"}
                style={{ animationDelay: `${falls ? delay + (i - old) * gap : noise(i) * 90}ms`, "--hop": `${-6 - noise(i + 90) * 26}px` }}
              >
                <Coin i={i} />
              </g>
            );
          })}
        </g>
        <path
          className="jar-glass"
          d={`M20,14H${W - 20}M24,14V20Q8,24 8,40V${H - 26}Q8,${H - 4} 30,${H - 4}H${W - 30}Q${W - 8},${H - 4} ${W - 8},${H - 26}V40Q${W - 8},24 ${W - 24},20V14`}
        />
        <path className="jar-shine" d={`M20,48V${H - 60}`} />
        {/* Spec: SAV-16 */}
        {out > 0 && shakes === 0 && (
          <>
            {Array.from({ length: out }, (_, n) => {
              // From the top of the pile down, thrown out behind the pig.
              const i = count + out - 1 - n;
              const { x, y } = coinAt(i);
              return (
                <g key={i} className="coin-out-x" style={{ "--dx": `${W + 6 - x + noise(i) * 34}px`, animationDelay: `${PIG_IN_MS + n * digGap}ms` }}>
                  <g className="coin-out" style={{ "--up": `${-y - 14 - noise(i + 9) * 26}px`, animationDelay: `${PIG_IN_MS + n * digGap}ms` }}>
                    <Coin i={i} />
                  </g>
                </g>
              );
            })}
            <g className="pig" style={{ "--dig": `${PIG_IN_MS + digging + PIG_OUT_MS}ms` }}>
              <text className="pig-digs" x={W / 2} y={coinAt(count).y + 6} textAnchor="middle" fontSize={54} style={{ animationIterationCount: Math.ceil(digging / 260), animationDelay: `${PIG_IN_MS}ms` }}>
                🐖
              </text>
            </g>
          </>
        )}
      </svg>
      {gain !== 0 && from > 0 && shakes === 0 && (
        <b className={gain > 0 ? "jar-gain" : "jar-gain jar-loss"} style={{ animationDelay: `${delay}ms` }}>
          {gain > 0 ? "+" : "−"}
          {Math.abs(gain).toLocaleString()}
        </b>
      )}
      {filledAKilo && (
        <span className="confetti">
          {Array.from({ length: CONFETTI }, (_, i) => {
            const angle = (i / CONFETTI) * Math.PI * 2 + noise(i);
            const far = 80 + noise(i + 40) * 130;
            return (
              <i
                key={i}
                style={{
                  background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                  animationDelay: `${noise(i + 7) * 180}ms`,
                  "--dx": `${Math.cos(angle) * far}px`,
                  "--dy": `${Math.sin(angle) * far - 60}px`,
                  "--turn": `${360 + noise(i + 3) * 720}deg`,
                }}
              />
            );
          })}
        </span>
      )}
    </button>
  );
}
