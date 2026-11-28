import * as React from "react";
import * as SwitchPrimitives from "@radix-ui/react-switch";
import { cn } from "../../lib/utils";

/** shadcn/ui Switch (Radix), themed to Voxa tokens. */
const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitives.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-[30px] w-[52px] shrink-0 cursor-pointer items-center rounded-full border border-white/10 bg-white/10 shadow-inner transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyanx focus-visible:ring-offset-2 focus-visible:ring-offset-harbor disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-cyanx data-[state=unchecked]:bg-white/10",
      className
    )}
    {...props}
  >
    <SwitchPrimitives.Thumb
      className={cn(
        "pointer-events-none block h-[24px] w-[24px] rounded-full bg-mist shadow-[0_2px_8px_rgba(0,0,0,0.45)] ring-0 transition-transform duration-200 data-[state=checked]:translate-x-[24px] data-[state=checked]:bg-harbor data-[state=unchecked]:translate-x-[3px]"
      )}
    />
  </SwitchPrimitives.Root>
));
Switch.displayName = SwitchPrimitives.Root.displayName;

export { Switch };
