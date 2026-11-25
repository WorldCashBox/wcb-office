import type { Metadata } from "next";
import "@fontsource/onest/400.css";
import "@fontsource/onest/500.css";
import "@fontsource/onest/600.css";
import "@fontsource/onest/700.css";
import "@fontsource/onest/800.css";
import "@wcb/ui/index.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "WorldCashbox · Офис",
  description: "Единый вход и модули WorldCashbox",
  icons: { icon: "/favicon.png" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" style={{ "--font-onest": "Onest" } as React.CSSProperties} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('wcb_office_theme');if(!t)t=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.setAttribute('data-theme',t);document.documentElement.setAttribute('data-sidebar','pinned');var ready=function(){document.documentElement.classList.add('fonts-ready')};if(document.fonts&&document.fonts.ready){document.fonts.ready.then(ready);setTimeout(ready,1200)}else{ready()}}catch(e){document.documentElement.classList.add('fonts-ready')}})();`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
