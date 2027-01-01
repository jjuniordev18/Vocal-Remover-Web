// Regressão: "Cannot read properties of undefined (reading 'reduce')" na
// transcrição. Saída do Whisper em todos os formatos parciais possíveis,
// erro sempre em português e segmento nunca acima da janela de 30 s.
// Roda com: bun scripts/test-whisper-reduce.ts
import {
  parseWhisperOutput,
  friendlyTranscribeError,
  groupWordsIntoLines,
  planBoundaries,
} from '../src/lib/whisper-core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let passed = 0;
let failed = 0;
function check(label: string, cond: boolean) {
  if (cond) { passed++; } else { failed++; console.error(`FALHOU: ${label}`); }
}

// --- formatos de saída: nenhum pode quebrar
check('saída undefined -> vazio', parseWhisperOutput(undefined, 0, 10, true).words.length === 0);
check('saída null -> vazio', parseWhisperOutput(null, 0, 10, true).words.length === 0);
check('sem chunks e sem texto -> vazio', parseWhisperOutput({}, 0, 10, true).words.length === 0);
check('chunks null -> vazio', parseWhisperOutput({ chunks: null }, 0, 10, true).words.length === 0);
check('chunks vazio -> vazio', parseWhisperOutput({ chunks: [] }, 0, 10, true).words.length === 0);
check('chunk sem timestamp não quebra',
  parseWhisperOutput({ chunks: [{ text: 'oi' }] }, 5, 10, true).words[0]?.start === 5);
check('chunk timestamp nulls não quebra',
  parseWhisperOutput({ chunks: [{ text: 'oi', timestamp: [null, null] }] }, 5, 10, true).words.length === 1);
check('chunk sem texto é pulado',
  parseWhisperOutput({ chunks: [{ timestamp: [0, 1] }, { text: 'vai', timestamp: [1, 2] }] }, 0, 10, true).words.length === 1);
const wordOut = parseWhisperOutput(
  { text: 'oi mundo', chunks: [{ text: 'oi', timestamp: [0, 0.5] }, { text: 'mundo', timestamp: [0.6, 1.2] }] },
  10, 24, true);
check('palavra a palavra com offset', wordOut.words.length === 2 && wordOut.words[0].start === 10 && !wordOut.approximate);
const segOut = parseWhisperOutput(
  { chunks: [{ text: 'um verso inteiro aqui', timestamp: [2, 6] }] }, 0, 24, false);
check('verso vira palavras distribuídas', segOut.words.length === 4 && segOut.words[3].end <= 6.01);
const textOnly = parseWhisperOutput({ text: 'só texto sem tempo' }, 30, 12, false);
check('só texto: aproximado e dentro do segmento',
  textOnly.approximate && textOnly.words.length === 4 && textOnly.words[0].start === 30 && textOnly.words[3].end <= 42.01);

// --- agrupamento defensivo
check('groupWords undefined -> []', groupWordsIntoLines(undefined).length === 0);
check('groupWords null -> []', groupWordsIntoLines(null).length === 0);
check('groupWords item quebrado é pulado',
  groupWordsIntoLines([{ text: 'oi', start: 1, end: 2 }, { text: undefined as unknown as string, start: 2, end: 3 }]).length === 1);

// --- erro sempre em português acionável, nunca o cru em inglês
const reduceMsg = friendlyTranscribeError(new Error("Cannot read properties of undefined (reading 'reduce')"));
check('reduce vira português', /tente de novo/i.test(reduceMsg) && !/cannot|reduce/i.test(reduceMsg));
check('rede pede conferir conexão', /conexão/i.test(friendlyTranscribeError(new Error('Failed to fetch'))));
check('memória sugere Tiny', /Tiny/.test(friendlyTranscribeError(new Error('Out of memory'))));
check('cancelamento passa intacto', friendlyTranscribeError(new Error('__CANCEL__')) === '__CANCEL__');
check('erro desconhecido em inglês não vaza',
  !/something exploded/i.test(friendlyTranscribeError(new Error('something exploded badly'))));

// --- segmento nunca passa da janela do Whisper (30 s)
const mono = new Float32Array(16000 * 300).map((_, i) => Math.sin(i / 50) * (i % 16000 < 8000 ? 0.5 : 0.01));
const bounds = planBoundaries(mono);
let maxSeg = 0;
for (let i = 1; i < bounds.length; i++) maxSeg = Math.max(maxSeg, (bounds[i] - bounds[i - 1]) / 16000);
check(`maior segmento <= 28s (foi ${maxSeg.toFixed(1)}s)`, maxSeg <= 28.01);
check('limites monotônicos e cobrem tudo',
  bounds[0] === 0 && bounds[bounds.length - 1] === mono.length &&
  bounds.every((b, i) => i === 0 || b > bounds[i - 1]));

// --- worker: parcial aproveitado e erro amigável (checagem estrutural)
const worker = readFileSync(join(process.cwd(), 'src/lib/whisper.worker.ts'), 'utf8');
check('worker tenta 3 formas por segmento', worker.includes("return_timestamps: 'word'") && worker.includes('return_timestamps: true') && worker.includes('return_timestamps: false'));
check('worker pula segmento falho e continua', worker.includes('failedSegments') && worker.includes('letra veio parcial'));
check('worker manda erro amigável', worker.includes('friendlyTranscribeError(err)'));
const store = readFileSync(join(process.cwd(), 'src/lib/studio-store.ts'), 'utf8');
check('toast usa mensagem amigável', store.includes('friendlyTranscribeError(msg)'));

console.log(`test-whisper-reduce: ${passed} passaram, ${failed} falharam`);
if (failed) process.exit(1);
