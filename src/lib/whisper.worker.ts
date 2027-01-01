// ============================================================================
// Web Worker da transcrição — o Whisper (transformers.js + ONNX Runtime) roda
// AQUI, fora da thread principal: a UI nunca congela, o progresso anima e o
// cancelamento é instantâneo, mesmo com os modelos Base/Small.
// Protocolo:
//   main → worker : { type:'run', jobId, audio, model, language }
//                   { type:'cancel' }
//   worker → main : { type:'stage'|'log'|'progress'|'done'|'error', jobId, ... }
//
// Escada device/dtype (buildWhisperLadder): WebGPU → WASM q8 → WASM fp32.
// O fallback vale para a CRIAÇÃO do pipeline E para a INFERÊNCIA: se um
// segmento falha nas três formas (palavra/verso/texto) num device, o pipe
// é descartado e o MESMO segmento é refeito no próximo degrau. Era o buraco
// que fazia todos os segmentos falharem na GPU integrada/Brave: o pipe
// WebGPU criava, a inferência quebrava e ninguém caía para CPU.
// ============================================================================

import type { TimedLyric } from '@/lib/lyrics';
import {
  WHISPER_MODELS,
  WHISPER_LOAD_FAILED,
  WHISPER_INFER_FAILED,
  buildWhisperLadder,
  sanitizeAudioForWhisper,
  planBoundaries,
  groupWordsIntoLines,
  parseWhisperOutput,
  friendlyTranscribeError,
  type WhisperModelKey,
  type WhisperRung,
  type WhisperWord,
} from './whisper-core';

/** Escopo do worker (evita referenciar a lib DOM dentro do arquivo). */
const ctx = self as unknown as {
  postMessage: (msg: unknown) => void;
  onmessage: ((e: MessageEvent) => void) | null;
};

type ProgressEvent = { status: string; file?: string; loaded?: number; total?: number };

type WorkerReq =
  | { type: 'run'; jobId: number; audio: Float32Array; model: WhisperModelKey; language?: string; device?: 'webgpu' | 'wasm' }
  | { type: 'cancel' };

let cancelled = false;

interface PipelineLike {
  (audio: Float32Array, opts: Record<string, unknown>): Promise<{
    text?: string;
    chunks?: Array<{ text: string; timestamp: [number | null, number | null] }>;
  }>;
  dispose?: () => Promise<void> | void;
}

const post = (m: Record<string, unknown>) => ctx.postMessage(m);
const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

// ------------------------------------------------------------------ pipeline

let libPromise: Promise<{ pipeline: (...a: unknown[]) => Promise<PipelineLike>; env: { allowLocalModels: boolean; useBrowserCache: boolean } }> | null = null;

async function loadLib() {
  if (!libPromise) {
    libPromise = import('@huggingface/transformers').then((lib) => {
      lib.env.allowLocalModels = false;
      lib.env.useBrowserCache = true; // modelo fica em cache após o 1º download
      return lib as unknown as { pipeline: (...a: unknown[]) => Promise<PipelineLike>; env: { allowLocalModels: boolean; useBrowserCache: boolean } };
    });
  }
  return libPromise;
}

/** Pipe vivo + degraus já provados ruins nesta sessão do worker, para a
 *  próxima transcrição não insistir num device que já quebrou. */
let pipeSingleton: { key: string; pipe: PipelineLike; rung: WhisperRung } | null = null;
const badRungs = new Set<string>();

async function disposePipe() {
  if (!pipeSingleton) return;
  const { pipe } = pipeSingleton;
  pipeSingleton = null;
  try { await pipe.dispose?.(); } catch { /* descartar é best-effort */ }
}

/** Remove do Cache API os arquivos deste modelo (download truncado/corrompido
 *  em cache faz a criação falhar para sempre). Só o modelo do Whisper —
 *  caches do app e do HTDemucs ficam intactos. */
