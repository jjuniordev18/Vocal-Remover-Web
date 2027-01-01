// Teste da Fase 4 (letra confiável): edição, alinhamento de letra colada,
// exportação LRC/SRT/TXT, reescala por andamento e validação.
// Roda com: bun scripts/test-lyrics.ts
import {
  alignPastedLyrics,
  editLineText,
  formatTimeInput,
  insertLineAfter,
  lineEndSec,
  parseLyricDoc,
  parseLyrics,
  parseTimeInput,
  redistributeWords,
  removeLine,
  scaleLyricsTempo,
  setLineTimes,
  toLrc,
  toSrt,
  toTxt,
  wordsForLine,
  type LyricDoc,
} from '../src/lib/lyrics';
import { groupWordsIntoLines } from '../src/lib/whisper-core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let passed = 0;
let failed = 0;
function check(label: string, cond: boolean) {
  if (cond) { passed++; } else { failed++; console.error(`FALHOU: ${label}`); }
}
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

const base: LyricDoc = {
  title: 'Teste',
  offset: 0,
  hasTimes: true,
  source: 'whisper',
  lines: [
    { t: 10, end: 14, text: 'primeiro verso aqui', words: [
      { t: 10, text: 'primeiro' }, { t: 11.5, text: 'verso' }, { t: 13, text: 'aqui' },
    ] },
    { t: 15, end: 19, text: 'segundo verso', words: [
      { t: 15, text: 'segundo' }, { t: 17, text: 'verso' },
    ] },
    { t: 25, text: 'refrao final' },
  ],
};

// --- fim de linha inferido
check('end explícito vence', lineEndSec(base.lines, 0) === 14);
check('sem end, usa próxima linha', lineEndSec([{ t: 1, text: 'a' }, { t: 5, text: 'b' }], 0) === 5);
check('última sem end usa duração', lineEndSec(base.lines, 2, 30) === 30);
check('última sem end nem duração: t+3', lineEndSec(base.lines, 2) === 28);
check('linha sem tempo: null', lineEndSec([{ t: -1, text: 'a' }], 0) === null);

// --- Whisper: linha nasce com end da última palavra
const grouped = groupWordsIntoLines([
  { text: 'oi', start: 1, end: 1.4 },
  { text: 'mundo', start: 1.5, end: 2.2 },
]);
check('groupWordsIntoLines guarda end', grouped.length === 1 && grouped[0].end === 2.2 && grouped[0].t === 1);

// --- editar texto mantém tempos e redistribui palavras
const edited = editLineText(base, 0, 'verso corrigido agora mesmo');
check('edição marca edited', edited.edited === true);
check('edição mantém início/fim', edited.lines[0].t === 10 && edited.lines[0].end === 14);
check('palavras redistribuídas dentro da linha',
  !!edited.lines[0].words && edited.lines[0].words.length === 4 &&
  edited.lines[0].words[0].t === 10 && edited.lines[0].words[3].t < 14);
check('outras linhas intactas', edited.lines[1].text === 'segundo verso');
const emptied = editLineText(base, 1, '   ');
check('linha vazia = trecho sem letra, sem palavras', emptied.lines[1].text === '' && !emptied.lines[1].words);

// --- ajustar tempos mapeia palavras proporcionalmente
const retimed = setLineTimes(base, 0, 20, 28);
const rw = retimed.lines.find((l) => l.text === 'primeiro verso aqui');
check('setLineTimes aplica início/fim', !!rw && rw.t === 20 && rw.end === 28);
check('palavra do meio acompanha proporcional (11.5 em 10-14 -> 23 em 20-28)',
  !!rw?.words && near(rw.words[1].t, 23));
check('ordem cronológica mantida após ajuste', retimed.lines[0].t <= retimed.lines[1].t);
const clamped = setLineTimes(base, 0, -5, -1);
check('tempos negativos são presos em 0', clamped.lines.some((l) => l.t === 0 && (l.end ?? 0) >= 0.1));

// --- inserir/apagar linha
const inserted = insertLineAfter(base, 0);
check('inserir linha vazia depois', inserted.lines.length === 4 && inserted.lines[1].text === '');
check('apagar linha', removeLine(base, 1).lines.length === 2);

// --- colar letra própria: mesmo nº de versos = exato
const exact = alignPastedLyrics(base, 'letra certa um\nletra certa dois\nletra certa tres');
check('alinhamento exato reconhecido', exact?.mode === 'exato');
check('exato mantém tempos', !!exact && exact.doc.lines[0].t === 10 && exact.doc.lines[2].t === 25);
check('exato troca textos e marca colada/editada',
  !!exact && exact.doc.lines[1].text === 'letra certa dois' && exact.doc.edited === true && exact.doc.source === 'colada');

// --- colar letra própria: nº diferente = aproximado interpolado
const approx = alignPastedLyrics(base, 'um\ndois\ntres\nquatro\ncinco', 30);
check('alinhamento aproximado reconhecido', approx?.mode === 'aproximado' && approx.doc.lines.length === 5);
check('aproximado começa no 1º tempo e termina no fim da última linha',
  !!approx && near(approx.doc.lines[0].t, 10) && near(approx.doc.lines[4].end ?? 0, 30));
check('aproximado é monotônico',
  !!approx && approx.doc.lines.every((l, i, a) => i === 0 || l.t >= a[i - 1].t));
check('sem tempos não alinha', alignPastedLyrics({ lines: [{ t: -1, text: 'x' }], offset: 0, hasTimes: false }, 'a\nb') === null);
check('nada colado não alinha', alignPastedLyrics(base, '  \n ') === null);

