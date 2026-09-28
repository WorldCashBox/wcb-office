import type { Metadata } from "next";
import { Onest } from "next/font/google";
import "@wcb/ui/index.css";
import "./globals.css";

const onest = Onest({
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  variable: "--font-onest",
  adjustFontFallback: true,
  preload: true,
});

export const metadata: Metadata = {
  title: "WorldCashbox · Офис",
  description: "Единый вход и модули WorldCashbox",
  icons: { icon: "/favicon.png" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" className={onest.variable} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('wcb_office_theme');if(!t)t=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.setAttribute('data-theme',t);var m=localStorage.getItem('wcb_office_sidebar_mode');if(m!=='pinned'&&m!=='hover'&&m!=='manual'){m=localStorage.getItem('wcb_office_sidebar_pinned')==='0'?'hover':'pinned';}document.documentElement.setAttribute('data-sidebar',m);var ready=function(){document.documentElement.classList.add('fonts-ready')};if(document.fonts&&document.fonts.ready){document.fonts.ready.then(ready);setTimeout(ready,1200)}else{ready()}}catch(e){document.documentElement.classList.add('fonts-ready')}})();`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
