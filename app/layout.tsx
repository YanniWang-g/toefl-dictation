import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "声词 · TOEFL 听写练习",
  description: "从任意单词开始，按自己的节奏练习 TOEFL 高频词听写。",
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
      <body>{children}</body>
    </html>
  );
}
