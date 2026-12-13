import { useState } from "react";
import { Contrast, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";

import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { themeKey, type Theme } from "@/lib/theme";

/**
 * The theme row of the account menu. Choosing it flips light and dark and keeps the menu open.
 * public/theme.js set the class before paint; start from it so the row matches the page.
 */
export function ThemeMenuItem() {
  const [theme, setTheme] = useState<Theme>(() => document.documentElement.classList.contains("dark") ? "dark" : "light");
  const next: Theme = theme === "dark" ? "light" : "dark";

  function choose(value: Theme) {
    setTheme(value);
    document.documentElement.classList.toggle("dark", value === "dark");
    try { localStorage.setItem(themeKey, value); } catch { /* storage blocked: the choice lasts this page */ }
  }

  return (
    <DropdownMenuItem aria-label={"Theme: " + theme + ". Switch to " + next} onSelect={(event) => { event.preventDefault(); choose(next); }}>
      <Contrast aria-hidden /> Theme
      <span aria-hidden className="ml-auto flex gap-0.5 rounded-control bg-foreground/8 p-0.5">
        {([["light", Sun], ["dark", Moon]] as const).map(([value, Icon]) => (
          <span key={value} className={cn("grid h-6 w-7 place-items-center rounded-item", theme === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground")}>
            <Icon className="size-3.5!" />
          </span>
        ))}
      </span>
    </DropdownMenuItem>
  );
}
