"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "./icon";

export function Marquee({ items }: { items: ReactNode[] }) {
  const row = [...items, ...items];
  return (
    <div className="marquee">
      <div className="marquee-track">
        {row.map((item, i) => (
          <span key={i} className="text-[15px] font-medium tracking-[-0.01em] text-white/55" aria-hidden={i >= items.length}>
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}

export function CopyButton({
  value,
  label = "Copy",
  className = "",
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "unavailable">("idle");

  useEffect(() => {
    if (status === "idle") return;
    const timer = setTimeout(() => setStatus("idle"), status === "copied" ? 1400 : 3000);
    return () => clearTimeout(timer);
  }, [status]);

  return (
    <button
      type="button"
      className={`inline-flex items-center gap-1.5 text-[11.5px] text-white/50 transition hover:text-white ${className}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setStatus("copied");
        } catch {
          setStatus("unavailable");
        }
      }}
    >
      <Icon name={status === "copied" ? "check" : "copy"} size={13} />
      <span aria-live="polite">
        {status === "copied" ? "Copied" : status === "unavailable" ? "Copy unavailable" : label}
      </span>
    </button>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div>
      <p className="eyebrow">{label}</p>
      <p className="tabular mt-2 text-[22px] tracking-[-0.03em] text-white">{value}</p>
      {sub ? <p className="mt-1 text-[12px] text-white/45">{sub}</p> : null}
    </div>
  );
}

export function Meter({ value, max }: { value: number; max: number }) {
  const p = Math.min(100, (value / Math.max(max, 1)) * 100);
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
      <div className="h-full rounded-full" style={{ width: `${p}%`, background: "var(--spectrum)", boxShadow: "0 0 16px rgba(255,61,189,.6)" }} />
    </div>
  );
}

export function PasswordField({
  value,
  onChange,
  placeholder,
  autoComplete,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoComplete: string;
  autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        type={show ? "text" : "password"}
        className="field pr-16"
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="eyebrow absolute top-1/2 right-3 -translate-y-1/2 !text-[9.5px] hover:text-white"
      >
        {show ? "Hide" : "Show"}
      </button>
    </div>
  );
}

/** Hex that streams in while a signature is "being produced". */
export function HexStream({ progress, seed }: { progress: number; seed: string }) {
  const total = 7856;
  const shown = Math.round(total * progress);
  const visible = seed.repeat(Math.ceil(600 / seed.length)).slice(0, Math.min(600, Math.round(600 * progress)));
  return (
    <div className="relative">
      <p className="mono h-[96px] overflow-hidden text-[10.5px] leading-[1.45] break-all text-white/40">
        <span className="text-white/75">{visible}</span>
        <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-[var(--magenta)] align-middle" />
      </p>
      <div className="mt-3 flex items-center justify-between text-[11.5px]">
        <span className="mono text-white/50">SLH-DSA-SHA2-128s</span>
        <span className="mono tabular text-white/80">
          {shown.toLocaleString()} / {total.toLocaleString()} B
        </span>
      </div>
      <div className="mt-2 h-[3px] overflow-hidden rounded bg-white/[0.07]">
        <div className="h-full" style={{ width: `${progress * 100}%`, background: "var(--spectrum)" }} />
      </div>
    </div>
  );
}
