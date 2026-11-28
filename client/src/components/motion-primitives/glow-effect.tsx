import type { ReactNode } from "react";

/**
 * GlowEffect — in the spirit of Motion Primitives: a soft conic-gradient
 * halo behind its children. The halo breathes with a CSS transform/opacity
 * animation only (GPU-composited). An earlier version rotated the blurred
 * gradient with JS-driven motion, which repainted every frame on Android;
 * the breathing version looks the same and costs almost nothing.
 * Pure decoration; pointer-transparent and hidden from assistive tech.
 */
export function GlowEffect({ children, className = "", colors = ["#8B7CC7", "#5A3B8C", "#C9C2E3", "#8B7CC7"], blur = 16 }: { children: ReactNode; className?: string; colors?: string[]; blur?: number }) {
  return (
    <div className={`relative ${className}`}>
      <div
        aria-hidden
        className="glow-halo absolute -inset-2 rounded-[inherit] pointer-events-none"
        style={{ background: `conic-gradient(from 20deg, ${colors.join(", ")})`, filter: `blur(${blur}px)` }}
      />
      <div className="relative">{children}</div>
    </div>
  );
}
