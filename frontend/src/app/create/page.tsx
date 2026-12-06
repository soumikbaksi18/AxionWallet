"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { predictAccountAddress } from "@axion/shared";
import { useEffect, useState } from "react";
import { AxionLogo } from "@/components/brand/axion-mark";
import { GlowRing, Orbit } from "@/components/fx/orbit";
import { CopyButton, HexStream, PasswordField } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { useHydrated, useSigner, wait } from "@/lib/hooks";
import { api } from "@/lib/api";
import {
  isValidMnemonic,
  newMnemonic,
  normalizePhrase,
  pickConfirmIndexes,
  sealPhrase,
  short,
  type Vault,
} from "@/lib/pq";
import { lock, signIn, useSession } from "@/lib/session";
import { signer } from "@/lib/signer";
import { useAxion } from "@/lib/store";
import type { AccountInfo, ChainConfig } from "@/lib/types";
import { type ChainCheck, checkAccountAddress, checkSignIn } from "./onchain-check";

type Mode = "create" | "import";
type Step = "start" | "import" | "password" | "keygen" | "phrase" | "confirm" | "name" | "deploy";

const RAIL: { key: Step; label: string; modes: Mode[] }[] = [
  { key: "import", label: "Recovery phrase", modes: ["import"] },
  { key: "password", label: "Secure", modes: ["create", "import"] },
  { key: "keygen", label: "Generate key", modes: ["create", "import"] },
  { key: "phrase", label: "Back up", modes: ["create"] },
  { key: "confirm", label: "Confirm", modes: ["create"] },
  { key: "name", label: "Claim name", modes: ["create", "import"] },
  { key: "deploy", label: "Deploy", modes: ["create", "import"] },
];

/**
 * One key-generation step. `local` steps happen only in this browser, so the chain has nothing
 * to say about them; `check` asks the chain to confirm the step.
 */
type LogLine = { text: string; value?: string; local?: string; check?: () => Promise<ChainCheck> };
type CheckState = { status: "running" } | { status: "done"; result: ChainCheck } | { status: "failed"; error: string };

