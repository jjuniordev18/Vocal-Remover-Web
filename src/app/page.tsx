import type { Metadata } from "next";
import Link from "next/link";
import {
  ShieldCheck, Mic2, SlidersHorizontal, FileAudio, Gauge, MonitorSmartphone,
} from "lucide-react";
import { AdSlot, SiteShell } from "@/components/site/site-shell";
import { BRAND, SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";
import { ONDA_ARCOIRIS, ONDA_DOURADA, ONDA_ROXA } from "@/lib/landing-images";

export const metadata: Metadata = {
  title: "Remover voz da música e karaokê grátis, sem upload",
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    title: "Remover voz da música e karaokê grátis, sem upload",
    description: SITE_DESCRIPTION,
    url: "/",
    siteName: SITE_NAME,
    locale: "pt_BR",
    type: "website",
    images: [{ url: "/bg-hero.jpg", width: 1344, height: 768, alt: "Vocal Remover Web — estúdio de karaokê no navegador" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Remover voz da música e karaokê grátis, sem upload",
    description: SITE_DESCRIPTION,
    images: ["/bg-hero.jpg"],
  },
};

const FAQ = [
  {
    q: "É grátis de verdade? Tem limite de músicas ou minutos?",
    a: "Sim. Não há conta, paywall nem limite artificial de minutos ou downloads no núcleo da ferramenta: a separação roda no seu navegador, então o custo de servidor é zero — e é isso que permite manter grátis e ilimitado.",
  },
  {
    q: "Minha música é enviada para algum servidor?",
    a: "Não. Decodificação, separação com IA, transcrição de letra e exportação acontecem no seu dispositivo. O que o navegador baixa de fora é só o modelo de IA e o motor de execução, que ficam em cache para os próximos usos. Detalhes na página de Privacidade.",
  },
  {
    q: "Quais arquivos posso usar?",
    a: "Áudio em MP3, WAV, FLAC, OGG e M4A, e vídeo MP4/MOV (o app extrai só a faixa de áudio, também no navegador). Limites de proteção do aparelho: até 100 MB e 15 minutos por arquivo, 10 arquivos por vez.",
  },
  {
    q: "Preciso instalar alguma coisa?",
    a: "Não. Funciona direto no navegador. Na primeira separação com IA, o modelo (cerca de 164 MB) é baixado uma vez e fica em cache; o motor rápido DSP dispensa esse download. Também dá para instalar como aplicativo (PWA) se o navegador oferecer.",
  },
  {
    q: "Funciona no celular ou em computador com placa de vídeo integrada?",
    a: "Funciona, com expectativa honesta: a separação com IA é pesada e pode levar minutos em aparelhos modestos. O Modo leve reduz blocos e passes extras para manter a página responsiva, e o tempo restante aparece na tela desde o início.",
  },
  {
    q: "Posso mudar o tom da música para cantar mais confortável?",
    a: "Sim. No player você ajusta o tom de −6 a +6 semitons e o andamento de 0,75× a 1,25×, ouve sem perder a sincronia entre as faixas e exporta já ajustado.",
  },
] as const;

const FEATURES = [
  {
    id: "remover-voz",
    icon: Mic2,
    title: "Remover a voz e separar os stems",
    text: "IA local (HTDemucs) separa voz, instrumental, bateria e baixo; o motor DSP entrega uma prévia instantânea sem baixar modelo. Baixe em WAV, MP3 ou ZIP com todas as faixas.",
  },
  {
    id: "karaoke-gratis",
    icon: ShieldCheck,
    title: "Karaokê grátis, sem cadastro",
    text: "A variante karaokê mantém uma guia vocal regulável para você não se perder. Sem conta, sem fila de servidor e sem limite de downloads.",
  },
  {
    id: "mudar-tom",
    icon: SlidersHorizontal,
    title: "Mudar o tom e o andamento",
    text: "Tom de −6 a +6 semitons e tempo de 0,75× a 1,25× no player e na exportação, com mixer e comparação A/B no mesmo ponto da música.",
  },
  {
    id: "letra-sincronizada",
    icon: FileAudio,
    title: "Letra transcrita no aparelho",
    text: "A transcrição com Whisper roda localmente e acompanha a música. Como toda transcrição automática, pode errar nomes e trechos sobrepostos — confira antes de usar em público.",
  },
] as const;

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: SITE_NAME,
      inLanguage: "pt-BR",
    },
    {
      "@type": "WebApplication",
      "@id": `${SITE_URL}/#app`,
      url: `${SITE_URL}/app`,
      name: SITE_NAME,
      applicationCategory: "MultimediaApplication",
      operatingSystem: "Navegador web",
      inLanguage: "pt-BR",
      description: SITE_DESCRIPTION,
      offers: { "@type": "Offer", price: "0", priceCurrency: "BRL" },
    },
    {
      "@type": "FAQPage",
      "@id": `${SITE_URL}/#faq`,
      mainEntity: FAQ.map((item) => ({
        "@type": "Question",
        name: item.q,
        acceptedAnswer: { "@type": "Answer", text: item.a },
      })),
    },
  ],
};

