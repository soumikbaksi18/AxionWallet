"use client";

import { useEffect, type ReactNode } from "react";
import { useAxion } from "@/lib/store";

export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => {
    void useAxion.persist.rehydrate();
  }, []);
  return children;
}
