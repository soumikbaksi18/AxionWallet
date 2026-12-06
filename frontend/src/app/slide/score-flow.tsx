"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The Auditor path as it ran on Sepolia (backend/scripts/score-flow.ts, 6 December 2026):
 * a ten-second flowchart that zooms from block to block, then pulls back and leaves every
 * transaction under its block as a link to Etherscan.
 */

const EXPLORER = "https://sepolia.etherscan.io/tx/";

type Tone = "base" | "bad" | "ok";
type Tx = { label?: string; hash: string };
type Block = { x: number; y: number; who: string; title: string; detail: string; tone: Tone; txs: Tx[] };

/** World coordinates; the stage scales this to fit. Row 1 runs left to right, row 2 back. */
const W = 1200;
const H = 560;
const BW = 248;
const BH = 132;

const BLOCKS: Block[] = [
  {
    x: 24,
    y: 36,
    who: "Agent · no score",
    title: "Trades at 0.30%",
    detail: "Uniswap v4 Swap event: fee 3000",
    tone: "base",
    txs: [{ hash: "0xc974f9d725f39835663f9f535cdff3d07257105c7cc9c2883ecf378ae4a49dc9" }],
  },
  {
    x: 334,
    y: 36,
    who: "Auditor",
    title: "Posts a flattering score",
    detail: "claims tier high, P&L +25 · bonds 25 USDC",
    tone: "bad",
    txs: [{ hash: "0xcedbd9a6cc78aaf6d0e9d3c08f1c565b544e35eaf131e8514b8d40dc8a7d89f3" }],
  },
  {
    x: 644,
    y: 36,
    who: "Challenger",
    title: "Re-runs the scorer",
    detail: "public chain data says tier low, P&L 0 · challenges",
    tone: "base",
    txs: [{ hash: "0xdc12c742320a7c2ddabe47916a40010d8c3d94973b080144eae7d02b1bb7d19a" }],
  },
  {
    x: 928,
    y: 36,
    who: "Committee",
    title: "Votes: wrong, 3 of 5",
    detail: "each member re-runs the scorer itself",
    tone: "base",
    txs: [
      { label: "1", hash: "0xbfb944f6ea73cff4dff4a641879c4d89fb55a41414eb95d8a25c7b5eabc2a8fd" },
      { label: "2", hash: "0x53623acbd476cf37a8ce9f20154c000b9392025faf5b6128119a71acf2963e0a" },
      { label: "3", hash: "0x99d6b170c78c7debf113534ed6a571730454c277f83473c156f3328c5be45d25" },
    ],
  },
  {
    x: 928,
    y: 330,
    who: "Slash",
    title: "Auditor loses the bond",
    detail: "17.5 USDC → challenger · 7.5 USDC donated to the pool's LPs",
    tone: "bad",
    txs: [{ label: "vote 3", hash: "0x99d6b170c78c7debf113534ed6a571730454c277f83473c156f3328c5be45d25" }],
  },
  {
    x: 590,
    y: 330,
    who: "Honest score",
    title: "Unchallenged for 1 h → final",
    detail: "written to axion.score in the agent's ENS name",
    tone: "ok",
    txs: [
      { label: "post", hash: "0xfbe6fb0f43cff937fdaf0d1d8c67d2f8cb3ab829cd3292b7ce9ff5727da3c288" },
      { label: "final", hash: "0x9f60d79742ab90993f9de071d4a13c090d10cb9426ed5b7947ed1906cef78263" },
    ],
  },
  {
    x: 252,
    y: 330,
    who: "Agent · scored",
    title: "Trades at 0.15%",
    detail: "AxionAgentHook reads the score: fee 1500",
    tone: "ok",
    txs: [{ hash: "0x3c15f0c42222042a6d00d90b936ef3d4505e6903ce0f4172e340f241f17e9e4b" }],
  },
];

/** Edge i joins block i to block i + 1. */
function edgePath(i: number): string {
  const a = BLOCKS[i];
  const b = BLOCKS[i + 1];
  if (a.y === b.y && b.x > a.x) return `M ${a.x + BW} ${a.y + BH / 2} L ${b.x} ${b.y + BH / 2}`;
  if (a.y === b.y) return `M ${a.x} ${a.y + BH / 2} L ${b.x + BW} ${b.y + BH / 2}`;
  // Down from the top row to the bottom row, past the hashes under the block.
  return `M ${a.x + BW / 2} ${a.y + BH + 86} L ${b.x + BW / 2} ${b.y}`;
}

/** step 0: overview, 1..7: focus on block step-1, 8: pulled back, 9: links live. */
const TIMELINE = [0, 700, 1800, 2900, 4000, 5100, 6200, 7300, 8500, 9600];
const LAST = TIMELINE.length - 1;
const ZOOM = 1.9;

const TONE: Record<Tone, { ring: string; text: string; glow: string }> = {
  base: { ring: "rgba(64,105,255,.55)", text: "#9db2ff", glow: "rgba(36,80,255,.22)" },
  bad: { ring: "rgba(255,90,131,.55)", text: "#ff8aa6", glow: "rgba(255,90,131,.18)" },
  ok: { ring: "rgba(56,217,255,.55)", text: "#38d9ff", glow: "rgba(56,217,255,.18)" },
};

const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;

