"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FeedDetail } from "@/components/app/feed";
import { ModelPicker } from "@/components/app/model-picker";
import { ActivityPanel, MarketStrip, PnlCard, TickerTape } from "@/components/app/trading";
import { TvChart } from "@/components/app/tv-chart";
import { Orb } from "@/components/fx/orb";
import { PopupAgent } from "@/components/popup/agent";
import { HexStream, Stat } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { changeAgent, DEFAULT_CONFIG, goLive, type RecordChange, type SignContext } from "@/lib/agents";
import { api, stream } from "@/lib/api";
import type { CallLine } from "@/lib/batch";
import { useApi, useSigner } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { useSession } from "@/lib/session";
import { useAxion } from "@/lib/store";
import { useExtensionSurface } from "@/lib/surface";
import { FleetPanel } from "./fleet";
import type {
  AccountInfo,
  Agent,
  AgentConfig,
  AgentDetail,
  ChainConfig,
  Decision,
  LlmKey,
  MarketOverview,
  ModelRef,
  NewsSnapshot,
  Page,
  Position,
  Providers,
} from "@/lib/types";

const SLIPS = [50, 100, 200];
const EXPIRIES = [1, 7, 30];
const TIMEFRAMES = ["15m", "1h", "4h"] as const;
const DAY = 86_400_000;

type Pending = { lines: CallLine[]; sign: () => Promise<void>; resolve: () => void; reject: (e: Error) => void };

export default function AgentPage() {
  const ext = useExtensionSurface();
  const [desk, setDesk] = useState<{ creating: boolean } | null>(null);
  if (!ext) return <AgentDesk />;
  if (!desk) return <PopupAgent onDesk={(creating) => setDesk({ creating })} />;
  return (
    <div className="flex flex-col gap-3">
      <button type="button" className="flex w-fit items-center gap-1.5 text-[12px] text-white/55 transition hover:text-white" onClick={() => setDesk(null)}>
        <Icon name="arrow-left" size={13} /> Agent overview
      </button>
      <AgentDesk initialCreating={desk.creating} />
    </div>
  );
}

