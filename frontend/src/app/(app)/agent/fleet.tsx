"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { changeAgent, type SignContext } from "@/lib/agents";
import { api } from "@/lib/api";
import type { Agent, AgentDetail } from "@/lib/types";

/**
 * The owner's agents as one fleet under their ENS name, best first. A live agent with a final
 * audited score ranks by its score tier; after that, by return on its allocation. "Prune and
 * regrow" retires the weakest (a live one has its subname burned, which the owner signs) and
 * spawns a fresh agent with the best one's settings, in paper mode until the owner takes it live.
 */

type Ranked = { agent: Agent; tier: number | null; returnPct: number | null };

const TIER = ["low", "fair", "high"];
const DAY = 86_400_000;

export function FleetPanel({
  agents,
  ownerName,
  signCtx,
  busy,
  act,
  onSelect,
  onSpawned,
}: {
  agents: Agent[];
  ownerName: string | null;
  signCtx: SignContext | null;
  busy: boolean;
  act: (label: string, work: () => Promise<unknown>) => Promise<void>;
  onSelect: (id: string) => void;
  onSpawned: (a: Agent) => void;
}) {
  const living = agents.filter((a) => a.status !== "revoked");
  const [ranked, setRanked] = useState<Ranked[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  // Reload when an agent is added, retired or taken live, not on every poll of the list.
  const fleetKey = living.map((a) => `${a.id}:${a.status}:${a.mode}`).join(",");
  const agentsRef = useRef(agents);
  useEffect(() => {
    agentsRef.current = agents;
  }, [agents]);

  const load = useCallback(async () => {
    const living = agentsRef.current.filter((a) => a.status !== "revoked");
    const [details, onChain] = await Promise.all([
      Promise.all(living.map((a) => api<AgentDetail>(`/agents/${a.id}`).catch(() => null))),
      ownerName
        ? api<{ fleet?: { name: string; tier?: number | null }[] }>(`/verify/${ownerName}`).catch(() => null)
        : Promise.resolve(null),
    ]);
    const tiers = new Map((onChain?.fleet ?? []).map((f) => [f.name, f.tier ?? null]));
    const rows: Ranked[] = living.map((a, i) => {
      const d = details[i];
      const alloc = a.config.allocationUsd;
      return {
        agent: a,
        tier: a.mode === "live" && ownerName ? (tiers.get(`${a.ensLabel}.${ownerName}`) ?? null) : null,
        returnPct: d && alloc > 0 ? ((d.stats.equityUsd - alloc) / alloc) * 100 : null,
      };
    });
    rows.sort(
      (x, y) =>
        (y.tier ?? -1) - (x.tier ?? -1) ||
        (y.returnPct ?? -Infinity) - (x.returnPct ?? -Infinity) ||
        x.agent.name.localeCompare(y.agent.name),
    );
    setRanked(rows);
  }, [ownerName]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => void load(), 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load, fleetKey]);

  if (agents.length === 0) return null;
  const best = ranked?.[0];
  const weakest = ranked && ranked.length >= 2 ? ranked[ranked.length - 1] : null;

  async function pruneAndRegrow() {
    if (!best || !weakest) return;
    setConfirm(false);
    await act(`Retiring ${weakest.agent.name}…`, async () => {
      await changeAgent(
        weakest.agent,
        weakest.agent.mode === "live" ? { status: "revoked", burn: true } : { status: "revoked" },
        signCtx,
      );
      const b = best.agent;
      const child = await api<Agent>("/agents", {
        body: {
          name: `${b.name.replace(/ · gen \d+$/, "")} · gen ${generation(b.name) + 1}`,
          timeframe: b.timeframe,
          model: b.model,
          config: { ...b.config, expiresAt: Date.now() + Math.max(DAY, b.config.expiresAt - Date.now()) },
        },
      });
      await api(`/agents/${child.id}/plan`, { body: {} });
      await api(`/agents/${child.id}/start`, { body: { mode: "paper" } });
      onSpawned(child);
    });
    void load();
  }

  return (
    <section className="panel rise p-5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="eyebrow">Fleet</p>
        <span className="mono truncate text-[11px] text-white/40">{ownerName ? `*.${ownerName}` : "paper agents"}</span>
      </div>
      <p className="mt-2 text-[12.5px] leading-relaxed text-white/55">
        Each agent is a subname of yours. Ranked by audited score, then by return.
      </p>

      <ol className="mt-4 grid gap-1">
        {(ranked ?? living.map((agent) => ({ agent, tier: null, returnPct: null }))).map((r, i) => (
          <li key={r.agent.id}>
            <button
              type="button"
              onClick={() => onSelect(r.agent.id)}
              className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-[12.5px] hover:bg-white/[0.03]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="mono w-6 shrink-0 text-white/40">#{i + 1}</span>
                <span className="min-w-0 truncate text-white/85">{r.agent.name}</span>
                <span className="mono shrink-0 text-[10.5px] text-white/35">
                  {r.agent.mode === "live" ? `${r.agent.ensLabel}.` : "paper"}
                </span>
              </span>
              <span className="mono shrink-0 text-[11.5px] text-white/60">
                {r.tier !== null ? <span className="mr-2 text-[var(--cyan)]">{TIER[r.tier]}</span> : null}
                {r.returnPct === null ? "–" : `${r.returnPct >= 0 ? "+" : ""}${r.returnPct.toFixed(2)}%`}
              </span>
            </button>
          </li>
        ))}
      </ol>

      {weakest && best ? (
        confirm ? (
          <div className="mt-4 rounded-lg border border-[#ff8aa6]/30 bg-[#ff8aa6]/[0.05] p-3 text-[12.5px] leading-relaxed text-white/70">
            Retire <span className="text-white">{weakest.agent.name}</span>
            {weakest.agent.mode === "live" ? (
              <>
                : burn <span className="mono text-white/85">{weakest.agent.ensLabel}.{ownerName}</span> (you sign), so its key can never trade again
              </>
            ) : null}
            . Then spawn a new paper agent with <span className="text-white">{best.agent.name}</span>&apos;s settings.
            <div className="mt-3 flex gap-[3px]">
              <button type="button" className="btn btn-danger flex-1" disabled={busy} onClick={() => void pruneAndRegrow()}>
                Prune and regrow
              </button>
              <button type="button" className="btn btn-dark" onClick={() => setConfirm(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-dark mt-4 w-full" disabled={busy || (weakest.agent.mode === "live" && !signCtx)} onClick={() => setConfirm(true)}>
            Prune the weakest, regrow from the best <Icon name="refresh" size={13} className="text-white/50" />
          </button>
        )
      ) : (
        <p className="mt-4 text-[12px] text-white/40">Spawn a second agent to compare and prune.</p>
      )}
    </section>
  );
}

function generation(name: string): number {
  const m = / · gen (\d+)$/.exec(name);
  return m ? Number(m[1]) : 1;
}
