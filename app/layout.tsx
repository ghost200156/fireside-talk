import type { Metadata, Viewport } from "next";
import { Noto_Sans_SC, Noto_Serif_SC } from "next/font/google";
import "./globals.css";

const serif = Noto_Serif_SC({
  weight: ["600", "700"],
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
});

const sans = Noto_Sans_SC({
  weight: ["400", "500", "700"],
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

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
