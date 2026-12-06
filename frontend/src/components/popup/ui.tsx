"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { KIND_LABEL, tone } from "@/components/app/feed";
import { Icon } from "@/components/ui/icon";
import { ago, useNow } from "@/lib/hooks";
import { REASON } from "@/lib/policy";
import type { Decision } from "@/lib/types";

const DIGITS = "0123456789";
const HEX = "0123456789abcdef";

/**
 * Text that "decrypts" into place: digits (or hex) cycle and settle left to right whenever the
 * value changes. Other characters stay put, so "$1,717.63" keeps its shape while it resolves.
 */
export function RevealText({ text, duration = 520, className }: { text: string; duration?: number; className?: string }) {
  const [shown, setShown] = useState(text);
  const prev = useRef<string | null>(null);

  useEffect(() => {
    if (prev.current === text) return;
    const first = prev.current === null;
    prev.current = text;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pool = /^0x/i.test(text) ? HEX : DIGITS;
    const start = performance.now();
    const span = reduced ? 0 : first ? duration : duration * 0.7;
    let raf = 0;
    const tick = (t: number) => {
      const p = span ? Math.min(1, (t - start) / span) : 1;
      const settled = Math.floor(p * text.length);
      let out = "";
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        const scrambles = i >= settled && (pool === HEX ? HEX.includes(c.toLowerCase()) && i > 1 : DIGITS.includes(c));
        out += scrambles ? pool[Math.floor(Math.random() * pool.length)] : c;
      }
      setShown(out);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, duration]);

  return <span className={className}>{shown}</span>;
}

export function Skeleton({ w, h = 14 }: { w: number | string; h?: number }) {
  return <span className="pop-skeleton align-middle" style={{ width: w, height: h }} aria-hidden />;
}

export function SectionHead({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="pop-section-head">
      <p className="pop-label">{title}</p>
      {action}
    </div>
  );
}

/** One agent decision, popup-sized. */
export function DecisionRow({ item, agentName, onSelect }: { item: Decision; agentName?: string; onSelect?: (d: Decision) => void }) {
  const now = useNow();
  const t = tone(item);
  const sub = item.code ? `${item.code} · ${REASON[item.code]}` : KIND_LABEL[item.kind];
  return (
    <button type="button" className="pop-row" onClick={onSelect ? () => onSelect(item) : undefined}>
      <span
        className={`pop-dot-icon ${
          t === "ok" ? "bg-[rgba(56,217,255,.1)] text-[var(--cyan)]" : t === "bad" ? "bg-[rgba(255,90,131,.1)] text-[#ff8aa6]" : "bg-white/[0.05] text-white/55"
        }`}
      >
        <Icon name={t === "ok" ? "check" : t === "bad" ? "x" : item.kind === "chain" ? "globe" : "spark"} size={13} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] text-white">{item.summary}</span>
        <span className="mono mt-0.5 block truncate text-[10.5px] text-white/40">
          {agentName ? `${agentName} · ` : ""}
          {sub}
        </span>
      </span>
      <span className="mono shrink-0 text-[10.5px] text-white/35" suppressHydrationWarning>
        {ago(item.at, now)}
      </span>
    </button>
  );
}

export function EmptyNote({ title, body }: { title: string; body: string }) {
  return (
    <div className="px-4 py-7 text-center">
      <p className="serif text-[21px] text-white/75">{title}</p>
      <p className="mx-auto mt-1.5 max-w-[250px] text-[12px] leading-relaxed text-white/45">{body}</p>
    </div>
  );
}

export function Notice({ children, tone = "bad" }: { children: ReactNode; tone?: "bad" | "info" }) {
  return (
    <p role={tone === "bad" ? "alert" : "status"} className={`rounded-xl px-3 py-2 text-[12px] leading-relaxed ${tone === "bad" ? "bg-[rgba(255,90,131,.08)] text-[#ff8aa6]" : "bg-white/[0.04] text-white/60"}`}>
      {children}
    </p>
  );
}
