"use client"

import * as React from "react"
import { Check, ChevronDown } from "lucide-react"
import { Select as SelectPrimitive } from "radix-ui"
import { cn } from "cn"

import { floatingSurface, menuItem, quietTrigger } from "./menu-styles"

/**
 * Styled replacement for <select>. Give it `name` and it posts with forms like a
 * native select (Radix renders a hidden one).
 */
function Select({ options, value, defaultValue, onValueChange, name, placeholder, icon, className, contentClassName, disabled, "aria-label": label, id }: {
  options: { value: string; label: React.ReactNode; description?: React.ReactNode; icon?: React.ReactNode }[]
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  name?: string
  placeholder?: string
  icon?: React.ReactNode
  className?: string
  contentClassName?: string
  disabled?: boolean
  "aria-label"?: string
  id?: string
}) {
  return (
    <SelectPrimitive.Root value={value} defaultValue={defaultValue} onValueChange={onValueChange} name={name} disabled={disabled}>
      <SelectPrimitive.Trigger id={id} aria-label={label} data-slot="select" className={cn(quietTrigger, "justify-between", className)}>
        <span className="flex min-w-0 items-center gap-2 truncate">
          {icon}
          <SelectPrimitive.Value placeholder={placeholder} />
        </span>
        <SelectPrimitive.Icon asChild><ChevronDown className="opacity-70" /></SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={6}
          className={cn(floatingSurface, "max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden p-1.5", contentClassName)}>
          <SelectPrimitive.Viewport className="grid gap-0.5">
            {options.map((option) => (
              <SelectPrimitive.Item key={option.value} value={option.value}
                className={cn(menuItem, "pr-8", option.description && "h-auto py-2")}>
                {option.icon}
                <span className="grid min-w-0">
                  <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                  {option.description && <span className="text-xs text-muted-foreground">{option.description}</span>}
                </span>
                <SelectPrimitive.ItemIndicator className="absolute right-2.5"><Check className="text-primary!" /></SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

export { Select }