export default function CreatePage() {
  const router = useRouter();
  const hydrated = useHydrated();
  const existing = useAxion((s) => s.wallet);
  const setWallet = useAxion((s) => s.setWallet);
  const forget = useAxion((s) => s.forget);

  const [mode, setMode] = useState<Mode>("create");
  const [step, setStep] = useState<Step>("start");
  const [phrase, setPhrase] = useState("");
  const [importText, setImportText] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [log, setLog] = useState<LogLine[]>([]);
  const [pqPub, setPqPub] = useState("");
  const [address, setAddress] = useState("");
  const [vault, setVault] = useState<Vault | null>(null);
  const [keyReady, setKeyReady] = useState(false);

  const [revealed, setRevealed] = useState(false);
  const [checks, setChecks] = useState<number[]>([]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [label, setLabel] = useState("");

  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [finishedAt, setFinishedAt] = useState<number | null>(null);
  const [tick, setTick] = useState(0);

  const [deployStage, setDeployStage] = useState(0);
  const [chain, setChain] = useState<ChainConfig | null>(null);
  const [nameState, setNameState] = useState<{ label: string; available: boolean; reason?: string } | null>(null);
  const [txs, setTxs] = useState<string[]>([]);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [existingAccount, setExistingAccount] = useState<AccountInfo | null>(null);
  const progress = useSigner();
  const root = chain?.deployment?.rootName ?? "axion.eth";

  useEffect(() => {
    if (!startedAt || finishedAt) return;
    const t = setInterval(() => setTick(Date.now()), 250);
    return () => clearInterval(t);
  }, [startedAt, finishedAt]);

  const elapsed = startedAt ? ((finishedAt ?? (tick || startedAt)) - startedAt) / 1000 : 0;

  function begin(next: Mode) {
    setMode(next);
    setError(null);
    setStartedAt(Date.now());
    setFinishedAt(null);
    setStep(next === "import" ? "import" : "password");
  }

  function submitImport(e: React.FormEvent) {
    e.preventDefault();
    const words = normalizePhrase(importText).split(" ");
    if (words.length !== 24) return setError(`That's ${words.length} words. Axion phrases have 24.`);
    if (!isValidMnemonic(importText)) return setError("The checksum doesn't match. Check the spelling and order of the words.");
    setPhrase(normalizePhrase(importText));
    setImportText("");
    setError(null);
    setStep("password");
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== password2) return setError("The passwords don't match.");
    setError(null);
    const words = mode === "create" ? newMnemonic() : phrase;
    if (mode === "create") setPhrase(words);
    setStep("keygen");
    void runKeygen(words);
  }

  async function runKeygen(words: string) {
    setLog([]);
    setKeyReady(false);
    setError(null);
    const push = (l: LogLine) => setLog((cur) => [...cur, l]);
    try {
      const BROWSER = "Happens only in this browser. Nothing is sent to the chain, so there is nothing on-chain to check.";
      push(
        mode === "create"
          ? { text: "Entropy 256 bits → 24 words", value: "BIP-39", local: `${BROWSER} Your words never leave this device.` }
          : { text: "24 words · checksum valid", value: "BIP-39", local: BROWSER },
      );
      const config = await api<ChainConfig>("/chain");
      setChain(config);
      const loaded = progress.run(() => signer.load(words));
      push({ text: "PBKDF2-SHA512 → HKDF-SHA256 → 48 B seed", value: "in a worker", local: BROWSER });
      const { publicKey } = await loaded;
      push({ text: "SLH-DSA-SHA2-128s keygen · d=7 · h′=9 → PK.root", value: "hypertree", local: BROWSER });
      const addr = predictAccountAddress({ factory: config.factory, implementation: config.implementation, publicKey });
      push({
        text: "Public key = PK.seed ‖ PK.root",
        value: short(publicKey, 10, 6),
        check: () => checkAccountAddress(config, publicKey, addr),
      });
      setPqPub(publicKey);
      const sealed = await sealPhrase(words, password);
      setVault(sealed);
      push({
        text: "Vault · PBKDF2 600k + AES-GCM → this browser",
        value: "sealed",
        local: "Your phrase, encrypted with your password, stored in this browser only. It is never sent anywhere.",
      });
      push({
        text: "CREATE2 account address",
        value: short(addr, 8, 6),
        check: () => checkAccountAddress(config, publicKey, addr),
      });
      setAddress(addr);
      useSession.setState({ publicKey, status: "unlocking" });
      await progress.run(() => signIn(addr));
      useSession.setState({ status: "ready" });
      push({ text: "Signed in: SLH-DSA signature, 7,856 B", value: "no ECDSA", check: () => checkSignIn(config) });
      if (mode === "import") {
        const info = await api<AccountInfo>("/account");
        if (info.deployed && info.label) setExistingAccount(info);
      }
      progress.reset();
      setPassword("");
      setPassword2("");
      setKeyReady(true);
    } catch (e) {
      lock();
      progress.reset();
      setError((e as Error).message);
    }
  }

  function afterKeygen() {
    if (mode === "create") {
      setChecks(pickConfirmIndexes());
      setAnswers({});
      setRevealed(false);
      setStep("phrase");
    } else if (existingAccount) {
      adopt(existingAccount.label!, existingAccount.deployTx);
      setDeployStage(5);
      setStep("deploy");
    } else {
      setStep("name");
    }
  }

  function adopt(name: string, deployTx: string | null) {
    const done = Date.now();
    setFinishedAt(done);
    if (existing) forget();
    setWallet({ label: name, ens: `${name}.${root}`, address, pqPub, vault: vault!, createdAt: done, deployTx });
    setPhrase("");
  }

  function submitConfirm(e: React.FormEvent) {
    e.preventDefault();
    const words = phrase.split(" ");
    const ok = checks.every((i) => (answers[i] ?? "").trim().toLowerCase() === words[i]);
    if (!ok) return setError("Those words don't match. Look at your written copy again.");
    setError(null);
    setStep("name");
  }

  const labelClean = label.trim().toLowerCase();
  const labelValid = /^[a-z0-9-]{3,24}$/.test(labelClean) && !labelClean.startsWith("-");
  const labelTaken = nameState?.label === labelClean && !nameState.available;
  const labelChecked = nameState?.label === labelClean && nameState.available;

  useEffect(() => {
    if (step !== "name" || !labelValid) return;
    const t = setTimeout(() => {
      api<{ label: string; available: boolean; reason?: string }>(`/chain/names/${labelClean}`)
        .then(setNameState)
        .catch(() => setNameState(null));
    }, 300);
    return () => clearTimeout(t);
  }, [labelClean, labelValid, step]);

  async function deploy(e: React.FormEvent) {
    e.preventDefault();
    if (!labelValid || labelTaken || !vault) return;
    setStep("deploy");
    setDeployStage(0);
    setDeployError(null);
    setTxs([]);
    if (!chain?.live) {
      // No chain on this server: keep the wallet; the account deploys once one is connected.
      setDeployStage(5);
      adopt(labelClean, null);
      return;
    }
    try {
      const deployed = await api<{ tx: string; address: string; ensName: string }>("/account/deploy", { body: { label: labelClean } });
      if (deployed.address.toLowerCase() !== address.toLowerCase()) throw new Error("The factory deployed another address");
      setTxs([deployed.tx]);
      setDeployStage(1);
      await wait(350);
      setDeployStage(2);
      await wait(350);
      setDeployStage(3);
      if (chain.faucet) {
        const f = await api<{ txs: string[] }>("/account/faucet", { method: "POST" });
        setTxs((t) => [...t, ...f.txs]);
      }
      setDeployStage(4);
      await wait(300);
      setDeployStage(5);
      adopt(labelClean, deployed.tx);
    } catch (err) {
      setDeployError((err as Error).message);
    }
  }

  const railSteps = RAIL.filter((r) => r.modes.includes(mode));
  const railIndex = railSteps.findIndex((r) => r.key === step);

  return (
    <div className="relative min-h-dvh overflow-hidden">
      {/* backdrop: giant orbit */}
      <div className="pointer-events-none absolute top-1/2 left-1/2 w-[max(1500px,130vw)] -translate-x-1/2 -translate-y-1/2 opacity-40">
        <Orbit coreSize="0%" />
      </div>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_60%_at_50%_50%,transparent,rgba(4,4,10,.9))]" />

      <div className="relative flex min-h-dvh flex-col">
        <header className="flex items-center justify-between px-5 py-5 md:px-10">
          <Link href="/" aria-label="Axion home">
            <AxionLogo />
          </Link>
          <div className="flex items-center gap-3">
            {startedAt ? (
              <span className={`chip mono tabular ${finishedAt ? (elapsed < 30 ? "chip-ok" : "chip-warn") : ""}`}>
                <Icon name="bolt" size={12} />
                {elapsed.toFixed(1)}s<span className="text-white/35">/ 30s</span>
              </span>
            ) : null}
            <Link href={existing ? "/dashboard" : "/"} className="btn btn-dark">
              Exit <Icon name="x" size={13} />
            </Link>
          </div>
        </header>

        <div className="mx-auto grid w-full max-w-[1180px] flex-1 gap-10 px-5 pb-16 md:px-10 lg:grid-cols-[220px_1fr]">
          {/* rail */}
          <ol className={`hidden flex-col gap-1 pt-16 lg:flex ${step === "start" ? "invisible" : ""}`}>
            {railSteps.map((r, i) => {
              const state = i < railIndex || deployStage === 5 ? "done" : i === railIndex ? "now" : "next";
              return (
                <li key={r.key} className="flex items-center gap-3 py-2">
                  <span
                    className={`grid h-6 w-6 place-items-center rounded-full border text-[10px] mono transition ${
                      state === "done"
                        ? "border-transparent bg-[var(--blue)] text-white"
                        : state === "now"
                          ? "border-white/70 text-white shadow-[0_0_18px_rgba(64,105,255,.6)]"
                          : "border-white/15 text-white/35"
                    }`}
                  >
                    {state === "done" ? <Icon name="check" size={11} /> : i + 1}
                  </span>
                  <span className={`text-[13px] ${state === "next" ? "text-white/35" : "text-white"}`}>{r.label}</span>
                </li>
              );
            })}
          </ol>

          <main className="flex items-start justify-center pt-6 lg:justify-start lg:pt-14">
            {step === "start" ? (
              <section className="rise w-full max-w-[760px]">
                <p className="eyebrow">New here</p>
                <h1 className="display mt-4 text-[clamp(40px,5.4vw,76px)]">
                  A wallet with <span className="serif">no curve</span> in it.
                </h1>
                <p className="mt-5 max-w-[520px] text-[15px] leading-relaxed text-white/60">
                  Your key is SLH-DSA, a hash-based signature scheme built to survive quantum computers. Setup takes
                  under 30 seconds.
                </p>
                {hydrated && existing ? (
                  <div className="panel mt-8 flex flex-wrap items-center justify-between gap-4 p-4">
                    <div>
                      <p className="text-[14px]">
                        This browser already holds <span className="mono text-[var(--cyan)]">{existing.ens}</span>
                      </p>
                      <p className="mt-1 text-[12.5px] text-white/45">Creating or importing another replaces it here.</p>
                    </div>
                    <Link href="/dashboard" className="btn btn-primary">
                      Open it <Icon name="arrow-right" size={14} />
                    </Link>
                  </div>
                ) : null}
                <div className="mt-10 grid gap-3 md:grid-cols-2">
                  <ChoiceCard
                    onClick={() => begin("create")}
                    icon="spark"
                    title="Create a new wallet"
                    body="Fresh 24-word phrase, new SLH-DSA key, new account."
                    primary
                  />
                  <ChoiceCard
                    onClick={() => begin("import")}
                    icon="download"
                    title="Import from 24 words"
                    body="Same words give the same key and the same address."
                  />
                </div>
              </section>
            ) : null}

            {step === "import" ? (
              <form onSubmit={submitImport} className="rise w-full max-w-[620px]">
                <StepHead eyebrow="Import" title="Enter your" accent="24 words." body="Separated by spaces. They never leave this browser." />
                <textarea
                  className="field mono mt-8 min-h-[170px] text-[14px]"
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder="word1 word2 word3 …"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoFocus
                />
                <FormFoot error={error} onBack={() => setStep("start")} cta="Continue" />
              </form>
            ) : null}

            {step === "password" ? (
              <form onSubmit={submitPassword} className="rise w-full max-w-[520px]">
                <StepHead
                  eyebrow="Secure"
                  title="Lock it to"
                  accent="this browser."
                  body="The password encrypts your phrase with PBKDF2 (600,000 rounds) and AES-GCM. Axion never sees it."
                />
                <div className="mt-8 flex flex-col gap-3">
                  <PasswordField value={password} onChange={setPassword} placeholder="Password" autoComplete="new-password" autoFocus />
                  <PasswordField value={password2} onChange={setPassword2} placeholder="Repeat password" autoComplete="new-password" />
                  <Strength value={password} />
                </div>
                <FormFoot error={error} onBack={() => setStep(mode === "import" ? "import" : "start")} cta="Generate my key" />
              </form>
            ) : null}

            {step === "keygen" ? (
              <section className="rise grid w-full items-center gap-10 xl:grid-cols-[1fr_1fr]">
                <div className="mx-auto w-full max-w-[460px]">
                  <Orbit
                    coreSize="44%"
                    dim={!keyReady}
                    core={
                      keyReady ? (
                        <div className="fade px-3">
                          <p className="eyebrow !text-[9px]">PQ public key</p>
                          <p className="mono mt-2 text-[12px] text-white">{short(pqPub, 8, 6)}</p>
                        </div>
                      ) : (
                        <p className="shimmer text-[15px]">Deriving…</p>
                      )
                    }
                    nodes={[
                      { radius: 0.62, duration: 18, content: <span className="orbit-glyph !h-8 !w-8 !text-[8px]">SK</span> },
                      { radius: 0.62, duration: 18, delay: -9, content: <span className="orbit-glyph !h-8 !w-8 !text-[8px]">PRF</span> },
                      { radius: 0.86, duration: 30, delay: -6, content: <span className="orbit-glyph !h-8 !w-8 !text-[8px]">PK</span> },
                    ]}
                  />
                </div>
                <div>
                  <StepHead eyebrow="Generate" title="Growing your" accent="hash tree." />
                  <ul className="mt-7 flex flex-col">
                    {log.map((l, i) => (
                      <LogRow key={i} line={l} />
                    ))}
                  </ul>
                  {!keyReady && progress.progress !== null ? (
                    <div className="mt-6">
                      <HexStream progress={progress.progress} seed={progress.seed} />
                    </div>
                  ) : null}
                  {error ? (
                    <p className="mt-5 text-[13px] text-[#ff8aa6]" role="alert">
                      {error}
                    </p>
                  ) : null}
                  <div className="mt-7 flex gap-3">
                    <button type="button" disabled={!keyReady} onClick={afterKeygen} className="btn btn-primary btn-lg w-full sm:w-[220px]">
                      {keyReady ? (existingAccount ? `Open ${existingAccount.ensName}` : "Continue") : error ? "Stopped" : "Working…"}{" "}
                      <Icon name="arrow-right" size={14} />
                    </button>
                    {error ? (
                      <button type="button" className="btn btn-dark btn-lg" onClick={() => setStep("password")}>
                        Back
                      </button>
                    ) : null}
                  </div>
                </div>
              </section>
            ) : null}

            {step === "phrase" ? (
              <section className="rise w-full max-w-[720px]">
                <StepHead
                  eyebrow="Back up"
                  title="Write these down."
                  accent="On paper."
                  body="These 24 words are the only way to rebuild your key. Anyone who has them controls the wallet."
                />
                <ol className={`reveal-blur mt-8 grid grid-cols-2 gap-1.5 sm:grid-cols-4 ${revealed ? "is-on" : ""}`}>
                  {phrase.split(" ").map((w, i) => (
                    <li key={i} className="glass flex items-center gap-2 rounded-md px-3 py-2.5 text-[14px]">
                      <span className="mono w-5 text-[10.5px] text-white/35">{i + 1}</span>
                      {w}
                    </li>
                  ))}
                </ol>
                <div className="mt-5 flex items-center gap-5">
                  <button type="button" className="btn btn-dark" onClick={() => setRevealed((r) => !r)}>
                    <Icon name="eye" size={14} /> {revealed ? "Hide" : "Reveal"}
                  </button>
                  <CopyButton value={phrase} label="Copy" />
                </div>
                <button type="button" onClick={() => setStep("confirm")} className="btn btn-primary btn-lg mt-8 w-full sm:w-[240px]">
                  I wrote it down <Icon name="arrow-right" size={14} />
                </button>
              </section>
            ) : null}

            {step === "confirm" ? (
              <form onSubmit={submitConfirm} className="rise w-full max-w-[520px]">
                <StepHead eyebrow="Confirm" title="Prove you" accent="kept it." body="Type the words at these positions." />
                <div className="mt-8 grid gap-3">
                  {checks.map((i, n) => (
                    <label key={i} className="flex items-center gap-4">
                      <span className="mono w-16 shrink-0 text-[12px] text-white/50">Word {i + 1}</span>
                      <input
                        className="field"
                        value={answers[i] ?? ""}
                        autoFocus={n === 0}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        onChange={(e) => setAnswers((a) => ({ ...a, [i]: e.target.value }))}
                      />
                    </label>
                  ))}
                </div>
                <FormFoot error={error} onBack={() => setStep("phrase")} cta="Confirm" />
              </form>
            ) : null}

            {step === "name" ? (
              <form onSubmit={deploy} className="rise grid w-full gap-10 xl:grid-cols-[1fr_380px]">
                <div className="max-w-[560px]">
                  <StepHead
                    eyebrow="Claim name"
                    title="Pick your"
                    accent="ENS name."
                    body="Your account owns it, so only your PQ key can edit it. Agents you create live under it."
                  />
                  <div className="relative mt-8">
                    <input
                      className="field h-14 pr-[120px] text-[18px]"
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="yourname"
                      autoFocus
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                    />
                    <span className="mono pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-[14px] text-white/40">
                      .{root}
                    </span>
                  </div>
                  <p className="mt-3 h-5 text-[12.5px]">
                    {labelClean.length === 0 ? (
                      <span className="text-white/35">3–24 characters: a–z, 0–9, hyphen.</span>
                    ) : !labelValid ? (
                      <span className="text-[#ff8aa6]">3–24 characters: a–z, 0–9, hyphen.</span>
                    ) : labelTaken ? (
                      <span className="text-[#ff8aa6]">
                        {nameState?.reason ?? `${labelClean}.${root} is taken.`}
                      </span>
                    ) : labelChecked ? (
                      <span className="text-[var(--cyan)]">
                        {labelClean}.{root} is available{chain?.live ? "" : " (no chain connected: it is claimed when one is)"}.
                      </span>
                    ) : (
                      <span className="text-white/35">Checking {labelClean}.{root}…</span>
                    )}
                  </p>
                  <button type="submit" disabled={!labelValid || !labelChecked} className="btn btn-primary btn-lg mt-6 w-full sm:w-[260px]">
                    {chain?.live ? "Deploy" : "Continue"} <Icon name="arrow-right" size={14} />
                  </button>
                </div>
                <div className="panel self-start p-5">
                  <p className="eyebrow">Preview</p>
                  <p className="mt-4 text-[22px] tracking-[-0.02em]">
                    {labelValid ? labelClean : "yourname"}
                    <span className="text-white/35">.{root}</span>
                  </p>
                  <dl className="mt-5 grid gap-3 text-[12.5px]">
                    <Row k="Owner" v={short(address, 8, 6)} />
                    <Row k="Signer" v="SLH-DSA-SHA2-128s" />
                    <Row k="PQ key" v={short(pqPub, 8, 6)} />
                    <Row k="ECDSA owner" v="none" accent />
                  </dl>
                </div>
              </form>
            ) : null}

            {step === "deploy" ? (
              <section className="rise grid w-full items-center gap-12 xl:grid-cols-[1fr_1fr]">
                <div className="grid place-items-center">
                  <GlowRing size={300} dim={deployStage < 5}>
                    {deployStage < 5 ? (
                      <p className="shimmer text-[15px]">Deploying…</p>
                    ) : (
                      <div className="fade">
                        <Icon name="check" size={34} className="mx-auto text-white" />
                        <p className="serif mt-2 text-[28px]">Live.</p>
                        <p className="mono tabular mt-1 text-[11px] text-white/50">{elapsed.toFixed(1)}s total</p>
                      </div>
                    )}
                  </GlowRing>
                </div>
                <div>
                  <StepHead eyebrow="Deploy" title="Putting it" accent="on-chain." />
                  {deployError ? (
                    <div className="panel mt-7 p-4">
                      <p className="text-[13px] text-[#ff8aa6]" role="alert">
                        {deployError}
                      </p>
                      <button type="button" className="btn btn-dark mt-3" onClick={() => setStep("name")}>
                        Back
                      </button>
                    </div>
                  ) : null}
                  <ul className="mt-6 flex flex-col">
                    {(chain?.live
                      ? [
                          `Relayer sends AxionFactory.createAccount (pays gas only)${txs[0] ? ` · ${short(txs[0], 8, 6)}` : ""}`,
                          `Account at the predicted address ${short(address, 8, 6)}`,
                          `${labelClean}.${root} issued, owned by the account`,
                          chain.faucet ? "Test faucet: 1,000 USDC · 0.5 WETH" : "No faucet on this network",
                          "Owner key: SLH-DSA only, no ECDSA",
                        ]
                      : [
                          "Key generated and vault sealed",
                          "Signed in to the Axion server",
                          `${labelClean}.${root} reserved in this browser`,
                          "No chain connected: agents trade on paper",
                          "Deploy later from the overview",
                        ]
                    ).map((t, i) => (
                      <li
                        key={t}
                        className={`flex items-center gap-3 border-b border-white/[0.06] py-3 text-[13.5px] transition ${i < deployStage ? "text-white" : i === deployStage ? "text-white/70" : "text-white/25"}`}
                      >
                        <span className="grid h-5 w-5 place-items-center">
                          {i < deployStage ? (
                            <Icon name="check" size={14} className="text-[var(--cyan)]" />
                          ) : i === deployStage ? (
                            <span className="dot dot-pulse text-[var(--magenta)]" />
                          ) : (
                            <span className="h-1.5 w-1.5 rounded-full bg-white/20" />
                          )}
                        </span>
                        {t}
                      </li>
                    ))}
                  </ul>
                  {deployStage === 5 ? (
                    <button type="button" onClick={() => router.push("/dashboard")} className="btn btn-glow rise mt-8 h-11">
                      Enter Axion <Icon name="arrow-right" size={14} />
                    </button>
                  ) : null}
                </div>
              </section>
            ) : null}
          </main>
        </div>
      </div>
    </div>
  );
}

