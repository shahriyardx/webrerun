"use client"

import * as React from "react"
import { Check } from "lucide-react"
import { DropdownMenu as Menu } from "radix-ui"
import { cn } from "cn"

import { floatingSurface, menuItem } from "./menu-styles"

const DropdownMenu = Menu.Root
const DropdownMenuTrigger = Menu.Trigger
const DropdownMenuGroup = Menu.Group
const DropdownMenuRadioGroup = Menu.RadioGroup

function DropdownMenuContent({ className, sideOffset = 6, align = "end", ...props }: React.ComponentProps<typeof Menu.Content>) {
  return (
    <Menu.Portal>
      <Menu.Content sideOffset={sideOffset} align={align} className={cn(floatingSurface, "grid min-w-52 gap-0.5 p-1.5", className)} {...props} />
    </Menu.Portal>
  )
}

function DropdownMenuItem({ className, variant, ...props }: React.ComponentProps<typeof Menu.Item> & { variant?: "destructive" }) {
  return <Menu.Item className={cn(menuItem, variant === "destructive" && "text-destructive [&_svg]:text-destructive!", className)} {...props} />
}

function DropdownMenuRadioItem({ className, children, ...props }: React.ComponentProps<typeof Menu.RadioItem>) {
  return (
    <Menu.RadioItem className={cn(menuItem, "pr-8", className)} {...props}>
      {children}
      <Menu.ItemIndicator className="absolute right-2.5"><Check className="text-primary!" /></Menu.ItemIndicator>
    </Menu.RadioItem>
  )
}

function DropdownMenuLabel({ className, ...props }: React.ComponentProps<typeof Menu.Label>) {
  return <Menu.Label className={cn("px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground", className)} {...props} />
}

function DropdownMenuSeparator({ className, ...props }: React.ComponentProps<typeof Menu.Separator>) {
  return <Menu.Separator className={cn("-mx-1.5 my-1 h-px bg-border", className)} {...props} />
}

export {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
}
