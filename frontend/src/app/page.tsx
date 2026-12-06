import Link from "next/link";
import { AxionLogo } from "@/components/brand/axion-mark";
import { LightField } from "@/components/fx/light-field";
import { Orb } from "@/components/fx/orb";
import { Orbit } from "@/components/fx/orbit";
import { Prism } from "@/components/fx/prism";
import { LiveCard } from "@/components/landing/live-card";
import { Marquee } from "@/components/ui/bits";
import { Icon, type IconName } from "@/components/ui/icon";

const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "#how", label: "Protocol", icon: "atom" },
  { href: "#policy", label: "Agents", icon: "chip" },
  { href: "/verify", label: "Verifier", icon: "eye" },
  { href: "/extension", label: "Extension", icon: "puzzle" },
  { href: "/docs", label: "Docs", icon: "file" },
  { href: "#stack", label: "Stack", icon: "grid" },
];

const STACK = ["SLH-DSA-SHA2-128s", "ENS", "Uniswap v4", "ERC-1271", "ERC-8004", "CREATE2", "Sepolia", "MITRE ATLAS"];

const POLICY_ROWS = [
  { ok: true, what: "Swap $8.40 USDC → WETH", why: "Within cap · minOut from oracle · recipient = account" },
  { ok: false, what: "Swap $40 USDC → WETH → 0x7e1…", why: "RECIPIENT_NOT_ACCOUNT · consistent with AML.T0051" },
  { ok: true, what: "Swap $5.10 USDC → WETH", why: "24h vol 3.8% · DCA size 0.6×" },
  { ok: false, what: "Swap $25 USDC → PEPE", why: "TOKEN_NOT_ALLOWED · consistent with AML.T0051" },
  { ok: false, what: "Swap $80 USDC → WETH", why: "DAILY_CAP · consistent with AML.T0054" },
  { ok: false, what: "Swap $6.00 USDC → WETH", why: "STATUS_PAUSED · owner paused the agent in ENS" },
];

