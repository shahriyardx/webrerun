"use client"

import * as React from "react"
import { Popover as PopoverPrimitive } from "radix-ui"
import { cn } from "cn"

import { floatingSurface } from "./menu-styles"

const Popover = PopoverPrimitive.Root
const PopoverTrigger = PopoverPrimitive.Trigger
const PopoverClose = PopoverPrimitive.Close
const PopoverAnchor = PopoverPrimitive.Anchor

/** `portal={false}` keeps the content inside its <form>, so its fields still submit. */
function PopoverContent({ className, sideOffset = 8, align = "start", portal = true, ...props }:
  React.ComponentProps<typeof PopoverPrimitive.Content> & { portal?: boolean }) {
  const content = <PopoverPrimitive.Content sideOffset={sideOffset} align={align} className={cn(floatingSurface, "outline-none", className)} {...props} />
  return portal ? <PopoverPrimitive.Portal>{content}</PopoverPrimitive.Portal> : content
}

export { Popover, PopoverAnchor, PopoverClose, PopoverContent, PopoverTrigger }
