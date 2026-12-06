"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { randomHex } from "./pq";
import { useAxion } from "./store";

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Drives the "signing 7,856 bytes" animation. Real SLH-DSA signing replaces the timer once WASM lands. */
export function useSigner() {
  const [progress, setProgress] = useState<number | null>(null);
  const [seed, setSeed] = useState("");
  const sign = useCallback(
    (ms = 1700) =>
      new Promise<void>((resolve) => {
        setSeed(randomHex(96));
        const start = performance.now();
        const tick = (t: number) => {
          const p = Math.min(1, (t - start) / ms);
          setProgress(p);
          if (p < 1) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      }),
    [],
  );
  const reset = useCallback(() => setProgress(null), []);
  return { progress, seed, sign, reset };
}

export function useHydrated(): boolean {
  return useSyncExternalStore(
    (cb) => useAxion.persist.onFinishHydration(cb),
    () => useAxion.persist.hasHydrated(),
    () => false,
  );
}

let now = 0;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribeClock(cb: () => void) {
  listeners.add(cb);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((l) => l());
    }, 1000);
    queueMicrotask(() => listeners.forEach((l) => l()));
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** Wall clock that ticks every second; 0 during prerender. */
export function useNow(): number {
  return useSyncExternalStore(subscribeClock, () => now, () => 0);
}

export function ago(at: number, nowMs: number): string {
  if (!nowMs) return "—";
  const s = Math.max(0, Math.round((nowMs - at) / 1000));
  if (s < 5) return "now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
