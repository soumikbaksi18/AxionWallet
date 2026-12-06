"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CopyButton, PasswordField } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { openPhrase, PBKDF2_ITERATIONS, short } from "@/lib/pq";
import { useAxion } from "@/lib/store";

export default function SettingsPage() {
  const router = useRouter();
  const wallet = useAxion((s) => s.wallet)!;
  const lock = useAxion((s) => s.lock);
  const forget = useAxion((s) => s.forget);

  const [password, setPassword] = useState("");
  const [phrase, setPhrase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmForget, setConfirmForget] = useState("");

  async function reveal(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setPhrase(await openPhrase(wallet.vault, password));
      setPassword("");
    } catch {
      setError("Wrong password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-[980px]">
      <div className="rise">
        <p className="eyebrow">Settings</p>
        <h1 className="display mt-4 text-[clamp(38px,4.6vw,64px)]">
          Keys, <span className="serif">and nothing else.</span>
        </h1>
      </div>

      <div className="mt-10 grid gap-6">
        <Section title="Account" icon="shield">
          <KV k="ENS name" v={wallet.ens} />
          <KV k="Account (CREATE2)" v={short(wallet.address, 10, 8)} copy={wallet.address} />
          <KV k="Owner key" v={`SLH-DSA-SHA2-128s · ${short(wallet.pqPub, 8, 6)}`} copy={wallet.pqPub} />
          <KV k="ECDSA owner / admin / upgrade key" v="none" accent />
          <KV k="Deploy tx" v={short(wallet.deployTx, 10, 8)} copy={wallet.deployTx} />
          <KV k="Network" v="Sepolia" />
        </Section>

        <Section title="Recovery phrase" icon="key">
          {phrase ? (
            <div className="fade">
              <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {phrase.split(" ").map((w, i) => (
                  <li key={i} className="glass flex items-center gap-2 rounded-md px-3 py-2 text-[13.5px]">
                    <span className="mono w-5 text-[10.5px] text-white/35">{i + 1}</span>
                    {w}
                  </li>
                ))}
              </ol>
              <div className="mt-4 flex items-center gap-4">
                <button type="button" className="btn btn-dark" onClick={() => setPhrase(null)}>
                  Hide <Icon name="eye" size={14} />
                </button>
                <CopyButton value={phrase} />
              </div>
            </div>
          ) : (
            <form onSubmit={reveal} className="flex flex-col gap-3 sm:flex-row sm:items-start">
              <div className="flex-1">
                <PasswordField value={password} onChange={setPassword} placeholder="Password" autoComplete="current-password" />
                <p className="mt-2 min-h-4 text-[12px] text-[#ff8aa6]">{error}</p>
              </div>
              <button type="submit" disabled={busy || !password} className="btn btn-primary btn-lg w-[200px]">
                {busy ? "Decrypting…" : "Show phrase"} <Icon name="eye" size={14} />
              </button>
            </form>
          )}
          <p className="mt-3 text-[12px] text-white/40">
            Sealed with PBKDF2-SHA256 ({PBKDF2_ITERATIONS.toLocaleString()} rounds) and AES-GCM in this browser.
          </p>
        </Section>

        <Section title="Session" icon="lock">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-[13.5px] text-white/60">Locking clears the session. Your password is needed to open the wallet again.</p>
            <button type="button" className="btn btn-dark btn-lg w-[160px]" onClick={lock}>
              Lock now <Icon name="lock" size={14} />
            </button>
          </div>
        </Section>

        <Section title="Remove from this browser" icon="power" danger>
          <p className="text-[13.5px] text-white/60">
            Deletes the encrypted vault, the agent and the activity record here. The account stays on-chain; your 24 words
            bring it back.
          </p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              className="field sm:max-w-[320px]"
              placeholder={`Type ${wallet.label} to confirm`}
              value={confirmForget}
              onChange={(e) => setConfirmForget(e.target.value)}
              autoComplete="off"
            />
            <button
              type="button"
              disabled={confirmForget.trim() !== wallet.label}
              className="btn btn-danger btn-lg w-[200px]"
              onClick={() => {
                forget();
                router.replace("/create");
              }}
            >
              Remove wallet <Icon name="x" size={14} />
            </button>
          </div>
        </Section>
      </div>
    </div>
  );
}

function Section({
  title,
  icon,
  danger,
  children,
}: {
  title: string;
  icon: "shield" | "key" | "lock" | "power";
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={`panel rise ${danger ? "!border-[rgba(255,90,131,.2)]" : ""}`}>
      <div className="panel-head">
        <p className="flex items-center gap-2.5 text-[14px]">
          <Icon name={icon} size={15} className={danger ? "text-[#ff8aa6]" : "text-white/50"} /> {title}
        </p>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function KV({ k, v, copy, accent }: { k: string; v: string; copy?: string; accent?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.05] py-3 first:pt-0 last:border-0 last:pb-0">
      <span className="text-[13px] text-white/50">{k}</span>
      <span className="flex items-center gap-3">
        <span className={`mono text-[12.5px] ${accent ? "text-[var(--cyan)]" : "text-white/85"}`}>{v}</span>
        {copy ? <CopyButton value={copy} label="" /> : null}
      </span>
    </div>
  );
}