function StepHead({ eyebrow, title, accent, body }: { eyebrow: string; title: string; accent: string; body?: string }) {
  return (
    <>
      <p className="eyebrow">{eyebrow}</p>
      <h1 className="display mt-4 text-[clamp(34px,4.2vw,56px)]">
        {title} <span className="serif">{accent}</span>
      </h1>
      {body ? <p className="mt-4 max-w-[500px] text-[14.5px] leading-relaxed text-white/55">{body}</p> : null}
    </>
  );
}

function FormFoot({ error, onBack, cta }: { error: string | null; onBack: () => void; cta: string }) {
  return (
    <>
      <p className="mt-4 min-h-5 text-[13px] text-[#ff8aa6]" role="alert">
        {error}
      </p>
      <div className="mt-4 flex items-center gap-3">
        <button type="submit" className="btn btn-primary btn-lg w-full sm:w-[220px]">
          {cta} <Icon name="arrow-right" size={14} />
        </button>
        <button type="button" onClick={onBack} className="btn btn-dark btn-lg">
          Back
        </button>
      </div>
    </>
  );
}

function ChoiceCard({
  onClick,
  icon,
  title,
  body,
  primary,
}: {
  onClick: () => void;
  icon: "spark" | "download";
  title: string;
  body: string;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`panel group flex min-h-[190px] flex-col justify-between p-5 text-left transition hover:-translate-y-0.5 hover:border-white/20 ${primary ? "!border-[rgba(64,105,255,.45)] shadow-[0_20px_60px_-25px_rgba(36,80,255,.9)]" : ""}`}
    >
      <span className={`grid h-10 w-10 place-items-center rounded-full ${primary ? "bg-[var(--blue)]" : "bg-white/[0.06]"}`}>
        <Icon name={icon} size={17} />
      </span>
      <span>
        <span className="flex items-center justify-between text-[18px] tracking-[-0.02em]">
          {title}
          <Icon name="arrow-right" size={16} className="text-white/40 transition group-hover:translate-x-1 group-hover:text-white" />
        </span>
        <span className="mt-1.5 block text-[13px] text-white/50">{body}</span>
      </span>
    </button>
  );
}

