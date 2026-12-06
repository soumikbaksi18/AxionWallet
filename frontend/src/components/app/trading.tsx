"use client";

import { useState, type ReactNode } from "react";
import { FeedRow } from "@/components/app/feed";
import { Meter } from "@/components/ui/bits";
import { usd } from "@/lib/store";
import type { AgentDetail, Decision, MarketOverview, NewsSnapshot, Page, Position } from "@/lib/types";

const pct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${usd(Math.abs(n))}`;
const tone = (n: number) => (n > 0 ? "text-[#5ef2b0]" : n < 0 ? "text-[#ff8aa6]" : "text-white/70");
const compact = (n: number) => Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);

function price(n: number) {
  return n >= 100 ? n.toLocaleString("en", { maximumFractionDigits: 2, minimumFractionDigits: 2 }) : n >= 1 ? n.toFixed(2) : n.toPrecision(3);
}

/** Pair, live price, 24h range and the news mood, above the chart. */
export function MarketStrip({ market, news, right }: { market: MarketOverview | null; news: NewsSnapshot | null; right?: ReactNode }) {
  const p = market?.pair;
  return (
    <div className="panel rise flex flex-wrap items-center gap-x-7 gap-y-3 px-5 py-3.5">
      <div className="flex items-center gap-3">
        <span className="grid size-8 place-items-center rounded-full bg-[rgba(98,126,234,.18)] text-[13px] text-[#9db2ff]">Ξ</span>
        <div>
          <p className="text-[15px] tracking-[-0.01em]">{p?.pair ?? "ETH/USDC"}</p>
          <p className="mono text-[10.5px] text-white/40">Uniswap v4 · spot</p>
        </div>
      </div>
      <div className="flex items-baseline gap-2.5">
        <span className="tabular text-[26px] tracking-[-0.03em]">{p ? price(p.price) : "—"}</span>
        {p ? <span className={`tabular text-[13px] ${tone(p.change24hPct)}`}>{pct(p.change24hPct)}</span> : null}
        <span className="mono text-[10.5px] text-white/35">24h</span>
      </div>
      {p?.high24h && p.low24h ? (
        <div className="mono hidden gap-6 text-[11.5px] md:flex">
          <span>
            <span className="text-white/35">H </span>
            <span className="text-white/75">{price(p.high24h)}</span>
          </span>
          <span>
            <span className="text-white/35">L </span>
            <span className="text-white/75">{price(p.low24h)}</span>
          </span>
          {p.volume24hUsd ? (
            <span>
              <span className="text-white/35">Vol </span>
              <span className="text-white/75">${compact(p.volume24hUsd)}</span>
            </span>
          ) : null}
        </div>
      ) : null}
      {news && news.source !== "none" ? (
        <span className={`chip ${news.label === "bullish" ? "chip-ok" : news.label === "bearish" ? "chip-bad" : ""}`} title={`${news.count} headlines scored`}>
          <span className="dot" />
          News {news.label} · {news.score >= 0 ? "+" : ""}
          {news.score.toFixed(2)}
        </span>
      ) : null}
      <div className="ml-auto flex flex-wrap items-center gap-2">{right}</div>
    </div>
  );
}

/** Major coins scrolling along the bottom of the page (CoinMarketCap via the server). */
export function TickerTape({ tape }: { tape: MarketOverview["tape"] }) {
  if (!tape.length) return null;
  const row = [...tape, ...tape];
  return (
    <div className="marquee panel !rounded-[10px] py-2.5" aria-label="Market prices">
      <div className="marquee-track !gap-10">
        {row.map((t, i) => (
          <span key={i} className="mono flex items-center gap-2 text-[12px]" aria-hidden={i >= tape.length}>
            <span className="text-white/80">{t.symbol}</span>
            <span className="text-white/55">{price(t.priceUsd)}</span>
            <span className={tone(t.change24hPct)}>{pct(t.change24hPct)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function Tile({ label, value, className = "" }: { label: string; value: ReactNode; className?: string }) {
  return (
    <div className="rounded-[10px] border border-white/[0.06] bg-white/[0.02] px-4 py-3.5 text-center">
      <p className="text-[11.5px] text-white/45">{label}</p>
      <p className={`tabular mt-1.5 text-[20px] tracking-[-0.02em] ${className}`}>{value}</p>
    </div>
  );
}

/** Total P&L, the four stat tiles, and how much of today's cap is spent. */
export function PnlCard({ agent }: { agent: AgentDetail }) {
  const s = agent.stats;
  const total = s.realizedPnlUsd + s.unrealizedPnlUsd;
  const spent = Number(agent.state.ledger.spentToday) / 1e6;
  const open = agent.openPosition;
  return (
    <div className="panel rise p-4">
      <div className="rounded-[10px] border border-white/[0.06] bg-white/[0.02] px-4 py-4 text-center">
        <p className="eyebrow">Total P&amp;L</p>
        <p className={`tabular mt-2 text-[32px] tracking-[-0.03em] ${tone(total)}`}>{signed(total)}</p>
        <p className="mt-1 text-[11.5px] text-white/40">
          equity {usd(s.equityUsd)} of {usd(agent.config.allocationUsd, 0)} · {agent.mode}
        </p>
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2.5">
        <Tile label="Total trades" value={s.trades} />
        <Tile label="Win rate" value={`${s.winRatePct.toFixed(1)}%`} />
        <Tile label="Avg profit" value={signed(s.avgWinUsd)} className="text-[#5ef2b0]" />
        <Tile label="Avg loss" value={signed(s.avgLossUsd)} className={s.avgLossUsd < 0 ? "text-[#ff8aa6]" : ""} />
      </div>
      <div className="mt-4 px-1">
        <div className="flex items-baseline justify-between">
          <p className="eyebrow">Spent today</p>
          <p className="mono tabular text-[11.5px] text-white/65">
            {usd(spent)} / ${agent.config.dailyCapUsd}
          </p>
        </div>
        <div className="mt-2">
          <Meter value={spent} max={agent.config.dailyCapUsd} />
        </div>
        {open ? (
          <p className="mono mt-3 text-[11px] leading-relaxed text-white/45">
            long {open.qty.toFixed(4)} ETH @ {open.entryPrice.toFixed(2)} · stop {open.stop.toFixed(2)} · tp {open.takeProfit.toFixed(2)}
            {agent.markPrice ? ` · now ${agent.markPrice.toFixed(2)}` : ""}
            <span className={tone(s.unrealizedPnlUsd)}> · {signed(s.unrealizedPnlUsd)}</span>
          </p>
        ) : (
          <p className="mono mt-3 text-[11px] text-white/40">flat · all in USDC</p>
        )}
      </div>
    </div>
  );
}

type Tab = "logs" | "history" | "news";

/** AI logs (the decision feed), closed and open trades, and the scored headlines. */
export function ActivityPanel(p: {
  agent: AgentDetail | null;
  decisions: Page<Decision> | null;
  positions: Position[] | null;
  news: NewsSnapshot | null;
  onSelect: (d: Decision) => void;
}) {
  const [tab, setTab] = useState<Tab>("logs");
  const active = p.agent?.status === "active";
  return (
    <div className="panel rise overflow-hidden">
      <div className="panel-head !py-2.5">
        <div className="seg" role="tablist">
          {(
            [
              ["logs", "AI logs"],
              ["history", "Trading history"],
              ["news", "News"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        {active && tab === "logs" ? (
          <span className="chip chip-ok !h-5 !text-[10.5px]">
            <span className="dot dot-pulse" /> streaming
          </span>
        ) : null}
      </div>
      <div className="max-h-[420px] overflow-y-auto">
        {tab === "logs" ? (
          p.decisions?.items.length ? (
            p.decisions.items.map((d) => <FeedRow key={d.id} item={d} onSelect={p.onSelect} />)
          ) : (
            <Empty>{p.agent ? "No decisions yet. Start the agent to see its reasoning and signals live." : "Configure an agent to see live AI logs and signals."}</Empty>
          )
        ) : null}
        {tab === "history" ? <History positions={p.positions} /> : null}
        {tab === "news" ? <News news={p.news} /> : null}
      </div>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-12 text-center text-[13px] text-white/45">{children}</p>;
}

function History({ positions }: { positions: Position[] | null }) {
  if (!positions?.length) return <Empty>No trades yet.</Empty>;
  return (
    <table className="mono w-full text-[11.5px]">
      <thead className="text-left text-white/40">
        <tr className="border-b border-white/[0.05]">
          {["Opened", "Size", "Entry", "Exit", "P&L", "Reason"].map((h) => (
            <th key={h} className="px-4 py-2.5 font-normal">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {positions.map((x) => (
          <tr key={x.id} className="border-b border-white/[0.04] last:border-0">
            <td className="px-4 py-2.5 text-white/60">{new Date(x.openedAt).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
            <td className="px-4 py-2.5 text-white/80">{usd(x.costUsd)}</td>
            <td className="px-4 py-2.5 text-white/80">{x.entryPrice.toFixed(2)}</td>
            <td className="px-4 py-2.5 text-white/80">{x.exitPrice ? x.exitPrice.toFixed(2) : <span className="text-[var(--cyan)]">open</span>}</td>
            <td className={`px-4 py-2.5 ${x.pnlUsd === null ? "text-white/40" : tone(x.pnlUsd)}`}>{x.pnlUsd === null ? "—" : signed(x.pnlUsd)}</td>
            <td className="px-4 py-2.5 text-white/50">{x.exitReason ?? "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function News({ news }: { news: NewsSnapshot | null }) {
  if (!news) return <Empty>Loading headlines…</Empty>;
  if (news.source === "none") return <Empty>No news key on the server. Set NEWS_DATA_API_KEY to score headlines.</Empty>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.05] px-5 py-3 text-[12px] text-white/55">
        <span className={`chip ${news.label === "bullish" ? "chip-ok" : news.label === "bearish" ? "chip-bad" : ""}`}>{news.label}</span>
        <span>
          {news.bullish} up · {news.bearish} down of {news.count}
        </span>
        <span className="mono ml-auto text-[11px] text-white/35">score {news.score.toFixed(2)} · weight {news.impact.toFixed(2)} · fed to the planner as data</span>
      </div>
      {news.headlines.map((h, i) => (
        <a
          key={i}
          href={h.url}
          target="_blank"
          rel="noreferrer noopener"
          className="flex items-start gap-3 border-b border-white/[0.04] px-5 py-3 transition last:border-0 hover:bg-white/[0.025]"
        >
          <span className={`chip chip-sq mt-0.5 shrink-0 !h-5 !text-[10px] ${h.label === "up" ? "chip-ok" : h.label === "down" ? "chip-bad" : ""}`}>
            {h.label} · {h.impact.toFixed(1)}
          </span>
          <span className="grid gap-0.5">
            <span className="text-[13px] leading-snug text-white/85">{h.title}</span>
            <span className="mono text-[10.5px] text-white/35">
              {h.source} · {new Date(h.publishedAt).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
            </span>
          </span>
        </a>
      ))}
    </div>
  );
}
