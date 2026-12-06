"use client";

import Link from "next/link";
import { useState } from "react";
import { FeedDetail, FeedRow } from "@/components/app/feed";
import { Stat } from "@/components/ui/bits";
import { Icon } from "@/components/ui/icon";
import { ATLAS } from "@/lib/policy";
import { useAxion, type FeedItem } from "@/lib/store";

type Filter = "all" | "executed" | "rejected";

export default function ActivityPage() {
  const feed = useAxion((s) => s.feed);
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<FeedItem | null>(null);

  const rows = filter === "all" ? feed : feed.filter((f) => f.verdict === filter);
  const executed = feed.filter((f) => f.verdict === "executed");
  const rejected = feed.filter((f) => f.verdict === "rejected");
  const atlasHits = rejected.filter((f) => f.code && ATLAS[f.code]).length;
  const volume = executed.reduce((n, f) => n + f.intent.amountUsd, 0);

  return (
    <div className="mx-auto max-w-[1100px]">
      <div className="rise flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="eyebrow">Activity</p>
          <h1 className="display mt-4 text-[clamp(38px,4.6vw,64px)]">
            Every attempt, <span className="serif">on the record.</span>
          </h1>
        </div>
        <div className="seg">
          {(["all", "executed", "rejected"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className="capitalize">
              {f}
            </button>
          ))}
        </div>
      </div>

      <div className="rise mt-10 grid grid-cols-2 gap-8 md:grid-cols-4" style={{ animationDelay: "80ms" }}>
        <Stat label="Executed" value={executed.length} sub="via Uniswap v4" />
        <Stat label="Rejected" value={rejected.length} sub="Rejected events, no revert" />
        <Stat label="ATLAS-flagged" value={atlasHits} sub="consistent with a known technique" />
        <Stat label="Volume" value={`$${volume.toFixed(2)}`} sub="executed, all time" />
      </div>

      <div className="panel rise mt-10 overflow-hidden" style={{ animationDelay: "140ms" }}>
        {rows.length ? (
          rows.map((f) => <FeedRow key={f.id} item={f} onSelect={setSelected} selected={selected?.id === f.id} />)
        ) : (
          <div className="grid place-items-center px-6 py-20 text-center">
            <p className="serif text-[28px] text-white/70">Nothing here yet.</p>
            <p className="mt-2 text-[13px] text-white/45">Spawn an agent or make a swap to fill the record.</p>
            <Link href="/agent" className="btn btn-primary mt-6">
              Spawn agent <Icon name="arrow-right" size={14} />
            </Link>
          </div>
        )}
      </div>

      {selected ? <FeedDetail item={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}
