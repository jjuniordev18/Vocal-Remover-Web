import type { Metadata, Viewport } from "next";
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
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3002'),
  title: "Vocal Remover Web — Separe vozes e instrumental no navegador",
  description:
    "Separação de vozes e instrumental 100% no navegador: IA local (HTDemucs/ONNX) ou DSP, karaokê com transcrição de letras, sem upload e sem cadastro.",
  keywords: ["vocal remover", "separação de vozes", "instrumental", "karaokê", "demucs", "ONNX", "WebGPU"],
  applicationName: "Vocal Remover Web",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
  openGraph: {
    title: "Vocal Remover Web",
    description: "Separe vozes e instrumental no navegador — 100% local, sem upload.",
    siteName: "Vocal Remover Web",
    type: "website",
    images: [{ url: "/bg-hero.jpg", width: 1344, height: 768, alt: "Vocal Remover Web" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Vocal Remover",
  },
};

export const viewport: Viewport = {
  themeColor: "#171821",
  width: "device-width",
  initialScale: 1,
};

/** Aplica o tema salvo ANTES do primeiro paint (evita flash de tema errado). */
const themeNoFlash = `(function(){try{var t=localStorage.getItem('vrw-theme')||'dark';var d=document.documentElement;d.dataset.theme=t;d.classList.toggle('dark',t!=='light');}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" className="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeNoFlash }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-[var(--bg-base)] text-foreground`}
      >
        {children}
        <Toaster />
      </body>
    </html>
  );
}
