import { cn } from "../../lib/utils";

/**
 * Magic UI Ripple: concentric rings expanding outward — a natural fit
 * behind the talk orb (a voice radiating). Pure CSS animation,
 * disabled under reduced-motion by the global rule in index.css.
 */
export function Ripple({
  mainCircleSize = 210,
  mainCircleOpacity = 0.28,
  numCircles = 5,
  className = "",
  active = true,
}: {
  mainCircleSize?: number;
  mainCircleOpacity?: number;
  numCircles?: number;
  className?: string;
  active?: boolean;
}) {
  if (!active) return null;
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 flex items-center justify-center overflow-visible",
        className
      )}
    >
      {Array.from({ length: numCircles }, (_, i) => (
        <span
          key={i}
          className="absolute rounded-full border border-cyanx/50 ripple-circle"
          style={
            {
              width: mainCircleSize + i * 74,
              height: mainCircleSize + i * 74,
              "--ripple-opacity": Math.max(0.06, mainCircleOpacity - i * 0.045),
              animationDelay: `${i * 0.9}s`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