// --- exportação SRT
const srt = toSrt(base, 30);
check('SRT numerado com seta', srt.startsWith('1\n00:00:10,000 --> 00:00:14,000\nprimeiro verso aqui'));
check('SRT última linha usa duração', srt.includes('00:00:25,000 --> 00:00:30,000'));
const srtOffset = toSrt({ ...base, offset: 1.5 }, 30);
check('SRT aplica offset', srtOffset.includes('00:00:11,500 --> 00:00:15,500'));
const srtEmpty = toSrt(emptied, 30);
check('SRT pula trecho sem letra', !srtEmpty.includes('segundo') && srtEmpty.includes('2\n00:00:25,000'));
check('SRT de letra sem tempos é vazio', toSrt({ lines: [{ t: -1, text: 'x' }], offset: 0, hasTimes: false }) === '');

// --- exportação TXT e LRC (ida e volta)
check('TXT só versos', toTxt(base) === 'primeiro verso aqui\nsegundo verso\nrefrao final\n');
const lrc = toLrc(base);
check('LRC com palavras (A2)', lrc.includes('[00:10.00]<00:10.00>primeiro <00:11.50>verso <00:13.00>aqui'));
const roundTrip = parseLyrics(lrc);
check('LRC relido recupera linhas e palavras',
  roundTrip.lines.length === 3 && roundTrip.lines[0].words?.length === 3 &&
  roundTrip.lines[0].words[1].text === 'verso' && near(roundTrip.lines[0].words[1].t, 11.5));
const srtRound = parseLyrics(srt);
check('SRT relido recupera início e fim',
  srtRound.lines.length === 3 && srtRound.lines[0].t === 10 && srtRound.lines[0].end === 14);

// --- reescala por andamento (export sincronizado com o áudio ajustado)
const scaled = scaleLyricsTempo({ ...base, offset: 0.9 }, 0.9);
check('tempo 0,90x alonga os tempos', near(scaled.lines[0].t, 10 / 0.9) && near(scaled.offset, 1));
check('reescala end e palavras', near(scaled.lines[0].end ?? 0, 14 / 0.9) && near(scaled.lines[0].words?.[1].t ?? 0, 11.5 / 0.9));
check('tempo 1,00x não mexe', scaleLyricsTempo(base, 1) === base);
const srtScaled = toSrt(scaleLyricsTempo(base, 1.25), 24);
check('SRT reescalado 1,25x', srtScaled.includes('00:00:08,000 --> 00:00:11,200'));

// --- palavras estimadas para linha sem timestamps de palavra
const estimated = wordsForLine(base.lines, 2, 30);
check('estimativa proporcional gera palavras', estimated.length === 2 && estimated[0].t === 25 && estimated[1].t > 25 && estimated[1].t < 30);
check('palavras reais vencem a estimativa', wordsForLine(base.lines, 0)[1].t === 11.5);
check('redistributeWords vazio sem texto', redistributeWords('  ', 0, 5).length === 0);

// --- campos de tempo do editor
check('parseTimeInput m:ss.d', parseTimeInput('1:23.4') === 83.4);
check('parseTimeInput segundos puros', parseTimeInput('83,4') === 83.4);
check('parseTimeInput rejeita lixo', parseTimeInput('abc') === null && parseTimeInput('1:99') === null);
check('formatTimeInput', formatTimeInput(83.4) === '1:23.4' && formatTimeInput(5) === '0:05.0');

// --- validação de documento externo (projeto .json / localStorage / IndexedDB)
check('parseLyricDoc aceita válido e preserva edited',
  parseLyricDoc({ ...base, edited: true })?.edited === true);
check('parseLyricDoc rejeita lixo', parseLyricDoc(null) === null && parseLyricDoc({ lines: 'x' }) === null);
check('parseLyricDoc rejeita linha quebrada',
  parseLyricDoc({ lines: [{ t: '10', text: 'a' }], offset: 0 }) === null);
const sanitized = parseLyricDoc({
  lines: [{ t: 5, end: 3, text: 'a', words: [{ t: -1, text: 'x' }, { t: 5.5, text: 'y' }] }],
  offset: 999,
});
check('parseLyricDoc descarta end inválido, palavra negativa e prende offset',
  !!sanitized && sanitized.lines[0].end === undefined &&
  sanitized.lines[0].words?.length === 1 && sanitized.offset === 30);

// --- regressões de integração (texto do código)
const root = join(import.meta.dir, '..');
const panel = readFileSync(join(root, 'src/components/uvr/lyrics-panel.tsx'), 'utf8');
const store = readFileSync(join(root, 'src/lib/studio-store.ts'), 'utf8');
const projectDb = readFileSync(join(root, 'src/lib/project-db.ts'), 'utf8');
const project = readFileSync(join(root, 'src/lib/project.ts'), 'utf8');
check('painel confirma antes de apagar edição', panel.includes('confirmOverwriteEdited'));
check('painel exporta lrc/srt/txt reescalando pelo andamento',
  panel.includes("exportLyrics('srt')") && panel.includes('scaleLyricsTempo(doc, pt.tempoRate)'));
check('letra persiste no projeto IndexedDB', projectDb.includes('lyrics?: LyricDoc') && store.includes('st.lyrics[fileId]'));
check('projeto restaurado traz a letra', store.includes('parseLyricDoc(rec.lyrics)'));
check('projeto .json valida a letra', project.includes('parseLyricDoc(p.lyrics)'));

console.log(`\ntest-lyrics: ${passed} passaram, ${failed} falharam`);
if (failed) process.exit(1);