function AgentDesk({ initialCreating = false }: { initialCreating?: boolean }) {
  const account = useSession((s) => s.account)!;
  const wallet = useAxion((s) => s.wallet)!;
  const setSummary = useAxion((s) => s.setAgent);
  const chain = useApi<ChainConfig>("/chain", { pub: true });
  const info = useApi<AccountInfo>("/account", { every: 15_000 });
  const list = useApi<Agent[]>("/agents", { every: 8_000 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(initialCreating);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmKill, setConfirmKill] = useState(false);
  const signer = useSigner();

  const agents = useMemo(() => list.data ?? [], [list.data]);
  const fallbackId = agents.find((a) => a.status !== "revoked")?.id ?? agents[0]?.id ?? null;
  const currentId = selectedId ?? fallbackId;
  const detail = useApi<AgentDetail>(currentId ? `/agents/${currentId}` : null, { every: 10_000 });
  const decisions = useApi<Page<Decision>>(currentId ? `/agents/${currentId}/decisions?limit=40` : null, { every: 30_000 });
  const positions = useApi<Position[]>(currentId ? `/agents/${currentId}/positions` : null, { every: 15_000 });
  const market = useApi<MarketOverview>("/market/overview", { every: 10_000 });
  const news = useApi<NewsSnapshot>("/market/news", { every: 300_000 });
  const [selectedDecision, setSelectedDecision] = useState<Decision | null>(null);
  const agent = detail.data && detail.data.id === currentId ? detail.data : null;
  const showCreate = creating;

  const reloadDetail = detail.reload;
  const reloadDecisions = decisions.reload;
  const reloadPositions = positions.reload;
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
        reloadPositions();
      },
      ctl.signal,
    );
    return () => ctl.abort();
  }, [currentId, reloadDetail, reloadDecisions, reloadPositions]);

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

  const liveHint = !chain.data?.live ? "No chain connected on the server" : !info.data?.deployed ? "Deploy your account first" : null;

  return (
    <div className="mx-auto grid w-full max-w-[1480px] min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      <MarketStrip
        market={market.data}
        news={news.data}
        right={
          <>
            {agents.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => {
                  setSelectedId(a.id);
                  setEditing(false);
                }}
                className={`chip ${a.id === currentId ? "chip-blue" : ""}`}
              >
                <span className={`dot ${a.status === "active" ? "dot-pulse text-[var(--cyan)]" : a.status === "revoked" ? "text-[#ff8aa6]" : ""}`} />
                {a.name}
                <span className="text-white/40">{a.mode}</span>
              </button>
            ))}
            <button type="button" className="btn btn-primary !h-9 !px-4 !text-[13px]" onClick={() => setCreating(true)}>
              <Icon name="plus" size={13} /> New agent
            </button>
          </>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="grid min-w-0 content-start gap-5">
          <div className="agent-chart panel rise h-[clamp(420px,62vh,640px)] overflow-hidden p-1.5">
            {/* Mount once the agent (and so the timeframe and strategy) is known: each remount reloads the widget. */}
            {list.data !== null && (!currentId || agent) ? (
              <TvChart symbol={market.data?.pair?.tvSymbol ?? "BINANCE:ETHUSDC"} timeframe={agent?.timeframe ?? "1h"} strategy={agent?.plan?.strategy} />
            ) : (
              <div className="grid h-full place-items-center text-[13px] text-white/40">Loading chart…</div>
            )}
          </div>
          <ActivityPanel agent={agent} decisions={decisions.data} positions={positions.data} news={news.data} onSelect={setSelectedDecision} />
          {agent ? <Records agent={agent} ensName={ensName} /> : null}
        </div>

        <aside className="grid min-w-0 content-start gap-5">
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
                    <div key={i} className="grid grid-cols-[100px_minmax(0,1fr)] sm:grid-cols-[130px_minmax(0,1fr)] gap-3 break-words rounded-md px-3 py-2.5 odd:bg-white/[0.02]">
                      <dt className="min-w-0 break-all text-white/50" title={l.record}>
                        {l.record}
                      </dt>
                      <dd className="min-w-0 break-words text-white/85">{l.value}</dd>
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

          <section className="panel rise relative overflow-hidden px-5 pt-5 pb-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="eyebrow">Agent</p>
                <p className="mt-2 truncate text-[18px] tracking-[-0.02em]">
                  {agent?.mode === "live" && agent.status !== "revoked" ? (
                    <>
                      Trading under <span className="serif">your rules.</span>
                    </>
                  ) : (
                    <>
                      Give it a key. <span className="serif">Keep the leash.</span>
                    </>
                  )}
                </p>
                <p className="mono mt-1 truncate text-[11.5px] text-white/50">{agent?.mode === "live" ? ensName : agent ? `${agent.name} · paper trading` : ensName}</p>
              </div>
              {agent ? (
                <span className={`chip shrink-0 ${agent.status === "active" ? "chip-ok" : agent.status === "revoked" ? "chip-bad" : "chip-warn"}`}>
                  <span className={`dot ${agent.status === "active" ? "dot-pulse" : ""}`} />
                  {agent.mode === "live" ? `axion.status = ${agent.status}` : `paper · ${agent.status}`}
                </span>
              ) : null}
            </div>

            <div className="relative -mx-5 grid place-items-center overflow-hidden">
              <Orb
                size={128}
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
            </div>

            {agent?.state.pausedReason && agent.status === "paused" ? (
              <p className="mb-3 text-[12.5px] text-[#ffb07a]">Paused: {agent.state.pausedReason}</p>
            ) : null}
            {error ? (
              <p className="mb-3 text-[13px] text-[#ff8aa6]" role="alert">
                {error}
              </p>
            ) : null}

            {agent ? (
              <Actions
                agent={agent}
                busy={busy}
                canGoLive={!!signCtx}
                liveHint={liveHint}
                confirmKill={confirmKill}
                setConfirmKill={setConfirmKill}
                onPlan={() => act("Planning…", () => api(`/agents/${agent.id}/plan`, { body: {} }))}
                onStartPaper={() => change("Starting…", { status: "active" })}
                onGoLive={() => act("Going live…", () => goLive(agent, signCtx!))}
                onPause={() => change("Pausing…", { status: "paused" })}
                onResume={() => change("Resuming…", { status: "active" })}
                onKill={() => change("Killing…", { status: "revoked" })}
                onBurn={() => change("Burning the name…", { status: "revoked", burn: true })}
                onEndpoints={() => change("Publishing endpoints…", { endpoints: true })}
                onEdit={() => setEditing(true)}
                onProbe={() =>
                  act("Sending a $5 test trade…", async () => {
                    setProbe(null);
                    setProbe(await api<ProbeResult>(`/agents/${agent.id}/live/probe`, { body: { usd: 5 } }));
                  })
                }
              />
            ) : list.data !== null ? (
              <button type="button" className="btn btn-primary btn-lg w-full" onClick={() => setCreating(true)}>
                Configure your first agent <Icon name="arrow-right" size={14} />
              </button>
            ) : null}
            {agent?.mode === "live" && probe ? <ProbeLine result={probe} chainId={chain.data?.chainId} /> : null}
          </section>

          {agent && editing ? (
            <MandateEditor
              config={agent.config}
              live={agent.mode === "live"}
              onCancel={() => setEditing(false)}
              onSave={(config) => change("Updating mandate…", { config })}
            />
          ) : null}

          {agent ? (
            <>
              <PnlCard agent={agent} />
              {agent.plan ? <PlanPanel agent={agent} /> : null}
            </>
          ) : null}

          <FleetPanel
            agents={agents}
            ownerName={info.data?.ensName ?? null}
            signCtx={signCtx}
            busy={!!busy}
            act={act}
            onSelect={(id) => {
              setSelectedId(id);
              setEditing(false);
            }}
            onSpawned={(a) => setSelectedId(a.id)}
          />
        </aside>
      </div>

      {market.data?.tape.length ? (
        <div className="agent-tape sticky bottom-3 z-20 min-w-0 overflow-hidden">
          <TickerTape tape={market.data.tape} />
        </div>
      ) : null}

      {showCreate ? (
        <ConfigureModal
          news={news.data}
          liveHint={signCtx ? null : liveHint ?? "Connect to the chain"}
          onClose={() => {
            setCreating(false);
            reloadList();
            reloadDetail();
          }}
          onCreated={(a) => {
            setSelectedId(a.id);
            reloadList();
          }}
          onGoLive={(a) => void act("Going live…", () => goLive(a, signCtx!))}
        />
      ) : null}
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
  onProbe: () => void;
  onBurn: () => void;
  onEndpoints: () => void;
}) {
  const { agent: a, busy } = p;
  if (busy) return <p className="shimmer text-[14px]">{busy}</p>;
  if (a.status === "revoked") return <p className="text-[13px] text-white/50">Killed. Its key can no longer trade.</p>;
  const live = a.mode === "live";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-[3px]">
        {!a.plan || (!live && a.status !== "active") ? (
          <button type="button" className={`btn ${a.plan ? "btn-dark" : "btn-primary"} btn-lg w-full sm:w-[170px]`} onClick={p.onPlan}>
            {a.plan ? "Re-plan" : "Ask for a plan"} <Icon name="spark" size={14} />
          </button>
        ) : null}
        {a.plan && !live && a.status !== "active" ? (
          <button type="button" className="btn btn-dark btn-lg w-full sm:w-[170px]" onClick={p.onStartPaper}>
            {a.status === "paused" ? "Resume paper" : "Start paper"} <Icon name="play" size={14} className="text-white/50" />
          </button>
        ) : null}
        {a.plan && !live ? (
          <button
            type="button"
            className="btn btn-primary btn-lg w-full sm:w-[170px]"
            disabled={!p.canGoLive}
            title={p.liveHint ?? undefined}
            onClick={p.onGoLive}
          >
            Go live <Icon name="bolt" size={14} />
          </button>
        ) : null}
        {a.status === "active" ? (
          <button type="button" className="btn btn-dark btn-lg w-full sm:w-[170px]" onClick={p.onPause}>
            Pause {live ? "in ENS" : ""} <Icon name="pause" size={14} className="text-white/50" />
          </button>
        ) : null}
        {live && a.status === "paused" ? (
          <button type="button" className="btn btn-primary btn-lg w-full sm:w-[170px]" onClick={p.onResume}>
            Resume in ENS <Icon name="play" size={14} />
          </button>
        ) : null}
        {live ? (
          <button
            type="button"
            className="btn btn-dark btn-lg w-full sm:w-[170px]"
            onClick={p.onProbe}
            title="The agent signs a $5 buy and it is sent whatever the agent's own checks say, so the contract decides on-chain."
          >
            Test trade <Icon name="swap" size={14} className="text-white/50" />
          </button>
        ) : null}
        <button type="button" className="btn btn-dark btn-lg w-full sm:w-[170px]" onClick={p.onEdit}>
          Edit mandate <Icon name="sliders" size={14} className="text-white/50" />
        </button>
        {p.confirmKill ? (
          <>
            <button type="button" className="btn btn-danger btn-lg w-full sm:w-[170px]" onClick={p.onKill}>
              Confirm kill <Icon name="x" size={14} />
            </button>
            {live ? (
              <button
                type="button"
                className="btn btn-danger btn-lg w-full sm:w-[170px]"
                onClick={p.onBurn}
                title="Also burn the agent's subname: its key is wiped and the name given to nobody, so it can never sign again."
              >
                Kill + burn name <Icon name="power" size={14} />
              </button>
            ) : null}
          </>
        ) : (
          <button type="button" className="btn btn-dark btn-lg w-full sm:w-[170px]" onClick={() => p.setConfirmKill(true)}>
            Kill {live ? "(revoke)" : ""} <Icon name="power" size={14} className="text-white/50" />
          </button>
        )}
      </div>
      {a.plan && !live && p.liveHint ? <p className="text-[12px] text-white/40">Live trading: {p.liveHint.toLowerCase()}.</p> : null}
      {live ? (
        <p className="text-[12px] text-white/40">
          Every change to a live agent is an ENS record you sign; the contract reads it on every trade.{" "}
          <button type="button" className="text-white/60 underline decoration-white/20 underline-offset-4 hover:text-white" onClick={p.onEndpoints}>
            Publish its MCP and A2A endpoints
          </button>
        </p>
      ) : null}
    </div>
  );
}

