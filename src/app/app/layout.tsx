import type { Metadata } from "next";

/**
 * Metadados do estúdio (/app). A página em si é um componente cliente;
 * a indexação fica com a landing — o estúdio é ferramenta, não conteúdo.
 */
export const metadata: Metadata = {
  title: "Estúdio — separar voz e karaokê",
  description:
    "Estúdio do Vocal Remover Web: solte uma música, separe voz e instrumental com IA no navegador, ajuste tom e andamento e baixe o karaokê. Sem upload e sem cadastro.",
  alternates: { canonical: "/app" },
  robots: { index: false, follow: true },
};

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return children;
}
