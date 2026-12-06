"use client";

import Link from "next/link";
import { useState } from "react";
import { FeedDetail, FeedRow } from "@/components/app/feed";
import { PopupHome } from "@/components/popup/home";
import { Orbit } from "@/components/fx/orbit";
import { CopyButton, Meter } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { api } from "@/lib/api";
import { useApi, useMergedDecisions } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { usd, useAxion } from "@/lib/store";
import { useExtensionSurface } from "@/lib/surface";
import type { AccountInfo, Agent, AgentDetail, ChainConfig, Decision } from "@/lib/types";

export default function Dashboard() {
  return useExtensionSurface() ? <PopupHome /> : <DashboardDesk />;
}

function DashboardDesk() {
  const wallet = useAxion((s) => s.wallet)!;
  const setWallet = useAxion((s) => s.setWallet);
  const chain = useApi<ChainConfig>("/chain", { pub: true });
  const info = useApi<AccountInfo>("/account", { every: 10_000 });
  const list = useApi<Agent[]>("/agents", { every: 10_000 });
  const agents = list.data ?? [];
  const main = agents.find((a) => a.status === "active") ?? agents.find((a) => a.status !== "revoked") ?? null;
  const detail = useApi<AgentDetail>(main ? `/agents/${main.id}` : null, { every: 10_000 });
  const feed = useMergedDecisions(agents);
  const [selected, setSelected] = useState<Decision | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const a = info.data;
  const ethUsd = a?.ethUsd ?? detail.data?.markPrice ?? null;
  const usdc = a?.balances?.usdc.amount ?? 0;
  const weth = a?.balances?.weth.amount ?? 0;
  const onChain = !!a?.live && a.deployed;
  const total = onChain ? usdc + weth * (ethUsd ?? 0) : (detail.data?.stats.equityUsd ?? 0);
  const active = main?.status === "active";
  const executed = feed.filter((f) => f.verdict === "executed").length;
  const rejected = feed.filter((f) => f.verdict === "rejected").length;
  const spent = main ? Number(main.state.ledger.spentToday) / 1e6 : 0;

  async function run(label: string, work: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      info.reload();
    }
  }

  const deploy = () =>
    run("Deploying…", async () => {
      const r = await api<{ tx: string; ensName: string }>("/account/deploy", { body: { label: wallet.label } });
      setWallet({ ...wallet, ens: r.ensName, deployTx: r.tx });
    });

  return (
    <div className="mx-auto max-w-[1320px]">
      <section className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
        <div className="rise flex flex-col justify-between gap-10 pt-4">
          <div>
            <p className="eyebrow">{onChain ? "Portfolio · on-chain" : "Portfolio · paper"}</p>
            <p className="display tabular mt-4 text-[clamp(52px,6.6vw,104px)]">
              {usd(total, 2).replace(/\.(\d+)$/, "")}
              <span className="text-white/35">.{usd(total).split(".")[1]}</span>
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-white/55">
              {onChain ? (
                <>
                  <span className="mono tabular">{usdc.toLocaleString(undefined, { maximumFractionDigits: 2 })} USDC</span>
                  <span className="mono tabular">{weth.toFixed(4)} WETH</span>
                </>
              ) : (
                <span>{main ? `${main.name}'s paper equity` : "No agent yet"}</span>
              )}
              <span className="mono">{short(wallet.address, 8, 6)}</span>
              <CopyButton value={wallet.address} label="Copy address" />
            </div>
            {a?.live && !a.deployed ? (
              <div className="panel mt-6 flex flex-wrap items-center justify-between gap-4 p-4">
                <p className="text-[13.5px] text-white/70">
                  The chain is connected and your account isn&apos;t deployed yet.
                </p>
                <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => void deploy()}>
                  {busy ?? `Deploy ${wallet.label}.${chain.data?.deployment?.rootName ?? "axion.eth"}`} <Icon name="arrow-right" size={14} />
                </button>
              </div>
            ) : null}
            {error ? (
              <p className="mt-3 text-[13px] text-[#ff8aa6]" role="alert">
                {error}
              </p>
            ) : null}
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
              <Link href="/swap" className="btn btn-primary btn-lg w-full sm:w-[170px]">
                Swap <Icon name="swap" size={15} />
              </Link>
              <Link href="/agent" className="btn btn-dark btn-lg w-full sm:w-[170px]">
                {main ? "Agent" : "Create agent"} <Icon name="chip" size={15} className="text-white/50" />
              </Link>
              {chain.data?.faucet && onChain ? (
                <button type="button" className="btn btn-dark btn-lg w-full sm:w-[170px]" disabled={!!busy} onClick={() => void run("Minting…", () => api("/account/faucet", { method: "POST" }))}>
                  {busy === "Minting…" ? busy : "Test tokens"} <Icon name="download" size={15} className="text-white/50" />
                </button>
              ) : (
                <Link href="/verify" className="btn btn-dark btn-lg w-full sm:w-[170px]">
                  Verifier <Icon name="eye" size={15} className="text-white/50" />
                </Link>
              )}
            </div>
          </div>
        </div>

        <div className="panel rise overflow-hidden" style={{ animationDelay: "90ms" }}>
          <div className="panel-head">
            <div className="min-w-0">
              <p className="eyebrow">Agent</p>
              <p className="mono mt-1 truncate text-[13px]">
                {main ? (main.mode === "live" ? `${main.ensLabel}.${a?.ensName ?? wallet.ens}` : `${main.name} · paper`) : "none yet"}
              </p>
            </div>
            {main ? (
              <span className={`chip ${active ? "chip-ok" : "chip-warn"}`}>
                <span className={`dot ${active ? "dot-pulse" : ""}`} /> {main.status}
              </span>
            ) : (
              <span className="chip">off</span>
            )}
          </div>
          <div className="grid items-center gap-2 p-4 sm:grid-cols-[1fr_200px]">
            <div className="relative mx-auto w-full max-w-[330px]">
              <Orbit
                coreSize="42%"
                dim={!active}
                core={
                  main ? (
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
              {main ? (
                <>
                  <div>
                    <div className="flex items-baseline justify-between">
                      <p className="eyebrow">Spent today</p>
                      <p className="mono tabular text-[12px] text-white/70">
                        {usd(spent)} / ${main.config.dailyCapUsd}
                      </p>
                    </div>
                    <div className="mt-2.5">
                      <Meter value={spent} max={main.config.dailyCapUsd} />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="chip">USDC ⇄ WETH</span>
                    <span className="chip">{main.config.maxSlippageBps / 100}% max slip</span>
                    <span className="chip">{main.plan ? main.plan.strategy.replace(/_/g, " ") : "no plan"}</span>
                  </div>
                  {detail.data ? (
                    <div>
                      <p className="eyebrow">Equity</p>
                      <p className="mt-1.5 text-[14px]">
                        {usd(detail.data.stats.equityUsd)}
                        <span className={`mono ml-2 ${detail.data.stats.realizedPnlUsd >= 0 ? "text-[var(--cyan)]" : "text-[#ff8aa6]"}`}>
                          {detail.data.stats.realizedPnlUsd >= 0 ? "+" : ""}
                          {usd(detail.data.stats.realizedPnlUsd)}
                        </span>
                      </p>
                    </div>
                  ) : null}
                  <Link href="/agent" className="btn btn-dark">
                    Open agent <Icon name="arrow-right" size={13} className="text-white/50" />
                  </Link>
                </>
              ) : (
                <>
                  <p className="text-[13.5px] leading-relaxed text-white/60">
                    Give an agent a mandate. It trades USDC/WETH under limits stored in its ENS name.
                  </p>
                  <Link href="/agent" className="btn btn-primary">
                    Create agent <Icon name="arrow-right" size={14} />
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
              <p className="text-[14px]">Latest decisions</p>
              {active ? (
                <span className="chip chip-ok !h-5 !text-[10.5px]">
                  <span className="dot dot-pulse" /> running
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
                <FeedRow key={`${f.agentId}-${f.id}`} item={f} onSelect={setSelected} agentName={agents.length > 1 ? agents.find((x) => x.id === f.agentId)?.name : undefined} />
              ))}
            </div>
          ) : (
            <div className="grid place-items-center px-6 py-16 text-center">
              <p className="serif text-[26px] text-white/70">Quiet so far.</p>
              <p className="mt-2 max-w-[340px] text-[13px] text-white/45">
                Create an agent and start it. Every plan, trade and refusal lands here with its reason.
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-6">
          <div className="panel rise" style={{ animationDelay: "220ms" }}>
            <div className="panel-head">
              <p className="text-[14px]">Assets</p>
              <span className="mono text-[11px] text-white/40">{ethUsd ? `ETH ${usd(ethUsd)}` : "—"}</span>
            </div>
            {onChain ? (
              <ul className="p-2">
                {[
                  { sym: "USDC", amt: usdc, val: usdc, hue: "#2450ff" },
                  { sym: "WETH", amt: weth, val: weth * (ethUsd ?? 0), hue: "#ff3dbd" },
                ].map((x) => (
                  <li key={x.sym} className="flex items-center gap-3 rounded-lg px-3 py-3">
                    <span
                      className="grid h-9 w-9 place-items-center rounded-full text-[10px] mono"
                      style={{ background: `radial-gradient(circle at 35% 30%, #fff8, ${x.hue} 45%, #000 110%)`, boxShadow: `0 0 20px ${x.hue}66` }}
                    >
                      {x.sym[0]}
                    </span>
                    <span className="flex-1">
                      <span className="block text-[14px]">{x.sym}</span>
                      <span className="mono tabular block text-[11.5px] text-white/45">
                        {x.sym === "USDC" ? x.amt.toLocaleString(undefined, { maximumFractionDigits: 2 }) : x.amt.toFixed(4)}
                      </span>
                    </span>
                    <span className="tabular text-[14px]">{usd(x.val)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 py-6 text-[13px] text-white/45">
                {a?.live ? "Deploy the account to hold tokens." : "No chain connected: balances appear once the server has one."}
              </p>
            )}
          </div>

          <div className="panel rise p-5" style={{ animationDelay: "280ms" }}>
            <p className="eyebrow">Who can change what</p>
            <ul className="mt-4 grid gap-2.5 text-[12.5px]">
              {[
                ["Funds, agent key, policy, status", "you (SLH-DSA)"],
                ["axion.lastAction, self-pause", "agent"],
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
