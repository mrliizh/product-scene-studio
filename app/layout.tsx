import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "造物 FRAME · 商品图工作台",
  description: "上传一张商品照，用对话创作有质感的商品场景图。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
