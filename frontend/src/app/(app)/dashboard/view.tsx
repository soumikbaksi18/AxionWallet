"use client";

import Link from "next/link";
import { useState } from "react";
import { FeedDetail, FeedRow } from "@/components/app/feed";
import { Orbit } from "@/components/fx/orbit";
import { CopyButton, Meter, Switch } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { runAgentOnce } from "@/lib/engine";
import { useNow } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { dayKey, ETH_USD, usd, useAxion, type FeedItem } from "@/lib/store";

export default function Dashboard() {
  const wallet = useAxion((s) => s.wallet)!;
  const agent = useAxion((s) => s.agent);
  const feed = useAxion((s) => s.feed);
  const balances = useAxion((s) => s.balances);
  const spent = useAxion((s) => s.spent);
  const score = useAxion((s) => s.score);
  const setAgentStatus = useAxion((s) => s.setAgentStatus);
  const now = useNow();
  const [selected, setSelected] = useState<FeedItem | null>(null);

  const total = balances.USDC + balances.WETH * ETH_USD;
  const spentToday = now && spent.day === dayKey(now) ? spent.usd : 0;
  const executed = feed.filter((f) => f.verdict === "executed").length;
  const rejected = feed.length - executed;
  const active = agent?.status === "active";

  return (
    <div className="mx-auto max-w-[1320px]">
      <section className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
        {/* portfolio */}
        <div className="rise flex flex-col justify-between gap-10 pt-4">
          <div>
            <p className="eyebrow">Portfolio · Sepolia</p>
            <p className="display tabular mt-4 text-[clamp(52px,6.6vw,104px)]">
              {usd(total, 2).replace(/\.(\d+)$/, "")}
              <span className="text-white/35">.{usd(total).split(".")[1]}</span>
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-white/55">
              <span className="mono tabular">{balances.USDC.toLocaleString(undefined, { maximumFractionDigits: 2 })} USDC</span>
              <span className="mono tabular">{balances.WETH.toFixed(4)} WETH</span>
              <span className="mono">{short(wallet.address, 8, 6)}</span>
              <CopyButton value={wallet.address} label="Copy address" />
            </div>
          </div>

          <div className="flex flex-col gap-5">
            <div className="inline-flex w-fit flex-col gap-2">
              <span className="flex items-center gap-2.5 text-[14px] text-white">
                <span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--blue)] shadow-[0_0_24px_rgba(36,80,255,.8)]">
                  <Icon name="shield" size={14} />
                </span>
                No ECDSA key exists for this wallet
              </span>
              <span className="spectrum-line" />
              <span className="text-[12px] text-white/45">
                Owner: SLH-DSA-SHA2-128s · {short(wallet.pqPub, 8, 6)} · relayer pays gas only
              </span>
            </div>
            <div className="flex flex-wrap gap-[3px]">
              <Link href="/swap" className="btn btn-primary btn-lg w-[170px]">
                Swap <Icon name="swap" size={15} />
              </Link>
              <Link href="/agent" className="btn btn-dark btn-lg w-[170px]">
                {agent ? "Agent mandate" : "Spawn agent"} <Icon name="chip" size={15} className="text-white/50" />
              </Link>
              <Link href="/verify" className="btn btn-dark btn-lg w-[170px]">
                Verifier <Icon name="eye" size={15} className="text-white/50" />
              </Link>
            </div>
          </div>
        </div>

        {/* agent core */}
        <div className="panel rise overflow-hidden" style={{ animationDelay: "90ms" }}>
          <div className="panel-head">
            <div className="min-w-0">
              <p className="eyebrow">Agent</p>
              <p className="mono mt-1 truncate text-[13px]">{agent ? agent.ens : `trader.${wallet.label}.axion.eth`}</p>
            </div>
            {agent && agent.status !== "revoked" ? (
              <div className="flex items-center gap-3">
                <span className={`chip ${active ? "chip-ok" : "chip-warn"}`}>
                  <span className={`dot ${active ? "dot-pulse" : ""}`} /> {agent.status}
                </span>
                <Switch label="Agent active" checked={active} onChange={(v) => setAgentStatus(v ? "active" : "paused")} />
              </div>
            ) : (
              <span className="chip">{agent ? "revoked" : "off"}</span>
            )}
          </div>
          <div className="grid items-center gap-2 p-4 sm:grid-cols-[1fr_200px]">
            <div className="relative mx-auto w-full max-w-[330px]">
              <Orbit
                coreSize="42%"
                dim={!active}
                core={
                  agent ? (
                    <div>
                      <p className="serif text-[34px] leading-none">{executed}</p>
                      <p className="eyebrow mt-1.5 !text-[8.5px]">executed</p>
                      <p className="mono mt-2 text-[11px] text-[#ff8aa6]">{rejected} blocked</p>
                    </div>
                  ) : (
                    <p className="serif px-3 text-[20px] text-white/70">No agent</p>
                  )
                }
                nodes={
                  active
                    ? [
                        { radius: 0.66, duration: 22, content: <span className="orbit-glyph !h-9 !w-9 !text-[8.5px]">USDC</span> },
                        { radius: 0.66, duration: 22, delay: -11, content: <span className="orbit-glyph !h-9 !w-9 !text-[8.5px]">WETH</span> },
                        { radius: 0.9, duration: 40, delay: -14, content: <span className="orbit-glyph !h-9 !w-9 !text-[8.5px]">v4</span> },
                      ]
                    : []
                }
              />
            </div>
            <div className="flex flex-col gap-5 px-2 pb-2">
              {agent ? (
                <>
                  <div>
                    <div className="flex items-baseline justify-between">
                      <p className="eyebrow">Spent today</p>
                      <p className="mono tabular text-[12px] text-white/70">
                        {usd(spentToday)} / ${agent.mandate.dailyCapUsd}
                      </p>
                    </div>
                    <div className="mt-2.5">
                      <Meter value={spentToday} max={agent.mandate.dailyCapUsd} />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="chip">{agent.mandate.tokens.join(" ⇄ ")}</span>
                    <span className="chip">{agent.mandate.maxSlippageBps / 100}% max slip</span>
                    <span className="chip">{agent.mandate.expiryDays}d expiry</span>
                  </div>
                  <div>
                    <p className="eyebrow">Uniswap fee (from ScoreBond)</p>
                    <p className="mt-1.5 text-[14px]">
                      {score.tier === "slashed" ? "Blocked · slashed" : score.tier === "unscored" ? "Unscored" : `Tier ${score.tier}`}
                      <span className="mono ml-2 text-white/50">{score.feeBps === null ? "—" : `${(score.feeBps / 100).toFixed(2)}%`}</span>
                    </p>
                  </div>
                  {agent.status !== "revoked" ? (
                    <button type="button" className="btn btn-dark" onClick={() => runAgentOnce()}>
                      Run one intent now <Icon name="bolt" size={13} className="text-white/50" />
                    </button>
                  ) : null}
                </>
              ) : (
                <>
                  <p className="text-[13.5px] leading-relaxed text-white/60">
                    Give an agent a key and a mandate. It trades USDC/WETH under limits stored in its ENS name.
                  </p>
                  <Link href="/agent" className="btn btn-primary">
                    Spawn agent <Icon name="arrow-right" size={14} />
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="mt-6 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="panel rise overflow-hidden" style={{ animationDelay: "160ms" }}>
          <div className="panel-head">
            <div className="flex items-center gap-3">
              <p className="text-[14px]">Live feed</p>
              {active ? (
                <span className="chip chip-ok !h-5 !text-[10.5px]">
                  <span className="dot dot-pulse" /> streaming
                </span>
              ) : null}
            </div>
            <Link href="/activity" className="flex items-center gap-1.5 text-[12px] text-white/50 hover:text-white">
              All activity <Icon name="arrow-up-right" size={12} />
            </Link>
          </div>
          {feed.length ? (
            <div>
              {feed.slice(0, 7).map((f) => (
                <FeedRow key={f.id} item={f} onSelect={setSelected} />
              ))}
            </div>
          ) : (
            <div className="grid place-items-center px-6 py-16 text-center">
              <p className="serif text-[26px] text-white/70">Quiet so far.</p>
              <p className="mt-2 max-w-[340px] text-[13px] text-white/45">
                Spawn an agent or make a swap. Every action lands here as executed or rejected, with the reason.
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-6">
          <div className="panel rise" style={{ animationDelay: "220ms" }}>
            <div className="panel-head">
              <p className="text-[14px]">Assets</p>
              <span className="mono text-[11px] text-white/40">ETH {usd(ETH_USD)}</span>
            </div>
            <ul className="p-2">
              {[
                { sym: "USDC", amt: balances.USDC, val: balances.USDC, hue: "#2450ff" },
                { sym: "WETH", amt: balances.WETH, val: balances.WETH * ETH_USD, hue: "#ff3dbd" },
              ].map((a) => (
                <li key={a.sym} className="flex items-center gap-3 rounded-lg px-3 py-3">
                  <span
                    className="grid h-9 w-9 place-items-center rounded-full text-[10px] mono"
                    style={{ background: `radial-gradient(circle at 35% 30%, #fff8, ${a.hue} 45%, #000 110%)`, boxShadow: `0 0 20px ${a.hue}66` }}
                  >
                    {a.sym[0]}
                  </span>
                  <span className="flex-1">
                    <span className="block text-[14px]">{a.sym}</span>
                    <span className="mono tabular block text-[11.5px] text-white/45">
                      {a.sym === "USDC" ? a.amt.toLocaleString(undefined, { maximumFractionDigits: 2 }) : a.amt.toFixed(4)}
                    </span>
                  </span>
                  <span className="tabular text-[14px]">{usd(a.val)}</span>
                </li>
              ))}
            </ul>
            <div className="px-5 pb-5">
              <div className="flex h-1.5 overflow-hidden rounded-full">
                <span style={{ width: `${(balances.USDC / total) * 100}%`, background: "#2450ff" }} />
                <span className="flex-1" style={{ background: "#ff3dbd" }} />
              </div>
            </div>
          </div>

          <div className="panel rise p-5" style={{ animationDelay: "280ms" }}>
            <p className="eyebrow">Who can change what</p>
            <ul className="mt-4 grid gap-2.5 text-[12.5px]">
              {[
                ["Funds, agent key, policy, status", "you (SLH-DSA)"],
                ["axion.lastAction", "agent"],
                ["axion.score", "ScoreBond only"],
                ["Upgrade / admin", "nobody"],
              ].map(([what, who]) => (
                <li key={what} className="flex justify-between gap-4 border-b border-white/[0.05] pb-2.5 last:border-0 last:pb-0">
                  <span className="text-white/55">{what}</span>
                  <span className="mono text-white/85">{who}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {selected ? <FeedDetail item={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}
