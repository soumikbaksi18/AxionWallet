"use client";

import { useSyncExternalStore } from "react";

/**
 * Where the app is running: a normal tab, or framed inside the browser extension's popup.
 *
 * The extension frames /popup, which marks its own frame with a sessionStorage flag.
 * sessionStorage belongs to that one frame, and the flag only counts while the page is framed,
 * so a tab opened from the popup ("expand") always gets the full app.
 */

const KEY = "axion.surface";
const listeners = new Set<() => void>();

function read(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top && sessionStorage.getItem(KEY) === "extension";
  } catch {
    return false;
  }
}

let current = false;
let initialised = false;

export function enterExtensionSurface(): void {
  try {
    sessionStorage.setItem(KEY, "extension");
  } catch {
    // storage blocked: the popup falls back to the full layout
  }
  current = read();
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function snapshot(): boolean {
  if (!initialised) {
    current = read();
    initialised = true;
  }
  return current;
}

/** True when the app is the extension popup. False during prerender. */
export function useExtensionSurface(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/** App routes that run inside the popup frame. Any other internal link opens in a tab. */
export const POPUP_ROUTES = ["/popup", "/dashboard", "/agent", "/activity", "/swap", "/settings", "/receive", "/create"] as const;

export function staysInPopup(href: string): boolean {
  const path = href.split(/[?#]/)[0];
  return POPUP_ROUTES.some((r) => path === r || path.startsWith(`${r}/`));
}

/** The install page and the extension's content script talk with window messages. */
export const EXTENSION_PING = { source: "axion-app", type: "ping" } as const;
export type ExtensionPong = { source: "axion-extension"; type: "pong"; version: string };

export function isExtensionPong(data: unknown): data is ExtensionPong {
  const d = data as Partial<ExtensionPong> | null;
  return !!d && d.source === "axion-extension" && d.type === "pong" && typeof d.version === "string";
}
