import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Vocal Remover Web — Separe vozes e instrumental no navegador",
  description:
    "Clone do Ultimate Vocal Remover que roda 100% no navegador: separação de vozes e instrumental com IA (HTDemucs/ONNX) ou DSP, sem upload e sem cadastro.",
  keywords: ["vocal remover", "separação de vozes", "instrumental", "karaokê", "demucs", "ONNX", "WebGPU"],
  icons: {
    icon: "https://z-cdn.chatglm.cn/z-ai/static/logo.svg",
  },
  openGraph: {
    title: "Vocal Remover Web",
    description: "Separe vozes e instrumental no navegador — 100% local, sem upload.",
    siteName: "Vocal Remover Web",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" className="dark" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-[#171821] text-foreground`}
      >
        {children}
        <Toaster />
      </body>
    </html>
  );
}
