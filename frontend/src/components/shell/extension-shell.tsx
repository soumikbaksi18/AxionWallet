"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AxionMark } from "@/components/brand/axion-mark";
import { Icon, type IconName } from "@/components/ui/icon";
import { useApi } from "@/lib/hooks";
import { short } from "@/lib/pq";
import { lock } from "@/lib/session";
import { useAxion } from "@/lib/store";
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

/** The unlocked wallet at extension-popup size: compact header, one scrolling page, bottom tabs. */
export function ExtensionShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const wallet = useAxion((s) => s.wallet)!;
  const chain = useApi<ChainConfig>("/chain", { pub: true, every: 60_000 });
  const status = chain.error ? "Offline" : chain.data?.live ? networkName(chain.data.chainId) : "Paper";

  return (
    <div className="ext-shell">
      <header className="ext-head">
        <Link href="/dashboard" aria-label="Home" className="flex min-w-0 items-center gap-2.5">
          <AxionMark size={22} />
          <span className="min-w-0">
            <span className="block truncate text-[13px] leading-tight text-white">{wallet.ens}</span>
            <span className="mono block text-[10.5px] leading-tight text-white/40">{short(wallet.address, 6, 4)}</span>
          </span>
        </Link>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="chip !h-6 !px-2 !text-[10.5px]" title={chain.error ?? undefined}>
            <span className={`dot ${chain.data?.live ? "text-[var(--cyan)]" : "text-[#ffb07a]"}`} />
            {status}
          </span>
          <button type="button" className="ext-icon-btn" onClick={() => openInTab()} aria-label="Expand view in a new tab" title="Expand view">
            <Icon name="arrow-up-right" size={14} />
          </button>
          <button type="button" className="ext-icon-btn" onClick={lock} aria-label="Lock wallet" title="Lock">
            <Icon name="lock" size={14} />
          </button>
        </div>
      </header>

      <main className="ext-main">{children}</main>

      <nav className="ext-tabs" aria-label="Wallet">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} aria-current={pathname === t.href ? "page" : undefined}>
            <Icon name={t.icon} size={17} />
            <span>{t.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
