"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FeedDetail, FeedRow } from "@/components/app/feed";
import { Orb } from "@/components/fx/orb";
import { HexStream, Meter, Stat } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { changeAgent, DEFAULT_CONFIG, goLive, type RecordChange, type SignContext } from "@/lib/agents";
import { api, stream } from "@/lib/api";
import type { CallLine } from "@/lib/batch";
import { useApi, useSigner } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { useSession } from "@/lib/session";
import { usd, useAxion } from "@/lib/store";
import type {
  AccountInfo,
  Agent,
  AgentConfig,
  AgentDetail,
  ChainConfig,
  Decision,
  LlmKey,
  ModelRef,
  Page,
  Providers,
} from "@/lib/types";

const SLIPS = [50, 100, 200];
const EXPIRIES = [1, 7, 30];
const TIMEFRAMES = ["15m", "1h", "4h"] as const;
const DAY = 86_400_000;

type Pending = { lines: CallLine[]; sign: () => Promise<void>; resolve: () => void; reject: (e: Error) => void };

export default function AgentPage() {
  const account = useSession((s) => s.account)!;
  const wallet = useAxion((s) => s.wallet)!;
  const setSummary = useAxion((s) => s.setAgent);
  const chain = useApi<ChainConfig>("/chain", { pub: true });
  const info = useApi<AccountInfo>("/account", { every: 15_000 });
  const list = useApi<Agent[]>("/agents", { every: 8_000 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmKill, setConfirmKill] = useState(false);
  const signer = useSigner();

  const agents = useMemo(() => list.data ?? [], [list.data]);
  const fallbackId = agents.find((a) => a.status !== "revoked")?.id ?? agents[0]?.id ?? null;
  const currentId = selectedId ?? fallbackId;
  const detail = useApi<AgentDetail>(currentId ? `/agents/${currentId}` : null, { every: 10_000 });
  const decisions = useApi<Page<Decision>>(currentId ? `/agents/${currentId}/decisions?limit=12` : null, { every: 30_000 });
  const [selectedDecision, setSelectedDecision] = useState<Decision | null>(null);
  const agent = detail.data && detail.data.id === currentId ? detail.data : null;
  const showCreate = creating || (list.data !== null && agents.length === 0);

  const reloadDetail = detail.reload;
  const reloadDecisions = decisions.reload;
  const reloadList = list.reload;

  // Live updates for the selected agent.
  useEffect(() => {
    if (!currentId) return;
    const ctl = new AbortController();
    void stream(
      `/agents/${currentId}/events`,
      () => {
        reloadDetail();
        reloadDecisions();
      },
      ctl.signal,
    );
    return () => ctl.abort();
  }, [currentId, reloadDetail, reloadDecisions]);

  // The verifier page shows the live agent from this cache.
  useEffect(() => {
    if (!agent || agent.mode !== "live" || !wallet) return;
    setSummary({
      ens: `${agent.ensLabel}.${wallet.ens}`,
      pqPub: agent.agentPublicKey ?? "",
      status: agent.status === "draft" ? "paused" : agent.status,
      mandate: {
        dailyCapUsd: agent.config.dailyCapUsd,
        tokens: ["USDC", "WETH"],
        maxSlippageBps: agent.config.maxSlippageBps,
        expiryDays: Math.max(1, Math.round((agent.config.expiresAt - Date.now()) / DAY)),
      },
    });
  }, [agent, wallet, setSummary]);

  const confirm = useCallback(
    (lines: CallLine[], sign: () => Promise<void>) =>
      new Promise<void>((resolve, reject) => setPending({ lines, sign, resolve, reject })),
    [],
  );

  const signCtx: SignContext | null =
    chain.data?.live && info.data?.deployed && info.data.ensName
      ? { chain: chain.data, account, ownerName: info.data.ensName, confirm }
      : null;

  async function act(label: string, work: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await work();
    } catch (e) {
      if ((e as Error).message !== "cancelled") setError((e as Error).message);
    } finally {
      setBusy(null);
      reloadList();
      reloadDetail();
      reloadDecisions();
      info.reload();
    }
  }

  async function signPending() {
    if (!pending) return;
    try {
      await signer.run(pending.sign);
      pending.resolve();
    } catch (e) {
      pending.reject(e as Error);
    } finally {
      signer.reset();
      setPending(null);
    }
  }

  const change = (label: string, c: RecordChange) =>
    act(label, async () => {
      await changeAgent(agent!, c, signCtx);
      setEditing(false);
      setConfirmKill(false);
    });

  const ensName = agent ? `${agent.ensLabel}.${info.data?.ensName ?? wallet.ens}` : `trader.${wallet.ens}`;
  const orbState = busy || pending ? "signing" : agent && (agent.status === "active" || agent.status === "paused") ? agent.status : "idle";
  const cfg = agent?.config;

  return (
    <div className="mx-auto grid max-w-[1320px] gap-8 lg:grid-cols-[1.1fr_1fr]">
      <section className="rise relative flex min-h-[560px] flex-col">
        <div className="flex flex-wrap items-center gap-2">
          {agents.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => {
                setSelectedId(a.id);
                setCreating(false);
                setEditing(false);
              }}
              className={`chip ${a.id === currentId && !showCreate ? "chip-blue" : ""}`}
            >
              <span className={`dot ${a.status === "active" ? "dot-pulse text-[var(--cyan)]" : a.status === "revoked" ? "text-[#ff8aa6]" : ""}`} />
              {a.name}
              <span className="text-white/40">{a.mode}</span>
            </button>
          ))}
          <button type="button" className="chip" onClick={() => setCreating(true)}>
            <Icon name="plus" size={12} /> New agent
          </button>
        </div>

        <p className="eyebrow mt-8">Agent</p>
        <h1 className="display mt-4 text-[clamp(38px,4.6vw,66px)]">
          {agent?.mode === "live" && agent.status !== "revoked" ? (
            <>
              Trading under <span className="serif">your rules.</span>
            </>
          ) : (
            <>
              Give it a key. <span className="serif">Keep the leash.</span>
            </>
          )}
        </h1>
        <p className="mono mt-4 text-[13px] text-white/55">
          {agent?.mode === "live" ? ensName : agent ? `${agent.name} · paper trading` : ensName}
        </p>

        <div className="relative mt-4 grid flex-1 place-items-center overflow-hidden">
          <Orb
            size={190}
            state={orbState}
            labels={
              cfg
                ? [
                    { text: `$${cfg.dailyCapUsd} / day`, x: -34, y: -30 },
                    { text: `$${cfg.allocationUsd} allocation`, x: 34, y: -24 },
                    { text: `${cfg.maxSlippageBps / 100}% max slippage`, x: -32, y: 32 },
                    { text: `${cfg.maxActionsPerHour} trades / h`, x: 33, y: 34 },
                  ]
                : [
                    { text: "$50 / day", x: -34, y: -30 },
                    { text: "USDC ⇄ WETH", x: 34, y: -24 },
                    { text: "1% max slippage", x: -32, y: 32 },
                    { text: "7-day mandate", x: 33, y: 34 },
                  ]
            }
          />
          {agent ? (
            <span
              className={`chip absolute top-4 right-4 ${agent.status === "active" ? "chip-ok" : agent.status === "revoked" ? "chip-bad" : "chip-warn"}`}
            >
              <span className={`dot ${agent.status === "active" ? "dot-pulse" : ""}`} />
              {agent.mode === "live" ? `axion.status = ${agent.status}` : `paper · ${agent.status}`}
            </span>
          ) : null}
        </div>

        {agent?.state.pausedReason && agent.status === "paused" ? (
          <p className="mb-3 text-[12.5px] text-[#ffb07a]">Paused: {agent.state.pausedReason}</p>
        ) : null}
        {error ? (
          <p className="mb-3 text-[13px] text-[#ff8aa6]" role="alert">
            {error}
          </p>
        ) : null}

        {agent && !showCreate ? (
          <Actions
            agent={agent}
            busy={busy}
            canGoLive={!!signCtx}
            liveHint={
              !chain.data?.live
                ? "No chain connected on the server"
                : !info.data?.deployed
                  ? "Deploy your account first"
                  : null
            }
            confirmKill={confirmKill}
            setConfirmKill={setConfirmKill}
            onPlan={() => act("Planning…", () => api(`/agents/${agent.id}/plan`, { body: {} }))}
            onStartPaper={() => change("Starting…", { status: "active" })}
            onGoLive={() => act("Going live…", () => goLive(agent, signCtx!))}
            onPause={() => change("Pausing…", { status: "paused" })}
            onResume={() => change("Resuming…", { status: "active" })}
            onKill={() => change("Killing…", { status: "revoked" })}
            onEdit={() => setEditing(true)}
          />
        ) : null}
      </section>

      <section className="flex flex-col gap-6">
        {pending ? (
          <div className="panel rise">
            <div className="panel-head">
              <p className="text-[14px]">Sign with your owner key</p>
              <span className="mono text-[11px] text-white/40">{ensName}</span>
            </div>
            <div className="p-5">
              <p className="text-[12.5px] text-white/55">
                Checked in this browser: every call writes only this agent&apos;s ENS records.
              </p>
              <dl className="mono mt-4 grid gap-0 text-[12px]">
                {pending.lines.map((l, i) => (
                  <div key={i} className="grid grid-cols-[130px_1fr] gap-3 rounded-md px-3 py-2.5 odd:bg-white/[0.02]">
                    <dt className="text-white/50">{l.record}</dt>
                    <dd className="break-all text-white/85">{l.value}</dd>
                  </div>
                ))}
              </dl>
              {signer.progress !== null ? (
                <div className="mt-5">
                  <HexStream progress={signer.progress} seed={signer.seed} />
                  <p className="shimmer mt-3 text-[12.5px]">Signing, then the relayer sends it…</p>
                </div>
              ) : (
                <div className="mt-5 flex gap-[3px]">
                  <button type="button" className="btn btn-primary btn-lg flex-1" onClick={() => void signPending()}>
                    Sign with SLH-DSA <Icon name="key" size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-dark btn-lg"
                    onClick={() => {
                      pending.reject(new Error("cancelled"));
                      setPending(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {showCreate ? (
          <CreateAgent
            onCancel={agents.length ? () => setCreating(false) : undefined}
            onCreated={async (a) => {
              setCreating(false);
              setSelectedId(a.id);
              await act("Planning…", () => api(`/agents/${a.id}/plan`, { body: {} }));
            }}
          />
        ) : null}

        {agent && editing ? (
          <MandateEditor
            config={agent.config}
            live={agent.mode === "live"}
            onCancel={() => setEditing(false)}
            onSave={(config) => change("Updating mandate…", { config })}
          />
        ) : null}

        {agent && !showCreate ? (
          <>
            <Performance agent={agent} />
            {agent.plan ? <PlanPanel agent={agent} /> : null}
            <Records agent={agent} ensName={ensName} />
            <div className="panel rise overflow-hidden">
              <div className="panel-head">
                <p className="text-[14px]">Decisions</p>
                {agent.status === "active" ? (
                  <span className="chip chip-ok !h-5 !text-[10.5px]">
                    <span className="dot dot-pulse" /> streaming
                  </span>
                ) : null}
              </div>
              {decisions.data?.items.length ? (
                decisions.data.items.map((d) => <FeedRow key={d.id} item={d} onSelect={setSelectedDecision} />)
              ) : (
                <p className="px-5 py-8 text-center text-[13px] text-white/45">Nothing yet.</p>
              )}
            </div>
          </>
        ) : null}
      </section>
      {selectedDecision ? <FeedDetail item={selectedDecision} onClose={() => setSelectedDecision(null)} /> : null}
    </div>
  );
}

function Actions(p: {
  agent: AgentDetail;
  busy: string | null;
  canGoLive: boolean;
  liveHint: string | null;
  confirmKill: boolean;
  setConfirmKill: (v: boolean) => void;
  onPlan: () => void;
  onStartPaper: () => void;
  onGoLive: () => void;
  onPause: () => void;
  onResume: () => void;
  onKill: () => void;
  onEdit: () => void;
}) {
  const { agent: a, busy } = p;
  if (busy) return <p className="shimmer text-[14px]">{busy}</p>;
  if (a.status === "revoked") return <p className="text-[13px] text-white/50">Killed. Its key can no longer trade.</p>;
  const live = a.mode === "live";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-[3px]">
        {!a.plan || (!live && a.status !== "active") ? (
          <button type="button" className={`btn ${a.plan ? "btn-dark" : "btn-primary"} btn-lg w-[170px]`} onClick={p.onPlan}>
            {a.plan ? "Re-plan" : "Ask for a plan"} <Icon name="spark" size={14} />
          </button>
        ) : null}
        {a.plan && !live && a.status !== "active" ? (
          <button type="button" className="btn btn-dark btn-lg w-[170px]" onClick={p.onStartPaper}>
            {a.status === "paused" ? "Resume paper" : "Start paper"} <Icon name="play" size={14} className="text-white/50" />
          </button>
        ) : null}
        {a.plan && !live ? (
          <button
            type="button"
            className="btn btn-primary btn-lg w-[170px]"
            disabled={!p.canGoLive}
            title={p.liveHint ?? undefined}
            onClick={p.onGoLive}
          >
            Go live <Icon name="bolt" size={14} />
          </button>
        ) : null}
        {a.status === "active" ? (
          <button type="button" className="btn btn-dark btn-lg w-[170px]" onClick={p.onPause}>
            Pause {live ? "in ENS" : ""} <Icon name="pause" size={14} className="text-white/50" />
          </button>
        ) : null}
        {live && a.status === "paused" ? (
          <button type="button" className="btn btn-primary btn-lg w-[170px]" onClick={p.onResume}>
            Resume in ENS <Icon name="play" size={14} />
          </button>
        ) : null}
        <button type="button" className="btn btn-dark btn-lg w-[170px]" onClick={p.onEdit}>
          Edit mandate <Icon name="sliders" size={14} className="text-white/50" />
        </button>
        {p.confirmKill ? (
          <button type="button" className="btn btn-danger btn-lg w-[190px]" onClick={p.onKill}>
            Confirm kill <Icon name="x" size={14} />
          </button>
        ) : (
          <button type="button" className="btn btn-dark btn-lg w-[170px]" onClick={() => p.setConfirmKill(true)}>
            Kill {live ? "(revoke)" : ""} <Icon name="power" size={14} className="text-white/50" />
          </button>
        )}
      </div>
      {a.plan && !live && p.liveHint ? <p className="text-[12px] text-white/40">Live trading: {p.liveHint.toLowerCase()}.</p> : null}
      {live ? (
        <p className="text-[12px] text-white/40">Every change to a live agent is an ENS record you sign; the contract reads it on every trade.</p>
      ) : null}
    </div>
  );
}

function CreateAgent({ onCreated, onCancel }: { onCreated: (a: Agent) => Promise<void>; onCancel?: () => void }) {
  const keys = useApi<LlmKey[]>("/llm/keys");
  const providers = useApi<Providers>("/llm/providers");
  const [name, setName] = useState("Trader");
  const [timeframe, setTimeframe] = useState<(typeof TIMEFRAMES)[number]>("1h");
  const [model, setModel] = useState<ModelRef>({ kind: "demo" });
  const [config, setConfig] = useState<AgentConfig>(() => DEFAULT_CONFIG(Date.now()));
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const agent = await api<Agent>("/agents", {
        body: { name, timeframe, model, config: { ...config, expiresAt: Date.now() + days * DAY } },
      });
      await onCreated(agent);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const demo = providers.data?.demo;
  return (
    <form onSubmit={submit} className="panel rise">
      <div className="panel-head">
        <p className="text-[14px]">New agent</p>
        <span className="mono text-[11px] text-white/40">USDC ⇄ WETH · Uniswap v4</span>
      </div>
      <div className="grid gap-6 p-5">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} aria-label="Name" />
          <div className="seg">
            {TIMEFRAMES.map((t) => (
              <button key={t} type="button" aria-pressed={timeframe === t} onClick={() => setTimeframe(t)}>
                {t}
              </button>
            ))}
          </div>
        </div>
        <label className="grid gap-2">
          <span className="text-[13.5px]">Model</span>
          <select
            className="field"
            value={model.kind === "demo" ? "demo" : model.keyId}
            onChange={(e) => setModel(e.target.value === "demo" ? { kind: "demo" } : { kind: "key", keyId: e.target.value })}
          >
            <option value="demo">
              {demo?.available ? `Server model · ${demo.model} (${demo.used ?? 0}/${demo.limit ?? "–"} today)` : "Rules only (no server model)"}
            </option>
            {(keys.data ?? []).map((k) => (
              <option key={k.id} value={k.id}>
                Your key · {k.provider}/{k.model}
              </option>
            ))}
          </select>
          <span className="text-[12px] text-white/40">Add your own model keys in Settings. The model picks the strategy; it never sees keys or calldata.</span>
        </label>
        <Slider label="Allocation" value={config.allocationUsd} min={50} max={2000} step={50} onChange={(v) => setConfig((c) => ({ ...c, allocationUsd: v, dailyCapUsd: Math.min(c.dailyCapUsd, v) }))} hint="The most the agent may have out at once." />
        <Slider label="Daily cap" value={config.dailyCapUsd} min={10} max={Math.max(10, config.allocationUsd)} step={10} onChange={(v) => setConfig((c) => ({ ...c, dailyCapUsd: v }))} hint="The most a stolen agent key could spend in a day." />
        <Segs label="Max slippage" options={SLIPS} value={config.maxSlippageBps} fmt={(s) => `${s / 100}%`} onChange={(v) => setConfig((c) => ({ ...c, maxSlippageBps: v }))} />
        <Segs label="Expiry" options={EXPIRIES} value={days} fmt={(d) => `${d}d`} onChange={setDays} />
        <Segs label="Trades per hour" options={[2, 6, 12]} value={config.maxActionsPerHour} fmt={(n) => `${n}`} onChange={(v) => setConfig((c) => ({ ...c, maxActionsPerHour: v }))} />
        {error ? (
          <p className="text-[13px] text-[#ff8aa6]" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex gap-[3px]">
          <button type="submit" disabled={busy || !name.trim()} className="btn btn-primary btn-lg flex-1">
            {busy ? "Creating and planning…" : "Create and plan"} <Icon name="arrow-right" size={14} />
          </button>
          {onCancel ? (
            <button type="button" className="btn btn-dark btn-lg" onClick={onCancel}>
              Cancel
            </button>
          ) : null}
        </div>
      </div>
    </form>
  );
}

function MandateEditor({
  config,
  live,
  onSave,
  onCancel,
}: {
  config: AgentConfig;
  live: boolean;
  onSave: (c: Partial<AgentConfig>) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(config);
  const [days, setDays] = useState(0);
  const changes: Partial<AgentConfig> = {};
  (["allocationUsd", "dailyCapUsd", "maxSlippageBps", "maxActionsPerHour"] as const).forEach((k) => {
    if (draft[k] !== config[k]) changes[k] = draft[k];
  });
  const dirty = Object.keys(changes).length > 0 || days > 0;
  return (
    <div className="panel rise">
      <div className="panel-head">
        <p className="text-[14px]">Edit mandate</p>
        <span className="mono text-[11px] text-white/40">{live ? "axion.policy · signed" : "paper"}</span>
      </div>
      <div className="grid gap-6 p-5">
        <Slider label="Allocation" value={draft.allocationUsd} min={50} max={2000} step={50} onChange={(v) => setDraft((c) => ({ ...c, allocationUsd: v, dailyCapUsd: Math.min(c.dailyCapUsd, v) }))} />
        <Slider label="Daily cap" value={draft.dailyCapUsd} min={10} max={Math.max(10, draft.allocationUsd)} step={10} onChange={(v) => setDraft((c) => ({ ...c, dailyCapUsd: v }))} />
        <Segs label="Max slippage" options={SLIPS} value={draft.maxSlippageBps} fmt={(s) => `${s / 100}%`} onChange={(v) => setDraft((c) => ({ ...c, maxSlippageBps: v }))} />
        <Segs label="Renew for" options={[0, ...EXPIRIES]} value={days} fmt={(d) => (d ? `${d}d` : "keep")} onChange={setDays} />
        <div className="flex gap-[3px]">
          <button
            type="button"
            disabled={!dirty}
            className="btn btn-primary btn-lg flex-1"
            onClick={() => onSave(days ? { ...changes, expiresAt: Date.now() + days * DAY } : changes)}
          >
            {live ? "Sign & update ENS" : "Save"} <Icon name="arrow-right" size={14} />
          </button>
          <button type="button" className="btn btn-dark btn-lg" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

function Performance({ agent }: { agent: AgentDetail }) {
  const s = agent.stats;
  const spent = Number(agent.state.ledger.spentToday) / 1e6;
  const open = agent.openPosition;
  return (
    <div className="panel rise">
      <div className="panel-head">
        <p className="text-[14px]">Performance</p>
        <span className="mono text-[11px] text-white/40">
          {agent.mode} · {agent.timeframe}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-6 p-5 sm:grid-cols-4">
        <Stat label="Equity" value={usd(s.equityUsd)} sub={`of ${usd(agent.config.allocationUsd, 0)}`} />
        <Stat label="Realized" value={`${s.realizedPnlUsd >= 0 ? "+" : ""}${usd(s.realizedPnlUsd)}`} sub={`${s.trades} trades`} />
        <Stat label="Win rate" value={`${s.winRatePct}%`} sub={`${s.wins} wins`} />
        <Stat label="Open" value={open ? `${open.qty.toFixed(4)} ETH` : "flat"} sub={open ? `${s.unrealizedPnlUsd >= 0 ? "+" : ""}${usd(s.unrealizedPnlUsd)}` : "in USDC"} />
      </div>
      <div className="px-5 pb-5">
        <div className="flex items-baseline justify-between">
          <p className="eyebrow">Spent today</p>
          <p className="mono tabular text-[12px] text-white/70">
            {usd(spent)} / ${agent.config.dailyCapUsd}
          </p>
        </div>
        <div className="mt-2.5">
          <Meter value={spent} max={agent.config.dailyCapUsd} />
        </div>
        {open ? (
          <p className="mono mt-4 text-[11.5px] text-white/45">
            entry {open.entryPrice.toFixed(2)} · stop {open.stop.toFixed(2)} · take-profit {open.takeProfit.toFixed(2)}
            {agent.markPrice ? ` · now ${agent.markPrice.toFixed(2)}` : ""}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function PlanPanel({ agent }: { agent: AgentDetail }) {
  const p = agent.plan!;
  const b = p.backtest;
  return (
    <div className="panel rise">
      <div className="panel-head">
        <p className="text-[14px]">Plan · {p.strategy.replace(/_/g, " ")}</p>
        <span className="mono text-[11px] text-white/40">{p.source === "llm" ? p.model : "rule-based"}</span>
      </div>
      <div className="p-5">
        <p className="text-[13.5px] leading-relaxed text-white/75">{p.rationale}</p>
        {p.fallbackReason ? <p className="mt-2 text-[12px] text-[#ffb07a]">Fallback: {p.fallbackReason}</p> : null}
        <div className="mt-4 flex flex-wrap gap-1.5">
          <span className="chip">{p.regime.label}</span>
          <span className="chip">trend {p.regime.trend}</span>
          <span className="chip">stop {p.stopAtr} ATR</span>
          <span className="chip">take-profit {p.takeProfitAtr} ATR</span>
          <span className="chip">size {Math.round(p.sizeFraction * 100)}%</span>
          <span className="chip">confidence {p.confidence}</span>
        </div>
        <p className="eyebrow mt-6">Backtest · {b.bars} bars, costs included</p>
        <Spark points={b.equity} />
        <div className="mt-4 grid grid-cols-3 gap-5 sm:grid-cols-6">
          <Stat label="Return" value={`${b.totalReturnPct}%`} />
          <Stat label="Hold" value={`${b.buyHoldReturnPct}%`} />
          <Stat label="Max DD" value={`${b.maxDrawdownPct}%`} />
          <Stat label="Sharpe" value={b.sharpe} />
          <Stat label="Trades" value={b.trades} />
          <Stat label="Win" value={`${b.winRatePct}%`} />
        </div>
        {p.adjustments.length ? <p className="mono mt-4 text-[11px] text-white/40">Clamped: {p.adjustments.join("; ")}</p> : null}
      </div>
    </div>
  );
}

function Spark({ points }: { points: [number, number][] }) {
  if (points.length < 2) return null;
  const ys = points.map((p) => p[1]);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const d = points
    .map((p, i) => `${i ? "L" : "M"}${((i / (points.length - 1)) * 100).toFixed(2)},${(30 - ((p[1] - lo) / Math.max(hi - lo, 1e-9)) * 28 - 1).toFixed(2)}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="mt-3 h-16 w-full" aria-label="Backtest equity">
      <path d={d} fill="none" stroke="url(#spark)" strokeWidth="0.8" vectorEffect="non-scaling-stroke" />
      <defs>
        <linearGradient id="spark" x1="0" x2="1">
          <stop offset="0" stopColor="#2450ff" />
          <stop offset="1" stopColor="#ff3dbd" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function Records({ agent, ensName }: { agent: AgentDetail; ensName: string }) {
  const live = agent.mode === "live";
  const rows: [string, string, string][] = [
    ["name", live ? ensName : "created when it goes live", "owner"],
    ["axion.pqkey", agent.agentPublicKey ? short(agent.agentPublicKey, 10, 8) : "generated when it goes live", "owner"],
    ["axion.policy", `$${agent.config.dailyCapUsd}/day · $${agent.config.allocationUsd} · ${agent.config.maxSlippageBps / 100}%`, "owner"],
    ["axion.status", live ? agent.status : "—", "owner"],
    ["axion.model", agent.plan?.source === "llm" ? agent.plan.model : agent.model.kind === "demo" ? "server model" : "your key", "owner"],
    ["axion.lastAction", live ? "written by the agent" : "—", "agent"],
  ];
  return (
    <div className="panel rise">
      <div className="panel-head">
        <p className="text-[14px]">ENS records</p>
        <span className="mono text-[11px] text-white/40">{live ? "on-chain" : "preview"}</span>
      </div>
      <dl className="mono grid gap-0 p-2 text-[12px]">
        {rows.map(([k, v, who]) => (
          <div key={k} className="grid grid-cols-[130px_1fr_auto] items-center gap-3 rounded-md px-3 py-2.5 odd:bg-white/[0.02]">
            <dt className="text-white/50">{k}</dt>
            <dd className="truncate text-white/85">{v}</dd>
            <span className="text-[10px] tracking-[0.12em] text-white/30 uppercase">{who}</span>
          </div>
        ))}
      </dl>
      <p className="border-t border-white/[0.05] px-5 py-3 text-[12px] leading-relaxed text-white/45">
        The account reads these on every agent trade. The agent&apos;s key is held, encrypted, by the Axion server; the on-chain
        policy caps what a stolen key could do.
      </p>
    </div>
  );
}

function Slider(p: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[13.5px]">{p.label}</span>
        <span className="tabular text-[22px] tracking-[-0.02em]">${p.value}</span>
      </div>
      <input
        type="range"
        aria-label={p.label}
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        onChange={(e) => p.onChange(Number(e.target.value))}
        className="range mt-3"
        style={{ ["--p" as string]: `${((p.value - p.min) / Math.max(1, p.max - p.min)) * 100}%` }}
      />
      {p.hint ? <p className="mt-2 text-[12px] text-white/40">{p.hint}</p> : null}
    </div>
  );
}

function Segs<T extends number>(p: { label: string; options: T[]; value: T; fmt: (v: T) => string; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-[13.5px]">{p.label}</span>
      <div className="seg">
        {p.options.map((o) => (
          <button key={o} type="button" aria-pressed={p.value === o} onClick={() => p.onChange(o)}>
            {p.fmt(o)}
          </button>
        ))}
      </div>
    </div>
  );
}
