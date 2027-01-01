// ============================================================================
// Legendas karaokê — parser LRC/SRT, exportação e persistência local
// ============================================================================

/** Uma palavra com tempo (segundos) — karaokê palavra a palavra. */
export interface LyricWord {
  t: number;
  text: string;
}

/** Uma linha de letra com tempo (segundos). t = -1 significa "sem tempo" (aguardando marcação). */
export interface TimedLyric {
  t: number;
  /** Fim da linha (segundos), quando conhecido (Whisper/SRT/edição manual).
   *  Sem ele, o fim é inferido do início da próxima linha. */
  end?: number;
  text: string;
  /** Palavras com tempo — presente quando a linha veio da transcrição automática
   *  (Whisper). Permite o destaque palavra a palavra no overlay do player. */
  words?: LyricWord[];
}

/** Documento de letra de um arquivo de áudio. offset desloca a exibição (s). */
export interface LyricDoc {
  title?: string;
  lines: TimedLyric[];
  offset: number; // segundos; exibição usa position + offset
  hasTimes: boolean;
  /** true quando o usuário corrigiu texto/tempos à mão (Fase 4). Regerar a
   *  transcrição ou importar outra letra pede confirmação antes de apagar. */
  edited?: boolean;
  /** Origem da letra — só para a tela explicar o que ela é. */
  source?: 'whisper' | 'importada' | 'colada' | 'manual';
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

function tagToSec(m: string, ss: string, frac?: string): number {
  const mi = parseInt(m, 10);
  const si = parseInt(ss, 10);
  let fr = 0;
  if (frac) {
    // 1 dígito = décimos, 2 = centésimos, 3 = milissegundos
    if (frac.length === 1) fr = parseInt(frac, 10) / 10;
    else if (frac.length === 2) fr = parseInt(frac, 10) / 100;
    else fr = parseInt(frac, 10) / 1000;
  }
  return mi * 60 + si + fr;
}

function srtTimeToSec(s: string): number {
  const m = s.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return NaN;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10) + parseInt(m[4], 10) / 1000;
}

/**
 * Detecta automaticamente o formato (LRC, SRT ou texto puro) e devolve o documento.
 * Texto puro volta com hasTimes=false — os tempos são marcados no modo "Sincronizar".
 */
export function parseLyrics(raw: string): LyricDoc {
  const text = raw.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');

  // ---- SRT
  if (text.includes('-->')) {
    const lines: TimedLyric[] = [];
    for (const block of text.split(/\n{2,}/)) {
      const rows = block.split('\n').map((r) => r.trim()).filter(Boolean);
      const ti = rows.findIndex((r) => r.includes('-->'));
      if (ti < 0) continue;
      const [a, b] = rows[ti].split('-->');
      const t0 = srtTimeToSec(a);
      if (!isFinite(t0)) continue;
      const t1 = b ? srtTimeToSec(b) : NaN;
      const body = rows.slice(ti + 1).join(' ').trim();
      if (body) lines.push({ t: t0, ...(isFinite(t1) && t1 > t0 ? { end: t1 } : {}), text: body });
    }
    if (lines.length) {
      lines.sort((x, y) => x.t - y.t);
      return { lines, offset: 0, hasTimes: true };
    }
  }

  // ---- LRC
  TIME_TAG.lastIndex = 0;
  if (TIME_TAG.test(text)) {
    const lines: TimedLyric[] = [];
    let title: string | undefined;
    let offsetSec = 0;
    for (const row of text.split('\n')) {
      const meta = row.match(/^\[(ti|ar|al|by|re|ve|au|offset):(.*)\]\s*$/);
      if (meta) {
        if (meta[1] === 'ti') title = meta[2].trim();
        else {
          const ms = parseFloat(meta[2]);
          if (isFinite(ms)) offsetSec = -ms / 1000; // LRC: + desloca para mais cedo
        }
        continue;
      }
      let lastEnd = 0;
      TIME_TAG.lastIndex = 0;
      let m: RegExpExecArray | null;
      const times: number[] = [];
      while ((m = TIME_TAG.exec(row))) {
        if (m.index !== lastEnd) break; // tags não estão no início — não é linha LRC
        times.push(tagToSec(m[1], m[2], m[3]));
        lastEnd = m.index + m[0].length;
      }
      const rest = row.slice(lastEnd);
      // LRC melhorado (A2): tags <mm:ss.xx> por palavra viram words[] de verdade.
      const words: LyricWord[] = [];
      const wordRe = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g;
      let wm: RegExpExecArray | null;
      while ((wm = wordRe.exec(rest))) {
        const wtext = wm[4].trim();
        if (wtext) words.push({ t: tagToSec(wm[1], wm[2], wm[3]), text: wtext });
      }
      const body = rest.replace(WORD_TAG, '').replace(/\s+/g, ' ').trim();
      if (!times.length) {
        // Linha sem tag de tempo dentro de um texto LRC (ex.: refrão colado no
        // final): mantém como linha não-timed para o modo Sincronizar preencher.
        if (body) lines.push({ t: -1, text: body });
        continue;
      }
      for (const t of times) {
        // Com vários tempos (refrão repetido), as palavras só valem para o 1º.
        lines.push({ t, text: body, ...(words.length && t === times[0] ? { words } : {}) });
      }
    }
    if (lines.length) {
      // Timed em ordem; sem-tempo vão para o final (ordem original entre si)
      lines.sort((a, b) => (a.t < 0 ? 1 : 0) - (b.t < 0 ? 1 : 0) || a.t - b.t);
      return { title, lines, offset: offsetSec, hasTimes: true };
    }
  }

  // ---- Texto puro
  const lines: TimedLyric[] = text
    .split('\n')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => ({ t: -1, text: r }));
  return { lines, offset: 0, hasTimes: false };
}

