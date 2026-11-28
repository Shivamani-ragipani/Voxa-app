import { motion } from "framer-motion";
import type { ReactNode } from "react";

/**
 * TextEffect — in the spirit of Motion Primitives (motion-primitives.com):
 * text that assembles itself word by word with a soft rise + de-blur.
 * Deliberately built from the simplest possible motion pattern (plain
 * initial/animate with a per-piece delay — no variant propagation), so it
 * can never leave a title invisible: if animation is unavailable, the
 * pieces still land at their final state.
 */
export function TextEffect({ children, className = "", stagger = 0.05 }: { children: string; className?: string; stagger?: number }): ReactNode {
  const words = children.split(" ");
  return (
    <span className={className} aria-label={children} role="text">
      {words.map((w, i) => (
        <motion.span
          key={i}
          className="inline-block will-change-transform"
          aria-hidden
          initial={{ opacity: 0, y: 12, filter: "blur(5px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={{ duration: 0.5, delay: 0.04 + i * stagger, ease: [0.22, 1, 0.36, 1] }}
        >
          {w}
          {i < words.length - 1 ? " " : ""}
        </motion.span>
      ))}
    </span>
  );
}
