"use client";

import { useState } from "react";
import { Orb } from "@/components/fx/orb";
import { HexStream } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { useSigner, wait } from "@/lib/hooks";
import { randomHex, short } from "@/lib/pq";
import { DEFAULT_MANDATE, type Mandate } from "@/lib/policy";
import { backfill } from "@/lib/sim";
import { dayKey, useAxion, type Agent } from "@/lib/store";

const SLIPS = [50, 100, 200];
const EXPIRIES = [1, 7, 30];

function encodePolicy(m: Mandate): string {
  const word = (n: number) => n.toString(16).padStart(8, "0");
  return `0x${word(m.dailyCapUsd * 1e2)}${word(m.maxSlippageBps)}${word(m.expiryDays * 86400)}…`;
}

export default function AgentPage() {
  const wallet = useAxion((s) => s.wallet)!;
  const agent = useAxion((s) => s.agent);
  const setAgent = useAxion((s) => s.setAgent);
  const setAgentStatus = useAxion((s) => s.setAgentStatus);
  const record = useAxion((s) => s.record);

  const [draft, setDraft] = useState<Mandate>(agent?.mandate ?? DEFAULT_MANDATE);
  const [editing, setEditing] = useState(!agent || agent.status === "revoked");
  const [stage, setStage] = useState<"idle" | "signing" | "writing" | "done">("idle");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const signer = useSigner();

  const ens = `trader.${wallet.label}.axion.eth`;
  const live = agent && agent.status !== "revoked" ? agent : null;
  const shown = editing ? draft : (live?.mandate ?? draft);
  const orbState = stage === "signing" || stage === "writing" ? "signing" : live ? live.status : "idle";

  async function publish() {
    setStage("signing");
    await signer.sign(1700);
    setStage("writing");
    await wait(1100);
    const now = Date.now();
    const next: Agent = {
      ens,
      pqPub: live?.pqPub ?? "0x" + randomHex(32),
      status: "active",
      mandate: draft,
      createdAt: live?.createdAt ?? now,
      expiresAt: now + draft.expiryDays * 86_400_000,
      publishedTx: "0x" + randomHex(32),
    };
    setAgent(next);
    if (!live) {
      for (const item of backfill(wallet, next, now).reverse()) record(item, dayKey(item.at));
    }
    setStage("done");
    setEditing(false);
    signer.reset();
    await wait(1600);
    setStage("idle");
  }

  const set = <K extends keyof Mandate>(k: K, v: Mandate[K]) => setDraft((d) => ({ ...d, [k]: v }));

  return (
    <div className="mx-auto grid max-w-[1320px] gap-8 lg:grid-cols-[1.15fr_1fr]">
      {/* stage */}
      <section className="rise relative flex min-h-[560px] flex-col">
        <p className="eyebrow">Agent</p>
        <h1 className="display mt-4 text-[clamp(38px,4.6vw,66px)]">
          {live ? (
            <>
              Trading under <span className="serif">your rules.</span>
            </>
          ) : (
            <>
              Give it a key. <span className="serif">Keep the leash.</span>
            </>
          )}
        </h1>
        <p className="mono mt-4 text-[13px] text-white/55">{ens}</p>

        <div className="relative mt-4 grid flex-1 place-items-center overflow-hidden">
          <Orb
            size={190}
            state={orbState}
            labels={[
              { text: `$${shown.dailyCapUsd} / day`, x: -34, y: -30 },
              { text: shown.tokens.join(" ⇄ "), x: 34, y: -24 },
              { text: `${shown.maxSlippageBps / 100}% max slippage`, x: -32, y: 32 },
              { text: `${shown.expiryDays}-day expiry`, x: 33, y: 34 },
            ]}
          />
          {live ? (
            <span className={`chip absolute top-4 right-4 ${live.status === "active" ? "chip-ok" : "chip-warn"}`}>
              <span className={`dot ${live.status === "active" ? "dot-pulse" : ""}`} /> axion.status = {live.status}
            </span>
          ) : null}
        </div>

        {live && !editing ? (
          <div className="flex flex-wrap gap-[3px]">
            {live.status === "active" ? (
              <button type="button" className="btn btn-dark btn-lg w-[180px]" onClick={() => setAgentStatus("paused")}>
                Pause agent <Icon name="pause" size={14} className="text-white/50" />
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-lg w-[180px]" onClick={() => setAgentStatus("active")}>
                Resume agent <Icon name="play" size={14} />
              </button>
            )}
            <button
              type="button"
              className="btn btn-dark btn-lg w-[180px]"
              onClick={() => {
                setDraft(live.mandate);
                setEditing(true);
              }}
            >
              Edit mandate <Icon name="sliders" size={14} className="text-white/50" />
            </button>
            {confirmRevoke ? (
              <button
                type="button"
                className="btn btn-danger btn-lg w-[200px]"
                onClick={() => {
                  setAgentStatus("revoked");
                  setConfirmRevoke(false);
                  setEditing(true);
                }}
              >
                Confirm revoke <Icon name="x" size={14} />
              </button>
            ) : (
              <button type="button" className="btn btn-dark btn-lg w-[180px]" onClick={() => setConfirmRevoke(true)}>
                Revoke key <Icon name="power" size={14} className="text-white/50" />
              </button>
            )}
          </div>
        ) : null}
      </section>

      {/* editor / records */}
      <section className="flex flex-col gap-6">
        {editing ? (
          <div className="panel rise">
            <div className="panel-head">
              <p className="text-[14px]">{live ? "Edit mandate" : agent?.status === "revoked" ? "Spawn a new agent" : "Mandate"}</p>
              <span className="mono text-[11px] text-white/40">axion.policy</span>
            </div>
            <div className="grid gap-7 p-5">
              <div>
                <div className="flex items-baseline justify-between">
                  <label htmlFor="cap" className="text-[13.5px]">
                    Daily cap
                  </label>
                  <span className="tabular text-[22px] tracking-[-0.02em]">${draft.dailyCapUsd}</span>
                </div>
                <input
                  id="cap"
                  type="range"
                  min={10}
                  max={500}
                  step={10}
                  value={draft.dailyCapUsd}
                  onChange={(e) => set("dailyCapUsd", Number(e.target.value))}
                  className="range mt-3"
                  style={{ ["--p" as string]: `${((draft.dailyCapUsd - 10) / 490) * 100}%` }}
                />
                <p className="mt-2 text-[12px] text-white/40">The most a stolen agent key could move in a day.</p>
              </div>

              <Field label="Tokens">
                <span className="chip">USDC</span>
                <span className="chip">WETH</span>
                <span className="text-[11.5px] text-white/35">v1 whitelist</span>
              </Field>
              <Field label="Pool">
                <span className="chip mono !text-[11px]">{draft.pool}</span>
              </Field>
              <Field label="Max slippage">
                <div className="seg">
                  {SLIPS.map((s) => (
                    <button key={s} type="button" aria-pressed={draft.maxSlippageBps === s} onClick={() => set("maxSlippageBps", s)}>
                      {s / 100}%
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="Expiry">
                <div className="seg">
                  {EXPIRIES.map((d) => (
                    <button key={d} type="button" aria-pressed={draft.expiryDays === d} onClick={() => set("expiryDays", d)}>
                      {d}d
                    </button>
                  ))}
                </div>
              </Field>

              {stage === "signing" ? (
                <div className="rounded-lg border border-white/[0.06] bg-black/40 p-4">
                  <p className="mb-3 text-[12.5px] text-white/60">Signing the ENS update with your owner key</p>
                  <HexStream progress={signer.progress ?? 0} seed={signer.seed} />
                </div>
              ) : stage === "writing" ? (
                <p className="shimmer text-[14px]">Relayer submitting · writing records to {ens}…</p>
              ) : null}

              <div className="flex gap-[3px]">
                <button type="button" disabled={stage !== "idle"} onClick={() => void publish()} className="btn btn-primary btn-lg flex-1">
                  {live ? "Sign & update ENS" : "Sign & spawn agent"} <Icon name="arrow-right" size={14} />
                </button>
                {live ? (
                  <button type="button" disabled={stage !== "idle"} className="btn btn-dark btn-lg" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        <div className="panel rise" style={{ animationDelay: "80ms" }}>
          <div className="panel-head">
            <p className="text-[14px]">ENS records</p>
            {stage === "done" ? (
              <span className="chip chip-ok fade">
                <Icon name="check" size={12} /> published
              </span>
            ) : (
              <span className="mono text-[11px] text-white/40">{live ? "live" : "preview"}</span>
            )}
          </div>
          <dl className="mono grid gap-0 p-2 text-[12px]">
            {[
              ["axion.pqkey", live ? short(live.pqPub, 10, 8) : "generated on spawn", "owner"],
              ["axion.policy", encodePolicy(shown), "owner"],
              ["axion.status", live?.status ?? (agent?.status === "revoked" ? "revoked" : "—"), "owner"],
              ["axion.lastAction", live ? "updated by agent" : "—", "agent"],
              ["axion.score", "—", "ScoreBond"],
            ].map(([k, v, who]) => (
              <div key={k} className="grid grid-cols-[130px_1fr_auto] items-center gap-3 rounded-md px-3 py-2.5 odd:bg-white/[0.02]">
                <dt className="text-white/50">{k}</dt>
                <dd className="truncate text-white/85">{v}</dd>
                <span className="text-[10px] tracking-[0.12em] text-white/30 uppercase">{who}</span>
              </div>
            ))}
          </dl>
          <p className="border-t border-white/[0.05] px-5 py-3 text-[12px] leading-relaxed text-white/45">
            The account reads these on every agent trade. The agent key is held by the Axion server; the on-chain policy caps
            what a stolen key could do.
          </p>
        </div>
      </section>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-[13.5px]">{label}</span>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}
