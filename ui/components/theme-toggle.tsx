"use client";

import { useState } from "react";
import { Moon, Sun } from "lucide-react";
import { cn } from "cn";
import type { Theme } from "@/lib/theme";
import { saveTheme } from "@/lib/theme-action";

// `initial` comes from the server's cookie read, so server and client render the same state.
export function ThemeToggle({ initial, className }: { initial: Theme; className?: string }) {
  const [theme, setTheme] = useState<Theme>(initial);

  function choose(next: Theme) {
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    void saveTheme(next);
  }

  return (
    <div role="radiogroup" aria-label="Theme" className={cn("tabs-pill", className)}>
      {([["light", Sun, "Light theme"], ["dark", Moon, "Dark theme"]] as const).map(([value, Icon, label]) => (
        <button key={value} type="button" role="radio" aria-checked={theme === value} aria-label={label} title={label}
          data-active={theme === value || undefined} className="tabs-pill-item" onClick={() => choose(value)}>
          <Icon size={16} aria-hidden />
        </button>
      ))}
    </div>
  );
}
