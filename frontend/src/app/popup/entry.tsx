"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { enterExtensionSurface } from "@/lib/surface";

export function PopupEntry() {
  const router = useRouter();
  useEffect(() => {
    enterExtensionSurface();
    // The app shell takes it from here: /create without a wallet, unlock, then the wallet.
    router.replace("/dashboard");
  }, [router]);

  return (
    <div className="grid min-h-dvh place-items-center">
      <p className="shimmer text-[14px]">Opening Axion…</p>
    </div>
  );
}
