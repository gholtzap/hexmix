"use client"

import * as React from "react"
import * as PopoverPrimitive from "@radix-ui/react-popover"

import { panelMotion } from "@/lib/panel-motion"
import { cn } from "@/lib/utils"

const Popover = PopoverPrimitive.Root

const PopoverTrigger = PopoverPrimitive.Trigger

const PopoverAnchor = PopoverPrimitive.Anchor

function PopoverContent({ className, align = "center", sideOffset = 4, ...props }: Omit<React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>, "ref">) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        ref={panelMotion}
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-72 rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-none",
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor }
