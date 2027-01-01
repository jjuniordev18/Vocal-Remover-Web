import Link from "next/link";
import { AudioLines } from "lucide-react";
import { BRAND, SITE_NAME } from "@/lib/site";
import { ONDA_ESTUDIO } from "@/lib/landing-images";

const NAV = [
  { href: "/#como-funciona", label: "Como funciona" },
  { href: "/sobre", label: "Sobre" },
  { href: "/privacidade", label: "Privacidade" },
  { href: "/contato", label: "Contato" },
] as const;

/**
 * Espaço reservado para anúncio futuro (AdSense) — apenas estrutura.
 * Nenhum script/código de anúncio é carregado; a ativação depende de
 * aprovação do Gomes e da revisão da conta/site. Fica fora do estúdio,
 * com altura mínima reservada para não empurrar o conteúdo (sem CLS)
 * e sem simular botão.
 */
export function AdSlot({ label = "Espaço reservado para anúncio" }: { label?: string }) {
  return (
    <aside
      aria-label={label}
      data-ad-slot="reservado-sem-codigo"
      className="mx-auto flex min-h-[120px] w-full max-w-3xl items-center justify-center rounded-xl border border-dashed px-4 py-6 text-center text-xs"
      style={{ borderColor: "#4A4038", color: BRAND.muted, backgroundColor: BRAND.graphiteDeep }}
    >
      {label} — nenhum anúncio ativo nesta fase.
    </aside>
  );
}

export function SiteHeader() {
  return (
    <header
      className="sticky top-0 z-40 border-b backdrop-blur"
      style={{ backgroundColor: "rgba(38,34,31,0.92)", borderColor: "#3A332E" }}
    >
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
        <Link href="/" className="flex items-center gap-2" aria-label={`${SITE_NAME} — página inicial`}>
          <AudioLines className="size-6" style={{ color: BRAND.orange }} aria-hidden />
          <span className="text-sm font-black uppercase tracking-wide" style={{ color: BRAND.cream }}>
            Vocal Remover Web
          </span>
        </Link>
        <nav aria-label="Navegação principal" className="ml-auto hidden items-center gap-5 text-sm md:flex">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="transition-opacity hover:opacity-80" style={{ color: BRAND.muted }}>
              {item.label}
            </Link>
          ))}
        </nav>
        <Link
          href="/app"
          className="ml-auto rounded-lg px-4 py-2 text-sm font-bold text-white transition-colors md:ml-2"
          style={{ backgroundColor: BRAND.orange }}
        >
          Abrir o estúdio
        </Link>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t" style={{ backgroundColor: BRAND.graphiteDeep, borderColor: "#3A332E" }}>
      <div className="mx-auto max-w-6xl px-4 py-8">
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-between">
          <p className="flex items-center gap-2 text-sm font-bold" style={{ color: BRAND.cream }}>
            <AudioLines className="size-4" style={{ color: BRAND.orange }} aria-hidden />
            {SITE_NAME}
          </p>
          <nav aria-label="Rodapé" className="flex flex-wrap items-center justify-center gap-4 text-sm">
            <Link href="/app" style={{ color: BRAND.muted }}>Estúdio</Link>
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} style={{ color: BRAND.muted }}>
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
        <p className="mt-4 text-center text-xs leading-relaxed" style={{ color: BRAND.muted }}>
          Separação de voz e karaokê 100% no navegador — nenhum áudio é enviado para servidores.
          Use apenas arquivos que você tem direito de usar.
        </p>
      </div>
    </footer>
  );
}

/** Casca das páginas públicas (landing e institucionais), na identidade grafite/laranja. */
export function SiteShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative isolate flex min-h-screen flex-col overflow-x-clip" style={{ backgroundColor: BRAND.graphite, color: BRAND.cream }}>
      {/* Mesma linguagem do estúdio: onda integrada de página inteira
          atrás do conteúdo, com véu grafite forte (discreta nas
          institucionais; as faixas da landing têm as próprias ondas). */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10 bg-cover bg-center"
        style={{
          backgroundImage: `linear-gradient(180deg, rgba(38,34,31,0.94) 0%, rgba(38,34,31,0.9) 45%, rgba(38,34,31,0.96) 100%), url(${ONDA_ESTUDIO})`,
        }}
      />
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}
