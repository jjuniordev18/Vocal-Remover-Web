import type { Metadata } from "next";
import Link from "next/link";
import { AdSlot, SiteShell } from "@/components/site/site-shell";
import { BRAND } from "@/lib/site";
import { ONDA_ARCOIRIS } from "@/lib/landing-images";

export const metadata: Metadata = {
  title: "Sobre",
  description:
    "O que é o Vocal Remover Web, quem faz, como a separação de voz roda 100% no navegador e por que ele é grátis e ilimitado.",
  alternates: { canonical: "/sobre" },
  openGraph: {
    title: "Sobre o Vocal Remover Web",
    description: "Estúdio brasileiro de karaokê no navegador: grátis, ilimitado e sem upload.",
    url: "/sobre",
    locale: "pt_BR",
    type: "website",
    images: [{ url: "/bg-hero.jpg", width: 1344, height: 768, alt: "Vocal Remover Web" }],
  },
  twitter: { card: "summary_large_image", title: "Sobre o Vocal Remover Web", images: ["/bg-hero.jpg"] },
};

export default function SobrePage() {
  return (
    <SiteShell>
      {/* Cabeçalho com a onda arco-íris integrada como fundo, fundindo
          no grafite da página (sem bloco solto). */}
      <section className="relative isolate overflow-hidden">
        <div aria-hidden className="absolute inset-0 -z-10">
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url(${ONDA_ARCOIRIS})`, filter: "saturate(1.05) brightness(0.8)" }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(38,34,31,0.72) 0%, rgba(38,34,31,0.58) 55%, #26221F 100%)",
            }}
          />
        </div>
        <div className="mx-auto max-w-3xl px-4 pb-16 pt-14">
          <h1 className="text-3xl font-black sm:text-4xl">Sobre o Vocal Remover Web</h1>
        </div>
      </section>
      <article className="mx-auto max-w-3xl px-4 pb-14">
        <div className="mt-6 space-y-5 leading-relaxed" style={{ color: BRAND.muted }}>
          <p>
            O Vocal Remover Web é um estúdio de karaokê brasileiro que roda inteiro no navegador:
            ele remove a voz da música, separa instrumental, bateria e baixo, ajusta tom e andamento
            para a sua voz e transcreve a letra — sem enviar o seu arquivo para servidor nenhum.
          </p>
          <p>
            Quem faz é <strong style={{ color: BRAND.cream }}>Josué Gomes</strong>, profissional de telecom e
            engenharia de software e criador de conteúdo. A ferramenta nasceu de uma necessidade prática de
            quem canta e grava karaokê: separar a música sem pagar assinatura, sem limite de minutos e sem
            entregar o arquivo para um serviço desconhecido.
          </p>
          <h2 className="pt-2 text-xl font-bold" style={{ color: BRAND.cream }}>Por que é grátis e ilimitado</h2>
          <p>
            Porque o trabalho pesado acontece no seu aparelho, não num servidor pago por uso. A separação
            com IA (HTDemucs, via ONNX Runtime Web com WebGPU/WASM), o motor rápido DSP, a transcrição de
            letra (Whisper local) e a exportação rodam localmente. O custo de manter o site no ar é só o de
            entregar os arquivos da página — por isso não há paywall no núcleo nem limite artificial.
          </p>
          <h2 className="pt-2 text-xl font-bold" style={{ color: BRAND.cream }}>O que ele faz — e o que não promete</h2>
          <ul className="list-disc space-y-2 pl-6">
            <li>Separa voz, instrumental, bateria e baixo, com variante karaokê de guia vocal regulável.</li>
            <li>Ajusta tom (−6 a +6 semitons) e andamento (0,75× a 1,25×) no player e na exportação.</li>
            <li>Aceita áudio (MP3, WAV, FLAC, OGG, M4A) e vídeo (MP4/MOV, extraindo só o áudio no navegador).</li>
            <li>Não promete qualidade de estúdio profissional: separação automática pode deixar resíduo de voz
              ou artefatos, principalmente em gravações densas. Ouça antes de usar em público.</li>
            <li>Não hospeda música de ninguém: seus arquivos e projetos ficam no seu navegador.</li>
          </ul>
          <p>
            Como o projeto se sustenta: a ideia é manter a ferramenta gratuita para quem usa e, no futuro,
            cobrir os custos com anúncios fora da área de trabalho — nunca com limite disfarçado para forçar clique.
            Veja também a <Link href="/privacidade" className="underline" style={{ color: BRAND.orange }}>política de privacidade</Link> e,
            se quiser falar comigo, a <Link href="/contato" className="underline" style={{ color: BRAND.orange }}>página de contato</Link>.
          </p>
        </div>
        <div className="mt-10">
          <AdSlot />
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
