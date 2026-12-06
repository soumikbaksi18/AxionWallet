import type { ReactNode } from "react";

export type OrbLabel = { text: ReactNode; x: number; y: number };

/** Glowing sphere with floating labels around it (ref: blue orb). x/y are % offsets from centre. */
export function Orb({
  size = 220,
  state = "active",
  labels = [],
}: {
  size?: number;
  state?: "active" | "paused" | "revoked" | "signing" | "idle";
  labels?: OrbLabel[];
}) {
  return (
    <div className="orb-stage" style={{ width: size * 2.2, height: size * 1.7 }}>
      <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
        {labels.map((l, i) => (
          <line
            key={i}
            x1="50%"
            y1="50%"
            x2={`${50 + l.x}%`}
            y2={`${50 + l.y}%`}
            stroke="url(#orb-line)"
            strokeWidth="1"
            strokeDasharray="2 5"
          />
        ))}
        <defs>
          <linearGradient id="orb-line">
            <stop stopColor="#4069ff" stopOpacity="0.8" />
            <stop offset="1" stopColor="#4069ff" stopOpacity="0" />
          </linearGradient>
        </defs>
      </svg>
      <div className={`orb is-${state}`} style={{ width: size, height: size }} />
      {labels.map((l, i) => (
        <div
          key={i}
          className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/10 bg-black/50 px-3 py-1.5 text-[12.5px] whitespace-nowrap text-white/90 backdrop-blur-md"
          style={{ left: `${50 + l.x}%`, top: `${50 + l.y}%` }}
        >
          {l.text}
        </div>
      ))}
    </div>
  );
}
