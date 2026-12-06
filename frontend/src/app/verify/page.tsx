"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AxionLogo } from "@/components/brand/axion-mark";
import { Prism } from "@/components/fx/prism";
import { Icon } from "@/components/ui/icon";
import { API } from "@/lib/api";
import { short } from "@/lib/pq";
import { ScorePanel, type Scoring } from "./score-panel";

/** What GET /verify/:name returns: every field is read from the chain at request time. */
type AccountInfo = { address: string; ownerKey: string; node: string | null };

type Mandate = {
  baseSymbol: string;
  tokenSymbols: string[];
  poolId: string;
  dailyCapUsd: number;
  allocationCapUsd: number;
  maxSlippageBps: number;
  expiresAt: number;
  expired: boolean;
  maxActionsPerHour: number;
};

type AgentEvent = {
  name: "Executed" | "Rejected" | "AgentReported";
  txHash: string;
  blockNumber: number;
  at: number;
  nonce: string;
  side?: "buy" | "sell";
  amountIn?: string;
  amountOut?: string;
  symbolIn?: string;
  symbolOut?: string;
  code?: string;
  reason?: string;
  lastAction?: string;
  paused?: boolean;
};

type Lookup = {
  name: string;
  node: string;
  chainId: number;
  block: string;
  rootName: string;
  registry: string;
  resolver: string;
  nameResolver: string;
  owner: string;
  kind: "agent" | "account" | "name" | "root";
  account?: AccountInfo | null;
  fleet?: { name: string; node: string; status: "active" | "paused" | "revoked"; model: string | null; score: string | null }[];
  agent?: {
    parentName: string;
    parentIsAccountName: boolean;
    ownedByAxionAccount: boolean;
    pqKey: string;
    status: "active" | "paused" | "revoked";
    statusRaw: string;
    model: string | null;
    lastAction: string | null;
    payTo: string | null;
    description: string | null;
    web: string | null;
    payIn: { raw: string; label: string | null } | null;
    accounts: { account: string; chainId: number; expiresAt: number | null; consented: boolean; isNameOwner: boolean }[];
    registry: { registry: string; agentId: string; holder: string | null; nameConfirms: boolean; entryNamesIt: boolean; verified: boolean } | null;
    score: string | null;
    policyRaw: string;
    mandate: Mandate | null;
    nonce: string | null;
    ledger: { actionsThisHour: number; spentTodayUsd: number; deployedUsd: number } | null;
  };
  scoring?: Scoring | null;
  events?: AgentEvent[];
  history?: { enabled: boolean; syncing: boolean } | null;
};

type Failure = { kind: "not-found" | "invalid" | "offline" | "error"; name: string; message: string };

const DEMO_AGENT = "trader.demo-mlntsp.axion.eth";

const EXPLORERS: Record<number, string> = { 1: "https://etherscan.io", 11155111: "https://sepolia.etherscan.io" };
const CHAINS: Record<number, string> = { 1: "Ethereum", 11155111: "Sepolia", 31337: "local chain" };

const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const amount = (s?: string) => (s ? Number(s).toLocaleString("en-US", { maximumFractionDigits: 6 }) : "");
const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

