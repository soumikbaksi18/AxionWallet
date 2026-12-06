"use client";

import { type IntentJson, intentFromJson, OWNER_NODE } from "@axion/shared";
import Link from "next/link";
import { useState } from "react";
import { formatUnits, isAddressEqual, parseUnits } from "viem";
import { GlowRing } from "@/components/fx/orbit";
import { CopyButton, HexStream } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { api } from "@/lib/api";
import { useApi, useSigner } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { useSession } from "@/lib/session";
import { signer as worker } from "@/lib/signer";
import { usd } from "@/lib/store";
import type { AccountInfo, ChainConfig } from "@/lib/types";

type Stage = "form" | "review" | "signing" | "done";
type Quote = { intent: IntentJson; expectedOut: string; minOut: string; chainId: number };
type Sym = "USDC" | "WETH";
const DECIMALS: Record<Sym, number> = { USDC: 6, WETH: 18 };
const SLIPPAGE_BPS = 50;

export default function SwapPage() {
  const account = useSession((s) => s.account)!;
  const chain = useApi<ChainConfig>("/chain", { pub: true });
  const info = useApi<AccountInfo>("/account", { every: 15_000 });
  const signer = useSigner();

  const [from, setFrom] = useState<Sym>("USDC");
  const [amount, setAmount] = useState("");
  const [stage, setStage] = useState<Stage>("form");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [result, setResult] = useState<{ tx: string; amountOut?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const to: Sym = from === "USDC" ? "WETH" : "USDC";
  const balances = { USDC: info.data?.balances?.usdc.amount ?? 0, WETH: info.data?.balances?.weth.amount ?? 0 };
  const ethUsd = info.data?.ethUsd ?? 0;
  const amt = Number(amount) || 0;
  const usdIn = from === "USDC" ? amt : amt * ethUsd;
  const estOut = to === "WETH" ? (ethUsd ? usdIn / ethUsd : 0) : usdIn;
  const tooMuch = amt > balances[from];
  const ready = !!chain.data?.live && !!info.data?.deployed;
  const valid = ready && amt > 0 && !tooMuch;

  async function review() {
    setBusy(true);
    setError(null);
    try {
      const q = await api<Quote>(`/account/quote?tokenIn=${from.toLowerCase()}&amount=${encodeURIComponent(amount)}&slippageBps=${SLIPPAGE_BPS}`);
      checkQuote(q);
      setQuote(q);
      setStage("review");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** The server builds the intent; this browser checks every field it signs. */
  function checkQuote(q: Quote) {
    const d = chain.data?.deployment;
    if (!d) throw new Error("No deployment");
    const i = intentFromJson(q.intent);
    if (q.chainId !== chain.data!.chainId) throw new Error("The quote is for another chain");
    if (i.agentNode !== OWNER_NODE) throw new Error("The intent is not an owner swap");
    if (!isAddressEqual(i.recipient, account)) throw new Error("The output would not go to your account");
    const [tin, tout] = from === "USDC" ? [d.usdc, d.weth] : [d.weth, d.usdc];
    if (!isAddressEqual(i.tokenIn, tin) || !isAddressEqual(i.tokenOut, tout)) throw new Error("The intent swaps other tokens");
    if (i.amountIn !== parseUnits(amount, DECIMALS[from])) throw new Error("The intent spends another amount");
    if (i.poolId !== d.poolId) throw new Error("The intent uses another pool");
    const expected = parseUnits(q.expectedOut, DECIMALS[to]);
    if (i.minAmountOut < (expected * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n) throw new Error("minAmountOut is below your slippage");
  }

  async function confirm() {
    if (!quote) return;
    setStage("signing");
    setError(null);
    try {
      const intent = intentFromJson(quote.intent);
      const out = await signer.run(async () => {
        const signature = await worker.intent(intent, { chainId: quote.chainId, account });
        return api<{ tx: string; amountOut?: string }>("/account/swap", { body: { intent: quote.intent, signature } });
      });
      setResult(out);
      setStage("done");
      info.reload();
    } catch (e) {
      setError((e as Error).message);
      setStage("review");
    } finally {
      signer.reset();
    }
  }

  const fmt = (n: number, sym: Sym) => (sym === "WETH" ? n.toFixed(5) : n.toLocaleString(undefined, { maximumFractionDigits: 2 }));
  const idx = { form: 0, review: 1, signing: 2, done: 3 }[stage];

  return (
    <div className="mx-auto grid max-w-[1180px] items-start gap-10 lg:grid-cols-[1fr_460px]">
      <div className="desk-only rise pt-2">
        <p className="eyebrow">Owner swap</p>
        <h1 className="display mt-4 text-[clamp(38px,4.6vw,64px)]">
          Trade yourself. <span className="serif">Same rules.</span>
        </h1>
        <p className="mt-5 max-w-[460px] text-[14.5px] leading-relaxed text-white/55">
          Your account swaps on Uniswap v4 directly. minAmountOut comes from the on-chain oracle, never from a pool quote, and
          you sign the whole intent with SLH-DSA in this browser.
        </p>
        <ol className="mt-10 flex max-w-[460px] flex-col">
          {(["Enter", "Review", "Sign", "Confirmed"] as const).map((s, i) => (
            <li key={s} className="flex items-center gap-4 border-b border-white/[0.06] py-3 text-[13.5px]">
              <span
                className={`mono grid h-6 w-6 place-items-center rounded-full text-[10px] ${i < idx || stage === "done" ? "bg-[var(--blue)]" : i === idx ? "border border-white/70" : "border border-white/15 text-white/35"}`}
              >
                {i < idx || stage === "done" ? <Icon name="check" size={11} /> : i + 1}
              </span>
              <span className={i > idx ? "text-white/35" : ""}>{s}</span>
            </li>
          ))}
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
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))}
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
            <TokenBox label="You receive (about)" sym={to} balance={fmt(balances[to], to)}>
              <p className="tabular text-[36px] tracking-[-0.03em] text-white/80">{amt && estOut ? fmt(estOut, to) : <span className="text-white/20">0</span>}</p>
            </TokenBox>

            <dl className="mt-5 grid gap-2.5 text-[12.5px]">
              <Line k="Route" v="Uniswap v4 · USDC/WETH 0.30%" />
              <Line k="Oracle price" v={ethUsd ? `ETH ${usd(ethUsd)}` : "—"} />
              <Line k="Max slippage" v={`${SLIPPAGE_BPS / 100}% below the oracle`} />
            </dl>

            <p className="mt-4 min-h-5 text-[12.5px] text-[#ff8aa6]">
              {error ?? (!ready ? (chain.data?.live ? "Deploy your account first (Overview)." : "No chain connected on the server.") : tooMuch ? `Not enough ${from}.` : "")}
            </p>
            <button type="button" disabled={!valid || busy} onClick={() => void review()} className="btn btn-primary btn-lg mt-2 w-full">
              {busy ? "Quoting…" : "Review swap"} <Icon name="arrow-right" size={14} />
            </button>
          </div>
        ) : null}

        {stage === "review" && quote ? (
          <div className="p-5">
            <p className="eyebrow">Review</p>
            <p className="mt-3 text-[26px] tracking-[-0.03em]">
              {fmt(amt, from)} {from} <span className="text-white/35">→</span> {fmt(Number(quote.expectedOut), to)} {to}
            </p>
            <p className="mt-1 text-[13px] text-white/45">≈ {usd(usdIn)} at the oracle price</p>
            <ul className="mt-6">
              {[
                ["Signer", "Owner · SLH-DSA-SHA2-128s"],
                ["recipient == account", short(account, 8, 6)],
                ["minAmountOut (oracle)", `${fmt(Number(quote.minOut), to)} ${to}`],
                ["Deadline", "5 minutes"],
                ["Nonce", quote.intent.nonce],
                ["Gas", "paid by the relayer"],
              ].map(([k, v]) => (
                <li key={k} className="flex items-center justify-between gap-4 border-b border-white/[0.05] py-2.5 text-[13px]">
                  <span className="flex items-center gap-2.5">
                    <Icon name="check" size={13} className="text-[var(--cyan)]" /> {k}
                  </span>
                  <span className="mono text-[11.5px] text-white/60">{v}</span>
                </li>
              ))}
            </ul>
            {error ? (
              <p className="mt-4 text-[12.5px] text-[#ff8aa6]" role="alert">
                {error}
              </p>
            ) : null}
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

        {stage === "signing" ? (
          <div className="grid gap-8 p-6">
            <div className="grid place-items-center pt-4">
              <GlowRing size={180} dim>
                <p className="shimmer text-[14px]">Signing and sending…</p>
              </GlowRing>
            </div>
            <HexStream progress={signer.progress ?? 0} seed={signer.seed} />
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
            <p className="text-[15px]">
              {fmt(amt, from)} {from} → {result.amountOut ? fmt(Number(formatUnits(BigInt(result.amountOut), DECIMALS[to])), to) : "?"} {to}
            </p>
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
                  setQuote(null);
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
