"use client";

import { useMemo, useState } from "react";
import { FeedDetail } from "@/components/app/feed";
import { Meter } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { changeAgent } from "@/lib/agents";
import { api } from "@/lib/api";
import { useApi, useNow } from "@/lib/hooks";
import { usd, useAxion } from "@/lib/store";
import type { AccountInfo, Agent, AgentDetail, Decision, Page } from "@/lib/types";
import { DecisionRow, EmptyNote, Notice, RevealText, SectionHead, Skeleton } from "./ui";

const DAY = 86_400_000;

/**
 * The agent at popup size: pick an agent, see what it is doing, and run it. Paper agents change
 * here directly; a live agent's changes are ENS records the owner signs, which the full desk
 * (`onDesk`) handles, along with the chart, the AI logs and the mandate editor.
 */
export function PopupAgent({ onDesk }: { onDesk: (creating: boolean) => void }) {
  const wallet = useAxion((s) => s.wallet)!;
  const info = useApi<AccountInfo>("/account", { every: 30_000 });
  const list = useApi<Agent[]>("/agents", { every: 8_000 });
  const agents = useMemo(() => list.data ?? [], [list.data]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const currentId = selectedId ?? agents.find((a) => a.status !== "revoked")?.id ?? agents[0]?.id ?? null;
  const detail = useApi<AgentDetail>(currentId ? `/agents/${currentId}` : null, { every: 8_000 });
  const decisions = useApi<Page<Decision>>(currentId ? `/agents/${currentId}/decisions?limit=12` : null, { every: 10_000 });
  const agent = detail.data && detail.data.id === currentId ? detail.data : null;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmKill, setConfirmKill] = useState(false);
  const [selected, setSelected] = useState<Decision | null>(null);
  const now = useNow();

  async function act(label: string, work: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      setConfirmKill(false);
      list.reload();
      detail.reload();
      decisions.reload();
    }
  }

  if (list.data === null && !list.error) {
    return (
      <div className="pop-stack">
        <Skeleton w="100%" h={30} />
        <Skeleton w="100%" h={150} />
        <Skeleton w="100%" h={90} />
      </div>
    );
  }

  if (!agents.length) {
    return (
      <div className="pop-stack">
        <section className="pop-card pop-balance flex flex-col items-center px-5 pt-8 pb-5 text-center">
          <span className="pop-orb !h-24 !w-24" />
          <p className="pop-label mt-7">Agent</p>
          <h2 className="mt-2 text-[22px] tracking-[-0.03em]">
            Give it a key. <span className="serif">Keep the leash.</span>
          </h2>
          <p className="mt-2 max-w-[270px] text-[12.5px] leading-relaxed text-white/55">
            An AI agent trades USDC/WETH under a daily cap, a token list and a slippage limit stored in its ENS name.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-1.5">
            {["$50 / day", "USDC ⇄ WETH", "1% max slip", "7-day mandate"].map((c) => (
              <span key={c} className="chip">
                {c}
              </span>
            ))}
          </div>
          <button type="button" className="pop-btn mt-6" onClick={() => onDesk(true)}>
            Configure your first agent <Icon name="arrow-right" size={14} />
          </button>
        </section>
        {list.error ? <Notice>{list.error}</Notice> : null}
      </div>
    );
  }

  const a = agent;
  const live = a?.mode === "live";
  const spent = a ? Number(a.state.ledger.spentToday) / 1e6 : 0;
  const pnl = a?.stats.realizedPnlUsd ?? 0;
  const blocked = (decisions.data?.items ?? []).filter((d) => d.verdict === "rejected").length;
  const ensName = a && live ? `${a.ensLabel}.${info.data?.ensName ?? wallet.ens}` : null;
  const orbState = busy ? "busy" : (a?.status ?? "draft");

  return (
    <div className="pop-stack">
      <div className="pop-chips" role="tablist" aria-label="Agents">
        {agents.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={x.id === currentId}
            onClick={() => {
              setSelectedId(x.id);
              setConfirmKill(false);
              setError(null);
            }}
            className={`chip !h-8 !px-3 transition ${x.id === currentId ? "chip-blue" : "hover:border-white/25"}`}
          >
            <span className={`dot ${x.status === "active" ? "dot-pulse text-[var(--cyan)]" : x.status === "revoked" ? "text-[#ff8aa6]" : "text-white/40"}`} />
            {x.name}
            <span className="text-white/40">{x.mode}</span>
          </button>
        ))}
        <button type="button" className="chip !h-8 !px-3 hover:border-white/25" onClick={() => onDesk(true)}>
          <Icon name="plus" size={12} /> New
        </button>
      </div>

      <section className="pop-card pop-balance">
        <div className="flex items-center gap-3.5">
          <span className={`pop-orb is-${orbState}`} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-[16px] tracking-[-0.02em]">{a?.name ?? <Skeleton w={90} />}</p>
              {a ? (
                <span className={`chip !h-6 ${a.status === "active" ? "chip-ok" : a.status === "revoked" ? "chip-bad" : "chip-warn"}`}>
                  <span className={`dot ${a.status === "active" ? "dot-pulse" : ""}`} />
                  {a.status === "draft" ? "ready" : a.status}
                </span>
              ) : null}
            </div>
            <p className="mono mt-1 truncate text-[10.5px] text-white/45">{ensName ?? (a ? `paper · ${a.timeframe}` : "")}</p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <p className="pop-label">Equity</p>
            <p className="mt-1.5 text-[22px] tracking-[-0.03em] tabular">{a ? <RevealText text={usd(a.stats.equityUsd)} /> : <Skeleton w={90} h={20} />}</p>
          </div>
          <div>
            <p className="pop-label">Realized P&amp;L</p>
            <p className={`mt-1.5 text-[22px] tracking-[-0.03em] tabular ${pnl > 0 ? "text-[var(--cyan)]" : pnl < 0 ? "text-[#ff8aa6]" : ""}`}>
              {a ? <RevealText text={`${pnl >= 0 ? "+" : "−"}${usd(Math.abs(pnl))}`} /> : <Skeleton w={70} h={20} />}
            </p>
          </div>
        </div>
      </section>

      {a ? (
        <div className="grid grid-cols-3 gap-2">
          <div className="pop-stat">
            <p className="pop-label">Trades</p>
            <p>{a.stats.trades}</p>
          </div>
          <div className="pop-stat">
            <p className="pop-label">Win rate</p>
            <p>{a.stats.winRatePct.toFixed(0)}%</p>
          </div>
          <div className="pop-stat">
            <p className="pop-label">Blocked</p>
            <p className={blocked ? "!text-[#ff8aa6]" : ""}>{blocked}</p>
          </div>
        </div>
      ) : null}

      {a ? (
        <section className="pop-card">
          <div className="mb-2 flex items-baseline justify-between text-[11px]">
            <span className="pop-label">Mandate · spent today</span>
            <span className="mono tabular text-white/70">
              {usd(spent)} / ${a.config.dailyCapUsd}
            </span>
          </div>
          <Meter value={spent} max={a.config.dailyCapUsd} />
          <div className="mt-3 flex flex-wrap gap-1.5">
            <span className="chip">${a.config.allocationUsd} allocation</span>
            <span className="chip">{a.config.maxSlippageBps / 100}% max slip</span>
            <span className="chip">{a.config.maxActionsPerHour} trades / h</span>
            <span className="chip">{now ? `${Math.max(0, Math.ceil((a.config.expiresAt - now) / DAY))}d left` : "…"}</span>
          </div>
          {a.openPosition ? (
            <p className="mono mt-3 text-[11px] text-white/55">
              long {a.openPosition.qty.toFixed(4)} ETH @ {a.openPosition.entryPrice.toFixed(2)} · stop {a.openPosition.stop.toFixed(2)} · tp{" "}
              {a.openPosition.takeProfit.toFixed(2)}
            </p>
          ) : null}
        </section>
      ) : null}

      {a?.plan ? (
        <section className="pop-card">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[14px] capitalize">{a.plan.strategy.replace(/_/g, " ")}</p>
            <span className={`chip !h-6 ${a.plan.source === "llm" ? "chip-blue" : ""}`}>
              <Icon name="spark" size={11} /> {a.plan.source === "llm" ? "AI plan" : "rule-based"}
            </span>
          </div>
          <p className="mt-2 line-clamp-3 text-[12px] leading-relaxed text-white/55">{a.plan.rationale}</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <span className="chip">{a.plan.regime.label}</span>
            <span className="chip">trend {a.plan.regime.trend}</span>
            <span className="chip">confidence {a.plan.confidence}</span>
            <span className="chip">backtest {a.plan.backtest.totalReturnPct >= 0 ? "+" : ""}{a.plan.backtest.totalReturnPct.toFixed(1)}%</span>
          </div>
        </section>
      ) : null}

      {error ? <Notice>{error}</Notice> : null}

      {a ? <Controls agent={a} busy={busy} confirmKill={confirmKill} setConfirmKill={setConfirmKill} act={act} onDesk={() => onDesk(false)} /> : null}

      <button type="button" className="pop-btn pop-btn-ghost" onClick={() => onDesk(false)}>
        <Icon name="grid" size={14} /> Full desk: chart, AI logs, mandate
      </button>

      <SectionHead title="Decisions" />
      <section className="pop-card pop-card-flat -mt-1">
        {decisions.data?.items.length ? (
          decisions.data.items.slice(0, 6).map((d) => <DecisionRow key={d.id} item={d} onSelect={setSelected} />)
        ) : (
          <EmptyNote title="Nothing yet." body="Ask for a plan and start the agent; its decisions stream in here." />
        )}
      </section>

      {selected ? <FeedDetail item={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}

function Controls({
  agent: a,
  busy,
  confirmKill,
  setConfirmKill,
  act,
  onDesk,
}: {
  agent: Agent;
  busy: string | null;
  confirmKill: boolean;
  setConfirmKill: (v: boolean) => void;
  act: (label: string, work: () => Promise<unknown>) => Promise<void>;
  onDesk: () => void;
}) {
  if (busy) {
    return (
      <div className="pop-card flex items-center justify-center gap-2.5 py-4">
        <Icon name="refresh" size={14} className="animate-spin text-white/60" />
        <p className="shimmer text-[13px]">{busy}</p>
      </div>
    );
  }
  if (a.status === "revoked") return <Notice tone="info">Killed. Its key can no longer trade.</Notice>;

  if (a.mode === "live") {
    return (
      <div className="flex flex-col gap-2">
        <button type="button" className="pop-btn" onClick={onDesk}>
          <Icon name="key" size={14} /> {a.status === "active" ? "Pause" : "Resume"}, edit or revoke in ENS
        </button>
        <p className="px-1 text-center text-[11px] text-white/40">Live agents change by ENS records you sign with your owner key.</p>
      </div>
    );
  }

  const plan = () => act("Asking the AI for a plan…", () => api(`/agents/${a.id}/plan`, { body: {} }));
  const set = (status: "active" | "paused" | "revoked", label: string) => act(label, () => changeAgent(a, { status }, null));
  // Kill takes the whole row unless it sits beside Pause.
  const killWide = !a.plan || a.status !== "active";

  return (
    <div className="grid grid-cols-2 gap-2">
      {!a.plan ? (
        <button type="button" className="pop-btn col-span-2" onClick={() => void plan()}>
          <Icon name="spark" size={14} /> Ask the AI for a plan
        </button>
      ) : a.status === "active" ? (
        <button type="button" className="pop-btn pop-btn-ghost" onClick={() => void set("paused", "Pausing…")}>
          <Icon name="pause" size={14} /> Pause
        </button>
      ) : (
        <button type="button" className="pop-btn" onClick={() => void set("active", a.status === "paused" ? "Resuming…" : "Starting on paper…")}>
          <Icon name="play" size={13} /> {a.status === "paused" ? "Resume" : "Start paper"}
        </button>
      )}
      {a.plan && a.status !== "active" ? (
        <button type="button" className="pop-btn pop-btn-ghost" onClick={() => void plan()}>
          <Icon name="spark" size={14} /> Re-plan
        </button>
      ) : null}
      {confirmKill ? (
        <button type="button" className={`pop-btn pop-btn-danger ${killWide ? "col-span-2" : ""}`} onClick={() => void set("revoked", "Killing…")}>
          <Icon name="x" size={14} /> Confirm kill
        </button>
      ) : (
        <button type="button" className={`pop-btn pop-btn-ghost ${killWide ? "col-span-2" : ""}`} onClick={() => setConfirmKill(true)}>
          <Icon name="power" size={14} /> Kill
        </button>
      )}
    </div>
  );
}
