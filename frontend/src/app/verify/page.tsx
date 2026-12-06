"use client";

import Link from "next/link";
import { useState } from "react";
import { AxionLogo } from "@/components/brand/axion-mark";
import { Prism } from "@/components/fx/prism";
import { HexStream } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { useHydrated, useSigner, wait } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { useAxion } from "@/lib/store";

type Metrics = { pnl: string; drawdown: string; winRate: string; rejections: number; gas: string };

type Profile = {
  ens: string;
  owner: string;
  account: string;
  pqkey: string;
  status: "active" | "paused" | "revoked";
  mandate: string[];
  score: null | {
    tier: string;
    postedBy: string;
    bond: string;
    window: string;
    version: string;
    posted: Metrics;
    recomputed: Metrics;
  };
  fee: string;
};

const DEMO: Profile = {
  ens: "trader.alice.axion.eth",
  owner: "alice.axion.eth",
  account: "0x5a1c9e07b3d24f1a8c6e0b9d7f2a41c3e8d06b72",
  pqkey: "0x7c2e91a0f4d3b8c65e1a09f7d2c4b3a1e9f08d6c5b4a3927e1f0d9c8b7a6f5e4",
  status: "active",
  mandate: ["$50 / day", "USDC ⇄ WETH", "1% max slippage", "expires in 4d"],
  score: {
    tier: "A · pending",
    postedBy: "auditor.axion.eth",
    bond: "0.05 ETH",
    window: "41 min left",
    version: "scoreVersion 1",
    posted: { pnl: "+12.4%", drawdown: "−1.8%", winRate: "71%", rejections: 3, gas: "0.042 ETH" },
    recomputed: { pnl: "+3.1%", drawdown: "−4.6%", winRate: "52%", rejections: 3, gas: "0.042 ETH" },
  },
  fee: "0.05% if finalized",
};

type Phase = "idle" | "rerun" | "diff" | "signing" | "voting" | "slashed" | "match";

const RERUN_STEPS = [
  "Read Executed/Rejected events from registration block 7,412,880",
  "Sample prices every 50 blocks (pinned oracle feed)",
  "Replay 46 intents · realized PnL in USD",
  "Max drawdown · round-trip win rate · gas",
  "Hash payload and compare with posted scoreHash",
];

