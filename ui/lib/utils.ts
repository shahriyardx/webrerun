import { createCn } from "cn/config"

// Teach the merger the four corner tokens from globals.css, so a className
// like "rounded-item" replaces a component's "rounded-control" instead of both applying.
export const cn = createCn({ extend: { theme: { radius: ["control", "item", "menu", "card"] } } })
