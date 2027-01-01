/**
 * Constantes públicas do site (landing/SEO — Fase 2).
 *
 * A URL canônica definitiva planejada é o subdomínio karaoke do domínio do
 * Gomes; a execução de DNS/deploy depende de aprovação dele. Em qualquer
 * ambiente, NEXT_PUBLIC_SITE_URL sobrescreve (ex.: preview/local).
 */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://karaoke.juniorgomesdev.com.br"
).replace(/\/$/, "");

export const SITE_NAME = "Vocal Remover Web";

export const SITE_DESCRIPTION =
  "Remova a voz da música, separe instrumental e stems e cante karaokê grátis e ilimitado, 100% no navegador: sem upload, sem cadastro e sem enviar seus arquivos para servidor.";

export const CONTACT_EMAIL = "juniorgm18@gmail.com";

/** Identidade visual do Gomes (grafite quente + laranja queimado). */
export const BRAND = {
  graphite: "#26221F",
  graphiteDeep: "#1C1917",
  graphiteSurface: "#322C28",
  orange: "#E8742A",
  orangeHover: "#F08A45",
  cream: "#F5EFE8",
  muted: "#C9BBAE",
} as const;
