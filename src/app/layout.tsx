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
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://karaoke.juniorgomesdev.com.br'),
  title: {
    default: "Vocal Remover Web — Remover voz da música e karaokê grátis, sem upload",
    template: "%s | Vocal Remover Web",
  },
  description:
    "Remova a voz da música, separe instrumental e stems e cante karaokê grátis e ilimitado, 100% no navegador: sem upload, sem cadastro e sem enviar seus arquivos para servidor.",
  keywords: ["remover voz da música", "karaokê grátis", "separar vocal", "instrumental", "mudar tom da música", "letra sincronizada", "vocal remover"],
  authors: [{ name: "Josué Gomes", url: "https://juniorgomesdev.com.br" }],
  creator: "Josué Gomes",
  robots: { index: true, follow: true },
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
    title: "Vocal Remover Web — Remover voz da música e karaokê grátis, sem upload",
    description: "Separe voz e instrumental com IA no seu navegador. Grátis, ilimitado, sem upload e sem cadastro.",
    siteName: "Vocal Remover Web",
    locale: "pt_BR",
    type: "website",
    images: [{ url: "/bg-hero.jpg", width: 1344, height: 768, alt: "Vocal Remover Web — estúdio de karaokê no navegador" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Vocal Remover Web — karaokê grátis, sem upload",
    description: "Separe voz e instrumental com IA no seu navegador. Grátis, ilimitado, sem upload e sem cadastro.",
    images: ["/bg-hero.jpg"],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Vocal Remover",
  },
};

export const viewport: Viewport = {
  themeColor: "#26221F",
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
