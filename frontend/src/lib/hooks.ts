"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { api } from "./api";
import { randomHex } from "./pq";
import { useSession } from "./session";
import { useAxion } from "./store";
import type { Agent, Decision, Page } from "./types";

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Progress for the "signing 7,856 bytes" display. `run` shows it while a real signature is
 * made in the worker; `sign` only animates (pages that do not sign yet).
 */
export function useSigner() {
  const [progress, setProgress] = useState<number | null>(null);
  const [seed, setSeed] = useState("");
  const animate = useCallback((until: Promise<unknown> | number) => {
    setSeed(randomHex(96));
    const start = performance.now();
    let done = false;
    if (typeof until !== "number") void until.finally(() => (done = true)).catch(() => undefined);
    return new Promise<void>((resolve) => {
      const tick = (t: number) => {
        const elapsed = t - start;
        // A known duration runs linearly; a real signature eases towards 95% until it lands.
        const p = typeof until === "number" ? Math.min(1, elapsed / until) : done ? 1 : 0.95 * (1 - Math.exp(-elapsed / 700));
        setProgress(p);
        if (p < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  }, []);
  const sign = useCallback((ms = 1700) => animate(ms), [animate]);
  const run = useCallback(
    async <T,>(work: () => Promise<T>): Promise<T> => {
      const p = work();
      await animate(p);
      return p;
    },
    [animate],
  );
  const reset = useCallback(() => setProgress(null), []);
  return { progress, seed, sign, run, reset };
}

export function useHydrated(): boolean {
  return useSyncExternalStore(
    (cb) => useAxion.persist.onFinishHydration(cb),
    () => useAxion.persist.hasHydrated(),
    () => false,
  );
}

/**
 * GET from the API while the wallet is unlocked (or always, for public paths), refreshing
 * every `every` ms. Keeps the last good data while a refresh is in flight or fails.
 */
export function useApi<T>(path: string | null, opts: { every?: number; pub?: boolean } = {}) {
  const ready = useSession((s) => s.status === "ready");
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const enabled = !!path && (opts.pub || ready);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const v = await api<T>(path!);
        if (!alive) return;
        setData(v);
        setError(null);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
      if (alive && opts.every) timer = setTimeout(load, opts.every);
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path, enabled, opts.every, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, reload, setData };
}

/** The latest decisions of every agent, newest first. */
export function useMergedDecisions(agents: Agent[], limit = 20, every = 10_000): Decision[] {
  const ids = agents.map((a) => a.id).join(",");
  const [items, setItems] = useState<Decision[]>([]);
  useEffect(() => {
    if (!ids) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const pages = await Promise.all(ids.split(",").map((id) => api<Page<Decision>>(`/agents/${id}/decisions?limit=${limit}`)));
        if (alive) setItems(pages.flatMap((p) => p.items).sort((x, y) => y.at - x.at || y.id - x.id));
      } catch {
        /* keep what we have */
      }
      if (alive) timer = setTimeout(load, every);
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [ids, limit, every]);
  return ids ? items : [];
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