function Strength({ value }: { value: string }) {
  const score = Math.min(
    4,
    (value.length >= 8 ? 1 : 0) + (value.length >= 14 ? 1 : 0) + (/[A-Z]/.test(value) && /[a-z]/.test(value) ? 1 : 0) + (/[^A-Za-z0-9]/.test(value) || /\d/.test(value) ? 1 : 0),
  );
  return (
    <div className="mt-1 flex items-center gap-3">
      <div className="grid flex-1 grid-cols-4 gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="h-[3px] rounded" style={{ background: i < score ? "var(--spectrum)" : "rgba(255,255,255,.08)" }} />
        ))}
      </div>
      <span className="mono w-14 text-right text-[11px] text-white/45">{["", "weak", "fair", "good", "strong"][score]}</span>
    </div>
  );
}

function Row({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-white/[0.05] pb-3 last:border-0">
      <dt className="text-white/45">{k}</dt>
      <dd className={`mono ${accent ? "text-[var(--cyan)]" : "text-white/85"}`}>{v}</dd>
    </div>
  );
}

/**
 * One line of the key-generation log. A line the chain can confirm becomes a button that asks
 * the chain (read-only, no gas) and shows the answer; a line that happens only in this browser
 * says so when clicked, rather than pretending there is something on-chain to look at.
 */