/** Exporta como .lrc (tempos já com o offset aplicado). */
export function toLrc(doc: LyricDoc): string {
  const out: string[] = [];
  if (doc.title) out.push(`[ti:${doc.title}]`);
  out.push('[re:Vocal Remover Web]');
  const tag = (t: number): string => {
    const totalCs = Math.max(0, Math.round(t * 100));
    const mi = Math.floor(totalCs / 6000);
    const si = Math.floor((totalCs % 6000) / 100);
    const cs = totalCs % 100;
    return `[${String(mi).padStart(2, '0')}:${String(si).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`;
  };
  const wordTag = (t: number): string => `<${tag(t).slice(1, -1)}>`;

  for (const l of doc.lines) {
    const t = l.t + doc.offset;
    if (l.t < 0 || !isFinite(t)) {
      out.push(l.text);
      continue;
    }
    // LRC melhorado (A2): com palavras cronometradas, emite tags <mm:ss.xx> por palavra
    if (l.words && l.words.length) {
      const body = l.words
        .map((w) => `${wordTag(Math.max(0, w.t + doc.offset))}${w.text}`)
        .join(' ');
      out.push(`${tag(t)}${body}`);
      continue;
    }
    out.push(`${tag(t)}${l.text}`);
  }
  return out.join('\n') + '\n';
}

/** Fim efetivo da linha i: end explícito, senão início da próxima linha com
 *  tempo, senão a duração da música, senão t + 3 s. null se a linha não tem tempo. */
export function lineEndSec(lines: TimedLyric[], i: number, durationSec?: number): number | null {
  const l = lines[i];
  if (!l || l.t < 0) return null;
  if (l.end !== undefined && isFinite(l.end) && l.end > l.t) return l.end;
  for (let j = i + 1; j < lines.length; j++) {
    if (lines[j].t > l.t) return lines[j].t;
  }
  if (durationSec !== undefined && isFinite(durationSec) && durationSec > l.t) return durationSec;
  return l.t + 3;
}