export default function Landing() {
  return (
    <div className="relative">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[1100px]"
        style={{
          background:
            "radial-gradient(50% 40% at 88% 12%, rgba(36,80,255,.32), transparent 70%), radial-gradient(40% 40% at 6% 70%, rgba(255,61,189,.14), transparent 70%), radial-gradient(30% 30% at 70% 95%, rgba(255,122,47,.12), transparent 70%)",
        }}
      />

      {/* ---------- hero ---------- */}
      <section className="relative px-3 pt-3 md:px-8 md:pt-8">
        <div className="frame mx-auto max-w-[1380px]">
          <div className="frame-screen min-h-[min(90dvh,860px)]">
            <LightField className="absolute inset-0 h-full w-full" />
            <div
              className="pointer-events-none absolute inset-0"
              style={{ background: "linear-gradient(90deg, rgba(0,0,0,.72) 0%, rgba(0,0,0,.25) 45%, transparent 70%), linear-gradient(0deg, rgba(0,0,0,.6), transparent 30%)" }}
            />

            <div className="relative flex min-h-[min(90dvh,860px)] flex-col p-5 md:p-8">
              <header className="flex items-center justify-between gap-3 md:gap-6">
                <Link href="/" aria-label="Axion home">
                  <AxionLogo />
                </Link>
                <nav
                  className="segnav hidden lg:flex lg:[&>a]:min-w-24 lg:[&>a]:gap-3 xl:[&>a]:min-w-[108px] xl:[&>a]:gap-[26px]"
                  aria-label="Primary"
                >
                  {NAV.map((n) => (
                    <Link key={n.label} href={n.href}>
                      {n.label}
                      <Icon name={n.icon} size={13} className="nav-icon" />
                    </Link>
                  ))}
                  <Link href="/dashboard" className="is-primary !min-w-[150px]">
                    Launch app
                    <Icon name="arrow-up-right" size={14} className="nav-icon" />
                  </Link>
                </nav>
                <nav className="flex items-center gap-2 lg:hidden" aria-label="Primary">
                  <Link href="/docs" className="btn btn-dark min-h-11">Docs</Link>
                  <Link href="/dashboard" className="btn btn-primary min-h-11 gap-2">
                    Launch app <Icon name="arrow-up-right" size={14} className="hidden min-[375px]:block" />
                  </Link>
                </nav>
              </header>

              <div className="mt-[9vh] max-w-[720px]">
                <p className="eyebrow rise flex items-center gap-2 !text-white/70">
                  <Icon name="arrow-right" size={12} /> Post-quantum agent wallet
                </p>
                <h1 className="display rise mt-6 text-[clamp(46px,6.4vw,96px)] text-white" style={{ animationDelay: "80ms" }}>
                  Your agent trades.
                  <br />
                  You hold the <span className="serif text-[1.08em]">rules.</span>
                </h1>
                <div className="rise mt-9 flex w-full max-w-[248px] flex-col gap-[3px]" style={{ animationDelay: "160ms" }}>
                  <div className="btn-group">
                    <Link href="/create" className="btn btn-primary btn-lg flex-1">
                      Create wallet
                    </Link>
                    <Link href="/create" className="btn btn-dark btn-lg btn-sq" aria-label="Create wallet">
                      <Icon name="arrow-right" size={15} />
                    </Link>
                  </div>
                  <Link href="/verify" className="btn btn-dark btn-lg">
                    Verify an agent <Icon name="eye" size={15} className="text-white/50" />
                  </Link>
                </div>
              </div>

              <div className="pointer-events-none absolute top-[40%] right-8 hidden flex-col items-start gap-3 rounded-2xl bg-black/45 p-4 backdrop-blur-md xl:flex">
                <div className="grid h-[68px] w-[68px] place-items-center rounded-full border border-white/70 text-[19px] text-white">
                  0
                </div>
                <p className="max-w-[230px] text-[12.5px] leading-relaxed text-white/70">
                  elliptic-curve keys that can move funds or change what the agent may do.
                </p>
              </div>

              <div className="mt-auto flex flex-col gap-8 pt-16 md:flex-row md:items-end md:justify-between">
                <div className="max-w-[420px] md:ml-[14%]">
                  <div className="flex gap-4 text-[11.5px] text-white/80">
                    <span className="flex flex-col gap-1.5">
                      <span className="flex items-center gap-1.5">
                        <Icon name="atom" size={13} /> SLH-DSA signed
                      </span>
                      <span className="spectrum-line" />
                    </span>
                    <span className="flex items-center gap-1.5 self-start">
                      <Icon name="shield" size={13} /> No ECDSA authority
                    </span>
                  </div>
                  <p className="mt-4 text-[15px] leading-relaxed text-white/85">
                    Every permission, for owner and agent, is authorized by hash-based signatures verified on-chain.
                    Limits live in ENS. Every swap goes through Uniswap v4.
                  </p>
                </div>
                <LiveCard />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- stack marquee ---------- */}
      <section id="stack" className="mx-auto mt-10 flex max-w-[1380px] items-center gap-8 px-5 md:px-12">
        <p className="eyebrow hidden shrink-0 md:block">Built on</p>
        <Marquee items={STACK} />
      </section>

      {/* ---------- how ---------- */}
      <section id="how" className="mx-auto max-w-[1380px] px-5 pt-36 md:px-12">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <h2 className="display max-w-[760px] text-[clamp(36px,4.6vw,68px)]">
            Three moves. <span className="serif text-white/60">No curve</span> in any of them.
          </h2>
          <p className="max-w-[360px] text-[14.5px] leading-relaxed text-white/55">
            Quantum computers break elliptic curves, not hash functions. Axion keeps every key that holds authority on the
            hash side of that line.
          </p>
        </div>

        <div className="mt-14 grid gap-4 lg:grid-cols-3">
          <HowCard
            n="01"
            title="Sign"
            line="Your key is a hash tree."
            body="24 words become 48 bytes of SLH-DSA seed. The account deploys at a CREATE2 address derived from your PQ public key. No ECDSA owner, admin or upgrade key."
          >
            <Orbit className="w-[300px] max-w-full" coreSize="38%" core={<span className="serif text-[26px] text-white">PQ</span>} />
          </HowCard>
          <HowCard
            n="02"
            title="Delegate"
            line="Limits live in ENS."
            body="Switch on an agent and it gets trader.you.axion.eth with its own key, a mandate and a status. Pausing it is one ENS edit, enforced on the next trade."
          >
            <Orb
              size={104}
              labels={[
                { text: "$50 / day", x: -34, y: -26 },
                { text: "USDC ⇄ WETH", x: 33, y: -18 },
                { text: "1% slippage", x: -30, y: 30 },
                { text: "7-day expiry", x: 32, y: 32 },
              ]}
            />
          </HowCard>
          <HowCard
            n="03"
            title="Prove"
            line="Scores carry a bond."
            body="An Auditor posts the agent's performance with a bond. Anyone can re-run the scorer and challenge. The score sets the agent's Uniswap fee: 0.05% for proven, 0.30% for unscored."
          >
            <Prism size={92} />
          </HowCard>
        </div>
      </section>

      {/* ---------- policy feed ---------- */}
      <section id="policy" className="mx-auto grid max-w-[1380px] items-center gap-14 px-5 pt-40 md:px-12 lg:grid-cols-[1fr_1.15fr]">
        <div>
          <p className="eyebrow">Policy engine</p>
          <h2 className="display mt-5 text-[clamp(36px,4.4vw,64px)]">
            A rogue agent gets <span className="serif">nowhere,</span> on the record.
          </h2>
          <p className="mt-6 max-w-[460px] text-[15px] leading-relaxed text-white/60">
            The agent emits structured intents, never raw calldata. The account checks each one against the mandate in ENS:
            cap, tokens, pool, recipient, oracle minOut, deadline, nonce. A failed check emits a{" "}
            <span className="mono text-white/85">Rejected</span> event instead of reverting, so every blocked attempt stays
            on-chain with its reason.
          </p>
          <Link href="/create" className="btn btn-pill mt-8 h-10">
            Spawn an agent
          </Link>
        </div>
        <div className="panel overflow-hidden">
          <div className="panel-head">
            <span className="mono text-[12px] text-white/70">trader.alice.axion.eth</span>
            <span className="chip chip-ok">
              <span className="dot dot-pulse" /> active
            </span>
          </div>
          <ul>
            {POLICY_ROWS.map((r, i) => (
              <li key={i} className="flex items-start gap-4 border-b border-white/[0.05] px-5 py-4 last:border-0">
                <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full ${r.ok ? "bg-[rgba(56,217,255,.1)] text-[var(--cyan)]" : "bg-[rgba(255,90,131,.1)] text-[#ff8aa6]"}`}>
                  <Icon name={r.ok ? "check" : "x"} size={13} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] text-white">{r.what}</p>
                  <p className="mono mt-1 truncate text-[11.5px] text-white/45">{r.why}</p>
                </div>
                <span className={`chip chip-sq ${r.ok ? "chip-ok" : "chip-bad"}`}>{r.ok ? "Executed" : "Rejected"}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ---------- numbers ---------- */}
      <section className="mx-auto mt-40 max-w-[1380px] px-5 md:px-12">
        <div className="hairline" />
        <div className="grid grid-cols-2 gap-10 py-14 lg:grid-cols-4">
          {[
            ["7,856 B", "SLH-DSA signature, verified on-chain for every action"],
            ["0", "elliptic-curve keys with authority over funds"],
            ["1 edit", "in ENS to pause, rotate or revoke an agent"],
            ["70 / 30", "slashed bond split: challenger / pool LPs"],
          ].map(([big, small]) => (
            <div key={big}>
              <p className="display tabular text-[clamp(34px,3.6vw,54px)]">{big}</p>
              <p className="mt-3 max-w-[240px] text-[13.5px] leading-relaxed text-white/50">{small}</p>
            </div>
          ))}
        </div>
        <div className="hairline" />
      </section>

      {/* ---------- final ---------- */}
      <section className="relative mx-auto mt-24 max-w-[1380px] overflow-hidden px-5 md:px-12">
        <div className="relative mx-auto grid max-w-[880px] place-items-center">
          <Orbit
            className="w-full max-w-[880px]"
            coreSize="30%"
            core={<span className="serif px-4 text-[clamp(22px,3vw,40px)] text-white">Your keys</span>}
            nodes={[
              { radius: 0.6, duration: 60, delay: -8, content: <span className="orbit-glyph">USDC</span> },
              { radius: 0.6, duration: 60, delay: -38, content: <span className="orbit-glyph">WETH</span> },
              { radius: 0.84, duration: 90, delay: -20, content: <span className="orbit-glyph">ENS</span> },
              { radius: 0.84, duration: 90, delay: -65, content: <span className="orbit-glyph">v4</span> },
              { radius: 0.6, duration: 60, delay: -23, content: <span className="orbit-glyph">AI</span> },
            ]}
          />
        </div>
        <div className="relative -mt-24 flex flex-col items-center pb-24 text-center">
          <h2 className="display text-[clamp(38px,5vw,76px)]">
            Let the machine <span className="serif">trade.</span>
          </h2>
          <div className="mt-8 flex gap-3">
            <Link href="/create" className="btn btn-glow h-11">
              Get started
            </Link>
            <Link href="/verify" className="btn btn-pill h-11">
              Open verifier
            </Link>
          </div>
        </div>
      </section>

      <footer className="mx-auto flex max-w-[1380px] flex-col gap-4 border-t border-white/[0.06] px-5 py-8 text-[12px] text-white/40 md:flex-row md:items-center md:justify-between md:px-12">
        <AxionLogo size={18} />
        <span>Built for ETHGlobal Agentic Markets · Sepolia testnet only</span>
        <Link href="/docs" className="underline underline-offset-4 hover:text-white">Documentation</Link>
      </footer>
    </div>
  );
}

function HowCard({
  n,
  title,
  line,
  body,
  children,
}: {
  n: string;
  title: string;
  line: string;
  body: string;
  children: React.ReactNode;
}) {
  return (
    <article className="panel group flex flex-col overflow-hidden transition-colors hover:border-white/15">
      <div className="relative grid h-[340px] place-items-center overflow-hidden border-b border-white/[0.05] bg-black/40">
        {children}
        <span className="mono absolute top-4 left-5 text-[11px] text-white/35">{n}</span>
      </div>
      <div className="p-6">
        <p className="eyebrow">{title}</p>
        <h3 className="mt-3 text-[24px] tracking-[-0.03em]">{line}</h3>
        <p className="mt-3 text-[14px] leading-relaxed text-white/55">{body}</p>
      </div>
    </article>
  );
}
