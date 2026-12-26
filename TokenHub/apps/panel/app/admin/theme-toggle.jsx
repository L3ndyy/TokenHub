"use client";

import { useRouter } from "next/navigation";
import { Moon, Sun } from "lucide-react";

// Sets the theme cookie and refreshes the server layout, so the switch also works when
// the panel is opened through the proxy instead of the panel's own domain.
export default function ThemeToggle({ theme }) {
  const router = useRouter();
  const next = theme === "light" ? "dark" : "light";

  return (
    <button
      className="ghost"
      type="button"
      onClick={() => {
        document.cookie = `th_theme=${next}; path=/; max-age=31536000; samesite=lax`;
        router.refresh();
      }}
    >
      {theme === "light" ? (
        <Moon size={15} aria-hidden="true" />
      ) : (
        <Sun size={15} aria-hidden="true" />
      )}
      <span className="theme-label">{theme === "light" ? "Тёмная тема" : "Светлая тема"}</span>
    </button>
  );
}
