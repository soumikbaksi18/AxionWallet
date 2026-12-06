"use client";

import Link from "next/link";
import { useState } from "react";
import { GlowRing } from "@/components/fx/orbit";
import { CopyButton, HexStream } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { useSigner, wait } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { DEFAULT_POOL, type Intent } from "@/lib/policy";
import { settle } from "@/lib/sim";
import { dayKey, ETH_USD, usd, useAxion, type FeedItem } from "@/lib/store";

type Stage = "form" | "review" | "signing" | "submitted" | "done";

export default function SwapPage() {
  const wallet = useAxion((s) => s.wallet)!;
  const balances = useAxion((s) => s.balances);
  const score = useAxion((s) => s.score);
  const feedLen = useAxion((s) => s.feed.length);
  const record = useAxion((s) => s.record);
  const signer = useSigner();

  const [from, setFrom] = useState<"USDC" | "WETH">("USDC");
  const [amount, setAmount] = useState("");
  const [stage, setStage] = useState<Stage>("form");
  const [result, setResult] = useState<FeedItem | null>(null);

  const to = from === "USDC" ? "WETH" : "USDC";
  const amt = Number(amount) || 0;
  const usdIn = from === "USDC" ? amt : amt * ETH_USD;
  const feeBps = score.feeBps ?? 30;
  const outUsd = usdIn * (1 - feeBps / 10_000);
  const out = to === "WETH" ? outUsd / ETH_USD : outUsd;
  const minOut = out * 0.995;
  const tooMuch = amt > balances[from];
  const blocked = score.tier === "slashed";
  const valid = amt > 0 && !tooMuch && !blocked;

  async function confirm() {
    setStage("signing");
    await signer.sign(1600);
    setStage("submitted");
    await wait(1400);
    const now = Date.now();
    const intent: Intent = {
      tokenIn: from,
      tokenOut: to,
      amountUsd: Math.round(usdIn * 100) / 100,
      pool: DEFAULT_POOL,
      recipient: wallet.address,
      slippageBps: 50,
      deadline: now + 120_000,
      nonce: feedLen + 1,
      rationale: "",
    };
    const item = settle(intent, { wallet, agent: null, spentTodayUsd: 0, now, actor: "owner" });
    record(item, dayKey(now));
    setResult(item);
    signer.reset();
    setStage("done");
  }

  const fmt = (n: number, sym: string) => (sym === "WETH" ? n.toFixed(5) : n.toLocaleString(undefined, { maximumFractionDigits: 2 }));

  return (
    <div className="mx-auto grid max-w-[1180px] items-start gap-10 lg:grid-cols-[1fr_460px]">
      <div className="rise pt-2">
        <p className="eyebrow">Owner swap</p>
        <h1 className="display mt-4 text-[clamp(38px,4.6vw,64px)]">
          Trade yourself. <span className="serif">Same rules.</span>
        </h1>
        <p className="mt-5 max-w-[460px] text-[14.5px] leading-relaxed text-white/55">
          Your account calls <span className="mono text-white/80">PoolManager.unlock</span> and swaps directly, so the hook sees
          the account itself as the sender. minOut comes from the oracle, never from a quote.
        </p>
        <ol className="mt-10 flex max-w-[460px] flex-col">
          {(["Enter", "Review", "Sign", "Confirmed"] as const).map((s, i) => {
            const idx = { form: 0, review: 1, signing: 2, submitted: 2, done: 3 }[stage];
            return (
              <li key={s} className="flex items-center gap-4 border-b border-white/[0.06] py-3 text-[13.5px]">
                <span
                  className={`mono grid h-6 w-6 place-items-center rounded-full text-[10px] ${i < idx || stage === "done" ? "bg-[var(--blue)]" : i === idx ? "border border-white/70" : "border border-white/15 text-white/35"}`}
                >
                  {i < idx || stage === "done" ? <Icon name="check" size={11} /> : i + 1}
                </span>
                <span className={i > idx ? "text-white/35" : ""}>{s}</span>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="panel rise overflow-hidden" style={{ animationDelay: "80ms" }}>
        {stage === "form" ? (
          <div className="p-5">
            <TokenBox
              label="You pay"
              sym={from}
              balance={fmt(balances[from], from)}
              onMax={() => setAmount(String(from === "WETH" ? Math.floor(balances.WETH * 1e5) / 1e5 : Math.floor(balances.USDC * 100) / 100))}
            >
              <input
                inputMode="decimal"
                className="tabular w-full bg-transparent text-[36px] tracking-[-0.03em] outline-none placeholder:text-white/20"
                placeholder="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                autoFocus
              />
            </TokenBox>
            <div className="relative z-10 -my-3 grid place-items-center">
              <button
                type="button"
                className="btn btn-dark btn-sq !h-10 !w-10 !rounded-full border !border-white/10"
                aria-label="Flip"
                onClick={() => {
                  setFrom(to);
                  setAmount("");
                }}
              >
                <Icon name="swap" size={15} className="rotate-90" />
              </button>
            </div>
            <TokenBox label="You receive" sym={to} balance={fmt(balances[to], to)}>
              <p className="tabular text-[36px] tracking-[-0.03em] text-white/80">{amt ? fmt(out, to) : <span className="text-white/20">0</span>}</p>
            </TokenBox>

            <dl className="mt-5 grid gap-2.5 text-[12.5px]">
              <Line k="Route" v="Uniswap v4 · USDC/WETH" />
              <Line k="Hook fee (ScoreBond)" v={blocked ? "blocked" : `${(feeBps / 100).toFixed(2)}%`} />
              <Line k="minOut (oracle −0.5%)" v={amt ? `${fmt(minOut, to)} ${to}` : "—"} />
            </dl>

            <p className="mt-4 min-h-5 text-[12.5px] text-[#ff8aa6]">
              {tooMuch ? `Not enough ${from}.` : blocked ? "This account's agent was slashed; the hook blocks its swaps." : ""}
            </p>
            <button type="button" disabled={!valid} onClick={() => setStage("review")} className="btn btn-primary btn-lg mt-2 w-full">
              Review swap <Icon name="arrow-right" size={14} />
            </button>
          </div>
        ) : null}

        {stage === "review" ? (
          <div className="p-5">
            <p className="eyebrow">Review</p>
            <p className="mt-3 text-[26px] tracking-[-0.03em]">
              {fmt(amt, from)} {from} <span className="text-white/35">→</span> {fmt(out, to)} {to}
            </p>
            <p className="mt-1 text-[13px] text-white/45">≈ {usd(usdIn)}</p>
            <ul className="mt-6">
              {[
                ["Signer", "Owner · SLH-DSA-SHA2-128s"],
                ["recipient == account", short(wallet.address, 8, 6)],
                ["minOut from oracle", `${fmt(minOut, to)} ${to}`],
                ["Deadline", "2 minutes"],
                ["Nonce", String(feedLen + 1)],
                ["Hook check", "sender is a registered Axion account"],
                ["Gas", "paid by relayer"],
              ].map(([k, v]) => (
                <li key={k} className="flex items-center justify-between gap-4 border-b border-white/[0.05] py-2.5 text-[13px]">
                  <span className="flex items-center gap-2.5">
                    <Icon name="check" size={13} className="text-[var(--cyan)]" /> {k}
                  </span>
                  <span className="mono text-[11.5px] text-white/60">{v}</span>
                </li>
              ))}
            </ul>
            <div className="mt-6 flex gap-[3px]">
              <button type="button" onClick={() => void confirm()} className="btn btn-primary btn-lg flex-1">
                Sign with SLH-DSA <Icon name="key" size={14} />
              </button>
              <button type="button" onClick={() => setStage("form")} className="btn btn-dark btn-lg">
                Edit
              </button>
            </div>
          </div>
        ) : null}

        {stage === "signing" || stage === "submitted" ? (
          <div className="grid gap-8 p-6">
            <div className="grid place-items-center pt-4">
              <GlowRing size={180} dim={stage === "signing"}>
                <p className="shimmer text-[14px]">{stage === "signing" ? "Signing…" : "Submitting…"}</p>
              </GlowRing>
            </div>
            {stage === "signing" ? (
              <HexStream progress={signer.progress ?? 0} seed={signer.seed} />
            ) : (
              <p className="text-center text-[13px] text-white/55">Relayer submitted · waiting for a Sepolia block</p>
            )}
          </div>
        ) : null}

        {stage === "done" && result ? (
          <div className="grid gap-6 p-6 text-center">
            <div className="grid place-items-center pt-2">
              <GlowRing size={170}>
                <div className="fade">
                  <Icon name="check" size={30} className="mx-auto" />
                  <p className="serif mt-1 text-[24px]">Swapped.</p>
                </div>
              </GlowRing>
            </div>
            <p className="text-[15px]">{result.summary}</p>
            <div className="flex items-center justify-center gap-3 text-[12px] text-white/50">
              <span className="mono">{short(result.tx, 10, 8)}</span>
              <CopyButton value={result.tx} label="Copy tx" />
            </div>
            <div className="flex gap-[3px]">
              <Link href="/dashboard" className="btn btn-primary btn-lg flex-1">
                Back to overview <Icon name="arrow-right" size={14} />
              </Link>
              <button
                type="button"
                className="btn btn-dark btn-lg"
                onClick={() => {
                  setAmount("");
                  setResult(null);
                  setStage("form");
                }}
              >
                Another
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TokenBox({
  label,
  sym,
  balance,
  onMax,
  children,
}: {
  label: string;
  sym: string;
  balance: string;
  onMax?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-black/40 p-4">
      <div className="flex items-center justify-between text-[12px] text-white/45">
        <span>{label}</span>
        <span className="flex items-center gap-2">
          Balance <span className="mono tabular text-white/70">{balance}</span>
          {onMax ? (
            <button type="button" onClick={onMax} className="eyebrow !text-[9.5px] !text-[var(--blue-hi)] hover:!text-white">
              Max
            </button>
          ) : null}
        </span>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <div className="min-w-0 flex-1">{children}</div>
        <span className="chip !h-9 shrink-0 !px-3 !text-[13px]">
          <span
            className="h-4 w-4 rounded-full"
            style={{ background: sym === "USDC" ? "radial-gradient(circle at 35% 30%, #fff8, #2450ff 50%)" : "radial-gradient(circle at 35% 30%, #fff8, #ff3dbd 50%)" }}
          />
          {sym}
        </span>
      </div>
    </div>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-white/45">{k}</dt>
      <dd className="mono text-white/80">{v}</dd>
    </div>
  );
}
