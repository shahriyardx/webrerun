import { useState } from "react";
import { Moon, Sun } from "lucide-react";
import { cn } from "cn";
import { themeKey, type Theme } from "@/lib/theme";

// public/theme.js set the class before paint; start from it so the toggle matches the page.
export function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>(() => document.documentElement.classList.contains("dark") ? "dark" : "light");

  function choose(next: Theme) {
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    try { localStorage.setItem(themeKey, next); } catch { /* storage blocked: the choice lasts this page */ }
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
