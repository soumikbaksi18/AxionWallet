"use client";

import { useEffect, useRef } from "react";

/** Neon light streaks sweeping up from the bottom-left and fanning out to the right. */

const STOPS: [number, number, number][] = [
  [36, 80, 255],
  [56, 217, 255],
  [139, 92, 255],
  [255, 61, 189],
  [255, 122, 47],
];

function mix(t: number): [number, number, number] {
  const x = Math.min(0.999, Math.max(0, t)) * (STOPS.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const a = STOPS[i];
  const b = STOPS[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

type Line = {
  t: number;
  rgb: [number, number, number];
  phase: number;
  speed: number;
  width: number;
  comet: number;
  cometSpeed: number;
};

export function LightField({
  className,
  density = 38,
  intensity = 1,
  spread = 1,
}: {
  className?: string;
  density?: number;
  intensity?: number;
  spread?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const lines: Line[] = Array.from({ length: density }, (_, i) => {
      const t = i / (density - 1);
      return {
        t,
        rgb: mix(1 - t + (Math.random() - 0.5) * 0.3),
        phase: Math.random() * Math.PI * 2,
        speed: 0.25 + Math.random() * 0.35,
        width: 0.5 + Math.random() * 1.5,
        comet: Math.random(),
        cometSpeed: 0.05 + Math.random() * 0.09,
      };
    });

    let w = 0;
    let h = 0;
    let raf = 0;
    let visible = true;
    const start = performance.now();

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (ms: number) => {
      const s = (ms - start) / 1000;
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, w, h);

      const haze = ctx.createRadialGradient(w * 0.42, h * 0.5, 0, w * 0.42, h * 0.5, Math.max(w, h) * 0.7);
      haze.addColorStop(0, `rgba(120, 50, 200, ${0.16 * intensity})`);
      haze.addColorStop(0.45, `rgba(36, 60, 200, ${0.07 * intensity})`);
      haze.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = haze;
      ctx.fillRect(0, 0, w, h);

      ctx.globalCompositeOperation = "lighter";
      const len = w * 1.5 + h;

      for (const l of lines) {
        const wob = Math.sin(s * l.speed + l.phase);
        const wob2 = Math.cos(s * l.speed * 0.7 + l.phase);
        const x0 = w * (0.02 + 0.5 * l.t * spread);
        const y0 = h * 1.08;
        const c1x = x0 + w * (0.02 + 0.015 * wob);
        const c1y = h * (0.6 - 0.12 * l.t);
        const c2x = x0 + w * (0.14 + 0.02 * wob2);
        const c2y = h * (0.34 + 0.06 * l.t + 0.025 * wob);
        const x3 = w * 1.08;
        const y3 = h * (0.1 + 0.62 * l.t) + h * 0.03 * wob2;
        const [r, g, b] = l.rgb;

        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.bezierCurveTo(c1x, c1y, c2x, c2y, x3, y3);

        ctx.setLineDash([]);
        ctx.lineWidth = l.width * 7;
        ctx.strokeStyle = `rgba(${r},${g},${b},${0.045 * intensity})`;
        ctx.stroke();

        const grad = ctx.createLinearGradient(x0, y0, x3, y3);
        grad.addColorStop(0, `rgba(${r},${g},${b},0)`);
        grad.addColorStop(0.3, `rgba(${r},${g},${b},${0.75 * intensity})`);
        grad.addColorStop(0.6, `rgba(${Math.min(255, r + 70)},${Math.min(255, g + 70)},${Math.min(255, b + 70)},${0.9 * intensity})`);
        grad.addColorStop(1, `rgba(${r},${g},${b},${0.25 * intensity})`);
        ctx.lineWidth = l.width;
        ctx.strokeStyle = grad;
        ctx.stroke();

        const seg = len * 0.07;
        ctx.setLineDash([seg, len]);
        ctx.lineDashOffset = -(((l.comet + s * l.cometSpeed) % 1) * (len + seg)) + seg;
        ctx.lineWidth = l.width * 1.4;
        ctx.strokeStyle = `rgba(255,255,255,${0.55 * intensity})`;
        ctx.stroke();
      }
    };

    const loop = (ms: number) => {
      if (visible) draw(ms);
      raf = requestAnimationFrame(loop);
    };

    resize();
    const ro = new ResizeObserver(() => {
      resize();
      if (reduce) draw(start);
    });
    ro.observe(canvas);
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
    });
    io.observe(canvas);

    if (reduce) draw(start);
    else raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, [density, intensity, spread]);

  return <canvas ref={ref} className={className} aria-hidden />;
}