function ConfigureModal({
  news,
  liveHint,
  onClose,
  onCreated,
  onGoLive,
}: {
  news: NewsSnapshot | null;
  liveHint: string | null;
  onClose: () => void;
  onCreated: (a: Agent) => void;
  onGoLive: (a: AgentDetail) => void;
}) {
  const keys = useApi<LlmKey[]>("/llm/keys");
  const providers = useApi<Providers>("/llm/providers");
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState("Trader");
  const [timeframe, setTimeframe] = useState<(typeof TIMEFRAMES)[number]>("1h");
  const [model, setModel] = useState<ModelRef>({ kind: "demo" });
  const [config, setConfig] = useState<AgentConfig>(() => DEFAULT_CONFIG(Date.now()));
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agent, setAgent] = useState<AgentDetail | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // Step 1 -> 2: create the agent, have the model plan it, show the signal and its backtest.
  const getSignal = () =>
    run("Reading the market and asking the model…", async () => {
      const created =
        agent ??
        (await api<Agent>("/agents", {
          body: { name, timeframe, model, config: { ...config, expiresAt: Date.now() + days * DAY } },
        }));
      onCreated(created);
      await api(`/agents/${created.id}/plan`, { body: {} });
      setAgent(await api<AgentDetail>(`/agents/${created.id}`));
      setStep(2);
    });

  const startPaper = () =>
    run("Starting…", async () => {
      await api(`/agents/${agent!.id}/start`, { body: { mode: "paper" } });
      onClose();
    });

  const steps = ["Configure", "AI signal", "Run"] as const;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Configure agent" className="panel rise w-full max-w-[980px]" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <p className="text-[15px]">Configure agent</p>
          <button type="button" className="text-white/50 transition hover:text-white" onClick={onClose} disabled={!!busy} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>
        <ol className="flex items-center gap-3 px-6 pt-5">
          {steps.map((label, i) => {
            const n = (i + 1) as 1 | 2 | 3;
            const done = n < step;
            return (
              <li key={label} className="flex flex-1 items-center gap-3 last:flex-none">
                <span className="flex items-center gap-2">
                  <span
                    className={`grid size-6 place-items-center rounded-full text-[11.5px] ${
                      n === step ? "bg-white text-black" : done ? "bg-[#2450ff] text-white" : "bg-white/[0.07] text-white/45"
                    }`}
                  >
                    {done ? <Icon name="check" size={12} /> : n}
                  </span>
                  <span className={`text-[12.5px] ${n === step ? "text-white" : "text-white/45"}`}>{label}</span>
                </span>
                {i < steps.length - 1 ? <span className="h-px flex-1 bg-white/[0.08]" /> : null}
              </li>
            );
          })}
        </ol>

        {step === 1 ? (
          <div className="grid gap-8 p-6 lg:grid-cols-2">
            <div className="grid content-start gap-6">
              <p className="eyebrow">Parameters</p>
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
              <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] px-4 py-3">
                <span className="text-[13.5px]">Asset</span>
                <span className="mono text-[12.5px] text-white/75">ETH/USDC · spot · Uniswap v4</span>
              </div>
              <div className="grid gap-2">
                <span className="text-[13.5px]">Model</span>
                <ModelPicker value={model} onChange={setModel} providers={providers.data} keys={keys.data} />
                <span className="text-[12px] text-white/40">The model picks the strategy; it never sees keys or calldata.</span>
              </div>
              <div className="flex items-start justify-between gap-4 rounded-lg border border-white/[0.06] bg-white/[0.02] px-4 py-3">
                <div>
                  <p className="text-[13.5px]">News sentiment</p>
                  <p className="mt-1 text-[12px] text-white/45">
                    {news && news.source !== "none"
                      ? `${news.count} headlines scored now: ${news.label}. Fed to the model as untrusted data.`
                      : "No news source on the server."}
                  </p>
                </div>
                <span className={`chip shrink-0 ${news?.label === "bullish" ? "chip-ok" : news?.label === "bearish" ? "chip-bad" : ""}`}>{news?.label ?? "—"}</span>
              </div>
            </div>
            <div className="grid content-start gap-6">
              <p className="eyebrow">Mandate · enforced on-chain</p>
              <Slider label="Allocation" value={config.allocationUsd} min={50} max={2000} step={50} onChange={(v) => setConfig((c) => ({ ...c, allocationUsd: v, dailyCapUsd: Math.min(c.dailyCapUsd, v) }))} hint="The most the agent may have out at once." />
              <Slider label="Daily cap" value={config.dailyCapUsd} min={10} max={Math.max(10, config.allocationUsd)} step={10} onChange={(v) => setConfig((c) => ({ ...c, dailyCapUsd: v }))} hint="The most a stolen agent key could spend in a day." />
              <Segs label="Max slippage" options={SLIPS} value={config.maxSlippageBps} fmt={(s) => `${s / 100}%`} onChange={(v) => setConfig((c) => ({ ...c, maxSlippageBps: v }))} />
              <Segs label="Expiry" options={EXPIRIES} value={days} fmt={(d) => `${d}d`} onChange={setDays} />
              <Segs label="Trades per hour" options={[2, 6, 12]} value={config.maxActionsPerHour} fmt={(n) => `${n}`} onChange={(v) => setConfig((c) => ({ ...c, maxActionsPerHour: v }))} />
              <p className="text-[12px] leading-relaxed text-white/40">
                Stops and take-profits are set from volatility (ATR) by the plan; the contract rejects anything outside this mandate.
              </p>
            </div>
          </div>
        ) : null}

        {step === 2 && agent?.plan ? (
          <div className="p-6">
            <PlanPanel agent={agent} wide />
          </div>
        ) : null}

        {step === 3 && agent ? (
          <div className="grid gap-5 p-6">
            <dl className="mono grid gap-0 text-[12.5px]">
              {(
                [
                  ["agent", `${agent.name} · ${agent.timeframe}`],
                  ["strategy", agent.plan ? `${agent.plan.strategy.replace(/_/g, " ")} · confidence ${agent.plan.confidence}` : "—"],
                  ["model", agent.plan?.source === "llm" ? agent.plan.model : "rule-based"],
                  ["mandate", `$${agent.config.dailyCapUsd}/day · $${agent.config.allocationUsd} · ${agent.config.maxSlippageBps / 100}% · ${agent.config.maxActionsPerHour}/h`],
                  ["pair", "ETH/USDC on Uniswap v4"],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="grid grid-cols-[100px_minmax(0,1fr)] sm:grid-cols-[120px_minmax(0,1fr)] gap-3 break-words rounded-md px-3 py-2.5 odd:bg-white/[0.02]">
                  <dt className="text-white/45">{k}</dt>
                  <dd className="text-white/85">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="text-[12.5px] leading-relaxed text-white/50">
              Paper trading simulates fills at the live price. Going live creates the agent&apos;s ENS name and records with one SLH-DSA
              signature; after that every trade is checked by the contract.
            </p>
          </div>
        ) : null}

        {error ? (
          <p className="px-6 pb-3 text-[13px] text-[#ff8aa6]" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-[3px] border-t border-white/[0.06] px-6 py-4">
          {busy ? <p className="shimmer mr-auto text-[13px]">{busy}</p> : null}
          {step > 1 && !busy ? (
            <button type="button" className="btn btn-dark btn-lg mr-auto" onClick={() => setStep((s) => (s - 1) as 1 | 2)}>
              <Icon name="arrow-left" size={14} /> Back
            </button>
          ) : null}
          <button type="button" className="btn btn-dark btn-lg" onClick={onClose} disabled={!!busy}>
            {agent ? "Close" : "Cancel"}
          </button>
          {step === 1 ? (
            <button type="button" className="btn btn-primary btn-lg" disabled={!!busy || !name.trim()} onClick={() => void getSignal()}>
              {agent ? "Re-plan" : "Get AI signal"} <Icon name="spark" size={14} />
            </button>
          ) : null}
          {step === 2 ? (
            <button type="button" className="btn btn-primary btn-lg" onClick={() => setStep(3)}>
              Next <Icon name="arrow-right" size={14} />
            </button>
          ) : null}
          {step === 3 && agent ? (
            <>
              <button type="button" className="btn btn-dark btn-lg" disabled={!!busy} onClick={() => void startPaper()}>
                Start paper <Icon name="play" size={14} className="text-white/50" />
              </button>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={!!busy || !!liveHint}
                title={liveHint ?? undefined}
                onClick={() => {
                  onClose();
                  onGoLive(agent);
                }}
              >
                Go live <Icon name="bolt" size={14} />
              </button>
            </>
          ) : null}
        </div>
        {step === 3 && liveHint ? <p className="px-6 pb-4 text-right text-[12px] text-white/40">Live trading: {liveHint.toLowerCase()}.</p> : null}
      </div>
    </div>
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

function PlanPanel({ agent, wide = false }: { agent: AgentDetail; wide?: boolean }) {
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
        <div className={`mt-4 grid grid-cols-3 gap-5 ${wide ? "sm:grid-cols-6" : ""}`}>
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
    ["axion.model", agent.plan?.source === "llm" ? agent.plan.model : agent.model.kind === "demo" ? (agent.model.model ?? "server model") : "your key", "owner"],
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
          <div key={k} className="grid grid-cols-[90px_minmax(0,1fr)_auto] sm:grid-cols-[130px_minmax(0,1fr)_auto] items-center gap-3 rounded-md px-3 py-2.5 odd:bg-white/[0.02]">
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

type ProbeResult = { outcome: "executed" | "rejected"; tx: string | null; code: string | null };

const EXPLORERS: Record<number, string> = { 1: "https://etherscan.io", 11155111: "https://sepolia.etherscan.io" };

/** The contract's verdict on the owner's test trade, with its transaction. */
function ProbeLine({ result, chainId }: { result: ProbeResult; chainId?: number }) {
  const explorer = chainId ? EXPLORERS[chainId] : undefined;
  const ok = result.outcome === "executed";
  return (
    <p className={`mt-3 text-[12.5px] ${ok ? "text-[var(--cyan)]" : "text-[#ff8aa6]"}`} role="status">
      {ok ? "Executed on-chain: the contract allowed the $5 buy." : `Rejected on-chain: ${result.code ?? "refused by the contract"}.`}{" "}
      {result.tx ? (
        explorer ? (
          <a className="mono underline underline-offset-4" href={`${explorer}/tx/${result.tx}`} target="_blank" rel="noreferrer">
            {result.tx.slice(0, 10)}…{result.tx.slice(-6)}
          </a>
        ) : (
          <span className="mono">{result.tx.slice(0, 10)}…</span>
        )
      ) : null}
    </p>
  );
}
