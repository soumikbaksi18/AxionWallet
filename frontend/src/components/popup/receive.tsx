"use client";

import { useState } from "react";
import { networkName } from "@/components/shell/app-shell";
import { Icon } from "@/components/ui/icon";
import { useApi } from "@/lib/hooks";
import { useAxion } from "@/lib/store";
import type { AccountInfo, ChainConfig } from "@/lib/types";
import { Notice } from "./ui";

/** Where to send tokens: the ENS name and the account address, one tap to copy each. */
export function Receive() {
  const wallet = useAxion((s) => s.wallet)!;
  const info = useApi<AccountInfo>("/account");
  const chain = useApi<ChainConfig>("/chain", { pub: true });
  const [copied, setCopied] = useState<"ens" | "address" | null>(null);
  const ens = info.data?.ensName ?? wallet.ens;
  const groups = wallet.address.slice(2).match(/.{1,4}/g) ?? [];

  function copy(kind: "ens" | "address", value: string) {
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(kind);
      setTimeout(() => setCopied(null), 1400);
    });
  }

  return (
    <div className="pop-stack mx-auto w-full max-w-[420px]">
      <section className="pop-card pop-balance flex flex-col items-center px-5 pt-7 pb-5 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-full bg-[var(--blue)] shadow-[0_0_40px_-4px_rgba(36,80,255,1)]">
          <Icon name="download" size={22} />
        </span>
        <p className="pop-label mt-5">Your ENS name</p>
        <p className="mt-2 max-w-full truncate text-[21px] tracking-[-0.02em]">{ens}</p>
        <button type="button" className="pop-btn mt-4" onClick={() => copy("ens", ens)}>
          <Icon name={copied === "ens" ? "check" : "copy"} size={14} /> {copied === "ens" ? "Copied" : "Copy name"}
        </button>
      </section>

      <section className="pop-card">
        <p className="pop-label">Account address · 0x</p>
        <p className="mono mt-3 grid grid-cols-5 gap-x-2 gap-y-1.5 text-[13px] text-white/85">
          {groups.map((g, i) => (
            <span key={i}>{g}</span>
          ))}
        </p>
        <button type="button" className="pop-btn pop-btn-ghost mt-4" onClick={() => copy("address", wallet.address)}>
          <Icon name={copied === "address" ? "check" : "copy"} size={14} /> {copied === "address" ? "Copied" : "Copy address"}
        </button>
      </section>

      <Notice tone="info">
        {chain.data?.live
          ? `Send only USDC or WETH on ${networkName(chain.data.chainId)}. ${info.data?.deployed ? "" : "Deploy the account first: it receives at this address either way."}`
          : "No chain is connected on the server, so this account can't receive tokens yet."}
      </Notice>
    </div>
  );
}
