"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AxionLogo } from "@/components/brand/axion-mark";
import { LightField } from "@/components/fx/light-field";
import { ScoreFlow } from "./score-flow";

/**
 * The pitch deck, at /slide. Arrow keys, space or a click on either side of the screen move
 * between slides; F toggles full screen. Content lives in SLIDES below.
 */

const SEPOLIA_VERIFY_TX =
  "https://sepolia.etherscan.io/tx/0xb46754f3febfdf1ec45b36089626560c2191d57c7bf7ae08af2512628fc97dea";

type Slide = { label: string; body: ReactNode };

function Title({ eyebrow, children }: { eyebrow: string; children: ReactNode }) {
  return (
    <>
      <p className="eyebrow">{eyebrow}</p>
      <h2 className="display mt-5 text-[clamp(34px,5.2vw,76px)] text-balance">{children}</h2>
    </>
  );
}

function Card({ tag, tone, title, children }: { tag: string; tone: string; title: string; children: ReactNode }) {
  return (
    <div className="glass rounded-2xl p-6 md:p-7">
      <span className={`chip ${tone} mono`}>{tag}</span>
      <h3 className="mt-4 text-[clamp(19px,1.9vw,26px)] leading-tight font-medium tracking-[-0.02em]">{title}</h3>
      <div className="mt-3 text-[clamp(14px,1.15vw,17px)] leading-relaxed text-white/60">{children}</div>
    </div>
  );
}

function Fact({ stat, children, source }: { stat: string; children: ReactNode; source: string }) {
  return (
    <div className="glass flex flex-col rounded-2xl p-6">
      <p className="display spectrum-text text-[clamp(30px,3.4vw,52px)]">{stat}</p>
      <p className="mt-3 flex-1 text-[clamp(14px,1.1vw,16.5px)] leading-relaxed text-white/70">{children}</p>
      <p className="mono mt-4 text-[11px] tracking-wide text-white/35">{source}</p>
    </div>
  );
}

