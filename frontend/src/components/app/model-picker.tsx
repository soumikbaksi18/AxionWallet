"use client";

import type { LlmKey, ModelRef, Providers, ServerModel } from "@/lib/types";

/** "1M" for 1,048,576 or 1,000,000 tokens, "256K" for 262,144, "128K" for 128,000. */
function ctx(n: number | null): string | null {
  if (!n) return null;
  if (n >= 950_000) return `${Math.round(n / 1_000_000)}M`;
  return `${Math.round(n % 1000 === 0 ? n / 1000 : n / 1024)}K`;
}

function Row(p: {
  name: string;
  id: string;
  checked: boolean;
  disabled?: boolean;
  onPick: () => void;
  chips: { text: string; tone?: "ok" | "blue" | "warn" }[];
}) {
  return (
    <label
      className={`flex items-center gap-3 rounded-lg border px-3.5 py-3 transition-colors ${
        p.disabled
          ? "cursor-not-allowed border-white/5 opacity-45"
          : p.checked
            ? "cursor-pointer border-[#4069ff] bg-[rgba(36,80,255,0.08)]"
            : "cursor-pointer border-white/8 hover:border-white/15 hover:bg-white/[0.02]"
      }`}
    >
      <input type="radio" name="model" className="peer sr-only" checked={p.checked} disabled={p.disabled} onChange={p.onPick} />
      <span
        aria-hidden
        className={`grid size-4 shrink-0 place-items-center rounded-full border peer-focus-visible:ring-2 peer-focus-visible:ring-[#4069ff]/60 ${
          p.checked ? "border-[#4069ff]" : "border-white/25"
        }`}
      >
        {p.checked ? <span className="size-2 rounded-full bg-[#6f8dff]" /> : null}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-[13.5px]">{p.name}</span>
        <span className="mono truncate text-[11px] text-white/40">{p.id}</span>
      </span>
      <span className="flex max-w-[58%] flex-wrap justify-end gap-1">
        {p.chips.map((c) => (
          <span key={c.text} className={`chip chip-sq ${c.tone ? `chip-${c.tone}` : ""}`}>
            {c.text}
          </span>
        ))}
      </span>
    </label>
  );
}

function serverChips(m: ServerModel, isDefault: boolean) {
  const chips: { text: string; tone?: "ok" | "blue" | "warn" }[] = [];
  if (isDefault) chips.push({ text: "Default", tone: "blue" });
  if (!m.usable) chips.push({ text: "Needs access", tone: "warn" });
  else if (m.beta) chips.push({ text: "Beta", tone: "warn" });
  const c = ctx(m.contextLength);
  if (c) chips.push({ text: c });
  if (m.reasoning) chips.push({ text: "Reasoning", tone: "ok" });
  if (m.vision) chips.push({ text: "Vision" });
  return chips;
}

function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between px-0.5">
        <span className="eyebrow text-white/45">{title}</span>
        {note ? <span className="mono text-[10.5px] text-white/35">{note}</span> : null}
      </div>
      {children}
    </div>
  );
}

/**
 * Every model an agent can use: the server's (rationed per day) and the owner's own keys.
 * Models the server's key has no access to are listed but cannot be picked.
 */
export function ModelPicker(p: {
  value: ModelRef;
  onChange: (m: ModelRef) => void;
  providers: Providers | null | undefined;
  keys: LlmKey[] | null | undefined;
}) {
  const demo = p.providers?.demo;
  const models = demo?.models ?? [];
  const def = demo?.defaultModel ?? null;
  const usable = models.filter((m) => m.usable);
  const locked = models.filter((m) => !m.usable);
  const provider = demo?.model?.split("/")[0];
  const pickedServer = p.value.kind === "demo" ? (p.value.model ?? def) : null;
  const pickServer = (id: string) => p.onChange(id === def ? { kind: "demo" } : { kind: "demo", model: id });

  return (
    <div role="radiogroup" aria-label="Model" className="grid max-h-[380px] gap-4 overflow-y-auto pr-1">
      {demo?.available ? (
        <Group
          title={`Server${provider ? ` · ${provider}` : ""} · ${usable.length} models`}
          note={`${demo.used ?? 0}/${demo.limit ?? "–"} calls today`}
        >
          {usable.map((m) => (
            <Row key={m.id} name={m.name} id={m.id} checked={pickedServer === m.id} onPick={() => pickServer(m.id)} chips={serverChips(m, m.id === def)} />
          ))}
        </Group>
      ) : (
        <Group title="Server">
          <Row name="Rules only" id="no server model configured" checked={p.value.kind === "demo"} onPick={() => p.onChange({ kind: "demo" })} chips={[]} />
        </Group>
      )}

      {(p.keys ?? []).length ? (
        <Group title="Your keys" note="no daily limit">
          {(p.keys ?? []).map((k) => (
            <Row
              key={k.id}
              name={k.label}
              id={`${k.provider}/${k.model}`}
              checked={p.value.kind === "key" && p.value.keyId === k.id}
              onPick={() => p.onChange({ kind: "key", keyId: k.id })}
              chips={[{ text: "Your key", tone: "ok" }]}
            />
          ))}
        </Group>
      ) : null}

      {locked.length ? (
        <Group title={`Needs access · ${locked.length}`} note="beta, not enabled for this key">
          {locked.map((m) => (
            <Row key={m.id} name={m.name} id={m.id} checked={false} disabled onPick={() => {}} chips={serverChips(m, false)} />
          ))}
        </Group>
      ) : null}
    </div>
  );
}
