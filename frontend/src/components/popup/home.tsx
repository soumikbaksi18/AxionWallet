"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FeedDetail } from "@/components/app/feed";
import { Meter } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { changeAgent } from "@/lib/agents";
import { api } from "@/lib/api";
import { useApi, useMergedDecisions } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { usd, useAxion } from "@/lib/store";
import type { AccountInfo, Agent, AgentDetail, ChainConfig, Decision } from "@/lib/types";
import { DecisionRow, EmptyNote, Notice, RevealText, SectionHead, Skeleton } from "./ui";

/** The popup's home: balance, account, quick actions, the running agent and the latest decisions. */
export function PopupHome() {
  const router = useRouter();
  const wallet = useAxion((s) => s.wallet)!;
  const setWallet = useAxion((s) => s.setWallet);
  const chain = useApi<ChainConfig>("/chain", { pub: true });
  const info = useApi<AccountInfo>("/account", { every: 10_000 });
  const list = useApi<Agent[]>("/agents", { every: 10_000 });
  const agents = list.data ?? [];
  const main = agents.find((a) => a.status === "active") ?? agents.find((a) => a.status !== "revoked") ?? null;
  const detail = useApi<AgentDetail>(main ? `/agents/${main.id}` : null, { every: 10_000 });
  const feed = useMergedDecisions(agents, 10);
  const [selected, setSelected] = useState<Decision | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const a = info.data;
  const loading = !a && !info.error;
  const ethUsd = a?.ethUsd ?? detail.data?.markPrice ?? null;
  const usdc = a?.balances?.usdc.amount ?? 0;
  const weth = a?.balances?.weth.amount ?? 0;
  const onChain = !!a?.live && a.deployed;
  const total = onChain ? usdc + weth * (ethUsd ?? 0) : (detail.data?.stats.equityUsd ?? 0);
  const [whole, cents] = usd(total).split(".");
  const ens = a?.ensName ?? wallet.ens;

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
      list.reload();
    }
  }

  function copy() {
    void navigator.clipboard.writeText(wallet.address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  }

  const deploy = () =>
    run("Deploying…", async () => {
      const r = await api<{ tx: string; ensName: string }>("/account/deploy", { body: { label: wallet.label } });
      setWallet({ ...wallet, ens: r.ensName, deployTx: r.tx });
    });

  const toggleAgent = (agent: Agent) => {
    if (agent.mode === "live") return router.push("/agent");
    void run(agent.status === "active" ? "Pausing…" : "Starting…", () =>
      changeAgent(agent, { status: agent.status === "active" ? "paused" : "active" }, null),
    );
  };

  return (
    <div className="pop-stack">
      <section className="pop-card pop-balance">
        <div className="flex items-center justify-between">
          <p className="pop-label">{onChain ? "Portfolio · on-chain" : "Portfolio · paper"}</p>
          <button type="button" className="text-white/45 transition hover:text-white" onClick={() => info.reload()} aria-label="Refresh balances">
            <Icon name="refresh" size={13} />
          </button>
        </div>
        <p className="pop-amount">
          {loading ? (
            <Skeleton w={170} h={34} />
          ) : (
            <>
              <RevealText text={whole} />
              <span className="cents">.{cents}</span>
            </>
          )}
        </p>
        <p className="mono mt-2 flex flex-wrap gap-x-3 text-[11.5px] text-white/55">
          {loading ? (
            <Skeleton w={150} h={11} />
          ) : onChain ? (
            <>
              <span>{usdc.toLocaleString(undefined, { maximumFractionDigits: 2 })} USDC</span>
              <span>{weth.toFixed(4)} WETH</span>
              {ethUsd ? <span className="text-white/35">ETH {usd(ethUsd, 0)}</span> : null}
            </>
          ) : (
            <span>{main ? `${main.name}'s paper equity` : a?.live ? "Account not deployed yet" : "No chain: agents trade on paper"}</span>
          )}
        </p>
        <button type="button" className="pop-account" onClick={copy} title="Copy address">
          <span className="min-w-0">
            <span className="block truncate text-[13px] text-white">{ens}</span>
            <span className="mono block text-[10.5px] text-white/45">{short(wallet.address, 8, 6)}</span>
          </span>
          <span className={`flex shrink-0 items-center gap-1.5 text-[11px] ${copied ? "text-[var(--cyan)]" : "text-white/50"}`}>
            <Icon name={copied ? "check" : "copy"} size={13} />
            {copied ? "Copied" : "Copy"}
          </span>
        </button>
      </section>

      {a?.live && !a.deployed ? (
        <div className="pop-card flex flex-col gap-3">
          <p className="text-[12.5px] leading-relaxed text-white/65">The chain is connected and your account isn&apos;t deployed yet.</p>
          <button type="button" className="pop-btn" disabled={!!busy} onClick={() => void deploy()}>
            {busy ?? `Deploy ${wallet.label}.${chain.data?.deployment?.rootName ?? "axion.eth"}`} <Icon name="arrow-right" size={14} />
          </button>
        </div>
      ) : null}

      <nav className="pop-tiles" aria-label="Quick actions">
        <Link href="/swap" className="pop-tile is-primary">
          <span className="pop-tile-icon">
            <Icon name="swap" size={15} />
          </span>
          Swap
        </Link>
        <Link href="/agent" className="pop-tile">
          <span className="pop-tile-icon">
            <Icon name="chip" size={15} />
          </span>
          Agent
        </Link>
        <Link href="/receive" className="pop-tile">
          <span className="pop-tile-icon">
            <Icon name="download" size={15} />
          </span>
          Receive
        </Link>
        {chain.data?.faucet && onChain ? (
          <button type="button" className="pop-tile" disabled={!!busy} onClick={() => void run("Minting…", () => api("/account/faucet", { method: "POST" }))}>
            <span className="pop-tile-icon">
              <Icon name={busy === "Minting…" ? "refresh" : "plus"} size={15} className={busy === "Minting…" ? "animate-spin" : ""} />
            </span>
            {busy === "Minting…" ? "Minting" : "Faucet"}
          </button>
        ) : (
          <Link href="/activity" className="pop-tile">
            <span className="pop-tile-icon">
              <Icon name="list" size={15} />
            </span>
            Activity
          </Link>
        )}
      </nav>

      {error ? <Notice>{error}</Notice> : null}

      <section className="pop-card">
        {main ? (
          <>
            <div className="flex items-center gap-3">
              <span className={`pop-orb !h-11 !w-11 is-${busy === "Pausing…" || busy === "Starting…" ? "busy" : main.status}`} />
              <Link href="/agent" className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate text-[14px] text-white">{main.name}</span>
                  <span className="mono text-[10px] text-white/40">{main.mode}</span>
                </span>
                <span className="mono mt-0.5 block truncate text-[11px] text-white/45">
                  {main.plan ? main.plan.strategy.replace(/_/g, " ") : "no plan yet"}
                  {detail.data ? ` · ${detail.data.stats.realizedPnlUsd >= 0 ? "+" : ""}${usd(detail.data.stats.realizedPnlUsd)}` : ""}
                </span>
              </Link>
              {main.plan || main.status === "active" ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={main.status === "active"}
                  aria-label={main.status === "active" ? "Pause agent" : "Start agent"}
                  className="switch"
                  disabled={!!busy}
                  onClick={() => toggleAgent(main)}
                >
                  <span />
                </button>
              ) : (
                <Link href="/agent" className="chip chip-blue">
                  Set up
                </Link>
              )}
            </div>
            <div className="mt-3.5">
              <div className="mb-2 flex items-baseline justify-between text-[11px]">
                <span className="text-white/45">Spent today</span>
                <span className="mono tabular text-white/70">
                  {usd(Number(main.state.ledger.spentToday) / 1e6)} / ${main.config.dailyCapUsd}
                </span>
              </div>
              <Meter value={Number(main.state.ledger.spentToday) / 1e6} max={main.config.dailyCapUsd} />
            </div>
          </>
        ) : (
          <div className="flex items-center gap-3">
            <span className="pop-orb !h-11 !w-11 is-draft" />
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] text-white">No agent yet</p>
              <p className="mt-0.5 text-[11.5px] text-white/45">Give one a mandate; ENS holds its limits.</p>
            </div>
            <Link href="/agent" className="btn btn-primary !h-8 !gap-2 !rounded-full !px-3.5 !text-[12px]">
              Create <Icon name="arrow-right" size={12} />
            </Link>
          </div>
        )}
      </section>

      {onChain ? (
        <section className="pop-card pop-card-flat">
          {[
            { sym: "USDC", amt: usdc.toLocaleString(undefined, { maximumFractionDigits: 2 }), val: usdc, hue: "#2450ff" },
            { sym: "WETH", amt: weth.toFixed(4), val: weth * (ethUsd ?? 0), hue: "#ff3dbd" },
          ].map((x) => (
            <div key={x.sym} className="pop-row !cursor-default hover:!bg-transparent">
              <span
                className="pop-dot-icon mono text-[10px]"
                style={{ background: `radial-gradient(circle at 35% 30%, #fff8, ${x.hue} 45%, #000 110%)`, boxShadow: `0 0 18px ${x.hue}55` }}
              >
                {x.sym[0]}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px]">{x.sym}</span>
                <span className="mono block text-[10.5px] text-white/40">{x.amt}</span>
              </span>
              <span className="tabular text-[13px]">
                <RevealText text={usd(x.val)} />
              </span>
            </div>
          ))}
        </section>
      ) : null}

      <SectionHead title="Latest decisions" action={<Link href="/activity">See all</Link>} />
      <section className="pop-card pop-card-flat -mt-1">
        {feed.length ? (
          feed.slice(0, 4).map((f) => (
            <DecisionRow key={`${f.agentId}-${f.id}`} item={f} onSelect={setSelected} agentName={agents.length > 1 ? agents.find((x) => x.id === f.agentId)?.name : undefined} />
          ))
        ) : (
          <EmptyNote title="Quiet so far." body="Start an agent: every plan, trade and refusal lands here with its reason." />
        )}
      </section>

      {selected ? <FeedDetail item={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}