export default function LandingPage() {
  return (
    <SiteShell>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      {/* HERO — onda dourada enviada por Gomes integrada como fundo da
          seção inteira (full-bleed); véu grafite para legibilidade e base
          fundindo no grafite da página, sem bloco solto. */}
      <section className="relative isolate overflow-hidden">
        <div aria-hidden className="absolute inset-0 -z-10">
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{
              backgroundImage: `url(${ONDA_DOURADA})`,
              filter: "saturate(1.12) brightness(0.78)",
            }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(60% 50% at 50% 38%, rgba(232,116,42,0.16), transparent 70%), linear-gradient(180deg, rgba(38,34,31,0.74) 0%, rgba(38,34,31,0.52) 45%, rgba(38,34,31,0.9) 82%, #26221F 100%)",
            }}
          />
        </div>
        <div className="mx-auto max-w-6xl px-4 pb-24 pt-16 sm:pb-32 sm:pt-24">
        <div className="mx-auto max-w-3xl text-center">
          <p
            className="mb-4 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-widest"
            style={{ borderColor: BRAND.orange, color: BRAND.orange }}
          >
            <ShieldCheck className="size-3.5" aria-hidden /> 100% no navegador · sem upload · sem cadastro
          </p>
          <h1 className="text-4xl font-black leading-tight tracking-tight sm:text-5xl">
            Remova a voz da música e cante <span style={{ color: BRAND.orange }}>karaokê grátis</span>, sem enviar seu arquivo para ninguém
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed sm:text-lg" style={{ color: BRAND.muted }}>
            Separe voz, instrumental, bateria e baixo com IA rodando no seu próprio aparelho,
            ajuste tom e andamento para a sua voz e baixe o resultado. Grátis e ilimitado —
            porque nenhum servidor processa a sua música.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/app"
              className="rounded-xl px-6 py-3 text-base font-bold text-white"
              style={{ backgroundColor: BRAND.orange }}
            >
              Abrir o estúdio grátis
            </Link>
            <Link
              href="#como-funciona"
              className="rounded-xl border px-6 py-3 text-base font-semibold"
              style={{ borderColor: "#4A4038", color: BRAND.cream }}
            >
              Como funciona
            </Link>
          </div>
          <p className="mt-4 text-sm" style={{ color: BRAND.muted }}>
            MP3 · WAV · FLAC · OGG · M4A · MP4 — até 100 MB e 15 min por arquivo.
          </p>
        </div>
        </div>
      </section>

      {/* RECURSOS / INTENÇÕES */}
      <section aria-label="Recursos" className="mx-auto max-w-6xl px-4 pb-6">
        <h2 className="text-center text-2xl font-black sm:text-3xl">Do arquivo ao karaokê, num lugar só</h2>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {FEATURES.map((f) => (
            <article
              key={f.id}
              id={f.id}
              className="scroll-mt-20 rounded-2xl border p-5"
              style={{ backgroundColor: BRAND.graphiteSurface, borderColor: "#3A332E" }}
            >
              <f.icon className="size-6" style={{ color: BRAND.orange }} aria-hidden />
              <h3 className="mt-3 text-lg font-bold">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed" style={{ color: BRAND.muted }}>{f.text}</p>
            </article>
          ))}
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-4 py-8">
        <AdSlot />
      </div>

      {/* COMO FUNCIONA — onda roxa como fundo integrado da faixa, com véu
          grafite forte para ela acompanhar a identidade sem virar uma
          segunda paleta; topo e base fundem no grafite da página. */}
      <section id="como-funciona" className="relative isolate scroll-mt-20 overflow-hidden py-14">
        <div aria-hidden className="absolute inset-0 -z-10">
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url(${ONDA_ROXA})`, filter: "saturate(0.9) brightness(0.85)" }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, #26221F 0%, rgba(38,34,31,0.66) 22%, rgba(38,34,31,0.72) 78%, #26221F 100%)",
            }}
          />
        </div>
        <div className="mx-auto max-w-6xl px-4">
        <h2 className="text-center text-2xl font-black sm:text-3xl">Como funciona</h2>
        <ol className="mx-auto mt-8 grid max-w-4xl gap-4 sm:grid-cols-3">
          {[
            { n: "1", t: "Solte a música", d: "Arraste o áudio ou vídeo para o estúdio. O arquivo fica no seu aparelho — nada sobe para servidor." },
            { n: "2", t: "Separe no seu aparelho", d: "Escolha IA (qualidade) ou DSP (instantâneo). Em aparelho modesto, ligue o Modo leve e acompanhe o tempo restante." },
            { n: "3", t: "Cante e baixe", d: "Ajuste tom, andamento e guia vocal, confira a letra e exporte instrumental, karaokê ou stems em WAV/MP3/ZIP." },
          ].map((step) => (
            <li key={step.n} className="rounded-2xl border p-5" style={{ backgroundColor: "rgba(50,44,40,0.88)", borderColor: "#4A4038" }}>
              <span className="text-2xl font-black" style={{ color: BRAND.orange }}>{step.n}</span>
              <h3 className="mt-2 font-bold">{step.t}</h3>
              <p className="mt-1 text-sm leading-relaxed" style={{ color: BRAND.muted }}>{step.d}</p>
            </li>
          ))}
        </ol>
        <div className="mx-auto mt-8 grid max-w-4xl gap-4 sm:grid-cols-2">
          <p className="flex gap-3 rounded-2xl border p-5 text-sm leading-relaxed" style={{ backgroundColor: "rgba(38,34,31,0.78)", borderColor: "#4A4038", color: BRAND.muted }}>
            <Gauge className="size-5 shrink-0" style={{ color: BRAND.orange }} aria-hidden />
            Expectativa honesta: na primeira vez, o modelo de IA (cerca de 164 MB) é baixado e fica em cache.
            Em GPU integrada ou celular, a separação pode levar minutos — o app mostra o progresso e o tempo restante.
          </p>
          <p className="flex gap-3 rounded-2xl border p-5 text-sm leading-relaxed" style={{ backgroundColor: "rgba(38,34,31,0.78)", borderColor: "#4A4038", color: BRAND.muted }}>
            <MonitorSmartphone className="size-5 shrink-0" style={{ color: BRAND.orange }} aria-hidden />
            Seus projetos ficam salvos no próprio navegador e sobrevivem ao recarregar a página.
            Apagar os dados do site no navegador apaga os projetos — exporte o que quiser guardar.
          </p>
        </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="perguntas-frequentes" className="mx-auto max-w-3xl scroll-mt-20 px-4 py-10">
        <h2 className="text-center text-2xl font-black sm:text-3xl">Perguntas frequentes</h2>
        <div className="mt-8 space-y-3">
          {FAQ.map((item) => (
            <details key={item.q} className="rounded-2xl border p-5" style={{ backgroundColor: "rgba(50,44,40,0.88)", borderColor: "#4A4038" }}>
              <summary className="cursor-pointer font-bold">{item.q}</summary>
              <p className="mt-2 text-sm leading-relaxed" style={{ color: BRAND.muted }}>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* CTA FINAL — âncora compatível com links antigos /#app; onda
          arco-íris (fundo xadrez removido, composta sobre grafite)
          integrada como fundo da faixa inteira. */}
      <section id="app" className="relative isolate scroll-mt-20 overflow-hidden px-4 pb-20 pt-16 text-center">
        <div aria-hidden className="absolute inset-0 -z-10">
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{
              backgroundImage: `url(${ONDA_ARCOIRIS})`,
              filter: "saturate(1.05) brightness(0.82)",
            }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, #26221F 0%, rgba(38,34,31,0.55) 35%, rgba(38,34,31,0.72) 100%)",
            }}
          />
        </div>
        <h2 className="text-2xl font-black sm:text-3xl">Pronto para cantar no seu tom?</h2>
        <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed" style={{ color: BRAND.muted }}>
          Abra o estúdio, solte uma música que você tem direito de usar e separe em minutos — sem conta e sem upload.
        </p>
        <Link
          href="/app"
          className="mt-6 inline-block rounded-xl px-6 py-3 text-base font-bold text-white"
          style={{ backgroundColor: BRAND.orange }}
        >
          Entrar no estúdio
        </Link>
      </section>
    </SiteShell>
  );
}
