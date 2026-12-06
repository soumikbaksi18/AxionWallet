import type { CSSProperties, ReactNode } from "react";

/** Glowing spectrum ring (ref: "Your Universe"). */
export function GlowRing({
  size,
  dim = false,
  children,
  className = "",
}: {
  size: number | string;
  dim?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`glow-ring ${dim ? "is-dim" : ""} ${className}`} style={{ width: size, height: size }}>
      <div className="glow-ring-haze" />
      <div className="glow-ring-blur">
        <span />
      </div>
      <div className="glow-ring-line" />
      <div className="glow-ring-core">{children}</div>
    </div>
  );
}

export type OrbitNode = { radius: number; duration: number; delay?: number; content: ReactNode };

/**
 * Concentric hairline rings with a GlowRing at the centre and nodes riding the orbits.
 * `radius` is a fraction of the container's half-width.
 */
export function Orbit({
  core,
  coreSize = "34%",
  nodes = [],
  dim = false,
  className = "",
  style,
}: {
  core?: ReactNode;
  coreSize?: string;
  nodes?: OrbitNode[];
  dim?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const fine = Array.from({ length: 38 }, (_, i) => 175 + i * 13);
  const bright = [300, 420, 560, 700];
  return (
    <div className={`relative aspect-square ${className}`} style={style}>
      <svg viewBox="0 0 1000 1000" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
        <defs>
          <radialGradient id="orbit-fade">
            <stop offset="0.25" stopColor="#fff" stopOpacity="0.22" />
            <stop offset="0.7" stopColor="#b9a6ff" stopOpacity="0.12" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g fill="none" stroke="url(#orbit-fade)" strokeWidth="1">
          {fine.map((r) => (
            <circle key={r} cx="500" cy="500" r={r} />
          ))}
        </g>
        <g fill="none" stroke="#fff">
          {bright.map((r, i) => (
            <circle key={r} cx="500" cy="500" r={r} strokeOpacity={0.55 - i * 0.12} strokeWidth="1.2" />
          ))}
        </g>
      </svg>
      {nodes.map((n, i) => (
        <div
          key={i}
          className="orbit-arm"
          style={{
            width: `${n.radius * 100}%`,
            height: `${n.radius * 100}%`,
            animationDuration: `${n.duration}s`,
            animationDelay: `${n.delay ?? 0}s`,
          }}
        >
          <div className="orbit-node" style={{ animationDelay: `${n.delay ?? 0}s` }}>
            {n.content}
          </div>
        </div>
      ))}
      <div className="absolute inset-0 grid place-items-center">
        <GlowRing size={coreSize} dim={dim}>
          {core}
        </GlowRing>
      </div>
    </div>
  );
}
