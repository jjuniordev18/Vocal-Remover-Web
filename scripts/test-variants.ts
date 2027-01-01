// Teste do bug "sumiu a opção de só a voz" (Gomes, 2027-01-01):
// "Apenas Vozes" + "Apenas Instrumental" marcados juntos anulavam as duas
// variantes principais — a música concluía só com Bateria/Baixo/Outros.
// Roda com: bun scripts/test-variants.ts
import { readFileSync } from 'node:fs';
import {
  sanitizeOnlyFlags,
  wantedMainVariants,
  repairAvailable,
  availableFromVariants,
} from '../src/lib/variants';

let passed = 0;
let failed = 0;
function check(label: string, cond: boolean) {
  if (cond) { passed++; } else { failed++; console.error(`FALHOU: ${label}`); }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// --- exclusividade dos "apenas"
check('marcar Apenas Vozes desmarca Apenas Instrumental',
  eq(sanitizeOnlyFlags({ onlyVocals: true, onlyInstrumental: true }, { onlyVocals: true }),
     { onlyVocals: true, onlyInstrumental: false }));
check('marcar Apenas Instrumental desmarca Apenas Vozes',
  eq(sanitizeOnlyFlags({ onlyVocals: true, onlyInstrumental: true }, { onlyInstrumental: true }),
     { onlyVocals: false, onlyInstrumental: true }));
check('estado salvo contraditório (ambos) é anulado',
  eq(sanitizeOnlyFlags({ onlyVocals: true, onlyInstrumental: true }),
     { onlyVocals: false, onlyInstrumental: false }));
check('um só marcado é respeitado',
  eq(sanitizeOnlyFlags({ onlyVocals: true, onlyInstrumental: false }),
     { onlyVocals: true, onlyInstrumental: false }));
check('nenhum marcado é respeitado',
  eq(sanitizeOnlyFlags({ onlyVocals: false, onlyInstrumental: false }),
     { onlyVocals: false, onlyInstrumental: false }));

// --- o que o processamento materializa
check('ambos marcados: gera voz E instrumental (nunca nenhum)',
  eq(wantedMainVariants({ onlyVocals: true, onlyInstrumental: true, karaoke: false }),
     { vocals: true, instrumental: true }));
check('padrão: gera voz e instrumental',
  eq(wantedMainVariants({ onlyVocals: false, onlyInstrumental: false, karaoke: false }),
     { vocals: true, instrumental: true }));
check('apenas vozes: só voz',
  eq(wantedMainVariants({ onlyVocals: true, onlyInstrumental: false, karaoke: false }),
     { vocals: true, instrumental: false }));
check('apenas instrumental: só instrumental',
  eq(wantedMainVariants({ onlyVocals: false, onlyInstrumental: true, karaoke: false }),
     { vocals: false, instrumental: true }));

// --- variantes após processar (motor IA, 4 stems)
const buf = {};
check('IA completo: Original, Vozes, Instrumental, Karaokê, Bateria, Baixo, Outros',
  eq(availableFromVariants({ vocals: buf, instrumental: buf, drums: buf, bass: buf, other: buf }, 'ia'),
     ['original', 'vocals', 'instrumental', 'karaoke', 'drums', 'bass', 'other']));
check('sem 4 stems: Original, Vozes, Instrumental, Karaokê',
  eq(availableFromVariants({ vocals: buf, instrumental: buf }, 'ia'),
     ['original', 'vocals', 'instrumental', 'karaoke']));

// --- projeto salvo no estado quebrado (print do Gomes) volta sem reprocessar
check('salvo quebrado IA: Vozes/Instrumental/Karaokê voltam como deriváveis',
  eq(repairAvailable(['original', 'drums', 'bass', 'other'],
       { drums: buf, bass: buf, other: buf }, 'ia'),
     ['original', 'vocals', 'instrumental', 'karaoke', 'drums', 'bass', 'other']));
check('salvo quebrado DSP: partição HPSS não deriva voz (sem inventar variante)',
  eq(repairAvailable(['original', 'drums', 'bass', 'other'],
       { drums: buf, bass: buf, other: buf }, 'dsp'),
     ['original', 'drums', 'bass', 'other']));
check('chave salva sem dados é descartada (botão morto)',
  eq(repairAvailable(['original', 'vocals', 'custom'], {}, 'ia'), ['original']));
check('custom materializado é mantido no fim',
  eq(repairAvailable(['original', 'custom'], { vocals: buf, instrumental: buf, custom: buf }, 'ia'),
     ['original', 'vocals', 'instrumental', 'karaoke', 'custom']));

// --- fiação no código real (store + player usam as regras)
const store = readFileSync(new URL('../src/lib/studio-store.ts', import.meta.url), 'utf8');
check('store sanitiza os "apenas" no setSettings', store.includes('sanitizeOnlyFlags({ ...prev, ...patch }, patch)'));
check('store sanitiza preferência salva no merge do persist', store.includes('sanitizeOnlyFlags(merged)'));
check('processamento usa wantedMainVariants', store.includes('wantedMainVariants(settings)'));
check('restauração repara available salvo', store.includes('repairAvailable(rec.available, variants, rec.engineUsed)'));
check('ensureVariant deriva vozes (original − instrumental)', store.includes("if (key === 'vocals')"));
const player = readFileSync(new URL('../src/components/uvr/player-panel.tsx', import.meta.url), 'utf8');
check('player monta botões da lista reparada', player.includes('repairAvailable(file.available, file.variants, file.engineUsed)'));

console.log(`${passed} passaram, ${failed} falharam`);
if (failed > 0) process.exit(1);
