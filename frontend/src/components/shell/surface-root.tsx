"use client";

import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { staysInPopup, useExtensionSurface } from "@/lib/surface";

/** Opens the current page as a full tab: the popup's "expand view". */
export function openInTab(path?: string) {
  const target = path ?? `${window.location.pathname}${window.location.search}`;
  window.open(target, "_blank", "noopener");
}

/**
 * Applies the extension surface app-wide: marks <html> for the compact styles, and sends links
 * to pages that don't belong in a 375×600 popup (landing, verifier, docs) to a new tab.
 */
export function SurfaceRoot({ children }: { children: ReactNode }) {
  const ext = useExtensionSurface();
  const pathname = usePathname();

  useEffect(() => {
    if (!ext) return;
    const root = document.documentElement;
    root.classList.add("surface-ext");

    // Capture phase on document runs before React's listeners, so next/link never sees the click.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const a = (e.target as Element | null)?.closest?.("a");
      const href = a?.getAttribute("href");
      if (!a || !href || !href.startsWith("/") || href.startsWith("//") || a.target) return;
      if (staysInPopup(href)) return;
      e.preventDefault();
      e.stopPropagation();
      openInTab(href);
    };
    document.addEventListener("click", onClick, true);
    return () => {
      root.classList.remove("surface-ext");
      document.removeEventListener("click", onClick, true);
    };
  }, [ext]);

  return (
    <>
      {ext && pathname === "/create" ? (
        <div className="ext-banner">
          <span>The popup closes when you click away. Back up your phrase in a tab if you need to switch windows.</span>
          <button type="button" onClick={() => openInTab()} className="btn btn-dark !h-7 shrink-0 !gap-2 !px-2.5 !text-[11.5px]">
            Open tab <Icon name="arrow-up-right" size={12} />
          </button>
        </div>
      ) : null}
      {children}
    </>
  );
}
