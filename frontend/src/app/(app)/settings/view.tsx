"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { networkName } from "@/components/shell/app-shell";
import { CopyButton, PasswordField } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { openPhrase, PBKDF2_ITERATIONS, short } from "@/lib/pq";
import { lock } from "@/lib/session";
import { useAxion } from "@/lib/store";
import type { AccountInfo, ChainConfig, LlmKey, Providers } from "@/lib/types";

export default function SettingsPage() {
  const router = useRouter();
  const wallet = useAxion((s) => s.wallet)!;
  const forget = useAxion((s) => s.forget);
  const info = useApi<AccountInfo>("/account");
  const chain = useApi<ChainConfig>("/chain", { pub: true });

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
      <div className="desk-only rise">
        <p className="eyebrow">Settings</p>
        <h1 className="display mt-4 text-[clamp(38px,4.6vw,64px)]">
          Keys, <span className="serif">and nothing else.</span>
        </h1>
      </div>

      <div className="mt-10 grid gap-6">
        <Section title="Account" icon="shield">
          <KV k="ENS name" v={info.data?.ensName ?? `${wallet.ens} (not claimed yet)`} />
          <KV k="Account (CREATE2)" v={short(wallet.address, 10, 8)} copy={wallet.address} />
          <KV k="Owner key" v={`SLH-DSA-SHA2-128s · ${short(wallet.pqPub, 8, 6)}`} copy={wallet.pqPub} />
          <KV k="ECDSA owner / admin / upgrade key" v="none" accent />
          <KV k="Deployed" v={info.data?.deployed ? "yes" : "not yet"} />
          {info.data?.deployTx ? <KV k="Deploy tx" v={short(info.data.deployTx, 10, 8)} copy={info.data.deployTx} /> : null}
          <KV k="Network" v={chain.data?.live ? networkName(chain.data.chainId) : "none (paper trading)"} />
          {chain.data?.relayer ? <KV k="Relayer (gas only)" v={short(chain.data.relayer, 8, 6)} copy={chain.data.relayer} /> : null}
        </Section>

        <Section title="Model keys" icon="key">
          <ModelKeys />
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
              <button type="submit" disabled={busy || !password} className="btn btn-primary btn-lg w-full sm:w-[200px]">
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
            <button type="button" className="btn btn-dark btn-lg w-full sm:w-[160px]" onClick={lock}>
              Lock now <Icon name="lock" size={14} />
            </button>
          </div>
        </Section>

        <Section title="Remove from this browser" icon="power" danger>
          <p className="text-[13.5px] text-white/60">
            Deletes the encrypted vault from this browser. The account, its agents and their records stay on-chain and on the
            server; your 24 words bring them back.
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
              className="btn btn-danger btn-lg w-full sm:w-[200px]"
              onClick={() => {
                lock();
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

function ModelKeys() {
  const keys = useApi<LlmKey[]>("/llm/keys");
  const providers = useApi<Providers>("/llm/providers");
  const [provider, setProvider] = useState("deepseek");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const spec = providers.data?.providers.find((p) => p.id === provider);

  async function run(label: string, work: () => Promise<string>) {
    setBusy(label);
    setNote(null);
    try {
      setNote({ ok: true, text: await work() });
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
      keys.reload();
    }
  }

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    void run("Adding…", async () => {
      await api("/llm/keys", { body: { provider, model: model || spec?.models[0] || "", apiKey, ...(baseUrl ? { baseUrl } : {}) } });
      setApiKey("");
      return "Key added and encrypted on the server.";
    });
  };

  return (
    <div className="grid gap-5">
      <p className="text-[13px] text-white/55">
        Agents use the server&apos;s model by default
        {providers.data?.demo.available ? ` (${providers.data.demo.model}, ${providers.data.demo.used ?? 0}/${providers.data.demo.limit ?? "–"} calls today)` : ""}. Add
        your own key to use your model; it is encrypted at rest and never shown again.
      </p>
      {keys.data?.length ? (
        <ul className="grid gap-0">
          {keys.data.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.05] py-3 last:border-0">
              <span>
                <span className="text-[13.5px]">
                  {k.provider}/{k.model}
                </span>
                <span className="mono ml-3 text-[11.5px] text-white/45">{k.hint}</span>
              </span>
              <span className="flex gap-2">
                <button
                  type="button"
                  className="btn btn-dark"
                  disabled={!!busy}
                  onClick={() =>
                    void run("Testing…", async () => {
                      const r = await api<{ ok: boolean; latencyMs: number; error?: string }>(`/llm/keys/${k.id}/test`, { method: "POST" });
                      if (!r.ok) throw new Error(r.error ?? "The key did not work");
                      return `Works · ${r.latencyMs} ms`;
                    })
                  }
                >
                  Test
                </button>
                <button
                  type="button"
                  className="btn btn-dark"
                  disabled={!!busy}
                  onClick={() => void run("Removing…", async () => (await api(`/llm/keys/${k.id}`, { method: "DELETE" }), "Removed."))}
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={add} className="grid gap-3 sm:grid-cols-2">
        <select className="field" value={provider} onChange={(e) => setProvider(e.target.value)} aria-label="Provider">
          {(providers.data?.providers ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input
          className="field"
          list="models"
          placeholder={spec?.models[0] ?? "model"}
          value={model}
          onChange={(e) => setModel(e.target.value)}
          aria-label="Model"
        />
        <datalist id="models">
          {(spec?.models ?? []).map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <input className="field mono" type="password" placeholder="API key" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" aria-label="API key" />
        {spec?.needsBaseUrl ? (
          <input className="field mono" placeholder="https://… (OpenAI-compatible base URL)" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} aria-label="Base URL" />
        ) : (
          <span />
        )}
        <div className="flex items-center gap-4 sm:col-span-2">
          <button type="submit" className="btn btn-primary" disabled={!!busy || apiKey.length < 8 || (!model && !spec?.models[0])}>
            {busy === "Adding…" ? busy : "Add key"} <Icon name="plus" size={13} />
          </button>
          {note ? <span className={`text-[12.5px] ${note.ok ? "text-[var(--cyan)]" : "text-[#ff8aa6]"}`}>{note.text}</span> : busy ? <span className="shimmer text-[12.5px]">{busy}</span> : null}
        </div>
      </form>
    </div>
  );
}