export default function VerifyPage() {
  const hydrated = useHydrated();
  const wallet = useAxion((s) => s.wallet);
  const agent = useAxion((s) => s.agent);
  const score = useAxion((s) => s.score);
  const setScore = useAxion((s) => s.setScore);

  const [query, setQuery] = useState("");
  const [resolving, setResolving] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [notFound, setNotFound] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [rerunAt, setRerunAt] = useState(0);
  const [votes, setVotes] = useState(0);
  const signer = useSigner();

  const own = hydrated && wallet && agent ? agent.ens : null;

  function ownProfile(): Profile | null {
    if (!wallet || !agent) return null;
    return {
      ens: agent.ens,
      owner: wallet.ens,
      account: wallet.address,
      pqkey: agent.pqPub,
      status: agent.status,
      mandate: [
        `$${agent.mandate.dailyCapUsd} / day`,
        agent.mandate.tokens.join(" ⇄ "),
        `${agent.mandate.maxSlippageBps / 100}% max slippage`,
        `${agent.mandate.expiryDays}-day mandate`,
      ],
      score: null,
      fee: score.feeBps === null ? "blocked (slashed)" : `${(score.feeBps / 100).toFixed(2)}% (${score.tier === "unscored" ? "unscored" : `tier ${score.tier}`})`,
    };
  }

  async function resolve(name: string) {
    const n = name.trim().toLowerCase();
    if (!n) return;
    setQuery(n);
    setResolving(true);
    setProfile(null);
    setNotFound(null);
    setPhase("idle");
    setVotes(0);
    await wait(1100);
    setResolving(false);
    if (n === DEMO.ens) setProfile(DEMO);
    else if (own && n === own) setProfile(ownProfile());
    else setNotFound(n);
  }

  async function rerun() {
    setPhase("rerun");
    for (let i = 1; i <= RERUN_STEPS.length; i++) {
      await wait(650);
      setRerunAt(i);
    }
    await wait(400);
    setPhase(profile?.score ? "diff" : "match");
  }

  async function challenge() {
    setPhase("signing");
    await signer.sign(1500);
    signer.reset();
    setPhase("voting");
    for (let v = 1; v <= 3; v++) {
      await wait(900);
      setVotes(v);
    }
    await wait(500);
    setPhase("slashed");
    setProfile((p) => (p ? { ...p, fee: "blocked (slashed)", score: p.score ? { ...p.score, tier: "slashed" } : null } : p));
    if (profile?.ens === own) setScore({ tier: "slashed", final: true, feeBps: null });
  }

  return (
    <div className="relative min-h-dvh">
      <header className="mx-auto flex max-w-[1380px] items-center justify-between px-5 pt-6 md:px-8">
        <Link href="/" aria-label="Axion home">
          <AxionLogo />
        </Link>
        <nav className="segnav">
          <Link href="/">
            Home <Icon name="arrow-left" size={13} className="nav-icon" />
          </Link>
          <Link href="/dashboard" className="is-primary">
            Launch app <Icon name="arrow-up-right" size={14} className="nav-icon" />
          </Link>
        </nav>
      </header>

      <section className="px-3 pt-6 md:px-8">
        <div className="frame mx-auto max-w-[1380px]">
          <div className="frame-screen">
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_80%_at_75%_50%,rgba(36,80,255,.18),transparent_70%)]" />
            <div className="relative grid min-h-[560px] items-center gap-6 p-6 md:p-10 lg:grid-cols-[1.05fr_1fr]">
              <div className="relative z-10">
                <p className="eyebrow flex items-center gap-2 !text-white/70">
                  <Icon name="arrow-right" size={12} /> Public verifier
                </p>
                <h1 className="display mt-6 text-[clamp(42px,5.6vw,84px)]">
                  Don’t trust the agent.
                  <br />
                  <span className="serif">Read it.</span>
                </h1>
                <p className="mt-5 max-w-[440px] text-[14.5px] leading-relaxed text-white/60">
                  Enter any Axion agent name. Its key, owner, limits, status and score come straight from ENS and ScoreBond.
                </p>
                <form
                  className="mt-8 flex max-w-[520px] gap-[3px]"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void resolve(query);
                  }}
                >
                  <div className="relative flex-1">
                    <Icon name="search" size={16} className="absolute top-1/2 left-4 -translate-y-1/2 text-white/40" />
                    <input
                      className="field mono h-12 !rounded-[4px] pl-11 text-[14px]"
                      placeholder="trader.alice.axion.eth"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                    />
                  </div>
                  <button type="submit" className="btn btn-primary btn-lg !h-12 w-[130px]" disabled={resolving}>
                    Resolve <Icon name="arrow-right" size={14} />
                  </button>
                </form>
                <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px] text-white/45">
                  Try
                  <button type="button" className="chip mono hover:border-white/30" onClick={() => void resolve(DEMO.ens)}>
                    {DEMO.ens}
                  </button>
                  {own ? (
                    <button type="button" className="chip chip-blue mono" onClick={() => void resolve(own)}>
                      {own}
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="relative grid place-items-center">
                <Prism size={170} />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1380px] px-5 pt-10 pb-24 md:px-8">
        {resolving ? (
          <div className="panel scan relative overflow-hidden p-8">
            <p className="shimmer text-[15px]">Resolving {query} from ENS…</p>
            <p className="mono mt-2 text-[12px] text-white/40">text records · axion.pqkey · axion.policy · axion.status · axion.score</p>
          </div>
        ) : null}

        {notFound ? (
          <div className="panel fade p-8">
            <p className="text-[16px]">
              No Axion agent at <span className="mono">{notFound}</span>.
            </p>
            <p className="mt-2 text-[13px] text-white/45">The name has no axion.pqkey record, or it doesn’t resolve on Sepolia.</p>
          </div>
        ) : null}

        {profile ? (
          <div className="grid gap-5">
            <div className="grid gap-5 lg:grid-cols-3">
              <Card title="Identity" delay={0}>
                <p className="text-[20px] tracking-[-0.02em]">{profile.ens}</p>
                <KV k="Owner" v={profile.owner} />
                <KV k="Account" v={short(profile.account, 8, 6)} />
                <KV k="Agent key" v={`SLH-DSA · ${short(profile.pqkey, 6, 4)}`} />
              </Card>
              <Card title="Mandate" delay={70}>
                <div className="flex flex-wrap gap-1.5">
                  {profile.mandate.map((m) => (
                    <span key={m} className="chip">
                      {m}
                    </span>
                  ))}
                </div>
                <KV k="Recipient" v="must equal account" />
                <KV k="minOut" v="from oracle" />
              </Card>
              <Card title="Status" delay={140}>
                <span className={`chip self-start !h-8 !px-3.5 !text-[13px] ${profile.status === "active" ? "chip-ok" : profile.status === "paused" ? "chip-warn" : "chip-bad"}`}>
                  <span className={`dot ${profile.status === "active" ? "dot-pulse" : ""}`} /> {profile.status}
                </span>
                <KV k="Score tier" v={profile.score?.tier ?? "unscored"} />
                <KV k="Uniswap fee" v={profile.fee} accent={profile.fee.startsWith("blocked")} />
              </Card>
            </div>

            <div className="panel rise overflow-hidden" style={{ animationDelay: "200ms" }}>
              <div className="panel-head">
                <p className="flex items-center gap-2.5 text-[14px]">
                  <Icon name="scale" size={15} className="text-white/50" /> ScoreBond
                </p>
                {profile.score ? (
                  <span className="mono text-[11.5px] text-white/45">
                    posted by {profile.score.postedBy} · bond {profile.score.bond} · {profile.score.window}
                  </span>
                ) : (
                  <span className="mono text-[11.5px] text-white/45">no score posted</span>
                )}
              </div>

              <div className="grid gap-8 p-5 lg:grid-cols-[1fr_1fr]">
                <div>
                  {profile.score ? (
                    <table className="w-full text-[13px]">
                      <thead>
                        <tr className="text-left text-white/40">
                          <th className="pb-3 font-normal">Metric</th>
                          <th className="pb-3 font-normal">Posted</th>
                          <th className="pb-3 font-normal">{phase === "idle" || phase === "rerun" ? "Re-run" : "Your re-run"}</th>
                        </tr>
                      </thead>
                      <tbody className="mono">
                        {(
                          [
                            ["Realized PnL", "pnl"],
                            ["Max drawdown", "drawdown"],
                            ["Win rate", "winRate"],
                            ["Rejections", "rejections"],
                            ["Gas spent", "gas"],
                          ] as const
                        ).map(([label, key]) => {
                          const a = String(profile.score!.posted[key]);
                          const b = String(profile.score!.recomputed[key]);
                          const shown = phase !== "idle" && phase !== "rerun";
                          return (
                            <tr key={key} className="border-t border-white/[0.05]">
                              <td className="py-2.5 font-sans text-white/60">{label}</td>
                              <td className="py-2.5">{a}</td>
                              <td className={`py-2.5 ${shown ? (a === b ? "text-[var(--cyan)]" : "text-[#ff8aa6]") : "text-white/25"}`}>
                                {shown ? b : "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <p className="text-[13.5px] leading-relaxed text-white/55">
                      Nobody has posted a score for this agent yet, so its swaps pay the unscored fee. You can still re-run the
                      scorer to see its numbers.
                    </p>
                  )}
                  <p className="mt-4 text-[12px] text-white/40">
                    Open-source scorer · {profile.score?.version ?? "scoreVersion 1"} · runs in your browser
                  </p>
                </div>

                <div className="flex flex-col justify-between gap-6 rounded-xl border border-white/[0.06] bg-black/30 p-5">
                  {phase === "idle" ? (
                    <>
                      <p className="text-[14px] leading-relaxed text-white/70">
                        Re-run the scorer on this agent’s on-chain events. If your result differs from the posted hash, you can
                        challenge with a matching bond.
                      </p>
                      <button type="button" className="btn btn-primary btn-lg w-[220px]" onClick={() => void rerun()}>
                        Re-run scorer <Icon name="refresh" size={14} />
                      </button>
                    </>
                  ) : null}

                  {phase === "rerun" ? (
                    <ul>
                      {RERUN_STEPS.map((s, i) => (
                        <li key={s} className={`flex items-center gap-3 py-1.5 text-[12.5px] ${i < rerunAt ? "text-white/80" : "text-white/25"}`}>
                          {i < rerunAt ? <Icon name="check" size={13} className="text-[var(--cyan)]" /> : <span className="dot text-white/20" />}
                          {s}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {phase === "match" ? (
                    <div className="fade">
                      <p className="flex items-center gap-2 text-[15px] text-[var(--cyan)]">
                        <Icon name="check" size={16} /> Nothing to challenge.
                      </p>
                      <p className="mt-2 text-[13px] text-white/55">
                        {profile.score ? "Your result matches the posted hash." : "No score is posted, so there's nothing to dispute."}
                      </p>
                    </div>
                  ) : null}

                  {phase === "diff" ? (
                    <div className="fade">
                      <p className="flex items-center gap-2 text-[15px] text-[#ff8aa6]">
                        <Icon name="x" size={16} /> Hash mismatch: PnL and drawdown differ.
                      </p>
                      <p className="mt-2 text-[13px] text-white/55">
                        Challenge with a {profile.score?.bond} bond. A 3-of-5 committee resolves it before the window closes.
                      </p>
                      <button type="button" className="btn btn-danger btn-lg mt-5 w-[240px]" onClick={() => void challenge()}>
                        Challenge score <Icon name="scale" size={14} />
                      </button>
                    </div>
                  ) : null}

                  {phase === "signing" ? <HexStream progress={signer.progress ?? 0} seed={signer.seed} /> : null}

                  {phase === "voting" ? (
                    <div className="fade">
                      <p className="text-[14px]">Committee vote · {votes} of 3 needed</p>
                      <div className="mt-4 flex gap-2">
                        {[0, 1, 2, 3, 4].map((i) => (
                          <span
                            key={i}
                            className={`grid h-10 flex-1 place-items-center rounded-md border text-[11px] mono transition ${i < votes ? "border-transparent bg-[rgba(255,90,131,.18)] text-[#ff8aa6]" : "border-white/10 text-white/30"}`}
                          >
                            {i < votes ? "uphold" : "…"}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {phase === "slashed" ? (
                    <div className="fade">
                      <p className="text-[18px] tracking-[-0.02em]">
                        Challenge upheld. <span className="serif text-[#ff8aa6]">Slashed.</span>
                      </p>
                      <div className="mt-4 flex h-2 overflow-hidden rounded-full">
                        <span className="w-[70%]" style={{ background: "linear-gradient(90deg,#2450ff,#8b5cff)" }} />
                        <span className="flex-1" style={{ background: "linear-gradient(90deg,#ff3dbd,#ff7a2f)" }} />
                      </div>
                      <div className="mt-2 flex justify-between text-[12px]">
                        <span className="text-white/70">70% · 0.035 ETH to you</span>
                        <span className="text-white/70">30% · 0.015 ETH to LPs via donate()</span>
                      </div>
                      <p className="mt-4 text-[13px] text-white/55">
                        The agent’s next swap is blocked by AxionAgentHook. Its score was never written to ENS.
                      </p>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {!profile && !resolving && !notFound ? (
          <div className="grid gap-5 md:grid-cols-3">
            {[
              ["Read from ENS", "axion.pqkey, axion.policy and axion.status come from the agent's ENS records. No Axion server in the path."],
              ["Re-run the scorer", "The scorer is open source and deterministic. Run it here on the agent's on-chain events."],
              ["Challenge with a bond", "If the posted score is wrong, bond against it. Upheld: 70% to you, 30% to the pool's LPs."],
            ].map(([t, b], i) => (
              <div key={t} className="panel rise p-6" style={{ animationDelay: `${i * 70}ms` }}>
                <p className="mono text-[11px] text-white/35">0{i + 1}</p>
                <p className="mt-4 text-[18px] tracking-[-0.02em]">{t}</p>
                <p className="mt-2 text-[13.5px] leading-relaxed text-white/50">{b}</p>
              </div>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function Card({ title, delay, children }: { title: string; delay: number; children: React.ReactNode }) {
  return (
    <div className="panel rise flex flex-col gap-4 p-5" style={{ animationDelay: `${delay}ms` }}>
      <p className="eyebrow">{title}</p>
      {children}
    </div>
  );
}

function KV({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-white/[0.05] pt-3 text-[12.5px]">
      <span className="text-white/45">{k}</span>
      <span className={`mono truncate ${accent ? "text-[#ff8aa6]" : "text-white/85"}`}>{v}</span>
    </div>
  );
}
