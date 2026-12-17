import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";

// Self-hosted Noto Sans/Serif SC (OFL), each weight merged into one file and subset to the GB2312 characters
// plus Latin and punctuation. Google's version ships ~100 unicode-range slices per weight (500+ @font-face rules),
// and matching those made the first layout slow on a throttled phone. Rare characters fall back to the system font.
const serif = localFont({
  src: [
    { path: "./fonts/serif-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/serif-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-serif",
  display: "swap",
  preload: false,
  adjustFontFallback: "Times New Roman",
});

const sans = localFont({
  src: [
    { path: "./fonts/sans-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/sans-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/sans-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-sans",
  display: "swap",
  preload: false,
  adjustFontFallback: "Arial",
});

import "./globals.css";

export const metadata: Metadata = {
  title: "炉边 — 把文章谈成一集播客",
  description: "把一篇文章变成两到三个人的对谈。文稿与声音都在本机用开源模型生成，不调用付费接口。",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#110e0c" },
    { media: "(prefers-color-scheme: light)", color: "#efe4d2" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className={`${serif.variable} ${sans.variable}`} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            // Theme before first paint (no flash), and a flag for links to an episode so the booth shows a placeholder instead of the empty table.
            __html:
              "try{var d=document.documentElement;if(localStorage.getItem('lubian-theme')==='day')d.dataset.theme='day';if(/[?&]job=[0-9a-f-]{36}/i.test(location.search))d.dataset.opening='1'}catch(e){}",
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
