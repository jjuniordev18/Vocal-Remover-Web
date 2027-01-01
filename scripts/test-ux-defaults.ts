// Teste dos padrões de UX pedidos pelo Gomes (2027-01-01):
// 1) formato/ensemble/processar junto da fila; 2) autoProcess desmarcado;
// 3) motor de IA como padrão — preferência salva continua vencendo.
// Roda com: bun scripts/test-ux-defaults.ts
import { readFileSync } from 'node:fs';
import { DEFAULT_SETTINGS } from '../src/lib/types';

let passed = 0;
let failed = 0;
function check(label: string, cond: boolean) {
  if (cond) { passed++; } else { failed++; console.error(`FALHOU: ${label}`); }
}

// Padrões de fábrica (usuário novo / sem preferência salva)
check('motor padrão é IA (HTDemucs)', DEFAULT_SETTINGS.engine === 'ia');
check('processar automaticamente desmarcado', DEFAULT_SETTINGS.autoProcess === false);

// Preferência salva vence o padrão (mesma ordem do merge do persist em
// studio-store: { ...DEFAULT_SETTINGS, ...current, ...persisted })
const persisted = { engine: 'dsp' as const, autoProcess: true };
const merged = { ...DEFAULT_SETTINGS, ...persisted };
check('preferência salva de motor é respeitada', merged.engine === 'dsp');
check('preferência salva de autoProcess é respeitada', merged.autoProcess === true);

// Posicionamento: ProcessPanel entre a fila e o player, sem duplicar blocos
const page = readFileSync(new URL('../src/app/app/page.tsx', import.meta.url), 'utf8');
const queueAt = page.indexOf('<FileQueue />');
const processAt = page.indexOf('<ProcessPanel');
const playerAt = page.indexOf('<PlayerPanel />');
check('fila antes do painel de processar', queueAt >= 0 && queueAt < processAt);
check('painel de processar antes do player', processAt >= 0 && processAt < playerAt);

const panel = readFileSync(new URL('../src/components/uvr/control-panel.tsx', import.meta.url), 'utf8');
for (const marker of ['title="Formato de Saída"', 'Ensemble (avançado)', 'Iniciar Processamento']) {
  check(`bloco único: ${marker}`, panel.split(marker).length === 2);
}
const processPanelAt = panel.indexOf('export function ProcessPanel');
check('formato dentro do ProcessPanel', panel.indexOf('title="Formato de Saída"') > processPanelAt);
check('botão dentro do ProcessPanel', panel.indexOf('Iniciar Processamento') > processPanelAt);

console.log(`${passed} passaram, ${failed} falharam`);
if (failed > 0) process.exit(1);
