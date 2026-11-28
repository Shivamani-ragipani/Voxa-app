import * as React from "react";
import { cn } from "../../lib/utils";

/** shadcn/ui Input, themed to Voxa's glass input treatment. */
const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        ref={ref}
        className={cn(
          "flex w-full min-h-[52px] rounded-[18px] input-glass px-4 py-2 text-base text-mist placeholder:text-mist/40 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyanx/70",
          className
        )}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
