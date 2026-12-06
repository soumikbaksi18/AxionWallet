"use client";

import type { AuthChallenge, Consent, Intent, IntentDomain, OwnerCalls } from "@axion/shared";
import type { Hex } from "viem";
import type { SignerRequest, SignerResponse } from "./signer.worker";

/** Talks to the signing worker. `forget` ends the worker, and the key with it. */

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
type Body = SignerRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

function ensure(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./signer.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<SignerResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok) p.resolve(e.data.value);
    else p.reject(new Error(e.data.error));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || "Signer failed"));
    pending.clear();
  };
  return worker;
}

function call<T>(body: Body): Promise<T> {
  const id = ++seq;
  const w = ensure();
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ ...body, id });
  });
}

export const signer = {
  /** Derives the key from the phrase inside the worker. Returns the public key only. */
  load: (phrase: string) => call<{ publicKey: Hex }>({ type: "load", phrase }),
  auth: (challenge: AuthChallenge) => call<Hex>({ type: "auth", challenge }),
  ownerCalls: (op: OwnerCalls, domain: IntentDomain) => call<Hex>({ type: "ownerCalls", op, domain }),
  /** The account's ERC-1271 signature that it agrees to be listed under a name (ENSIP-28). */
  consent: (consent: Consent, chainId: number) => call<Hex>({ type: "consent", consent, chainId }),
  intent: (intent: Intent, domain: IntentDomain) => call<Hex>({ type: "intent", intent, domain }),
  forget() {
    worker?.terminate();
    worker = null;
    for (const p of pending.values()) p.reject(new Error("The wallet was locked"));
    pending.clear();
  },
};
