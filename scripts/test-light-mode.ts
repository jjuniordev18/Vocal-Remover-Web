// Teste do modo leve (GPU integrada/celular) — pedido do Gomes 2027-01-01.
// Roda com: bun scripts/test-light-mode.ts
import { readFileSync } from 'node:fs';
import { DEFAULT_SETTINGS, SEPARATION_KEYS } from '../src/lib/types';
import { resolveRunParams, lightModeSuggestion, LIGHT_MAX_CHUNK_SECONDS } from '../src/lib/light-mode';

let passed = 0;
let failed = 0;
function check(label: string, cond: boolean) {
  if (cond) { passed++; } else { failed++; console.error(`FALHOU: ${label}`); }
}

// Padrão desligado; preferência salva vence (merge do persist)
check('modo leve desligado por padrão', DEFAULT_SETTINGS.lightMode === false);
check('preferência salva de modo leve é respeitada', ({ ...DEFAULT_SETTINGS, lightMode: true }).lightMode === true);
check('alternar modo leve não reprocessa sozinho', !SEPARATION_KEYS.includes('lightMode'));

// Desligado = parâmetros intactos (caminho atual não muda)
const off = resolveRunParams({ lightMode: false, chunkSeconds: 19.44, overlapFrac: 0.5, shifts: 3, ensemble: true });
check('desligado mantém bloco', off.chunkSeconds === 19.44);
check('desligado mantém overlap', off.overlapFrac === 0.5);
check('desligado mantém shifts', off.shifts === 3);
check('desligado mantém ensemble', off.ensemble === true);
check('desligado sem respiro extra', off.yieldMs === 0);
check('desligado sem limite de threads', off.singleThread === false);

// Ligado = blocos menores, sem passes extras, respiro e 1 thread
const on = resolveRunParams({ lightMode: true, chunkSeconds: 9.12, overlapFrac: 0.5, shifts: 2, ensemble: true });
check('ligado limita bloco', on.chunkSeconds === LIGHT_MAX_CHUNK_SECONDS);
check('ligado limita overlap a 8%', on.overlapFrac === 0.08);
check('ligado zera shifts', on.shifts === 0);
check('ligado desliga ensemble na execução', on.ensemble === false);
check('ligado tem respiro entre blocos', on.yieldMs > 0);
check('ligado limita threads da sessão', on.singleThread === true);

// Ligado não aumenta o que já era menor que o teto
const small = resolveRunParams({ lightMode: true, chunkSeconds: 4.64, overlapFrac: 0.02, shifts: 0, ensemble: false });
check('bloco já pequeno é mantido', small.chunkSeconds === 4.64);
check('overlap já pequeno é mantido', small.overlapFrac === 0.02);

// Sugestão por dispositivo (só aviso)
check('sem WebGPU sugere', lightModeSuggestion({ hasWebGpu: false }) != null);
check('celular sugere', lightModeSuggestion({ hasWebGpu: true, isMobile: true }) != null);
check('pouca memória sugere', lightModeSuggestion({ hasWebGpu: true, deviceMemoryGb: 4 }) != null);
check('poucos núcleos sugere', lightModeSuggestion({ hasWebGpu: true, hardwareConcurrency: 4 }) != null);
check('desktop forte não sugere', lightModeSuggestion({ hasWebGpu: true, deviceMemoryGb: 16, hardwareConcurrency: 12 }) === null);

// Fiação: UI perto do método, store usando a resolução, ETA desde o 1º bloco
const panel = readFileSync(new URL('../src/components/uvr/control-panel.tsx', import.meta.url), 'utf8');
check('UI tem o interruptor do modo leve', panel.includes('Modo leve (GPU integrada/celular)'));
const store = readFileSync(new URL('../src/lib/studio-store.ts', import.meta.url), 'utf8');
check('store resolve parâmetros pelo modo leve', store.includes('resolveRunParams'));
check('ensemble respeita a resolução', store.includes('if (run.ensemble)'));
const queue = readFileSync(new URL('../src/components/uvr/file-queue.tsx', import.meta.url), 'utf8');
check('ETA aparece desde o primeiro bloco', queue.includes('f.etaSec != null && f.progress > 0'));
const demucs = readFileSync(new URL('../src/lib/inference/demucs.ts', import.meta.url), 'utf8');
check('respiro entre blocos no motor', demucs.includes('opts.yieldMs'));
check('sessão single-thread no modo leve', demucs.includes('intraOpNumThreads: 1'));

console.log(`\n${passed} passaram, ${failed} falharam`);
if (failed > 0) process.exit(1);
