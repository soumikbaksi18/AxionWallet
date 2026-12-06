"use client";

import { useEffect, type ReactNode } from "react";
import { SurfaceRoot } from "@/components/shell/surface-root";
import { useAxion } from "@/lib/store";

export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => {
    void useAxion.persist.rehydrate();
  }, []);
  return <SurfaceRoot>{children}</SurfaceRoot>;
}