function srtTag(t: number): string {
  const totalMs = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(totalMs / 3600000);
  const mi = Math.floor((totalMs % 3600000) / 60000);
  const si = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(mi)}:${p(si)},${p(ms, 3)}`;
}

/** Exporta como .srt (tempos já com o offset aplicado; linhas sem tempo ou
 *  vazias — trecho instrumental — ficam fora, como manda o formato). */
export function toSrt(doc: LyricDoc, durationSec?: number): string {
  const out: string[] = [];
  let n = 0;
  doc.lines.forEach((l, i) => {
    if (l.t < 0 || !l.text.trim()) return;
    const start = Math.max(0, l.t + doc.offset);
    const endRaw = lineEndSec(doc.lines, i, durationSec);
    let end = endRaw !== null ? endRaw + doc.offset : start + 2;
    if (!(end > start)) end = start + 2;
    // Legenda curta demais pisca na tela: mínimo de 0,5 s.
    if (end - start < 0.5) end = start + 0.5;
    n++;
    out.push(`${n}\n${srtTag(start)} --> ${srtTag(end)}\n${l.text.trim()}`);
  });
  return out.length ? out.join('\n\n') + '\n' : '';
}

/** Exporta a letra em texto puro, um verso por linha (sem tempos). */
export function toTxt(doc: LyricDoc): string {
  const lines = doc.lines.map((l) => l.text.trim()).filter(Boolean);
  return lines.length ? lines.join('\n') + '\n' : '';
}

/** Reescala todos os tempos para um andamento (tempoRate) diferente — a letra
 *  exportada continua sincronizada com o áudio exportado na Fase 1. */
export function scaleLyricsTempo(doc: LyricDoc, tempoRate: number): LyricDoc {
  if (!isFinite(tempoRate) || tempoRate <= 0 || tempoRate === 1) return doc;
  return {
    ...doc,
    offset: doc.offset / tempoRate,
    lines: doc.lines.map((l) => ({
      ...l,
      t: l.t >= 0 ? l.t / tempoRate : l.t,
      ...(l.end !== undefined ? { end: l.end / tempoRate } : {}),
      ...(l.words ? { words: l.words.map((w) => ({ ...w, t: w.t / tempoRate })) } : {}),
    })),
  };
}

// ---------------------------------------------------------------- edição (Fase 4)

/** Distribui as palavras do texto pelo intervalo [start, end) em proporção ao
 *  tamanho de cada palavra. É aproximação honesta: serve para o destaque
 *  palavra a palavra quando não há timestamps reais de palavra. */
export function redistributeWords(text: string, start: number, end: number): LyricWord[] {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (!parts.length || !(end > start)) return [];
  const weights = parts.map((p) => p.length + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  const out: LyricWord[] = [];
  let acc = 0;
  parts.forEach((p, i) => {
    out.push({ t: start + ((end - start) * acc) / total, text: p });
    acc += weights[i];
  });
  return out;
}

/** Palavras da linha para o destaque: as reais (Whisper) quando existem;
 *  senão, estimativa proporcional dentro do intervalo da linha. */
export function wordsForLine(lines: TimedLyric[], i: number, durationSec?: number): LyricWord[] {
  const l = lines[i];
  if (!l || l.t < 0) return [];
  if (l.words && l.words.length) return l.words;
  const end = lineEndSec(lines, i, durationSec);
  return end !== null ? redistributeWords(l.text, l.t, end) : [];
}

function markEdited(doc: LyricDoc, lines: TimedLyric[]): LyricDoc {
  return { ...doc, lines, edited: true, hasTimes: lines.some((l) => l.t >= 0) };
}

/** Corrige o texto de uma linha mantendo os tempos. As palavras são
 *  redistribuídas no intervalo da linha (o texto novo não herda os tempos
 *  palavra a palavra do texto antigo — seria mentira de sincronia). */
export function editLineText(doc: LyricDoc, i: number, text: string, durationSec?: number): LyricDoc {
  if (i < 0 || i >= doc.lines.length) return doc;
  const lines = doc.lines.map((l, j) => {
    if (j !== i) return l;
    const clean = text.replace(/\s+/g, ' ').trim();
    if (l.t < 0) return { ...l, text: clean, words: undefined };
    const end = lineEndSec(doc.lines, i, durationSec) ?? l.t + 3;
    const words = redistributeWords(clean, l.t, end);
    return { ...l, text: clean, ...(words.length ? { words } : { words: undefined }) };
  });
  return markEdited(doc, lines);
}

/** Ajusta início/fim de uma linha. As palavras acompanham proporcionalmente
 *  (mapeadas do intervalo antigo para o novo). */
export function setLineTimes(
  doc: LyricDoc,
  i: number,
  start: number,
  end: number,
  durationSec?: number
): LyricDoc {
  if (i < 0 || i >= doc.lines.length || !isFinite(start) || !isFinite(end)) return doc;
  const s = Math.max(0, start);
  const e = Math.max(s + 0.1, end);
  const lines = doc.lines.map((l, j) => {
    if (j !== i) return l;
    const oldStart = l.t >= 0 ? l.t : s;
    const oldEnd = lineEndSec(doc.lines, i, durationSec) ?? oldStart + 3;
    let words = l.words;
    if (words && words.length && oldEnd > oldStart) {
      words = words.map((w) => ({
        ...w,
        t: s + ((w.t - oldStart) / (oldEnd - oldStart)) * (e - s),
      }));
    } else {
      const rw = redistributeWords(l.text, s, e);
      words = rw.length ? rw : undefined;
    }
    return { ...l, t: s, end: e, ...(words ? { words } : { words: undefined }) };
  });
  // Mantém a ordem cronológica depois do ajuste.
  lines.sort((a, b) => (a.t < 0 ? 1 : 0) - (b.t < 0 ? 1 : 0) || a.t - b.t);
  return markEdited(doc, lines);
}

/** Insere uma linha vazia (trecho sem letra / verso novo) depois da linha i. */
export function insertLineAfter(doc: LyricDoc, i: number, durationSec?: number): LyricDoc {
  if (i < 0 || i >= doc.lines.length) return doc;
  const cur = doc.lines[i];
  const end = lineEndSec(doc.lines, i, durationSec);
  const t = cur.t >= 0 ? (end !== null ? Math.min(end, cur.t + 0.1) : cur.t + 0.1) : -1;
  const lines = [...doc.lines];
  lines.splice(i + 1, 0, { t, text: '' });
  return markEdited(doc, lines);
}

export function removeLine(doc: LyricDoc, i: number): LyricDoc {
  if (i < 0 || i >= doc.lines.length) return doc;
  return markEdited(doc, doc.lines.filter((_, j) => j !== i));
}

export interface AlignResult {
  doc: LyricDoc;
  /** 'exato': mesmo nº de versos, tempos reaproveitados um a um.
   *  'aproximado': nº diferente, tempos interpolados — conferir no preview. */
  mode: 'exato' | 'aproximado';
  pastedCount: number;
  timedCount: number;
}

/**
 * Cola a letra própria (texto puro, um verso por linha) sobre os tempos que
 * já existem (Whisper/importada). Mesmo nº de versos = troca só o texto.
 * Nº diferente = interpola os inícios pela densidade da letra atual —
 * aproximação declarada, para conferir e ajustar linha a linha depois.
 * Retorna null se não há tempos para alinhar ou nada foi colado.
 */
export function alignPastedLyrics(doc: LyricDoc, raw: string, durationSec?: number): AlignResult | null {
  const pasted = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((r) => r.replace(WORD_TAG, '').replace(TIME_TAG, '').trim())
    .filter(Boolean);
  TIME_TAG.lastIndex = 0;
  const timedIdx = doc.lines.map((l, i) => (l.t >= 0 ? i : -1)).filter((i) => i >= 0);
  if (!pasted.length || !timedIdx.length) return null;

  if (pasted.length === timedIdx.length) {
    const byIndex = new Map(timedIdx.map((lineIdx, k) => [lineIdx, pasted[k]]));
    let next: LyricDoc = { ...doc };
    for (const [lineIdx, text] of byIndex) next = editLineText(next, lineIdx, text, durationSec);
    return { doc: { ...next, edited: true, source: 'colada' }, mode: 'exato', pastedCount: pasted.length, timedCount: timedIdx.length };
  }

  const timed = timedIdx.map((i) => doc.lines[i]);
  const lastEnd = lineEndSec(doc.lines, timedIdx[timedIdx.length - 1], durationSec) ?? timed[timed.length - 1].t + 3;
  const startAt = (k: number): number => {
    if (pasted.length === 1 || timed.length === 1) return timed[0].t;
    const pos = (k / (pasted.length - 1)) * (timed.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(timed.length - 1, lo + 1);
    return timed[lo].t + (timed[hi].t - timed[lo].t) * (pos - lo);
  };
  const lines: TimedLyric[] = pasted.map((text, k) => {
    const t = startAt(k);
    const end = k + 1 < pasted.length ? Math.max(t + 0.1, startAt(k + 1)) : Math.max(t + 0.1, lastEnd);
    const words = redistributeWords(text, t, end);
    return { t, end, text, ...(words.length ? { words } : {}) };
  });
  return {
    doc: { ...doc, lines, hasTimes: true, edited: true, source: 'colada' },
    mode: 'aproximado',
    pastedCount: pasted.length,
    timedCount: timedIdx.length,
  };
}

/** "1:23.4" / "1:23" / "83.4" → segundos. null se não entender. */
export function parseTimeInput(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  if (!s) return null;
  const m = s.match(/^(?:(\d+):)?(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (!m) return null;
  const min = m[1] ? parseInt(m[1], 10) : 0;
  const sec = parseInt(m[2], 10);
  if (m[1] && sec >= 60) return null;
  const frac = m[3] ? parseInt(m[3], 10) / 10 ** m[3].length : 0;
  return min * 60 + sec + frac;
}

/** Segundos → "1:23.4" para os campos de tempo do editor. */
export function formatTimeInput(t: number): string {
  if (!isFinite(t) || t < 0) return '';
  const mi = Math.floor(t / 60);
  const si = t - mi * 60;
  return `${mi}:${si.toFixed(1).padStart(4, '0')}`;
}

/** Valida/sanitiza um documento de letra vindo de fora (projeto .json,
 *  localStorage, IndexedDB). Retorna null se não for uma letra utilizável. */
export function parseLyricDoc(value: unknown): LyricDoc | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<LyricDoc>;
  if (!Array.isArray(v.lines) || !v.lines.length || v.lines.length > 2000) return null;
  const lines: TimedLyric[] = [];
  for (const raw of v.lines) {
    if (!raw || typeof raw !== 'object') return null;
    const l = raw as Partial<TimedLyric>;
    if (typeof l.text !== 'string' || typeof l.t !== 'number' || !isFinite(l.t)) return null;
    const line: TimedLyric = { t: l.t < 0 ? -1 : l.t, text: l.text.slice(0, 500) };
    if (typeof l.end === 'number' && isFinite(l.end) && l.end > line.t && line.t >= 0) line.end = l.end;
    if (Array.isArray(l.words)) {
      const words = l.words
        .filter(
          (w): w is LyricWord =>
            !!w && typeof w === 'object' && typeof w.text === 'string' && typeof w.t === 'number' && isFinite(w.t) && w.t >= 0
        )
        .slice(0, 200)
        .map((w) => ({ t: w.t, text: w.text.slice(0, 100) }));
      if (words.length) line.words = words;
    }
    lines.push(line);
  }
  const offset = typeof v.offset === 'number' && isFinite(v.offset) ? Math.max(-30, Math.min(30, v.offset)) : 0;
  const source =
    v.source === 'whisper' || v.source === 'importada' || v.source === 'colada' || v.source === 'manual'
      ? v.source
      : undefined;
  return {
    ...(typeof v.title === 'string' && v.title ? { title: v.title.slice(0, 200) } : {}),
    lines,
    offset,
    hasTimes: lines.some((l) => l.t >= 0),
    ...(v.edited === true ? { edited: true } : {}),
    ...(source ? { source } : {}),
  };
}

/** Índice da linha ativa em `tEff` (= position + offset), ou -1 antes da 1ª. */
export function activeLineIndex(lines: TimedLyric[], tEff: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t >= 0 && lines[i].t <= tEff) idx = i;
    else if (lines[i].t > tEff) break;
  }
  return idx;
}

// ---------------------------------------------------------------- persistência

const KEY_PREFIX = 'uvr-lyrics:';

function localKey(fileName: string): string {
  return KEY_PREFIX + fileName;
}

export function loadLyricsFromLocal(fileName: string): LyricDoc | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(localKey(fileName));
    if (!raw) return null;
    return parseLyricDoc(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveLyricsToLocal(fileName: string, doc: LyricDoc | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (doc) localStorage.setItem(localKey(fileName), JSON.stringify(doc));
    else localStorage.removeItem(localKey(fileName));
  } catch {
    // quota cheia / modo privado — segue sem persistir
  }
}
