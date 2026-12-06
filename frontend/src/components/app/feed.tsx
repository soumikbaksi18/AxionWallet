"use client";

import { useEffect } from "react";
import { Icon } from "@/components/ui/icon";
import { CopyButton } from "@/components/ui/bits";
import { ago, useNow } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { ATLAS, REASON } from "@/lib/policy";
import type { Decision } from "@/lib/types";

export const KIND_LABEL: Record<Decision["kind"], string> = {
  plan: "Plan",
  entry: "Buy",
  exit: "Sell",
  rejected: "Rejected",
  skipped: "Skipped",
  supervisor: "Supervisor",
  breaker: "Breaker",
  data: "Data",
  status: "Status",
  chain: "On-chain",
};

export function tone(d: Decision): "ok" | "bad" | "info" {
  return d.verdict === "executed" ? "ok" : d.verdict === "rejected" ? "bad" : "info";
}

export function FeedRow({
  item,
  agentName,
  onSelect,
  selected,
}: {
  item: Decision;
  agentName?: string;
  onSelect?: (item: Decision) => void;
  selected?: boolean;
}) {
  const now = useNow();
  const t = tone(item);
  const atlas = item.code ? ATLAS[item.code] : undefined;
  const Tag = onSelect ? "button" : "div";
  const line = item.code ? `${item.code} · ${REASON[item.code]}` : (item.rationale ?? "");
  return (
    <Tag
      type={onSelect ? "button" : undefined}
      onClick={onSelect ? () => onSelect(item) : undefined}
      className={`rise group flex w-full items-start gap-4 border-b border-white/[0.05] px-5 py-3.5 text-left transition last:border-0 ${onSelect ? "hover:bg-white/[0.025]" : ""} ${selected ? "bg-white/[0.04]" : ""}`}
    >
      <span
        className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full ${
          t === "ok"
            ? "bg-[rgba(56,217,255,.1)] text-[var(--cyan)]"
            : t === "bad"
              ? "bg-[rgba(255,90,131,.1)] text-[#ff8aa6]"
              : "bg-white/[0.05] text-white/50"
        }`}
      >
        <Icon name={t === "ok" ? "check" : t === "bad" ? "x" : item.kind === "chain" ? "globe" : "spark"} size={13} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[14px] text-white">
          <span className="truncate">{item.summary}</span>
          {item.data?.tx ? <span className="chip chip-sq !h-[18px] !px-1.5 !text-[10px]">tx</span> : null}
        </span>
        {line || agentName ? (
          <span className="mono mt-1 block truncate text-[11.5px] text-white/45">
            {agentName ? <span className="text-white/60">{agentName} · </span> : null}
            {line}
            {atlas ? <span className="text-[#ffb07a]"> · consistent with {atlas.id}</span> : null}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1.5">
        <span className={`chip chip-sq ${t === "ok" ? "chip-ok" : t === "bad" ? "chip-bad" : ""}`}>{KIND_LABEL[item.kind]}</span>
        <span className="mono text-[10.5px] text-white/35" suppressHydrationWarning>
          {ago(item.at, now)}
        </span>
      </span>
    </Tag>
  );
}

export function FeedDetail({ item, onClose }: { item: Decision; onClose: () => void }) {
  const t = tone(item);
  const atlas = item.code ? ATLAS[item.code] : undefined;
  const intent = item.data?.intent;
  const checks = item.data?.checks ?? [];
  const tx = item.data?.tx;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal aria-label="Decision detail">
      <button type="button" className="fade absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-label="Close" />
      <aside className="panel rise relative m-2 flex w-full max-w-[480px] flex-col overflow-y-auto !rounded-[16px]">
        <div className="panel-head">
          <span className={`chip chip-sq ${t === "ok" ? "chip-ok" : t === "bad" ? "chip-bad" : ""}`}>
            <span className="dot" /> {KIND_LABEL[item.kind]}
            {tx ? " · on-chain" : ""}
          </span>
          <button type="button" className="btn btn-dark btn-sq" onClick={onClose} aria-label="Close">
            <Icon name="x" size={14} />
          </button>
        </div>
        <div className="p-5">
          <h2 className="text-[20px] tracking-[-0.03em]">{item.summary}</h2>
          <p className="mt-1.5 text-[13px] text-white/50">{new Date(item.at).toLocaleString()}</p>

          {item.code ? (
            <div className="mt-5 rounded-lg border border-[rgba(255,90,131,.25)] bg-[rgba(255,90,131,.06)] p-4">
              <p className="mono text-[12px] text-[#ff8aa6]">{item.code}</p>
              <p className="mt-1 text-[14px]">{REASON[item.code]}</p>
              {atlas ? (
                <p className="mt-2 text-[12.5px] text-white/55">
                  Pattern consistent with <span className="mono text-[#ffb07a]">{atlas.id}</span> · {atlas.name}. The policy
                  sees the violation, not the cause.
                </p>
              ) : null}
            </div>
          ) : null}

          {item.rationale ? (
            <div className="mt-5">
              <p className="eyebrow">Rationale</p>
              <p className="mt-2 rounded-lg border border-white/[0.06] bg-black/40 px-3 py-2.5 text-[12.5px] leading-relaxed text-white/75">
                {item.rationale}
              </p>
              {item.rationaleHash ? <p className="mono mt-1.5 text-[10.5px] text-white/35">keccak256 {short(item.rationaleHash, 10, 8)} · signed in the intent</p> : null}
            </div>
          ) : null}

          {checks.length ? (
            <>
              <p className="eyebrow mt-6">Checks, in contract order</p>
              <ul className="mt-2">
                {checks.map((c) => (
                  <li key={c.label} className="flex items-center justify-between gap-4 border-b border-white/[0.05] py-2.5 text-[13px]">
                    <span className="flex items-center gap-2.5">
                      <Icon name={c.ok ? "check" : "x"} size={13} className={c.ok ? "text-[var(--cyan)]" : "text-[#ff8aa6]"} />
                      {c.label}
                    </span>
                    <span className="mono truncate text-[11.5px] text-white/45">{c.detail}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          {intent ? (
            <>
              <p className="eyebrow mt-6">Intent (structured, not calldata)</p>
              <pre className="mono mt-2 overflow-x-auto rounded-lg border border-white/[0.06] bg-black/50 p-4 text-[11px] leading-relaxed text-white/70">
                {JSON.stringify(
                  {
                    ...intent,
                    agentNode: short(intent.agentNode, 10, 6),
                    poolId: short(intent.poolId, 10, 6),
                    rationaleHash: short(intent.rationaleHash, 10, 6),
                  },
                  null,
                  2,
                )}
              </pre>
            </>
          ) : null}

          {tx ? (
            <dl className="mt-6 grid gap-2.5 text-[12.5px]">
              <div className="flex justify-between">
                <dt className="text-white/45">Signature</dt>
                <dd className="mono">SLH-DSA · 7,856 B</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-white/45">Tx</dt>
                <dd className="flex items-center gap-3">
                  <span className="mono">{short(tx, 10, 8)}</span>
                  <CopyButton value={tx} label="" />
                </dd>
              </div>
            </dl>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
