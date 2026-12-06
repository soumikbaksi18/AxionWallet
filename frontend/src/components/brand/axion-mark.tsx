import { useId } from "react";

export function AxionMark({ size = 22 }: { size?: number }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <defs>
        <linearGradient id={id} x1="4" y1="28" x2="28" y2="4">
          <stop stopColor="#2450ff" />
          <stop offset="0.45" stopColor="#8b5cff" />
          <stop offset="0.75" stopColor="#ff3dbd" />
          <stop offset="1" stopColor="#ff7a2f" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="10.5" stroke={`url(#${id})`} strokeWidth="2.4" />
      <path d="M5 27L27 5" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="16" cy="16" r="2.2" fill="#fff" />
    </svg>
  );
}

export function AxionLogo({ size = 22 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <AxionMark size={size} />
      <span className="text-[14px] font-medium tracking-[-0.01em] text-white">Axion</span>
    </span>
  );
}