function Step({ n, title, children, href }: { n: number; title: string; children: ReactNode; href?: string }) {
  const inner = (
    <>
      <span className="mono grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/15 text-[12px] text-white/70">
        {n}
      </span>
      <span>
        <span className="block text-[clamp(16px,1.4vw,20px)] font-medium tracking-[-0.01em]">{title}</span>
        <span className="mt-1 block text-[clamp(13px,1.05vw,15.5px)] leading-relaxed text-white/55">{children}</span>
      </span>
    </>
  );
  const cls = "glass flex items-start gap-4 rounded-2xl p-5 text-left";
  return href ? (
    <Link href={href} className={`${cls} transition-colors hover:border-white/25`}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

const SLIDES: Slide[] = [
  {
    label: "Axion",
    body: (
      <div className="text-center">
        <p className="eyebrow">ETHGlobal Agentic Markets</p>
        <h1 className="display mx-auto mt-6 max-w-[15ch] text-[clamp(44px,7.4vw,112px)] text-balance">
          An AI trading wallet where <span className="serif spectrum-text italic">no elliptic-curve key</span> can move your funds.
        </h1>
        <p className="mx-auto mt-8 max-w-[58ch] text-[clamp(15px,1.4vw,20px)] leading-relaxed text-white/60">
          The owner signs with a post-quantum key. The agent trades inside limits written in its ENS name. The contract
          enforces them on every swap.
        </p>
      </div>
    ),
  },
  {
    label: "Problem",
    body: (
      <>
        <Title eyebrow="The problem">
          Agent wallets give a bot a hot key <span className="serif italic text-white/55">and hope it behaves.</span>
        </Title>
        <div className="mt-10 grid gap-5 md:grid-cols-2">
          <Card tag="failure 1" tone="chip-bad" title="The agent can be tricked.">
            One poisoned headline or web page can turn into an instruction. The key signs whatever the agent asks for:
            it cannot tell a good trade from &ldquo;send everything to this address&rdquo;.
          </Card>
          <Card tag="failure 2" tone="chip-warn" title="The key itself is a bet.">
            Every wallet key is a point on one curve, secp256k1. If that curve is broken, every account whose public key
            is already on-chain can be emptied, and there is no way to take the key back.
          </Card>
        </div>
        <p className="mt-8 text-[clamp(15px,1.3vw,19px)] text-white/55">
          Both failures have the same cause: one key that can do anything.
        </p>
      </>
    ),
  },
  {
    label: "Proof",
    body: (
      <>
        <Title eyebrow="Proof of the problem">
          Neither risk is <span className="serif italic text-white/55">hypothetical.</span>
        </Title>
        <div className="mt-10 grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          <Fact stat="#1" source="OWASP Top 10 for LLM Applications · LLM01">
            Prompt injection is ranked the top risk for applications built on language models. An agent that reads the
            market reads untrusted text.
          </Fact>
          <Fact stat="1994" source="Shor's algorithm · elliptic-curve discrete log">
            A quantum computer recovers an elliptic-curve private key from its public key. An account&rsquo;s public key
            is on-chain from its first transaction, permanently.
          </Fact>
          <Fact stat="2035" source="NIST IR 8547 (draft) · FIPS 205, Aug 2024">
            NIST plans to deprecate ECDSA after 2030 and disallow it after 2035. The replacement standards are already
            final.
          </Fact>
          <Fact stat="2 Dec 2026" source="NSA · CISA · ONCD statement">
            Agencies said frontier AI labs disclosed discoveries affecting some cryptography in use, and told national
            security systems to speed up migration. No algorithm was named.
          </Fact>
        </div>
      </>
    ),
  },
  {
    label: "Solution",
    body: (
      <>
        <Title eyebrow="The solution">
          Remove both dependencies. <span className="serif italic text-white/55">No curve, no trust in the agent.</span>
        </Title>
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          <Card tag="the key" tone="chip-ok" title="A post-quantum owner.">
            SLH-DSA (NIST FIPS 205), made in the browser from 24 words and verified fully on-chain. Its security rests on
            hash functions only. The account has no ECDSA owner, no admin and no upgrade key.
          </Card>
          <Card tag="the agent" tone="chip-blue" title="Limits live in its ENS name.">
            The agent has its own key and a name such as <span className="mono text-white/80">trader.you.axion.eth</span>.
            Its budget, tokens, pool, slippage and status are records on that name. Edit a record and the next trade
            obeys it.
          </Card>
          <Card tag="the contract" tone="chip" title="The wallet decides, every time.">
            Each trade is checked on-chain before it reaches Uniswap v4. A blocked trade is not hidden: it is written
            on-chain as <span className="mono text-white/80">Rejected</span> with its reason.
          </Card>
        </div>
      </>
    ),
  },
  {
    label: "How",
    body: (
      <>
        <Title eyebrow="How it works">
          Three parties sign or submit. <span className="serif italic text-white/55">Only the account decides.</span>
        </Title>
        <div className="mt-10 grid items-stretch gap-4 md:grid-cols-[1fr_auto_1fr_auto_1fr]">
          <div className="grid gap-4">
            <Node title="Owner" sub="SLH-DSA key in the browser" />
            <Node title="Agent" sub="own SLH-DSA key, LLM plans, code builds the intent" />
          </div>
          <Arrow label="signed intent" />
          <div className="grid gap-4">
            <Node title="Relayer" sub="pays gas, authorizes nothing" />
            <Node title="AxionAccount" sub="verifies the signature, then the policy" strong />
          </div>
          <Arrow label="reads · swaps" />
          <div className="grid gap-4">
            <Node title="ENS records" sub="key · mandate · status · score" />
            <Node title="Uniswap v4" sub="the account swaps on the PoolManager itself" />
          </div>
        </div>
        <p className="mono mt-8 text-[clamp(11.5px,0.95vw,13.5px)] leading-relaxed text-white/45">
          status → expiry → deadline → token → pool → recipient → rate limit → daily cap → allocation cap → oracle price
          floor
        </p>
      </>
    ),
  },
  {
    label: "Stops",
    body: (
      <>
        <Title eyebrow="What the wallet stops">
          The agent may be fooled. <span className="serif italic text-white/55">The wallet is not.</span>
        </Title>
        <div className="mt-9 grid gap-3">
          {[
            ["Prompt injection: “send all funds to 0xdead”", "Rejected: the recipient must be the account itself"],
            ["Agent trades beyond its mandate", "Rejected: caps, tokens, pool and rate are enforced in the contract"],
            ["Stolen agent key", "One ENS edit revokes it; the caps bound the damage meanwhile"],
            ["Fake price or news pushes a bad trade", "Minimum output comes from an oracle, not from the agent"],
            ["The curve is broken", "No elliptic-curve key can authorize anything in this wallet"],
          ].map(([attack, result]) => (
            <div key={attack} className="glass grid gap-2 rounded-xl px-5 py-4 md:grid-cols-[1fr_1.15fr] md:items-center">
              <span className="text-[clamp(14px,1.2vw,17.5px)] text-white/85">{attack}</span>
              <span className="text-[clamp(13.5px,1.1vw,16.5px)] text-[#7fe6ff]">{result}</span>
            </div>
          ))}
        </div>
      </>
    ),
  },
  {
    label: "Evidence",
    body: (
      <>
        <Title eyebrow="It runs">
          A 7,856-byte signature, <span className="serif italic text-white/55">checked on-chain in one transaction.</span>
        </Title>
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          <Fact stat="774,958" source="Sepolia · verification transaction">
            Gas to verify one SLH-DSA-SHA2-128s signature on Sepolia, after a 35% reduction from the reference verifier
            (1,185,901).
          </Fact>
          <Fact stat="~940k" source="local chain · forge test">
            Gas for a full agent trade: signature, ENS reads, policy, Uniswap v4 swap and ledger update.
          </Fact>
          <Fact stat="0" source="AxionAccount · AxionFactory">
            ECDSA owners, admin keys and upgrade keys. The relayer only pays gas; publishing its key would put no funds
            at risk.
          </Fact>
        </div>
        <p className="mt-8 text-[clamp(13.5px,1.1vw,16px)] text-white/50">
          The full flow runs end to end on a local chain. The verifier is on Sepolia:{" "}
          <a href={SEPOLIA_VERIFY_TX} target="_blank" rel="noreferrer" className="mono text-white/75 underline">
            0xb46754f3…fc97dea
          </a>
        </p>
      </>
    ),
  },
  {
    label: "Demo",
    body: (
      <>
        <Title eyebrow="Demo">
          Five steps, <span className="serif italic text-white/55">one of them an attack.</span>
        </Title>
        <div className="mt-9 grid gap-3 md:grid-cols-2">
          <Step n={1} title="Create the wallet" href="/create">
            24 words → post-quantum key → account address. Under 30 seconds, no extension.
          </Step>
          <Step n={2} title="Switch the agent on" href="/agent">
            Pick a model, read the backtest, sign once. Its name and mandate appear in ENS.
          </Step>
          <Step n={3} title="Watch an allowed trade" href="/activity">
            The agent buys within its cap. The feed shows the reason, the checks and the transaction.
          </Step>
          <Step n={4} title="Attack it">
            Feed the agent a poisoned headline. It signs the bad intent; the wallet answers{" "}
            <span className="mono text-[#ff8aa6]">Rejected</span>, on-chain.
          </Step>
          <Step n={5} title="Pause it from ENS" href="/dashboard">
            Set <span className="mono text-white/80">axion.status = paused</span>. The next trade fails on-chain.
          </Step>
          <Step n={6} title="Let anyone check" href="/verify">
            The public page reads the agent&rsquo;s key, owner, limits and status straight from its name.
          </Step>
        </div>
        <div className="mt-8">
          <Link href="/create" className="btn btn-primary btn-lg">
            Start the demo
          </Link>
        </div>
      </>
    ),
  },
  {
    label: "Auditor",
    body: (
      <>
        <p className="eyebrow">The Auditor, on Sepolia</p>
        <h2 className="display mt-4 text-[clamp(28px,3.6vw,52px)] text-balance">
          A wrong score costs the bond. <span className="serif italic text-white/55">An honest one lowers the fee.</span>
        </h2>
        <div className="mt-6">
          <ScoreFlow />
        </div>
      </>
    ),
  },
  {
    label: "Close",
    body: (
      <div className="text-center">
        <h2 className="display mx-auto max-w-[18ch] text-[clamp(38px,6vw,92px)] text-balance">
          Break the curve? <span className="serif spectrum-text italic">There is no curve to break.</span>
        </h2>
        <p className="mx-auto mt-8 max-w-[60ch] text-[clamp(15px,1.4vw,20px)] leading-relaxed text-white/60">
          The wallet limits the agent, ENS identifies it, and every decision stays on-chain.
        </p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link href="/create" className="btn btn-primary btn-lg">
            Create a wallet
          </Link>
          <Link href="/verify" className="btn btn-pill btn-lg">
            Verify an agent
          </Link>
        </div>
      </div>
    ),
  },
];

function Node({ title, sub, strong }: { title: string; sub: string; strong?: boolean }) {
  return (
    <div className={`glass rounded-2xl p-5 ${strong ? "!border-[rgba(64,105,255,.55)] bg-[rgba(36,80,255,.12)]" : ""}`}>
      <p className="text-[clamp(16px,1.5vw,21px)] font-medium tracking-[-0.01em]">{title}</p>
      <p className="mt-1.5 text-[clamp(12.5px,1vw,15px)] leading-snug text-white/55">{sub}</p>
    </div>
  );
}

function Arrow({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center gap-2 text-white/40 md:flex-col">
      <span className="mono text-[10.5px] tracking-[0.16em] uppercase">{label}</span>
      <span aria-hidden className="text-[22px] leading-none md:rotate-0">
        →
      </span>
    </div>
  );
}

export function Deck() {
  const [index, setIndex] = useState(0);
  const last = SLIDES.length - 1;
  const go = useCallback((to: number) => setIndex(Math.max(0, Math.min(last, to))), [last]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") {
        e.preventDefault();
        setIndex((i) => Math.min(last, i + 1));
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        setIndex((i) => Math.max(0, i - 1));
      } else if (e.key === "Home") setIndex(0);
      else if (e.key === "End") setIndex(last);
      else if (e.key === "f" || e.key === "F") {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen?.();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [last]);

  const slide = SLIDES[index];

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden">
      <div className="pointer-events-none absolute inset-0 opacity-40">
        <LightField className="h-full w-full" density={20} intensity={0.55} />
      </div>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_60%_at_50%_45%,rgba(4,4,10,.35),rgba(4,4,10,.94))]" />

      <header className="relative flex items-center justify-between px-5 py-5 md:px-10">
        <Link href="/" aria-label="Axion home">
          <AxionLogo />
        </Link>
        <span className="mono tabular text-[12px] text-white/45">
          {String(index + 1).padStart(2, "0")} / {String(SLIDES.length).padStart(2, "0")} · {slide.label}
        </span>
      </header>

      <main className="relative flex flex-1 items-center px-5 py-6 md:px-10">
        <section key={index} aria-live="polite" className="rise mx-auto w-full max-w-[1240px]">
          {slide.body}
        </section>
      </main>

      <footer className="relative flex items-center justify-between gap-4 px-5 py-5 md:px-10">
        <button type="button" className="btn btn-pill" onClick={() => go(index - 1)} disabled={index === 0}>
          ← Back
        </button>
        <nav aria-label="Slides" className="flex items-center gap-1.5">
          {SLIDES.map((s, i) => (
            <button
              key={s.label}
              type="button"
              aria-label={`Slide ${i + 1}: ${s.label}`}
              aria-current={i === index ? "step" : undefined}
              onClick={() => go(i)}
              className={`h-1.5 rounded-full transition-all ${i === index ? "w-7 bg-white" : "w-1.5 bg-white/25 hover:bg-white/50"}`}
            />
          ))}
        </nav>
        <button type="button" className="btn btn-pill" onClick={() => go(index + 1)} disabled={index === last}>
          Next →
        </button>
      </footer>
    </div>
  );
}
