import { motion, type Variants } from "framer-motion";
import type { ReactNode } from "react";

/**
 * TextEffect — in the spirit of Motion Primitives (motion-primitives.com):
 * text that assembles itself word by word (or char by char) with a soft
 * rise + de-blur, staggered. Reduced-motion users get the plain text.
 */
const container: Variants = {
  hidden: {},
  show: (stagger: number) => ({ transition: { staggerChildren: stagger, delayChildren: 0.05 } }),
};
const piece: Variants = {
  hidden: { opacity: 0, y: 14, filter: "blur(6px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.55, ease: [0.22, 1, 0.36, 1] } },
};

export function TextEffect({ children, per = "word", className = "", stagger = 0.07 }: { children: string; per?: "word" | "char"; className?: string; stagger?: number }): ReactNode {
  const parts = per === "word" ? children.split(" ") : Array.from(children);
  return (
    <motion.span className={className} variants={container} initial="hidden" animate="show" custom={stagger} aria-label={children} role="text">
      {parts.map((p, i) => (
        <motion.span key={i} variants={piece} className="inline-block will-change-transform" aria-hidden>
          {p}
          {per === "word" && i < parts.length - 1 ? " " : ""}
        </motion.span>
      ))}
    </motion.span>
  );
}
