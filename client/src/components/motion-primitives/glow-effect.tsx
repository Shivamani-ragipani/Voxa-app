import { motion } from "framer-motion";
import type { ReactNode } from "react";

/**
 * GlowEffect — in the spirit of Motion Primitives: a slow, breathing
 * conic-gradient halo rendered behind its children. Pure decoration;
 * pointer-transparent and hidden from assistive tech.
 */
export function GlowEffect({ children, className = "", colors = ["#8B7CC7", "#5A3B8C", "#C9C2E3", "#8B7CC7"], blur = 26 }: { children: ReactNode; className?: string; colors?: string[]; blur?: number }) {
  return (
    <div className={`relative ${className}`}>
      <motion.div
        aria-hidden
        className="absolute -inset-2 rounded-[inherit] pointer-events-none"
        style={{ background: `conic-gradient(from 0deg, ${colors.join(", ")})`, filter: `blur(${blur}px)`, opacity: 0.32 }}
        animate={{ rotate: 360 }}
        transition={{ duration: 14, repeat: Infinity, ease: "linear" }}
      />
      <div className="relative">{children}</div>
    </div>
  );
}
