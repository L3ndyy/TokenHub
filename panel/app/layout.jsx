import { cookies } from "next/headers";
import "./globals.css";

export const metadata = {
  title: "Token Hub — прокси ключей для OpenCode",
  description:
    "Доступ к моделям OpenCode через один ключ: прокси сам обновляет ключи и переключается между провайдерами.",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }) {
  const theme = (await cookies()).get("th_theme")?.value === "light" ? "light" : "dark";

  return (
    <html lang="ru" data-theme={theme}>
      <body>{children}</body>
    </html>
  );
}