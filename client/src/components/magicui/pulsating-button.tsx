import * as React from "react";
import { cn } from "../../lib/utils";

/**
 * Magic UI PulsatingButton, themed to Voxa's lavender primary.
 * A soft pulse ring radiates from the button while it is on screen.
 */
export const PulsatingButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { pulseColor?: string }
>(({ className, children, pulseColor = "rgba(139,124,199,0.55)", ...props }, ref) => {
  return (
    <button
      ref={ref}
      className={cn(
        "relative inline-flex items-center justify-center rounded-full bg-cyanx px-7 min-h-[56px] text-[16px] font-bold text-harbor shadow-[0_20px_44px_-12px_rgba(139,124,199,0.65),inset_0_1px_0_rgba(255,255,255,0.55)] transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyanx focus-visible:ring-offset-2 focus-visible:ring-offset-harbor disabled:pointer-events-none disabled:opacity-40",
        className
      )}
      {...props}
    >
      <span className="relative z-10 inline-flex items-center gap-2">{children}</span>
      <span
        aria-hidden
        className="absolute inset-0 -z-0 rounded-full pulsating-ring"
        style={{ "--pulse-color": pulseColor } as React.CSSProperties}
      />
    </button>
  );
});
PulsatingButton.displayName = "PulsatingButton";