function LogRow({ line }: { line: LogLine }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<CheckState | null>(null);
  const clickable = Boolean(line.check || line.local);

  async function onClick() {
    if (!line.check) return setOpen((o) => !o);
    setOpen(true);
    if (state?.status === "running") return;
    setState({ status: "running" });
    try {
      setState({ status: "done", result: await line.check() });
    } catch (e) {
      setState({ status: "failed", error: (e as Error).message });
    }
  }

  const tag = line.check
    ? state?.status === "done"
      ? state.result.ok
        ? "verified on-chain"
        : "mismatch"
      : state?.status === "running"
        ? "asking the chain…"
        : "verify on-chain"
    : line.local
      ? "local only"
      : null;

  return (
    <li className="rise border-b border-white/[0.06]">
      <button
        type="button"
        disabled={!clickable}
        onClick={() => void onClick()}
        aria-expanded={clickable ? open : undefined}
        className="group flex w-full items-center justify-between gap-4 py-2.5 text-left enabled:cursor-pointer"
      >
        <span className="flex items-center gap-2.5 text-[13px] text-white/75 group-enabled:group-hover:text-white">
          <Icon name="check" size={13} className="text-[var(--cyan)]" />
          {line.text}
        </span>
        <span className="flex shrink-0 items-center gap-2.5">
          <span className="mono text-[11.5px] text-white/45">{line.value}</span>
          {tag ? (
            <span
              className={`mono rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wider ${
                line.check
                  ? state?.status === "done" && !state.result.ok
                    ? "border-[#ff8aa6]/40 text-[#ff8aa6]"
                    : "border-[var(--cyan)]/40 text-[var(--cyan)]"
                  : "border-white/15 text-white/40"
              }`}
            >
              {tag}
            </span>
          ) : null}
        </span>
      </button>
      {open ? (
        <div className="pb-3 pl-[25px] text-[12px] leading-relaxed text-white/55">
          {!line.check ? (
            line.local
          ) : state?.status === "running" ? (
            "Asking Sepolia directly from this browser…"
          ) : state?.status === "failed" ? (
            <span className="text-[#ff8aa6]">{state.error}</span>
          ) : state?.status === "done" ? (
            <>
              <span className={state.result.ok ? "text-white/75" : "text-[#ff8aa6]"}>{state.result.detail}</span>
              {state.result.href ? (
                <>
                  {" "}
                  <a href={state.result.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--cyan)] underline">
                    See the contract <Icon name="arrow-up-right" size={11} />
                  </a>
                </>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
