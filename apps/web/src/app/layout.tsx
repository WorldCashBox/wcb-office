import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "WorldCash · Офис",
  description: "Единый вход и модули WorldCashBox",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
