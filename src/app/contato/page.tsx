import type { Metadata } from "next";
import Link from "next/link";
import { Mail, Globe } from "lucide-react";
import { SiteShell } from "@/components/site/site-shell";
import { BRAND, CONTACT_EMAIL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Contato",
  description:
    "Fale com o criador do Vocal Remover Web: dúvidas, problemas, sugestões e assuntos de privacidade ou direitos autorais.",
  alternates: { canonical: "/contato" },
  openGraph: {
    title: "Contato — Vocal Remover Web",
    description: "Dúvidas, problemas e sugestões sobre o estúdio de karaokê no navegador.",
    url: "/contato",
    locale: "pt_BR",
    type: "website",
    images: [{ url: "/bg-hero.jpg", width: 1344, height: 768, alt: "Vocal Remover Web" }],
  },
  twitter: { card: "summary_large_image", title: "Contato — Vocal Remover Web", images: ["/bg-hero.jpg"] },
};

export default function ContatoPage() {
  return (
    <SiteShell>
      <article className="mx-auto max-w-3xl px-4 py-14">
        <h1 className="text-3xl font-black sm:text-4xl">Contato</h1>
        <div className="mt-6 space-y-5 leading-relaxed" style={{ color: BRAND.muted }}>
          <p>
            O Vocal Remover Web é feito e mantido por <strong style={{ color: BRAND.cream }}>Josué Gomes</strong>.
            Para dúvida, problema, sugestão de melhoria ou assunto de privacidade e direitos autorais,
            o canal direto é o e-mail:
          </p>
          <p className="flex items-center gap-3 rounded-2xl border p-5" style={{ backgroundColor: BRAND.graphiteSurface, borderColor: "#3A332E" }}>
            <Mail className="size-6 shrink-0" style={{ color: BRAND.orange }} aria-hidden />
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-lg font-bold underline" style={{ color: BRAND.cream }}>
              {CONTACT_EMAIL}
            </a>
          </p>
          <p>
            Se for relatar um problema, ajuda muito contar: qual navegador e aparelho você usou, o formato e o
            tamanho aproximado do arquivo, qual motor escolheu (IA, DSP ou Modo leve) e o que apareceu na tela.
            Não precisa — e não deve — anexar a sua música: o app foi feito para ela nunca sair do seu aparelho.
          </p>
          <p className="flex items-center gap-3">
            <Globe className="size-5 shrink-0" style={{ color: BRAND.orange }} aria-hidden />
            <span>
              Outros projetos e textos do autor em{" "}
              <a href="https://juniorgomesdev.com.br" className="underline" style={{ color: BRAND.orange }}>
                juniorgomesdev.com.br
              </a>.
            </span>
          </p>
          <p>
            Antes de escrever, vale olhar as{" "}
            <Link href="/#perguntas-frequentes" className="underline" style={{ color: BRAND.orange }}>perguntas frequentes</Link>{" "}
            e a <Link href="/privacidade" className="underline" style={{ color: BRAND.orange }}>página de privacidade</Link> —
            as dúvidas mais comuns já estão respondidas lá.
          </p>
        </div>
        <p className="mt-10 text-center">
          <Link href="/app" className="inline-block rounded-xl px-6 py-3 font-bold text-white" style={{ backgroundColor: BRAND.orange }}>
            Abrir o estúdio grátis
          </Link>
        </p>
      </article>
    </SiteShell>
  );
}