export default function VerifyPage() {
  const [query, setQuery] = useState("");
  const [resolving, setResolving] = useState(false);
  const [result, setResult] = useState<Lookup | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  const resolve = useCallback(async (input: string) => {
    const name = input.trim().toLowerCase();
    if (!name) return;
    setQuery(name);
    setResolving(true);
    setResult(null);
    setFailure(null);
    window.history.replaceState(null, "", `?name=${encodeURIComponent(name)}`);
    try {
      const res = await fetch(`${API}/verify/${encodeURIComponent(name)}`);
      const body = (await res.json().catch(() => null)) as (Lookup & { message?: string }) | null;
      if (res.ok && body) setResult(body);
      else {
        const message = typeof body?.message === "string" ? body.message : `The server answered ${res.status}.`;
        setFailure({
          kind: res.status === 404 ? "not-found" : res.status === 422 ? "invalid" : res.status === 503 ? "offline" : "error",
          name,
          message,
        });
      }
    } catch {
      setFailure({ kind: "offline", name, message: `Can't reach the Axion server at ${API}.` });
    } finally {
      setResolving(false);
    }
  }, []);

  // A shared link (?name=trader.alice.axion.eth) resolves on load.
  useEffect(() => {
    const name = new URLSearchParams(window.location.search).get("name");
    if (!name) return;
    const timer = setTimeout(() => void resolve(name), 0);
    return () => clearTimeout(timer);
  }, [resolve]);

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
            <div className="relative grid min-h-[480px] items-center gap-6 p-6 md:p-10 lg:grid-cols-[1.05fr_1fr]">
              <div className="relative z-10">
                <p className="eyebrow flex items-center gap-2 !text-white/70">
                  <Icon name="arrow-right" size={12} /> Public verifier
                </p>
                <h1 className="display mt-6 text-[clamp(42px,5.6vw,84px)]">
                  Don’t trust the agent.
                  <br />
                  <span className="serif">Read it.</span>
                </h1>
                <p className="mt-5 max-w-[460px] text-[14.5px] leading-relaxed text-white/60">
                  Enter any Axion agent name. Its key, owner, limits and status are read from its ENS records on-chain, the
                  same records the wallet checks before every trade. No sign-in.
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
                      placeholder="trader.yourname.axion.eth"
                      aria-label="Agent ENS name"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                    />
                  </div>
                  <button type="submit" className="btn btn-primary btn-lg !h-12 w-[130px]" disabled={resolving || !query.trim()}>
                    Resolve <Icon name="arrow-right" size={14} />
                  </button>
                </form>
                <Link className="mt-4 inline-block text-[13px] underline underline-offset-4" href={`/verify?name=${DEMO_AGENT}`}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    void resolve(DEMO_AGENT);
                  }}
                >
                  Open the Sepolia demo agent
                </Link>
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
            <p className="shimmer text-[15px]">Reading {query} from ENS…</p>
            <p className="mono mt-2 text-[12px] text-white/40">owner · axion.pqkey · axion.policy · axion.status · axion.score · ScoreBond</p>
          </div>
        ) : null}

        {failure ? <FailurePanel failure={failure} /> : null}
        {result ? <Result r={result} onResolve={resolve} /> : null}

        {!result && !resolving && !failure ? (
          <div className="grid gap-5 md:grid-cols-3">
            {[
              ["Read from ENS", "The agent's key, mandate and status are ENS records. This page shows what the chain holds right now."],
              ["The same records the wallet enforces", "The account reads these records on every agent trade. Change the name and the agent's power changes."],
              ["Every action on-chain", "Executed and rejected trades are events on the account, each with a transaction you can open."],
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

function FailurePanel({ failure }: { failure: Failure }) {
  const title =
    failure.kind === "not-found"
      ? "This name is not registered."
      : failure.kind === "invalid"
        ? "That name can't be looked up."
        : failure.kind === "offline"
          ? "The verifier can't read the chain right now."
          : "The lookup failed.";
  return (
    <div className="panel fade p-8" role="alert">
      <p className="text-[16px]">{title}</p>
      <p className="mono mt-2 text-[13px] text-white/60">{failure.name}</p>
      <p className="mt-2 text-[13px] text-white/45">
        {failure.kind === "not-found"
          ? "No one owns it in the Axion registry. Check the spelling, including the account's name in the middle."
          : failure.message}
      </p>
    </div>
  );
}

function Result({ r, onResolve }: { r: Lookup; onResolve: (name: string) => void }) {
  const explorer = EXPLORERS[r.chainId];
  const provenance = (
    <div className="panel rise p-5" style={{ animationDelay: "260ms" }}>
      <p className="eyebrow">Where this came from</p>
      <div className="mt-4 grid gap-x-10 md:grid-cols-2">
        <KV k="Network" v={`${CHAINS[r.chainId] ?? `chain ${r.chainId}`} · block ${Number(r.block).toLocaleString("en-US")}`} />
        <KV k="Name owner" v={r.owner} href={explorer && `${explorer}/address/${r.owner}`} />
        <KV k="Registry" v={r.registry} href={explorer && `${explorer}/address/${r.registry}`} />
        <KV k="Resolver" v={r.resolver} href={explorer && `${explorer}/address/${r.resolver}`} />
        <KV k="Node" v={short(r.node, 10, 8)} />
        <KV k="Resolves through" v={`${r.rootName} in ENS (wildcard)`} />
      </div>
    </div>
  );

  if (r.kind !== "agent" || !r.agent) {
    return (
      <div className="grid gap-5">
        <div className="panel fade p-8">
          <p className="text-[16px]">
            <span className="mono">{r.name}</span> is registered, but it is not an agent.
          </p>
          <p className="mt-2 text-[13px] text-white/50">
            {r.kind === "account"
              ? "It is the name of an Axion account. Agents are subnames of it, such as "
              : r.kind === "root"
                ? "It is the root name every Axion account sits under. Agents look like "
                : "It has no axion.pqkey record, so no agent can sign for it. Agents look like "}
            <span className="mono text-white/70">{r.kind === "account" ? `trader.${r.name}` : `trader.yourname.${r.rootName}`}</span>.
          </p>
          {r.kind === "account" ? (
            <button type="button" className="btn btn-primary mt-5" onClick={() => onResolve(`trader.${r.name}`)}>
              Look up trader.{r.name} <Icon name="arrow-right" size={14} />
            </button>
          ) : null}
          {r.fleet && r.fleet.length > 0 ? (
            <div className="mt-6 max-w-[640px]">
              <p className="text-[12px] uppercase tracking-[0.14em] text-white/40">Agents under this name</p>
              {r.fleet.map((f) => (
                <button
                  key={f.node}
                  type="button"
                  className="mt-2 flex w-full items-center justify-between gap-4 border-t border-white/[0.05] pt-3 text-left text-[12.5px] hover:text-white"
                  onClick={() => onResolve(f.name)}
                >
                  <span className="mono min-w-0 truncate text-white/85">{f.name}</span>
                  <span className={`shrink-0 ${f.status === "active" ? "text-white/70" : "text-[#ff8aa6]"}`}>
                    {f.status}
                    {f.model ? ` · ${f.model}` : ""}
                    {f.score ? ` · score ${f.score}` : ""}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          {r.account ? (
            <div className="mt-6 max-w-[640px]">
              <KV k="Account" v={r.account.address} href={explorer && `${explorer}/address/${r.account.address}`} />
              <KV k="Owner key" v={`SLH-DSA · ${r.account.ownerKey}`} />
            </div>
          ) : null}
        </div>
        {provenance}
      </div>
    );
  }

  const a = r.agent;
  const m = a.mandate;
  const expired = !!m?.expired;
  const events = r.events ?? [];

  return (
    <div className="grid gap-5">
      {a.status !== "active" ? (
        <div className="panel fade border-[rgba(255,90,131,.35)] p-5" role="status">
          <p className="text-[15px]">
            {a.status === "revoked" ? "This agent is revoked." : "This agent is paused."}{" "}
            <span className="text-white/55">
              {a.status === "revoked"
                ? "Its owner killed it in ENS. The account refuses everything it signs, permanently."
                : a.statusRaw.trim().toLowerCase() === "paused"
                  ? "Its axion.status record is “paused”, so the account rejects its trades until the owner resumes it."
                  : `Its axion.status record is “${a.statusRaw || "empty"}”. Anything other than “active” counts as paused.`}
            </span>
          </p>
        </div>
      ) : null}
      {!a.ownedByAxionAccount ? (
        <div className="panel fade border-[rgba(255,90,131,.35)] p-5" role="alert">
          <p className="text-[15px]">
            This name is not owned by an Axion account.{" "}
            <span className="text-white/55">It has agent records, but no wallet contract enforces them. Don’t rely on it.</span>
          </p>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Identity" delay={0}>
          <p className="break-all text-[20px] tracking-[-0.02em]">{r.name}</p>
          <KV k="Owner" v={a.parentIsAccountName ? a.parentName : short(r.owner, 8, 6)} />
          <KV k="Account" v={short(r.owner, 8, 6)} href={explorer && `${explorer}/address/${r.owner}`} />
          <KV k="Owner key" v={r.account ? `SLH-DSA · ${short(r.account.ownerKey, 6, 4)}` : "unknown"} />
          <KV k="Agent key" v={`SLH-DSA · ${short(a.pqKey, 6, 4)}`} />
          <KV k="Model" v={a.model ?? "not published"} />
          <KV k="Pays to" v={a.payTo ? short(a.payTo, 8, 6) : "no address set"} href={a.payTo && explorer ? `${explorer}/address/${a.payTo}` : undefined} />
          <KV k="Paid in" v={a.payIn ? (a.payIn.label ?? short(a.payIn.raw, 10, 8)) : "not published"} />
          <KV
            k="Agent registry"
            v={a.registry ? `ERC-8004 #${a.registry.agentId} · ${a.registry.verified ? "verified both ways" : a.registry.nameConfirms ? "entry does not name this agent" : "not confirmed by the name"}` : "not registered"}
            accent={!!a.registry && !a.registry.verified}
            href={a.registry && explorer ? `${explorer}/nft/${a.registry.registry}/${a.registry.agentId}` : undefined}
          />
          {a.accounts.length === 0 ? (
            <KV k="Operates" v="no account listed" />
          ) : (
            a.accounts.map((x) => (
              <KV
                key={x.account}
                k="Operates"
                v={`${short(x.account, 8, 6)} · ${x.consented ? `consent signed, until ${x.expiresAt ? new Date(x.expiresAt).toLocaleDateString() : "?"}` : "no valid consent"}`}
                accent={!x.consented}
                href={explorer ? `${explorer}/address/${x.account}` : undefined}
              />
            ))
          )}
          {a.description && <p className="mt-3 text-[13px] leading-relaxed text-white/55">{a.description}</p>}
        </Card>

        <Card title="Mandate" delay={70}>
          {m ? (
            <>
              <div className="flex flex-wrap gap-1.5">
                <span className="chip">{usd(m.dailyCapUsd)} / day</span>
                <span className="chip">{usd(m.allocationCapUsd)} allocation</span>
                <span className="chip">
                  {m.baseSymbol} ⇄ {m.tokenSymbols.join(", ")}
                </span>
                <span className="chip">{m.maxSlippageBps / 100}% max slippage</span>
              </div>
              <KV k="Actions per hour" v={m.maxActionsPerHour === 0 ? "no limit" : String(m.maxActionsPerHour)} />
              <KV k={expired ? "Expired" : "Expires"} v={when(m.expiresAt)} accent={expired} />
              <KV k="Pool" v={short(m.poolId, 8, 6)} />
              <KV k="Recipient" v="must be the account" />
            </>
          ) : (
            <p className="text-[13.5px] leading-relaxed text-white/55">
              No readable axion.policy record. Without a mandate the account refuses this agent’s trades.
            </p>
          )}
        </Card>

        <Card title="Status" delay={140}>
          <span
            className={`chip self-start !h-8 !px-3.5 !text-[13px] ${a.status === "active" ? "chip-ok" : a.status === "paused" ? "chip-warn" : "chip-bad"}`}
          >
            <span className={`dot ${a.status === "active" ? "dot-pulse" : ""}`} /> {a.status}
          </span>
          <KV k="Score" v={r.scoring?.scored ? `${r.scoring.tierName} tier, final` : r.scoring?.pending ? "posted, in its window" : "none final"} />
          <KV k="Signed actions" v={a.nonce ?? "—"} />
          <KV k="Spent today" v={a.ledger ? usd(a.ledger.spentTodayUsd) : "—"} />
          <KV k="Out in WETH" v={a.ledger ? usd(a.ledger.deployedUsd) : "—"} />
          <KV k="Last report" v={a.lastAction ?? "none"} />
        </Card>
      </div>

      <ScorePanel name={r.name} score={a.score} scoring={r.scoring} explorer={explorer} onChanged={() => onResolve(r.name)} />

      <div className="panel rise overflow-hidden" style={{ animationDelay: "200ms" }}>
        <div className="panel-head">
          <p className="flex items-center gap-2.5 text-[14px]">
            <Icon name="scale" size={15} className="text-white/50" /> On-chain actions
          </p>
          <span className="mono text-[11.5px] text-white/45">
            {r.history?.syncing ? "indexing · " : ""}{events.length ? `latest ${events.length}` : "none indexed"}
          </span>
        </div>
        {events.length ? (
          <div className="overflow-x-auto p-5">
            <table className="w-full min-w-[640px] text-[13px]">
              <thead>
                <tr className="text-left text-white/40">
                  <th className="pb-3 font-normal">Result</th>
                  <th className="pb-3 font-normal">What</th>
                  <th className="pb-3 font-normal">When</th>
                  <th className="pb-3 font-normal">Transaction</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={`${e.txHash}-${e.name}-${e.nonce}`} className="border-t border-white/[0.05]">
                    <td className="py-2.5">
                      <span className={`chip ${e.name === "Executed" ? "chip-ok" : e.name === "Rejected" ? "chip-bad" : "chip-warn"}`}>
                        {e.name === "Executed" ? "executed" : e.name === "Rejected" ? "rejected" : e.paused ? "self-paused" : "report"}
                      </span>
                    </td>
                    <td className="py-2.5 text-white/75">
                      {e.name === "Executed"
                        ? `${e.side === "buy" ? "Bought" : "Sold"} ${amount(e.side === "buy" ? e.amountOut : e.amountIn)} WETH for ${amount(e.side === "buy" ? e.amountIn : e.amountOut)} USDC`
                        : e.name === "Rejected"
                          ? `${e.reason} (${e.code})`
                          : e.lastAction}
                    </td>
                    <td className="py-2.5 text-white/55">{when(e.at)}</td>
                    <td className="mono py-2.5">
                      {explorer ? (
                        <a className="underline decoration-white/20 underline-offset-4 hover:decoration-white/60" href={`${explorer}/tx/${e.txHash}`} target="_blank" rel="noreferrer">
                          {short(e.txHash, 8, 6)}
                        </a>
                      ) : (
                        short(e.txHash, 8, 6)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="p-5 text-[13.5px] leading-relaxed text-white/55">
            {r.history?.syncing
              ? "The event indexer is still catching up. Refresh this lookup to check for receipts."
              : r.history?.enabled === false
                ? "On-chain action indexing is disabled on this server."
                : "No executed or rejected actions for this agent have been indexed."}
          </p>
        )}
      </div>

      {provenance}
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

function KV({ k, v, accent, href }: { k: string; v: string; accent?: boolean; href?: string }) {
  const cls = `mono min-w-0 truncate ${accent ? "text-[#ff8aa6]" : "text-white/85"}`;
  return (
    <div className="flex items-center justify-between gap-4 border-t border-white/[0.05] pt-3 text-[12.5px]">
      <span className="shrink-0 text-white/45">{k}</span>
      {href ? (
        <a className={`${cls} underline decoration-white/20 underline-offset-4 hover:decoration-white/60`} href={href} target="_blank" rel="noreferrer" title={v}>
          {v}
        </a>
      ) : (
        <span className={cls} title={v}>
          {v}
        </span>
      )}
    </div>
  );
}
