"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { AxionMark } from "@/components/brand/axion-mark";
import { Icon, type IconName } from "@/components/ui/icon";
import { useApi } from "@/lib/hooks";
import { lock } from "@/lib/session";
import type { ChainConfig } from "@/lib/types";
import { networkName } from "./app-shell";
import { openInTab } from "./surface-root";

const TABS: { href: string; label: string; icon: IconName }[] = [
  { href: "/dashboard", label: "Home", icon: "grid" },
  { href: "/agent", label: "Agent", icon: "chip" },
  { href: "/swap", label: "Swap", icon: "swap" },
  { href: "/activity", label: "Activity", icon: "list" },
  { href: "/settings", label: "Keys", icon: "key" },
];

const TITLES: Record<string, string> = {
  "/dashboard": "Wallet",
  "/agent": "Agent",
  "/swap": "Swap",
  "/activity": "Activity",
  "/settings": "Keys",
  "/receive": "Receive",
};

/** Pages one level down from a tab: the header shows a back button to it. */
const PARENT: Record<string, string> = { "/receive": "/dashboard" };

/** The unlocked wallet at extension-popup size: titled header, one scrolling page, bottom tabs. */
export function ExtensionShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const chain = useApi<ChainConfig>("/chain", { pub: true, every: 60_000 });
  const status = chain.error ? "Offline" : chain.data?.live ? networkName(chain.data.chainId) : chain.data ? "Paper" : "…";
  // The pill moves on tap, before the route finishes loading; the route takes over once it lands.
  const [tapped, setTapped] = useState<{ href: string; from: string } | null>(null);
  const target = tapped && tapped.from === pathname ? tapped.href : (PARENT[pathname] ?? pathname);
  const tab = TABS.findIndex((t) => t.href === target);
  const parent = PARENT[pathname];

  return (
    <div className="ext-shell">
      <header className="ext-head">
        <div className="flex min-w-0 items-center gap-2.5">
          {parent ? (
            <button type="button" className="ext-icon-btn" onClick={() => router.push(parent)} aria-label="Back">
              <Icon name="arrow-left" size={15} />
            </button>
          ) : (
            <Link href="/dashboard" aria-label="Home" className="grid h-8 w-8 place-items-center">
              <AxionMark size={24} />
            </Link>
          )}
          <div className="min-w-0">
            <span className="ext-head-eyebrow" title={chain.error ?? undefined}>
              Axion
              <span className={`dot !h-[5px] !w-[5px] ${chain.error ? "text-[#ff8aa6]" : chain.data?.live ? "text-[var(--cyan)]" : "text-[#ffb07a]"}`} />
              {status}
            </span>
            <span className="ext-head-title truncate">{TITLES[pathname] ?? "Axion"}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button type="button" className="ext-icon-btn" onClick={() => openInTab()} aria-label="Expand view in a new tab" title="Expand view">
            <Icon name="arrow-up-right" size={15} />
          </button>
          <button type="button" className="ext-icon-btn" onClick={lock} aria-label="Lock wallet" title="Lock">
            <Icon name="lock" size={15} />
          </button>
        </div>
      </header>

      <main className="ext-main">
        <div key={pathname} className="ext-view">
          {children}
        </div>
      </main>

      <nav className="ext-tabs" aria-label="Wallet">
        <span className="ext-tab-pill" style={{ transform: `translateX(${Math.max(tab, 0) * 100}%)`, opacity: tab < 0 ? 0 : 1 }} aria-hidden />
        {TABS.map((t, i) => (
          <Link key={t.href} href={t.href} aria-current={i === tab ? "page" : undefined} onClick={() => t.href !== pathname && setTapped({ href: t.href, from: pathname })}>
            <Icon name={t.icon} size={17} />
            <span>{t.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
