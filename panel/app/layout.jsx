import { cookies } from "next/headers";
import "./globals.css";

export const metadata = {
  title: "Token Hub — панель",
  description: "Управление доступом, ключами, сообщениями и скиллами Token Hub",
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