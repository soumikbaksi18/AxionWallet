"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { AxionLogo } from "@/components/brand/axion-mark";
import { LightField } from "@/components/fx/light-field";
import { CopyButton } from "@/components/ui/bits";
import { Icon, type IconName } from "@/components/ui/icon";
import { EXTENSION_PING, isExtensionPong } from "@/lib/surface";

const ZIP = "/downloads/axion-wallet-extension.zip";
/** Set once the extension is listed in the Chrome Web Store: the button then installs in one click. */
const STORE_URL = process.env.NEXT_PUBLIC_EXTENSION_STORE_URL || "";

const FEATURES: { icon: IconName; title: string; body: string }[] = [
  { icon: "chip", title: "AI agents", body: "Ask for a plan, start on paper, go live, pause in ENS or kill. The same agent desk, at popup size." },
  { icon: "swap", title: "Swaps", body: "USDC ⇄ WETH straight through the Uniswap v4 pool, quoted and signed from the toolbar." },
  { icon: "key", title: "Keys", body: "Create or import an SLH-DSA wallet, reveal the recovery phrase, manage your model API keys." },
  { icon: "list", title: "Activity", body: "Every plan, trade and on-chain refusal with its reason, as it happens." },
  { icon: "shield", title: "One vault", body: "The popup opens the same encrypted vault as this site. Sign in once per open; it locks when it closes." },
  { icon: "arrow-up-right", title: "Expand", body: "One tap opens the page you are on as a full tab, with the charts and the verifier." },
];

const CAN_CANNOT: [string, string][] = [
  ["Sites it can read", "only this Axion app"],
  ["Keys it stores", "none: the vault stays encrypted in the app"],
  ["Background code", "none"],
  ["Who signs", "your SLH-DSA key, in the app's signing worker"],
];

type Browser = "chromium" | "other" | null;

function detectBrowser(): Browser {
  const nav = navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } };
  if (nav.userAgentData?.brands?.some((b) => b.brand === "Chromium")) return "chromium";
  return /Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent) && !/Firefox\//.test(navigator.userAgent) ? "chromium" : "other";
}

const noop = () => () => {};

/** The installed extension's version, from its content script on this origin. Null until it answers. */
function useInstalledVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === window && e.origin === window.location.origin && isExtensionPong(e.data)) setVersion(e.data.version);
    };
    window.addEventListener("message", onMessage);
    const ping = () => window.postMessage(EXTENSION_PING, window.location.origin);
    ping();
    const timer = setInterval(ping, 2000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearInterval(timer);
    };
  }, []);
  return version;
}

