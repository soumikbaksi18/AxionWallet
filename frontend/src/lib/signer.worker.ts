/// <reference lib="webworker" />
import {
  type AuthChallenge,
  type Consent,
  type Intent,
  type IntentDomain,
  keypairFromSeed,
  type OwnerCalls,
  seedFromMnemonic,
  signAuth,
  signConsent,
  signIntent,
  signOwnerCalls,
} from "@axion/shared";

/**
 * The owner's SLH-DSA secret key lives only here, in memory, for as long as the wallet is
 * unlocked. The page sends messages to sign and gets signatures back; it never sees the key.
 * Signing takes about a second, so it also keeps the page responsive.
 */

export type SignerRequest =
  | { id: number; type: "load"; phrase: string }
  | { id: number; type: "auth"; challenge: AuthChallenge }
  | { id: number; type: "ownerCalls"; op: OwnerCalls; domain: IntentDomain }
  | { id: number; type: "intent"; intent: Intent; domain: IntentDomain }
  | { id: number; type: "consent"; consent: Consent; chainId: number };

export type SignerResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

let secretKey: Uint8Array | null = null;

function key(): Uint8Array {
  if (!secretKey) throw new Error("The wallet is locked");
  return secretKey;
}

self.onmessage = async (e: MessageEvent<SignerRequest>) => {
  const r = e.data;
  let reply: SignerResponse;
  try {
    let value: unknown;
    switch (r.type) {
      case "load": {
        const pair = keypairFromSeed(await seedFromMnemonic(r.phrase));
        secretKey = pair.secretKey;
        value = { publicKey: pair.publicKey };
        break;
      }
      case "auth":
        value = signAuth(r.challenge, key());
        break;
      case "ownerCalls":
        value = signOwnerCalls(r.op, r.domain, key());
        break;
      case "consent":
        value = signConsent(r.consent, r.chainId, key());
        break;
      case "intent":
        value = signIntent(r.intent, r.domain, key()).signature;
        break;
    }
    reply = { id: r.id, ok: true, value };
  } catch (err) {
    reply = { id: r.id, ok: false, error: (err as Error).message };
  }
  self.postMessage(reply);
};
