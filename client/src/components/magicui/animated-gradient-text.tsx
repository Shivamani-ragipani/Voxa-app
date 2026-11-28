import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

/**
 * Magic UI AnimatedGradientText, in Voxa's lavender→violet→pale palette.
 */
export function AnimatedGradientText({
  children,
  className = "",
  speed = 6,
}: {
  children: ReactNode;
  className?: string;
  speed?: number;
}) {
  return (
    <span
      className={cn("animated-gradient-text", className)}
      style={{ "--agt-speed": `${speed}s` } as React.CSSProperties}
    >
      {children}
    </span>
  );
}