export function ScoreFlow() {
  const stage = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(W);
  const [step, setStep] = useState(0);
  const [run, setRun] = useState(0);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const t = setTimeout(() => setStep(LAST), 0);
      return () => clearTimeout(t);
    }
    const timers = TIMELINE.map((at, i) => setTimeout(() => setStep(i), at));
    return () => timers.forEach(clearTimeout);
  }, [run]);

  const fit = width / W;
  const focus = step >= 1 && step <= BLOCKS.length ? BLOCKS[step - 1] : null;
  let transform = `translate(0px, 0px) scale(${fit})`;
  if (focus) {
    const s = fit * ZOOM;
    const cx = focus.x + BW / 2;
    const cy = focus.y + BH / 2 + 30;
    const tx = Math.min(0, Math.max(width - W * s, width / 2 - cx * s));
    const ty = Math.min(0, Math.max(H * fit - H * s, (H * fit) / 2 - cy * s));
    transform = `translate(${tx}px, ${ty}px) scale(${s})`;
  }
  const done = step === LAST;
  const reached = (i: number) => step === 0 || step > BLOCKS.length || step - 1 >= i;
  const lit = (i: number) => step > BLOCKS.length || step - 1 >= i;

  return (
    <div>
      <div
        ref={stage}
        className="glass relative w-full overflow-hidden rounded-2xl"
        style={{ height: H * fit }}
        aria-label="The Auditor path on Sepolia, step by step"
      >
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{
            width: W,
            height: H,
            transform,
            transition: "transform 900ms cubic-bezier(.65,.05,.25,1)",
          }}
        >
          <svg className="absolute inset-0" width={W} height={H} aria-hidden>
            {BLOCKS.slice(0, -1).map((_, i) => (
              <path
                key={i}
                d={edgePath(i)}
                pathLength={1}
                fill="none"
                stroke={BLOCKS[i + 1].tone === "ok" ? "#38d9ff" : BLOCKS[i + 1].tone === "bad" ? "#ff8aa6" : "#4069ff"}
                strokeOpacity={0.7}
                strokeWidth={2}
                strokeDasharray={1}
                strokeDashoffset={lit(i + 1) ? 0 : 1}
                style={{ transition: "stroke-dashoffset 700ms ease-out" }}
              />
            ))}
          </svg>

          {BLOCKS.map((b, i) => {
            const t = TONE[b.tone];
            const on = lit(i);
            const current = focus === b;
            return (
              <div
                key={i}
                className="absolute"
                style={{
                  left: b.x,
                  top: b.y,
                  width: BW,
                  opacity: reached(i) ? (on || step === 0 ? 1 : 0.35) : 0.35,
                  transition: "opacity 500ms ease",
                }}
              >
                <div
                  className="rounded-xl border p-4"
                  style={{
                    height: BH,
                    background: on ? `linear-gradient(180deg, ${t.glow}, rgba(12,12,18,.85))` : "rgba(12,12,18,.7)",
                    borderColor: on ? t.ring : "rgba(255,255,255,.1)",
                    boxShadow: current ? `0 0 40px ${t.glow}` : "none",
                    transition: "background 500ms ease, border-color 500ms ease, box-shadow 500ms ease",
                  }}
                >
                  <p className="mono flex items-center gap-2 text-[10px] tracking-[0.16em] uppercase" style={{ color: t.text }}>
                    <span className="grid h-4 w-4 place-items-center rounded-full border text-[9px]" style={{ borderColor: t.ring }}>
                      {i + 1}
                    </span>
                    {b.who}
                  </p>
                  <p className="mt-2.5 text-[17px] leading-tight font-medium tracking-[-0.01em] text-white">{b.title}</p>
                  <p className="mt-1.5 text-[11.5px] leading-snug text-white/55">{b.detail}</p>
                </div>
                <ul className="mt-2 flex flex-col gap-1 pl-1">
                  {b.txs.map((tx) => (
                    <li key={tx.hash + (tx.label ?? "")}>
                      <a
                        href={EXPLORER + tx.hash}
                        target="_blank"
                        rel="noreferrer"
                        tabIndex={done ? 0 : -1}
                        className={`mono inline-flex items-center gap-1.5 text-[11px] transition-colors ${
                          done ? "text-white/75 underline decoration-white/25 underline-offset-4 hover:text-white hover:decoration-white/70" : "pointer-events-none text-white/40"
                        }`}
                      >
                        {tx.label ? <span className="text-white/35">{tx.label}</span> : null}
                        {short(tx.hash)}
                        {done ? <span aria-hidden>↗</span> : null}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}

          <div
            className="absolute flex flex-col items-start"
            style={{ left: 24, top: 330, width: 200, opacity: step > BLOCKS.length ? 1 : 0, transition: "opacity 600ms ease" }}
          >
            <p className="mono text-[10px] tracking-[0.16em] text-white/40 uppercase">Same agent, same pool</p>
            <p className="display mt-2 text-[40px] leading-none">
              <span className="text-white/45 line-through decoration-[#ff8aa6]/70">0.30%</span>
            </p>
            <p className="display spectrum-text mt-1 text-[52px] leading-none">0.15%</p>
            <p className="mt-2 text-[11.5px] leading-snug text-white/50">The fee is set by the score, and the score is set by anyone who can prove it.</p>
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-4">
        <p className="mono text-[11.5px] text-white/40">
          {done ? "Every block links to its Sepolia transaction." : "Sepolia · 6 December 2026 · backend/scripts/score-flow.ts"}
        </p>
        <button
          type="button"
          className="btn btn-pill"
          onClick={(e) => {
            e.currentTarget.blur();
            setStep(0);
            setRun((r) => r + 1);
          }}
        >
          Replay
        </button>
      </div>
    </div>
  );
}
