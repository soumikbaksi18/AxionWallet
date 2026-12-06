"use client";

import { signIn, useSession } from "./session";

// NEXT_PUBLIC_API_URL wins when set. Without it, production builds talk to the
// hosted API and local dev talks to the backend on port 4000.
const DEFAULT_API =
  process.env.NODE_ENV === "production"
    ? "https://axionwallet-demo-api.azurewebsites.net"
    : "http://localhost:4000";

export const API = (process.env.NEXT_PUBLIC_API_URL || DEFAULT_API).replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function messageOf(status: number, body: unknown): string {
  const m = (body as { message?: unknown } | null)?.message;
  if (Array.isArray(m)) return m.join("; ");
  if (typeof m === "string") return m;
  return `Request failed (${status})`;
}

/**
 * JSON request with the session's token. An expired token is renewed once by signing a new
 * challenge (the key is still in the worker), then the request is retried.
 */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}, retry = true): Promise<T> {
  const { token } = useSession.getState();
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, `Can't reach the Axion server at ${API}`);
  }
  if (res.status === 401 && retry && useSession.getState().publicKey) {
    await signIn();
    return api<T>(path, init, false);
  }
  if (!res.ok) throw new ApiError(res.status, messageOf(res.status, await res.json().catch(() => null)));
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export type StreamEvent = { type: string; data: unknown };

/**
 * Server-Sent Events over fetch, so the bearer token goes in a header (EventSource cannot
 * send one). Calls `onEvent` until `signal` aborts; reconnects after a dropped connection.
 */
export async function stream(path: string, onEvent: (e: StreamEvent) => void, signal: AbortSignal): Promise<void> {
  while (!signal.aborted) {
    try {
      const res = await fetch(`${API}${path}`, {
        headers: { authorization: `Bearer ${useSession.getState().token ?? ""}`, accept: "text/event-stream" },
        signal,
      });
      if (res.status === 401) await signIn();
      else if (res.ok && res.body) {
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          let end: number;
          while ((end = buf.indexOf("\n\n")) >= 0) {
            const chunk = buf.slice(0, end);
            buf = buf.slice(end + 2);
            let type = "message";
            const data: string[] = [];
            for (const line of chunk.split("\n")) {
              if (line.startsWith("event:")) type = line.slice(6).trim();
              else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
            }
            if (data.length) {
              try {
                onEvent({ type, data: JSON.parse(data.join("\n")) });
              } catch {
                /* not JSON: ignore */
              }
            }
          }
        }
      }
    } catch {
      if (signal.aborted) return;
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}
