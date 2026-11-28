import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

/**
 * Magic UI ShineBorder, adapted to Voxa tokens.
 * An animated conic-gradient shine travels around the border of its child.
 * Uses a rotating CSS @property angle; degrades to a static border where
 * @property is unsupported.
 */
export function ShineBorder({
  children,
  className = "",
  borderRadius = 30,
  borderWidth = 1.5,
  duration = 9,
  colors = ["#8B7CC7", "#C9C2E3", "#5A3B8C", "#8B7CC7"],
}: {
  children: ReactNode;
  className?: string;
  borderRadius?: number;
  borderWidth?: number;
  duration?: number;
  colors?: string[];
}) {
  return (
    <div
      className={cn("relative", className)}
      style={{ borderRadius }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-10 shine-border-ring"
        style={
          {
            borderRadius,
            padding: borderWidth,
            "--shine-duration": `${duration}s`,
            background: `conic-gradient(from var(--shine-angle, 0deg), transparent 0%, ${colors.join(", ")}, transparent 42%)`,
            WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
            WebkitMaskComposite: "xor",
            maskComposite: "exclude",
          } as React.CSSProperties
        }
      />
      {children}
    </div>
  );
}
