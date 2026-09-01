import type { Metadata } from "next";
import "@wcb/ui/index.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "WorldCashbox · Офис",
  description: "Единый вход и модули WorldCashbox",
  icons: { icon: "/favicon.png" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('wcb_office_theme');if(!t)t=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.setAttribute('data-theme',t);var m=localStorage.getItem('wcb_office_sidebar_mode');if(m!=='pinned'&&m!=='hover'&&m!=='manual'){m=localStorage.getItem('wcb_office_sidebar_pinned')==='0'?'hover':'pinned';}document.documentElement.setAttribute('data-sidebar',m);}catch(e){}})();`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