async function purgeModelCache(modelId: string, jobId: number): Promise<number> {
  let removed = 0;
  try {
    if (typeof caches === 'undefined') return 0;
    for (const name of await caches.keys()) {
      if (!/transformers/i.test(name)) continue;
      const cache = await caches.open(name);
      for (const req of await cache.keys()) {
        if (req.url.includes(modelId)) {
          if (await cache.delete(req)) removed++;
        }
      }
    }
  } catch { /* cache é otimização; sem ele o download refaz */ }
  if (removed) {
    post({ type: 'log', jobId, msg: `Cache do modelo Whisper limpo (${removed} arquivo(s)) — baixando de novo, o anterior podia estar corrompido.`, level: 'warn' });
  }
  return removed;
}

async function createPipe(modelKey: WhisperModelKey, rung: WhisperRung, jobId: number): Promise<PipelineLike> {
  const modelId = WHISPER_MODELS[modelKey].id;
  const key = `${modelId}:${rung.label}`;
  if (pipeSingleton && pipeSingleton.key === key) return pipeSingleton.pipe;
  await disposePipe();

  const { pipeline } = await loadLib();
  const fileProg = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (e: ProgressEvent) => {
    if (e.status === 'progress' && e.file && typeof e.loaded === 'number' && typeof e.total === 'number' && e.total > 0) {
      fileProg.set(e.file, { loaded: e.loaded, total: e.total });
      let loaded = 0;
      let total = 0;
      for (const v of fileProg.values()) {
        loaded += v.loaded;
        total += v.total;
      }
      post({ type: 'stage', jobId, stage: 'download', pct: total > 0 ? loaded / total : 0, statusText: `Baixando modelo Whisper (${WHISPER_MODELS[modelKey].size})…` });
    }
  };

  const attempt = () => pipeline('automatic-speech-recognition', modelId, {
    dtype: rung.dtype,
    device: rung.device,
    progress_callback,
  });

  post({ type: 'stage', jobId, stage: 'download', pct: 0, statusText: `Preparando modelo (${rung.label})…` });
  let pipe: PipelineLike;
  try {
    pipe = await attempt();
  } catch (e) {
    post({ type: 'log', jobId, msg: `Modelo não carregou em ${rung.label}: ${errText(e).slice(0, 400)}`, level: 'warn' });
    // Uma segunda chance com cache limpo: arquivo truncado em cache é
    // indistinguível de incompatibilidade até baixar de novo.
    const removed = await purgeModelCache(modelId, jobId);
    if (!removed) throw e;
    pipe = await attempt();
  }
  pipeSingleton = { key, pipe, rung };
  post({ type: 'log', jobId, msg: `Whisper pronto: ${WHISPER_MODELS[modelKey].id} em ${rung.label}.` });
  return pipe;
}

// ------------------------------------------------------------------ execução

