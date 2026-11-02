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
      const [a] = rows[ti].split('-->');
      const t0 = srtTimeToSec(a);
      if (!isFinite(t0)) continue;
      const body = rows.slice(ti + 1).join(' ').trim();
      if (body) lines.push({ t: t0, text: body });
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
      TIME_TAG.lastIndex = 0;
      const clean = row.replace(WORD_TAG, '');
      let lastEnd = 0;
      TIME_TAG.lastIndex = 0;
      let m: RegExpExecArray | null;
      const times: number[] = [];
      while ((m = TIME_TAG.exec(clean))) {
        if (m.index !== lastEnd) break; // tags não estão no início — não é linha LRC
        times.push(tagToSec(m[1], m[2], m[3]));
        lastEnd = m.index + m[0].length;
      }
      const body = clean.slice(lastEnd).trim();
      if (!times.length) {
        // Linha sem tag de tempo dentro de um texto LRC (ex.: refrão colado no
        // final): mantém como linha não-timed para o modo Sincronizar preencher.
        if (body) lines.push({ t: -1, text: body });
        continue;
      }
      for (const t of times) lines.push({ t, text: body });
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
    const mi = Math.floor(t / 60);
    const si = Math.floor(t % 60);
    const cs = Math.round((t - Math.floor(t)) * 100);
    const frac = cs >= 100 ? 99 : cs;
    return `[${String(mi).padStart(2, '0')}:${String(si).padStart(2, '0')}.${String(frac).padStart(2, '0')}]`;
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
    const doc = JSON.parse(raw) as LyricDoc;
    if (!doc || !Array.isArray(doc.lines) || !doc.lines.length) return null;
    return doc;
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
