"use client";

import { useRouter } from "next/navigation";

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
      {theme === "light" ? "Тёмная тема" : "Светлая тема"}
    </button>
  );
}