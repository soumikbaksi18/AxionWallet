"use client";

import { memo, useEffect, useId, useRef } from "react";

/** Agent timeframes as TradingView interval codes. */
const INTERVAL: Record<string, string> = { "1m": "1", "5m": "5", "15m": "15", "30m": "30", "1h": "60", "4h": "240", "1d": "D" };

/** The indicator each strategy trades on, so the chart shows what the agent is looking at. */
const STUDIES: Record<string, string[]> = {
  ema_cross: ["MAExp@tv-basicstudies", "MAExp@tv-basicstudies"],
  macd: ["MACD@tv-basicstudies"],
  supertrend: ["STD;Supertrend"],
  rsi_reversion: ["RSI@tv-basicstudies"],
  bollinger_reversion: ["BB@tv-basicstudies"],
  donchian_breakout: ["STD;Donchian_Channels", "ADX@tv-basicstudies"],
};

type TradingViewGlobal = { widget: new (config: Record<string, unknown>) => unknown };

let library: Promise<TradingViewGlobal> | null = null;

/** tv.js, loaded once per page; every chart is then a `new TradingView.widget(...)`. */
function loadLibrary(): Promise<TradingViewGlobal> {
  const w = window as unknown as { TradingView?: TradingViewGlobal };
  if (w.TradingView) return Promise.resolve(w.TradingView);
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://s3.tradingview.com/tv.js";
    script.async = true;
    script.onload = () => (w.TradingView ? resolve(w.TradingView) : reject(new Error("TradingView did not load")));
    script.onerror = () => {
      library = null;
      reject(new Error("TradingView did not load"));
    };
    document.head.appendChild(script);
  });
  return library;
}

/**
 * TradingView's advanced chart (free, no key) for the traded pair. `symbol` is an
 * exchange-qualified ticker such as BINANCE:ETHUSDC. Rebuilt when the pair, timeframe or
 * strategy changes.
 */
export const TvChart = memo(function TvChart({
  symbol,
  timeframe,
  strategy,
}: {
  symbol: string;
  timeframe: string;
  strategy?: string | null;
}) {
  const host = useRef<HTMLDivElement>(null);
  const id = `tv-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let cancelled = false;
    void loadLibrary()
      .then((TradingView) => {
        if (cancelled || !el.isConnected) return;
        el.innerHTML = "";
        new TradingView.widget({
          container_id: id,
          // tv.js measures the container once; give it the panel's size explicitly.
          autosize: true,
          width: "100%",
          height: Math.max(el.offsetHeight, 400),
          symbol,
          interval: INTERVAL[timeframe] ?? "60",
          timezone: "Etc/UTC",
          theme: "dark",
          style: "1",
          locale: "en",
          toolbar_bg: "#09090f",
          backgroundColor: "rgba(9, 9, 15, 1)",
          gridColor: "rgba(255, 255, 255, 0.04)",
          enable_publishing: false,
          allow_symbol_change: false,
          hide_side_toolbar: false,
          withdateranges: true,
          save_image: false,
          details: false,
          studies: (strategy && STUDIES[strategy]) || ["RSI@tv-basicstudies"],
        });
      })
      .catch(() => {
        if (!cancelled) el.textContent = "The chart could not load (TradingView unreachable).";
      });
    return () => {
      cancelled = true;
      el.innerHTML = "";
    };
  }, [id, symbol, timeframe, strategy]);

  return <div id={id} ref={host} className="h-full w-full" />;
});
