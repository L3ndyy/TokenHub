import "./globals.css";

export const metadata = {
  title: "Token Hub — панель",
  description: "Управление доступом, ключами, сообщениями и скиллами Token Hub",
};

export default function RootLayout({ children }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
