import { motion, useReducedMotion } from "framer-motion";
import type { ReactNode } from "react";

/**
 * Magic UI BlurFade: content resolves from a soft blur + rise.
 * Follows Voxa's one motion system (transform/opacity/filter only)
 * and respects reduced-motion.
 */
export function BlurFade({
  children,
  delay = 0,
  yOffset = 14,
  duration = 0.5,
  className = "",
  once = true,
}: {
  children: ReactNode;
  delay?: number;
  yOffset?: number;
  duration?: number;
  className?: string;
  once?: boolean;
}) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: yOffset, filter: "blur(6px)" }}
      whileInView={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      viewport={{ once, margin: "-40px" }}
      transition={{ duration, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}
