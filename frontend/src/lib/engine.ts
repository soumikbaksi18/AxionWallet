"use client";

import { useEffect } from "react";
import type { Intent } from "./policy";
import { nextIntent, settle } from "./sim";
import { dayKey, useAxion, type FeedItem } from "./store";

/** Runs one agent intent through the policy checks and records the verdict. */
export function runAgentOnce(intent?: Intent): FeedItem | null {
  const s = useAxion.getState();
  if (!s.wallet || !s.agent || s.agent.status === "revoked") return null;
  const now = Date.now();
  const day = dayKey(now);
  const spent = s.spent.day === day ? s.spent.usd : 0;
  const i = intent ?? nextIntent(s.wallet, s.agent, s.feed.length + 1, now);
  const item = settle(i, { wallet: s.wallet, agent: s.agent, spentTodayUsd: spent, now, actor: "agent" });
  s.record(item, day);
  return item;
}

export function useAgentEngine(enabled: boolean, everyMs = 8000) {
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") runAgentOnce();
    }, everyMs);
    return () => clearInterval(t);
  }, [enabled, everyMs]);
}
