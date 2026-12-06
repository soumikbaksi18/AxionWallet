"use client";

import Link from "next/link";
import { useState } from "react";
import { callToJson, challengeCalls, parseScorePayload, scoreAgent, scoreClient, TIER_FEES, TIER_NAMES, type Score } from "@axion/shared";
import type { Address } from "viem";
import { Icon } from "@/components/ui/icon";
import { API, api } from "@/lib/api";
import { short } from "@/lib/pq";
import { useSession } from "@/lib/session";
import { signer } from "@/lib/signer";
import type { AccountInfo } from "@/lib/types";

/** `scoring` in GET /verify/:name: ScoreBond's view of the agent, read on-chain. */
export type OpenScore = {
  scoreId: string;
  poster: string;
  challenger: string | null;
  b0: string;
  b1: string;
  tier: number;
  state: "none" | "posted" | "challenged" | "cleared" | "final" | "slashed" | "expired";
  postedAt: number;
  windowEndsAt: number;
  windowOpen: boolean;
  votesWrong: number;
  votesRight: number;
  payload: string | null;
};

export type Scoring = {
  scoreBond: Address;
  hook: Address | null;
  bondUsd: number;
  bond: string;
  windowSeconds: number;
  threshold: number;
  feePercent: number | null;
  tier: number;
  tierName: string;
  scored: boolean;
  pending: boolean;
  final: { scoreId: string; finalizedAt: number; b1: string; expired: boolean } | null;
  open: OpenScore | null;
};

type ChainForScoring = {
  chainId: number;
  deployment: { ens: Address; oracle: Address; usdc: Address; weth: Address; startBlock: number; publicRpcUrl: string | null } | null;
};

type Recheck =
  | { state: "idle" }
  | { state: "running" }
  | { state: "done"; mine: Score; posted: string; postedTier: number; matches: boolean }
  | { state: "failed"; message: string };

const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const percent = (fee: number) => `${(fee / 10_000).toFixed(2)}%`;

function Row({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-white/[0.05] pt-3 text-[12.5px]">
      <span className="shrink-0 text-white/45">{k}</span>
      <span className={`mono min-w-0 truncate ${accent ? "text-[#ff8aa6]" : "text-white/85"}`} title={v}>
        {v}
      </span>
    </div>
  );
}

/**
 * The agent's audited score. Anyone can press "Re-run the scorer": the open scorer runs in
 * this browser over public chain data from a public RPC, not from Axion's server, and the
 * result is compared with what was posted. A posted score that differs can be challenged
 * from an unlocked Axion wallet while its window is open.
 */