export function ExtensionView() {
  const browser = useSyncExternalStore<Browser>(noop, detectBrowser, () => null);
  const installed = useInstalledVersion();
  const [downloaded, setDownloaded] = useState(false);
  const unsupported = browser === "other";

  return (
    <div className="relative">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[1000px]"
        style={{
          background:
            "radial-gradient(50% 40% at 85% 10%, rgba(36,80,255,.3), transparent 70%), radial-gradient(40% 40% at 6% 70%, rgba(255,61,189,.12), transparent 70%)",
        }}
      />

      <section className="relative px-3 pt-3 md:px-8 md:pt-8">
        <div className="frame mx-auto max-w-[1380px]">
          <div className="frame-screen">
            <LightField className="absolute inset-0 h-full w-full opacity-70" density={24} intensity={0.7} />
            <div
              className="pointer-events-none absolute inset-0"
              style={{ background: "linear-gradient(90deg, rgba(0,0,0,.78) 0%, rgba(0,0,0,.35) 50%, rgba(0,0,0,.15) 100%), linear-gradient(0deg, rgba(0,0,0,.6), transparent 35%)" }}
            />

            <div className="relative p-5 md:p-8">
              <header className="flex items-center justify-between gap-6">
                <Link href="/" aria-label="Axion home">
                  <AxionLogo />
                </Link>
                <nav className="segnav hidden md:flex" aria-label="Primary">
                  <Link href="/">
                    Home
                    <Icon name="atom" size={13} className="nav-icon" />
                  </Link>
                  <Link href="/verify">
                    Verifier
                    <Icon name="eye" size={13} className="nav-icon" />
                  </Link>
                  <Link href="/dashboard" className="is-primary !min-w-[150px]">
                    Open app
                    <Icon name="arrow-up-right" size={14} className="nav-icon" />
                  </Link>
                </nav>
                <Link href="/dashboard" className="btn btn-primary md:hidden">
                  Open app <Icon name="arrow-up-right" size={14} />
                </Link>
              </header>

              <div className="mt-12 grid items-center gap-12 lg:mt-14 lg:grid-cols-[1fr_auto] lg:gap-16">
                <div className="max-w-[640px]">
                  <p className="eyebrow rise flex items-center gap-2 !text-white/70">
                    <Icon name="puzzle" size={12} /> Browser extension
                  </p>
                  <h1 className="display rise mt-6 text-[clamp(42px,5.6vw,84px)] text-white" style={{ animationDelay: "80ms" }}>
                    Your agent desk,
                    <br />
                    <span className="serif text-[1.08em]">one click</span> away.
                  </h1>
                  <p className="rise mt-6 max-w-[520px] text-[15px] leading-relaxed text-white/75" style={{ animationDelay: "140ms" }}>
                    Axion in your toolbar: run and pause agents, swap, check every decision and manage your post-quantum keys
                    without leaving the page you are on.
                  </p>

                  <div className="rise mt-9 flex flex-col gap-3" style={{ animationDelay: "200ms" }}>
                    <InstallButton installed={installed} unsupported={unsupported} onDownload={() => setDownloaded(true)} />
                    <p className="min-h-5 text-[12.5px] text-white/50" role="status">
                      {installed
                        ? `Axion ${installed} is installed. Click its icon in the toolbar (pin it from the puzzle-piece menu).`
                        : unsupported
                          ? "The extension runs in Chromium browsers: Chrome, Edge, Brave, Arc and Opera."
                          : downloaded && !STORE_URL
                            ? "Downloaded. Follow the three steps below, then reload this page to confirm."
                            : STORE_URL
                              ? "Free · Chromium browsers · only reads this site"
                              : "Free · Chromium browsers · about 30 seconds to set up"}
                    </p>
                  </div>
                </div>

                <PopupPreview />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="relative mx-auto max-w-[1380px] px-3 pt-8 md:px-8">
        <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
          <Steps highlight={downloaded && !installed} done={!!installed} />
          <div className="panel p-5 md:p-6">
            <p className="eyebrow">What it can and cannot do</p>
            <ul className="mt-5 grid gap-3 text-[13px]">
              {CAN_CANNOT.map(([k, v]) => (
                <li key={k} className="flex justify-between gap-4 border-b border-white/[0.05] pb-3 last:border-0 last:pb-0">
                  <span className="text-white/55">{k}</span>
                  <span className="mono text-right text-[12px] text-white/85">{v}</span>
                </li>
              ))}
            </ul>
            <p className="mt-5 text-[12.5px] leading-relaxed text-white/45">
              The popup is this app at 375×600. It doesn&apos;t inject anything into other websites, and a closed popup holds
              no unlocked key: open it, unlock with your password, and it signs you in like a tab does.
            </p>
          </div>
        </div>
      </section>

      <section className="relative mx-auto max-w-[1380px] px-3 pt-6 pb-16 md:px-8">
        <div className="grid gap-[3px] sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="panel !rounded-[6px] p-5">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.05] text-white/80">
                <Icon name={f.icon} size={16} />
              </span>
              <p className="mt-4 text-[15px]">{f.title}</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-white/50">{f.body}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function InstallButton({ installed, unsupported, onDownload }: { installed: string | null; unsupported: boolean; onDownload: () => void }) {
  if (installed) {
    return (
      <div className="btn-group w-fit">
        <span className="btn btn-dark btn-lg w-full sm:w-[248px] !cursor-default">
          Added to your browser <Icon name="check" size={15} className="text-[var(--cyan)]" />
        </span>
        <Link href="/dashboard" className="btn btn-dark btn-lg btn-sq" aria-label="Open the app">
          <Icon name="arrow-right" size={15} />
        </Link>
      </div>
    );
  }
  return (
    <div className="btn-group w-fit">
      {STORE_URL ? (
        <a href={STORE_URL} target="_blank" rel="noopener" className={`btn btn-primary btn-lg w-full sm:w-[248px] ${unsupported ? "pointer-events-none opacity-40" : ""}`}>
          Add to browser <Icon name="puzzle" size={15} />
        </a>
      ) : (
        <a href={ZIP} download className={`btn btn-primary btn-lg w-full sm:w-[248px] ${unsupported ? "pointer-events-none opacity-40" : ""}`} onClick={onDownload}>
          Add to browser <Icon name="download" size={15} />
        </a>
      )}
      <Link href="/dashboard" className="btn btn-dark btn-lg btn-sq" aria-label="Open the app instead">
        <Icon name="arrow-right" size={15} />
      </Link>
    </div>
  );
}

function Steps({ highlight, done }: { highlight: boolean; done: boolean }) {
  const steps: { title: string; body: ReactNode }[] = [
    {
      title: "Unzip the download",
      body: (
        <>
          <span className="mono text-white/75">axion-wallet-extension.zip</span> unpacks to a folder of the same name.{" "}
          <a href={ZIP} download className="text-[#9db2ff] hover:text-white">
            Download again
          </a>
        </>
      ),
    },
    {
      title: "Open your extensions page and turn on Developer mode",
      body: (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            Paste <span className="mono text-white/75">chrome://extensions</span> into the address bar (Edge, Brave and Arc accept it too).
          </span>
          <CopyButton value="chrome://extensions" label="Copy address" />
        </span>
      ),
    },
    {
      title: "Load unpacked, then pin Axion",
      body: (
        <>
          Click <span className="text-white/75">Load unpacked</span>, pick the <span className="mono text-white/75">axion-wallet-extension</span>{" "}
          folder, and pin Axion from the puzzle-piece menu. Reload this page to see it marked as added.
        </>
      ),
    },
  ];
  return (
    <div className={`panel p-5 transition md:p-6 ${highlight ? "!border-[rgba(64,105,255,.55)] shadow-[0_0_60px_-20px_rgba(36,80,255,.8)]" : ""}`}>
      <div className="flex items-center justify-between gap-3">
        <p className="eyebrow">{STORE_URL ? "Installing by hand" : "Set up in three steps"}</p>
        {done ? (
          <span className="chip chip-ok">
            <span className="dot" /> installed
          </span>
        ) : null}
      </div>
      {STORE_URL ? (
        <p className="mt-3 text-[12.5px] text-white/45">
          The button above installs from the Chrome Web Store. To load this site&apos;s build instead,{" "}
          <a href={ZIP} download className="text-[#9db2ff] hover:text-white">
            download it
          </a>{" "}
          and follow these steps.
        </p>
      ) : null}
      <ol className="mt-5 grid gap-5">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-4">
            <span
              className={`mono grid h-7 w-7 shrink-0 place-items-center rounded-full border text-[11px] ${done ? "border-[rgba(56,217,255,.4)] text-[var(--cyan)]" : "border-white/15 text-white/70"}`}
            >
              {done ? <Icon name="check" size={12} /> : i + 1}
            </span>
            <div className="min-w-0">
              <p className="text-[14px]">{s.title}</p>
              <div className="mt-1 text-[12.5px] leading-relaxed text-white/50">{s.body}</div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The real popup, framed at its real size: it runs the same /popup route the extension opens. */
function PopupPreview() {
  return (
    <div className="rise relative mx-auto hidden w-fit lg:block" style={{ animationDelay: "240ms" }}>
      <div className="absolute -inset-10 rounded-[40px] bg-[radial-gradient(closest-side,rgba(36,80,255,.35),transparent)] blur-2xl" />
      <div className="relative rounded-[18px] border border-white/10 bg-[#0b0b12] p-1.5 shadow-[0_40px_120px_-30px_rgba(0,0,0,.95)]">
        <div className="flex items-center justify-between px-2.5 pt-1 pb-2">
          <span className="flex gap-1.5">
            <i className="h-2 w-2 rounded-full bg-white/15" />
            <i className="h-2 w-2 rounded-full bg-white/15" />
            <i className="h-2 w-2 rounded-full bg-white/15" />
          </span>
          <span className="mono text-[10px] text-white/35">extension popup · live</span>
        </div>
        <iframe src="/popup" title="Axion popup preview" className="block h-[600px] w-[375px] max-w-full rounded-[12px] border-0 bg-[var(--ink)]" />
      </div>
    </div>
  );
}
