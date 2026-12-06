"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { AxionLogo } from "@/components/brand/axion-mark";
import { LightField } from "@/components/fx/light-field";
import { GlowRing } from "@/components/fx/orbit";
import { PasswordField } from "@/components/ui/bits";
import { Icon, type IconName } from "@/components/ui/icon";
import { useAgentEngine } from "@/lib/engine";
import { useHydrated } from "@/lib/hooks";
import { openPhrase, short } from "@/lib/pq";
import { useAxion } from "@/lib/store";

const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "/dashboard", label: "Overview", icon: "grid" },
  { href: "/agent", label: "Agent", icon: "chip" },
  { href: "/activity", label: "Activity", icon: "list" },
  { href: "/swap", label: "Swap", icon: "swap" },
  { href: "/settings", label: "Settings", icon: "sliders" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const hydrated = useHydrated();
  const wallet = useAxion((s) => s.wallet);
  const unlocked = useAxion((s) => s.unlocked);
  const agent = useAxion((s) => s.agent);
  const lock = useAxion((s) => s.lock);

  useEffect(() => {
    if (hydrated && !wallet) router.replace("/create");
  }, [hydrated, wallet, router]);

  useAgentEngine(Boolean(unlocked && agent && agent.status !== "revoked"));

  if (!hydrated || !wallet) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <p className="shimmer text-[14px]">Opening Axion…</p>
      </div>
    );
  }

  if (!unlocked) return <UnlockScreen />;

  return (
    <div className="min-h-dvh p-2 md:p-3">
      <div className="frame min-h-[calc(100dvh-16px)] md:min-h-[calc(100dvh-24px)]">
        <div className="frame-screen min-h-[calc(100dvh-30px)] md:min-h-[calc(100dvh-38px)]">
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-[520px] opacity-45"
            style={{ maskImage: "linear-gradient(180deg, #000 20%, transparent)", WebkitMaskImage: "linear-gradient(180deg, #000 20%, transparent)" }}
          >
            <LightField className="h-full w-full" density={26} intensity={0.75} />
          </div>
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgba(0,0,0,.55),transparent_60%)]" />

          <div className="relative flex min-h-[inherit] flex-col">
            <header className="flex flex-wrap items-center justify-between gap-4 px-5 pt-5 md:px-7">
              <Link href="/dashboard" aria-label="Overview">
                <AxionLogo />
              </Link>
              <nav className="segnav order-3 w-full overflow-x-auto no-scrollbar md:order-none md:w-auto" aria-label="App">
                {NAV.map((n) => (
                  <Link key={n.href} href={n.href} aria-current={pathname === n.href ? "page" : undefined}>
                    {n.label}
                    <Icon name={n.icon} size={12} className="opacity-50" />
                  </Link>
                ))}
                <Link href="/verify">
                  Verifier
                  <Icon name="arrow-up-right" size={12} className="opacity-50" />
                </Link>
              </nav>
              <div className="flex items-center gap-2">
                <span className="chip hidden sm:inline-flex">
                  <span className="dot text-[var(--cyan)]" /> Sepolia
                </span>
                <span className="chip chip-blue mono hidden !text-[11px] sm:inline-flex" title={wallet.address}>
                  {wallet.ens}
                </span>
                <button type="button" className="btn btn-dark btn-sq" onClick={lock} aria-label="Lock wallet" title="Lock">
                  <Icon name="lock" size={14} />
                </button>
              </div>
            </header>
            <main className="flex-1 px-5 pt-8 pb-10 md:px-7">{children}</main>
            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] px-5 py-3 text-[11px] text-white/35 md:px-7">
              <span className="mono">
                {short(wallet.address, 8, 6)} · SLH-DSA-SHA2-128s · no ECDSA owner
              </span>
              <span>Demo mode · signatures and chain calls are simulated · Sepolia only</span>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}

function UnlockScreen() {
  const wallet = useAxion((s) => s.wallet)!;
  const unlock = useAxion((s) => s.unlock);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await openPhrase(wallet.vault, password);
      setPassword("");
      unlock();
    } catch {
      setError("Wrong password. The vault stayed sealed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative grid min-h-dvh place-items-center overflow-hidden px-5">
      <div className="pointer-events-none absolute inset-0 opacity-50">
        <LightField className="h-full w-full" density={22} intensity={0.6} />
      </div>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_50%_at_50%_50%,rgba(4,4,10,.4),rgba(4,4,10,.92))]" />
      <form onSubmit={submit} className="rise relative flex w-full max-w-[380px] flex-col items-center text-center">
        <GlowRing size={170} dim={!busy}>
          <Icon name="lock" size={26} className="text-white/80" />
        </GlowRing>
        <p className="eyebrow mt-10">Locked</p>
        <h1 className="mt-3 text-[28px] tracking-[-0.03em]">{wallet.ens}</h1>
        <p className="mt-2 text-[13px] text-white/45">Your password decrypts the vault in this browser.</p>
        <div className="mt-7 w-full">
          <PasswordField value={password} onChange={setPassword} placeholder="Password" autoComplete="current-password" autoFocus />
        </div>
        <p className="mt-3 min-h-5 text-[12.5px] text-[#ff8aa6]" role="alert">
          {error}
        </p>
        <button type="submit" disabled={busy || !password} className="btn btn-primary btn-lg mt-2 w-full">
          {busy ? "Decrypting…" : "Unlock"} <Icon name="arrow-right" size={14} />
        </button>
        <Link href="/create" className="mt-5 text-[12.5px] text-white/40 hover:text-white">
          Use a different wallet
        </Link>
      </form>
    </div>
  );
}