export function ScorePanel({
  name,
  score,
  scoring,
  explorer,
  onChanged,
}: {
  name: string;
  score: string | null;
  scoring: Scoring | null | undefined;
  explorer?: string;
  onChanged: () => void;
}) {
  const session = useSession();
  const [recheck, setRecheck] = useState<Recheck>({ state: "idle" });
  const [challenge, setChallenge] = useState<{ state: "idle" | "signing" | "sent" | "failed"; message?: string; tx?: string }>({ state: "idle" });

  if (!scoring) {
    return (
      <div className="panel rise p-5" style={{ animationDelay: "180ms" }}>
        <p className="eyebrow">Audited score</p>
        <p className="mt-3 text-[13.5px] leading-relaxed text-white/55">ScoreBond is not deployed on this network, so no score can be posted yet.</p>
      </div>
    );
  }

  const final = scoring.scored ? parseScorePayload(score) : undefined;
  const open = scoring.open;
  // What "Re-run the scorer" checks: the score in its window if there is one, else the final one.
  const target = open?.payload ? { payload: open.payload, tier: open.tier, b1: open.b1 } : final ? { payload: score!, tier: final.tier, b1: String(final.b1) } : null;

  const run = async () => {
    if (!target) return;
    setRecheck({ state: "running" });
    try {
      const chain = (await (await fetch(`${API}/chain`)).json()) as ChainForScoring;
      const d = chain.deployment;
      if (!d?.publicRpcUrl) throw new Error("This network has no public RPC configured, so the scorer cannot run here.");
      const client = scoreClient(d.publicRpcUrl);
      const mine = await scoreAgent(
        { client, ens: d.ens, oracle: d.oracle, startBlock: BigInt(d.startBlock), baseToken: d.usdc, token: d.weth },
        name,
        BigInt(target.b1),
      );
      setRecheck({ state: "done", mine, posted: target.payload, postedTier: target.tier, matches: mine.payload === target.payload && mine.tier === target.tier });
    } catch (e) {
      setRecheck({ state: "failed", message: (e as Error).message });
    }
  };

  const sendChallenge = async () => {
    if (!open || !session.account) return;
    setChallenge({ state: "signing" });
    try {
      const chain = (await (await fetch(`${API}/chain`)).json()) as ChainForScoring;
      const info = await api<AccountInfo>("/account");
      if (!info.deployed) throw new Error("Deploy your account first.");
      if ((info.balances?.usdc.amount ?? 0) < scoring.bondUsd) throw new Error(`A challenge needs a ${scoring.bondUsd} USDC bond in your account.`);
      const calls = challengeCalls({ scoreBond: scoring.scoreBond, bondToken: chain.deployment!.usdc, bond: BigInt(scoring.bond), scoreId: BigInt(open.scoreId) });
      const op = { calls, nonce: BigInt(info.ownerNonce ?? "0"), deadline: BigInt(Math.floor(Date.now() / 1000) + 600) };
      const signature = await signer.ownerCalls(op, { chainId: chain.chainId, account: session.account });
      const sent = await api<{ tx: string }>("/account/owner-calls", {
        body: { calls: calls.map(callToJson), nonce: op.nonce.toString(), deadline: op.deadline.toString(), signature },
      });
      setChallenge({ state: "sent", tx: sent.tx });
      onChanged();
    } catch (e) {
      setChallenge({ state: "failed", message: (e as Error).message });
    }
  };

  const canChallenge = recheck.state === "done" && !recheck.matches && open?.state === "posted" && open.windowOpen;

  return (
    <div className="panel rise overflow-hidden" style={{ animationDelay: "180ms" }}>
      <div className="panel-head">
        <p className="flex items-center gap-2.5 text-[14px]">
          <Icon name="scale" size={15} className="text-white/50" /> Audited score
        </p>
        <span className="mono text-[11.5px] text-white/45">ScoreBond {short(scoring.scoreBond, 6, 4)} · bonded, challengeable</span>
      </div>

      <div className="grid gap-x-10 gap-y-5 p-5 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`chip !h-8 !px-3.5 !text-[13px] ${final ? (final.tier === 2 ? "chip-ok" : final.tier === 1 ? "chip-warn" : "chip-bad") : ""}`}>
              {final ? `${TIER_NAMES[final.tier] ?? "low"} tier` : scoring.final?.expired ? "score expired" : "no final score"}
            </span>
            {scoring.feePercent !== null ? <span className="chip">pays {scoring.feePercent.toFixed(2)}% per swap</span> : null}
          </div>
          {final ? (
            <>
              <Row k="Profit and loss" v={`${final.pnl} USDC (${final.realized} realized)`} accent={final.pnl.startsWith("-")} />
              <Row k="Max drawdown" v={`${(final.drawdownBps / 100).toFixed(2)}%`} />
              <Row k="Trades" v={`${final.trades} · ${final.wins} of ${final.sells} round trips won`} />
              <Row k="Policy rejections" v={String(final.rejections)} />
              <Row k="Gas used" v={Number(final.gas).toLocaleString("en-US")} />
              <Row k="Blocks scored" v={`${final.b0.toLocaleString("en-US")} – ${final.b1.toLocaleString("en-US")}`} />
              <Row k="Final since" v={scoring.final ? when(scoring.final.finalizedAt) : "—"} />
            </>
          ) : (
            <p className="text-[13.5px] leading-relaxed text-white/55">
              No score has survived a challenge window for this agent{scoring.final?.expired ? " recently" : ""}. Its account pays the base fee,{" "}
              {percent(TIER_FEES[0])}, in the hooked pool; a fair score lowers it to {percent(TIER_FEES[1])} and a high one to {percent(TIER_FEES[2])}.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-4">
          {open ? (
            <>
              <p className="text-[13.5px] text-white/75">
                Score #{open.scoreId} is {open.state === "posted" ? "in its challenge window" : open.state}: {TIER_NAMES[open.tier] ?? "low"} tier claimed.
              </p>
              <Row k="Posted by" v={short(open.poster, 8, 6)} />
              <Row k={open.windowOpen ? "Window closes" : "Window closed"} v={when(open.windowEndsAt)} />
              <Row k="Bond at stake" v={`${scoring.bondUsd} USDC`} />
              {open.challenger ? <Row k="Challenged by" v={short(open.challenger, 8, 6)} accent /> : null}
              {open.state === "challenged" ? <Row k="Committee" v={`${open.votesWrong} wrong · ${open.votesRight} right · ${scoring.threshold} needed`} /> : null}
            </>
          ) : (
            <p className="text-[13.5px] leading-relaxed text-white/55">
              No score is waiting. An Auditor posts one with a {scoring.bondUsd} USDC bond; for {Math.round(scoring.windowSeconds / 60)} minutes anyone can
              re-run the scorer and challenge it.
            </p>
          )}

          {target ? (
            <button type="button" className="btn btn-primary self-start" onClick={() => void run()} disabled={recheck.state === "running"}>
              {recheck.state === "running" ? "Reading the chain…" : "Re-run the scorer"} <Icon name="arrow-right" size={14} />
            </button>
          ) : null}

          {recheck.state === "failed" ? <p className="text-[13px] text-[#ff8aa6]">{recheck.message}</p> : null}
          {recheck.state === "done" ? (
            <div className={`rounded-[6px] border p-4 text-[13px] ${recheck.matches ? "border-white/10" : "border-[rgba(255,90,131,.35)]"}`} role="status">
              <p className="text-white/85">
                {recheck.matches
                  ? "Your browser computed the same score from the chain. It is correct."
                  : "Your browser computed a different score. The posted one is wrong."}
              </p>
              {!recheck.matches ? (
                <div className="mono mt-3 grid gap-2 text-[11.5px] break-all text-white/55">
                  <p>
                    <span className="text-white/35">posted </span>
                    {recheck.posted}
                  </p>
                  <p>
                    <span className="text-white/35">scorer </span>
                    {recheck.mine.payload}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {canChallenge ? (
            session.status === "ready" ? (
              <button type="button" className="btn self-start" onClick={() => void sendChallenge()} disabled={challenge.state === "signing" || challenge.state === "sent"}>
                {challenge.state === "signing" ? "Signing with SLH-DSA…" : `Challenge with a ${scoring.bondUsd} USDC bond`}
              </button>
            ) : (
              <p className="text-[13px] text-white/55">
                To challenge, <Link className="underline underline-offset-4" href="/dashboard">unlock your Axion wallet</Link> and come back: the challenge is signed with your
                key and needs a {scoring.bondUsd} USDC bond.
              </p>
            )
          ) : null}
          {challenge.state === "failed" ? <p className="text-[13px] text-[#ff8aa6]">{challenge.message}</p> : null}
          {challenge.state === "sent" && challenge.tx ? (
            <p className="text-[13px] text-white/75">
              Challenge sent.{" "}
              {explorer ? (
                <a className="mono underline underline-offset-4" href={`${explorer}/tx/${challenge.tx}`} target="_blank" rel="noreferrer">
                  {short(challenge.tx, 8, 6)}
                </a>
              ) : (
                <span className="mono">{short(challenge.tx, 8, 6)}</span>
              )}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
