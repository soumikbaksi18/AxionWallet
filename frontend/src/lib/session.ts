"use client";

import { type AuthChallenge, authMessage } from "@axion/shared";
import { type Address, type Hex, isAddressEqual } from "viem";
import { create } from "zustand";
import { API } from "./api";
import { signer } from "./signer";

/**
 * The unlocked wallet, in memory only: the access token and the public key. The secret key is
 * in the signing worker. A reload locks the wallet again.
 */
type Session = {
  status: "locked" | "unlocking" | "ready";
  publicKey: Hex | null;
  account: Address | null;
  token: string | null;
};

const LOCKED: Session = { status: "locked", publicKey: null, account: null, token: null };

export const useSession = create<Session>(() => LOCKED);

/** Derives the key from the phrase (in the worker) and signs in. Returns the account. */
export async function unlock(phrase: string, expected?: Address): Promise<Address> {
  useSession.setState({ ...LOCKED, status: "unlocking" });
  try {
    const { publicKey } = await signer.load(phrase);
    useSession.setState({ publicKey });
    const account = await signIn(expected);
    useSession.setState({ status: "ready" });
    return account;
  } catch (e) {
    lock();
    throw e;
  }
}

let inFlight: Promise<Address> | null = null;

/** The last sign-in: the exact text signed and the SLH-DSA signature, kept so it can be re-checked on-chain. */
export type SignInProof = { publicKey: Hex; message: string; signature: Hex };
let lastProof: SignInProof | null = null;
export const lastSignIn = (): SignInProof | null => lastProof;

/**
 * Signs a fresh challenge with the owner key. Checks the challenge first: it must be for this
 * site, this key and (when known) this account, so a server cannot get a signature it could
 * replay elsewhere.
 */
export function signIn(expected?: Address): Promise<Address> {
  inFlight ??= (async () => {
    const { publicKey } = useSession.getState();
    if (!publicKey) throw new Error("The wallet is locked");
    const res = await fetch(`${API}/auth/challenge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ publicKey }),
    });
    if (!res.ok) throw new Error(`Sign-in failed (${res.status})`);
    const { challenge } = (await res.json()) as { challenge: AuthChallenge };
    if (challenge.publicKey.toLowerCase() !== publicKey.toLowerCase()) throw new Error("The server asked to sign for another key");
    if (challenge.domain !== window.location.host) throw new Error(`The challenge is for ${challenge.domain}, not this site`);
    const known = expected ?? useSession.getState().account;
    if (known && !isAddressEqual(challenge.account, known)) throw new Error("The server asked to sign for another account");
    const signature = await signer.auth(challenge);
    lastProof = { publicKey: challenge.publicKey, message: authMessage(challenge), signature };
    const verified = await fetch(`${API}/auth/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nonce: challenge.nonce, signature }),
    });
    if (!verified.ok) throw new Error(`Sign-in was refused (${verified.status})`);
    const body = (await verified.json()) as { accessToken: string; account: Address };
    useSession.setState({ token: body.accessToken, account: body.account });
    return body.account;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export function lock() {
  signer.forget();
  lastProof = null;
  useSession.setState(LOCKED);
}