async function run(jobId: number, rawAudio: Float32Array, modelKey: WhisperModelKey, language?: string, devicePref?: 'webgpu' | 'wasm') {
  const t0 = performance.now();

  const { audio, peak, rms, fixed } = sanitizeAudioForWhisper(rawAudio);
  post({
    type: 'log', jobId,
    msg: `Áudio p/ Whisper: ${(audio.length / 16000).toFixed(1)} s a 16 kHz mono, pico ${peak.toFixed(3)}, RMS ${rms.toFixed(4)}${fixed ? `, ${fixed} amostra(s) inválida(s) corrigida(s)` : ''}.`,
    ...(peak < 0.005 ? { level: 'warn' as const } : {}),
  });
  if (peak < 0.005) {
    post({ type: 'log', jobId, msg: 'Aviso: o áudio enviado ao Whisper está quase silencioso — se a letra vier vazia, transcreva a partir do áudio original.', level: 'warn' });
  }

  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  post({ type: 'log', jobId, msg: `Diagnóstico Whisper: WebGPU ${hasWebGpu ? 'presente' : 'ausente'} no worker; modelo ${modelKey}; idioma ${language ?? 'auto'}.` });
  const ladder = buildWhisperLadder(hasWebGpu, devicePref)
    .filter((r) => !badRungs.has(`${WHISPER_MODELS[modelKey].id}:${r.label}`));
  if (!ladder.length) throw new Error(WHISPER_LOAD_FAILED);

  // Sobe a escada até um pipe criar; criação falhando em todos = modelo
  // não carregou (distinto de inferência falhando, abaixo).
  let rungIdx = 0;
  let pipe: PipelineLike | null = null;
  let loadError: unknown = null;
  while (rungIdx < ladder.length && !pipe) {
    if (cancelled) throw new Error('__CANCEL__');
    try {
      pipe = await createPipe(modelKey, ladder[rungIdx], jobId);
    } catch (e) {
      loadError = e;
      badRungs.add(`${WHISPER_MODELS[modelKey].id}:${ladder[rungIdx].label}`);
      post({ type: 'log', jobId, msg: `Degrau ${ladder[rungIdx].label} indisponível na carga (${errText(e).slice(0, 300)})${rungIdx + 1 < ladder.length ? ` — tentando ${ladder[rungIdx + 1].label}.` : '.'}`, level: 'warn' });
      rungIdx++;
    }
  }
  if (!pipe) {
    post({ type: 'log', jobId, msg: `Modelo Whisper não carregou em nenhum device. Último erro original: ${errText(loadError).slice(0, 400)}`, level: 'error' });
    throw new Error(WHISPER_LOAD_FAILED);
  }

  post({ type: 'stage', jobId, stage: 'infer', pct: 0, statusText: `Transcrevendo (Whisper ${modelKey})…` });

  const boundaries = planBoundaries(audio);
  const nChunks = boundaries.length - 1;
  post({ type: 'log', jobId, msg: `Transcrição: ${nChunks} segmento(s) cortado(s) em pausas de energia mínima.` });

  const lang = language && language.length ? language : undefined;
  const allWords: WhisperWord[] = [];
  let wordLevel = true;
  let segmentsOnly = 0;
  let failedSegments = 0;
  let lastError: unknown = null;

  const attempts: Array<{ label: string; opts: Record<string, unknown>; word: boolean }> = [
    { label: 'palavra a palavra', opts: { return_timestamps: 'word' }, word: true },
    { label: 'por verso', opts: { return_timestamps: true }, word: false },
    { label: 'texto puro', opts: { return_timestamps: false }, word: false },
  ];

  for (let c = 0; c < nChunks; c++) {
    const s = boundaries[c];
    const e = boundaries[c + 1];
    const seg = audio.slice(s, e);
    const offset = s / 16000;
    const segSec = seg.length / 16000;

    let got: WhisperWord[] = [];
    let gotApproximate = false;
    let segmentError: unknown = null;

    // O segmento só é dado como perdido no ÚLTIMO degrau da escada.
    for (;;) {
      if (cancelled) throw new Error('__CANCEL__');
      post({ type: 'stage', jobId, stage: 'infer', pct: c / nChunks, statusText: `Transcrevendo ${c + 1}/${nChunks} (Whisper ${modelKey})…` });
      segmentError = null;

      for (const attempt of attempts) {
        try {
          const out = await pipe(seg, {
            ...attempt.opts,
            ...(lang ? { language: lang } : {}),
            task: 'transcribe',
          });
          const parsed = parseWhisperOutput(out, offset, segSec, attempt.word);
          if (parsed.words.length) {
            got = parsed.words;
            gotApproximate = parsed.approximate;
            if (!attempt.word || parsed.approximate) { wordLevel = false; segmentsOnly++; }
          }
          segmentError = null;
          break; // sucesso ou trecho sem voz: não tenta forma mais simples
        } catch (err) {
          if (errText(err).includes('__CANCEL__')) throw err;
          segmentError = err;
          post({ type: 'log', jobId, msg: `Segmento ${c + 1}/${nChunks} em ${ladder[rungIdx].label}: tentativa ${attempt.label} falhou — erro original: ${errText(err).slice(0, 400)}`, level: 'warn' });
        }
      }
      if (!segmentError || rungIdx + 1 >= ladder.length) break;

      // Inferência quebrada neste device: descarta o pipe e refaz o MESMO
      // segmento no próximo degrau (WebGPU → CPU). Não conta como falha.
      badRungs.add(`${WHISPER_MODELS[modelKey].id}:${ladder[rungIdx].label}`);
      post({ type: 'log', jobId, msg: `Inferência falhou em ${ladder[rungIdx].label} — descartando esse device e refazendo o segmento em ${ladder[rungIdx + 1].label}.`, level: 'warn' });
      await disposePipe();
      rungIdx++;
      try {
        pipe = await createPipe(modelKey, ladder[rungIdx], jobId);
      } catch (err) {
        segmentError = err;
        badRungs.add(`${WHISPER_MODELS[modelKey].id}:${ladder[rungIdx].label}`);
        post({ type: 'log', jobId, msg: `Modelo não carregou em ${ladder[rungIdx].label}: ${errText(err).slice(0, 400)}`, level: 'warn' });
        if (rungIdx + 1 >= ladder.length) break;
        rungIdx++;
        try {
          pipe = await createPipe(modelKey, ladder[rungIdx], jobId);
        } catch (err2) {
          segmentError = err2;
          break;
        }
      }
    }

    if (got.length) {
      allWords.push(...got);
      if (gotApproximate) {
        post({ type: 'log', jobId, msg: `Segmento ${c + 1}/${nChunks}: letra sem tempos do modelo — tempos estimados pelo trecho, confira no player.`, level: 'warn' });
      }
    } else if (segmentError) {
      failedSegments++;
      lastError = segmentError;
      post({ type: 'log', jobId, msg: `Segmento ${c + 1}/${nChunks} não transcreveu em nenhum device e foi pulado — o restante continua.`, level: 'warn' });
    } else {
      post({ type: 'log', jobId, msg: `Segmento ${c + 1}/${nChunks}: sem fala detectada (instrumental?).` });
    }
  }

  if (!allWords.length && failedSegments > 0) {
    post({ type: 'log', jobId, msg: `Transcrição falhou em todos os segmentos e devices. Último erro original: ${errText(lastError).slice(0, 500)}`, level: 'error' });
    throw new Error(WHISPER_INFER_FAILED);
  }
  if (failedSegments > 0) {
    post({ type: 'log', jobId, msg: `${failedSegments} segmento(s) falharam e foram pulados — a letra veio parcial, confira os buracos no player.`, level: 'warn' });
  }

  post({ type: 'stage', jobId, stage: 'infer', pct: 1, statusText: 'Organizando versos…' });
  const lines = groupWordsIntoLines(allWords);
  const secs = ((performance.now() - t0) / 1000).toFixed(0);
  post({ type: 'log', jobId, msg: `Transcrição concluída em ${secs} s em ${ladder[rungIdx].label} — ${lines.length} versos${wordLevel && !segmentsOnly ? ' (karaokê palavra a palavra)' : ''}.`, level: 'ok' });
  post({ type: 'done', jobId, lines, wordLevel } as { type: 'done'; jobId: number; lines: TimedLyric[]; wordLevel: boolean });
}

ctx.onmessage = (e: MessageEvent) => {
  const msg = e.data as WorkerReq;
  if (msg.type === 'cancel') {
    cancelled = true;
    return;
  }
  if (msg.type === 'run') {
    cancelled = false;
    run(msg.jobId, msg.audio, msg.model, msg.language, msg.device).catch((err) => {
      const original = err instanceof Error ? err.message : String(err);
      if (original !== '__CANCEL__' && !original.startsWith(WHISPER_LOAD_FAILED) && !original.startsWith(WHISPER_INFER_FAILED)) {
        post({ type: 'log', jobId: msg.jobId, msg: `Erro original da transcrição: ${errText(err).slice(0, 500)}`, level: 'error' });
      }
      post({ type: 'error', jobId: msg.jobId, message: friendlyTranscribeError(err) });
    });
  }
};
