/**
 * Testes estáticos do fundo integrado em todo o app (2027-01-01).
 * Rodar: bun scripts/test-studio-bg.ts
 * Confere: onda escura como fundo de página inteira do estúdio e da
 * casca pública, onda azul como acento no player vazio, véu por tema
 * e ausência de backdrop-filter pesado no fundo.
 */
import { readFileSync } from "node:fs";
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

const images = read("src/lib/landing-images.ts");
check("ONDA_ESTUDIO embutida como data URI webp", /ONDA_ESTUDIO = "data:image\/webp;base64,/.test(images));
check("ONDA_AZUL embutida como data URI webp", /ONDA_AZUL = "data:image\/webp;base64,/.test(images));
check("licença das imagens registrada como pendente", images.includes("a confirmar com Gomes"));

const studio = read("src/app/app/page.tsx");
check("estúdio usa ONDA_ESTUDIO", studio.includes("ONDA_ESTUDIO"));
check("fundo do estúdio é fixo e cobre a viewport", studio.includes("fixed inset-0 -z-10 bg-cover bg-center"));
check("fundo do estúdio é decorativo (aria-hidden)", /aria-hidden\s*\n\s*className="pointer-events-none fixed inset-0/.test(studio));
check("véu do tema sobre a onda do estúdio", studio.includes("var(--studio-veil)"));
check("sem backdrop-filter no fundo do estúdio", !studio.includes('fixed inset-0 -z-10 bg-cover bg-center backdrop'));
check("sem rolagem horizontal no estúdio", studio.includes("overflow-x-clip"));

const player = read("src/components/uvr/player-panel.tsx");
check("player vazio usa ONDA_AZUL integrada ao card", player.includes("ONDA_AZUL") && player.includes("bg-cover bg-center"));
check("player vazio com véu do tema", player.includes("var(--studio-veil)"));

const shell = read("src/components/site/site-shell.tsx");
check("casca pública com mesma linguagem de fundo", shell.includes("ONDA_ESTUDIO") && shell.includes("fixed inset-0 -z-10"));

const css = read("src/app/globals.css");
check("véu do estúdio definido nos 4 temas", (css.match(/--studio-veil:/g) ?? []).length === 4);
check("cards translúcidos nos 4 temas", (css.match(/--bg-surface: rgba\(/g) ?? []).length === 4);

console.log(`test-studio-bg: ${pass} passaram, ${fail} falharam`);
if (fail > 0) process.exit(1);
