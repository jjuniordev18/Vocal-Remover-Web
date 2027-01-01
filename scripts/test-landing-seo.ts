/**
 * Testes estáticos da Fase 2 (landing/SEO base).
 * Rodar: bun scripts/test-landing-seo.ts
 * Confere rotas, metadados, privacidade honesta e ausência de código de anúncio.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean) => {
  if (ok) pass++;
  else {
    fail++;
    console.error(`FALHOU: ${name}`);
  }
};

for (const route of ["src/app/page.tsx", "src/app/app/page.tsx", "src/app/sobre/page.tsx", "src/app/privacidade/page.tsx", "src/app/contato/page.tsx", "src/app/sitemap.ts"]) {
  check(`rota existe: ${route}`, existsSync(join(root, route)));
}

const landing = read("src/app/page.tsx");
check("landing promete grátis/sem upload", /karaokê grátis/.test(landing) && /sem upload/.test(landing));
check("landing tem CTA para /app", landing.includes('href="/app"'));
check("landing tem JSON-LD WebApplication+FAQ", landing.includes("WebApplication") && landing.includes("FAQPage"));
check("landing tem canonical", landing.includes('canonical: "/"'));
check("landing imagem integrada como fundo (sem bloco solto)", landing.includes("backgroundImage") && landing.includes("/bg-hero.jpg") && !landing.includes("max-w-4xl overflow-hidden rounded-2xl border"));
check("landing hero full-bleed com véu grafite", landing.includes("relative isolate overflow-hidden") && landing.includes("linear-gradient(180deg, rgba(38,34,31")); 
check("landing sem código AdSense", !/adsbygoogle|pagead|ca-pub-/.test(landing));

const shell = read("src/components/site/site-shell.tsx");
check("AdSlot é só estrutura, sem script", shell.includes("data-ad-slot") && !/adsbygoogle|pagead|ca-pub-/.test(shell));
check("identidade grafite/laranja na casca", read("src/lib/site.ts").includes("#26221F") && read("src/lib/site.ts").includes("#E8742A"));

const privacidade = read("src/app/privacidade/page.tsx");
check("privacidade cita Hugging Face e jsDelivr", privacidade.includes("Hugging Face") && privacidade.includes("jsDelivr"));
check("privacidade não promete analytics/anúncio ativo", privacidade.includes("não exibe"));

const studio = read("src/app/app/page.tsx");
check("estúdio sem hero de marketing", !studio.includes("LandingHero"));
check("estúdio linka institucionais", studio.includes('href="/privacidade"') && studio.includes('href="/contato"'));
check("estúdio tem voltar para a página inicial no topo", studio.includes('aria-label="Voltar para a página inicial"') && studio.includes('href="/"'));

const manifest = JSON.parse(read("public/manifest.json"));
check("PWA abre no estúdio", manifest.start_url === "/app");
check("robots aponta sitemap", read("public/robots.txt").includes("sitemap.xml"));
check("sitemap lista institucionais e não o estúdio", (() => {
  const s = read("src/app/sitemap.ts");
  return s.includes("/sobre") && s.includes("/privacidade") && s.includes("/contato") && !s.includes("SITE_URL}/app");
})());
check("SW precache rotas novas", read("public/sw.js").includes("'/app'") && read("public/sw.js").includes("'/privacidade'"));

console.log(`landing/SEO: ${pass} passaram, ${fail} falharam`);
if (fail > 0) process.exit(1);
