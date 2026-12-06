import type { Metadata } from "next";
import Link from "next/link";
import { AxionLogo } from "@/components/brand/axion-mark";
import { Icon } from "@/components/ui/icon";
import { chapters, DEMO_AGENTS, REPOSITORY, sepolia, verifyLink } from "./chapters";
import styles from "./docs.module.css";

export const metadata: Metadata = {
  title: "Axion Docs | Wallet, agents, and protocol",
  description:
    "Learn how Axion wallets sign, how ENS mandates constrain trading agents, and how to verify or reproduce a Sepolia trade.",
};

export default function DocsPage() {
  return (
    <div className="mx-auto max-w-[1380px] px-4 md:px-8">
      <a href="#docs-content" className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:rounded focus:bg-ink focus:p-3">
        Skip to documentation
      </a>
      <header className="flex min-h-20 items-center justify-between gap-3">
        <Link href="/" aria-label="Axion home" className="inline-flex min-h-11 items-center">
          <AxionLogo />
        </Link>
        <nav aria-label="Primary" className="flex items-center gap-2">
          <Link href="/verify" className="btn btn-dark min-h-11">
            Verifier
          </Link>
          <Link href="/dashboard" className="btn btn-primary min-h-11">
            Launch app <Icon name="arrow-up-right" size={14} />
          </Link>
        </nav>
      </header>

      <main id="docs-content" tabIndex={-1}>
        <div className="frame">
          <div className={`frame-screen ${styles.hero}`}>
            <div className="relative grid gap-8 px-5 py-8 md:px-9 md:py-10 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] lg:items-end lg:gap-12 lg:px-12 lg:py-12">
              <div>
                <h1 className="display text-[clamp(2.75rem,6vw,5.75rem)]">
                  Axion <span className="serif">documentation.</span>
                </h1>
                <p className="mt-5 max-w-xl text-base leading-relaxed text-white/75">
                  Set up a wallet, give an agent a limited trading mandate, and verify what the account executed on Ethereum Sepolia.
                </p>
                <div className="mt-6 flex flex-wrap gap-2">
                  <a href="#getting-started" className="btn btn-primary min-h-11">
                    Get started <Icon name="arrow-right" size={14} />
                  </a>
                  <a href={`${REPOSITORY}#readme`} className="btn btn-dark min-h-11">
                    Read the source <Icon name="arrow-up-right" size={14} />
                  </a>
                </div>
              </div>
              <aside className={`panel min-w-0 p-4 sm:p-5 ${styles.demo}`} aria-labelledby="demo-title">
                <div className="flex items-center gap-2 text-white/75">
                  <Icon name="globe" size={16} />
                  <h2 id="demo-title" className="text-sm font-medium">Sepolia demo</h2>
                </div>
                {DEMO_AGENTS.map(({ name, note }) => (
                  <Link key={name} href={verifyLink(name)} className={`${styles.demoLink} mt-2 flex min-h-11 items-center justify-between gap-2 rounded-sm`}>
                    <span className="min-w-0">
                      <span className="mono block break-all text-xs sm:text-sm">{name}</span>
                      <span className="block text-xs text-white/65">{note}</span>
                    </span>
                    <Icon name="arrow-up-right" size={15} className="shrink-0" />
                  </Link>
                ))}
                <p className="mt-2 text-sm leading-relaxed text-white/65">
                  Both read Sepolia live, chain ID {sepolia.chainId}. No sign-in needed.
                </p>
              </aside>
            </div>
          </div>
        </div>

        <div className="grid items-start gap-8 py-8 md:py-12 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-12 xl:grid-cols-[16rem_minmax(0,1fr)]">
          <nav aria-label="On this page" className={`panel p-3 lg:sticky lg:top-6 ${styles.outline}`}>
            <p className="px-2 pb-2 pt-1 text-sm font-medium text-white">On this page</p>
            <ul className="grid grid-cols-1 gap-x-3 min-[360px]:grid-cols-2 lg:grid-cols-1">
              {chapters.map(({ id, title }) => (
                <li key={id}>
                  <a href={`#${id}`} className="flex min-h-11 items-center justify-between gap-1 rounded-sm px-2 py-2">
                    {title}
                    <Icon name="arrow-right" size={12} className="shrink-0" />
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <article className={`min-w-0 ${styles.article}`} aria-label="Axion technical guide">
            {chapters.map(({ id, title, content }) => (
              <section key={id} id={id} aria-labelledby={`${id}-heading`} tabIndex={-1} className={styles.chapter}>
                <h2 id={`${id}-heading`}>{title}</h2>
                {content}
              </section>
            ))}
          </article>
        </div>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 py-5 text-sm text-white/65">
        <Link href="/" aria-label="Axion home" className="inline-flex min-h-11 items-center">
          <AxionLogo size={18} />
        </Link>
        <a href="#docs-content" className={`inline-flex min-h-11 items-center gap-2 ${styles.demoLink}`}>
          Back to top <Icon name="arrow-up-right" size={14} />
        </a>
      </footer>
    </div>
  );
}
