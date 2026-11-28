import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * shadcn/ui Button, themed to the Voxa design system
 * (lavender primary on deep indigo, pill shape, 48px+ targets).
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-bold transition-[transform,background-color,color,opacity,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyanx focus-visible:ring-offset-2 focus-visible:ring-offset-harbor disabled:pointer-events-none disabled:opacity-40 active:scale-[0.965] [&_svg]:pointer-events-none [&_svg]:size-5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-cyanx text-harbor shadow-[0_14px_34px_-10px_rgba(139,124,199,0.55),inset_0_1px_0_rgba(255,255,255,0.5)] hover:bg-[#9a8bd2]",
        glass:
          "glass text-mist hover:bg-white/10",
        deep:
          "bg-magenta text-white shadow-[0_14px_30px_-10px_rgba(90,59,140,0.7),inset_0_1px_0_rgba(255,255,255,0.25)] hover:bg-[#6a47a3]",
        pale:
          "bg-amberx text-harbor shadow-[0_12px_28px_-10px_rgba(201,194,227,0.5)] hover:bg-[#d8d1ee]",
        ghost: "text-cyanx hover:bg-cyanx/10",
        destructive:
          "bg-magenta text-white hover:bg-[#6a47a3]",
      },
      size: {
        default: "min-h-[52px] px-6 text-[15px]",
        sm: "min-h-[48px] px-4 text-sm",
        lg: "min-h-[56px] px-8 text-base",
        icon: "h-[48px] w-[48px]",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : type ?? "button"}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
