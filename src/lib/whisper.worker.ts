// ============================================================================
// Web Worker da transcrição — o Whisper (transformers.js + ONNX Runtime) roda
// AQUI, fora da thread principal: a UI nunca congela, o progresso anima e o
// cancelamento é instantâneo, mesmo com os modelos Base/Small.
// Protocolo:
//   main → worker : { type:'run', jobId, audio, model, language }
//                   { type:'cancel' }
//   worker → main : { type:'stage'|'log'|'progress'|'done'|'error', jobId, ... }
// ============================================================================

import type { TimedLyric } from '@/lib/lyrics';
import { WHISPER_MODELS, planBoundaries, groupWordsIntoLines, parseWhisperOutput, friendlyTranscribeError, type WhisperModelKey, type WhisperWord } from './whisper-core';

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
}

const post = (m: Record<string, unknown>) => ctx.postMessage(m);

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

let pipeSingleton: { key: string; pipe: PipelineLike } | null = null;

async function getPipeline(
  modelKey: WhisperModelKey,
  devicePref: 'webgpu' | 'wasm' | undefined,
  jobId: number
): Promise<PipelineLike> {
  const modelId = WHISPER_MODELS[modelKey].id;
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const device: 'webgpu' | 'wasm' = devicePref ?? (hasWebGpu ? 'webgpu' : 'wasm');
  const key = `${modelId}:${device}`;
  if (pipeSingleton && pipeSingleton.key === key) return pipeSingleton.pipe;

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

  const attempt = async (dev: 'webgpu' | 'wasm'): Promise<PipelineLike> => {
    const dtype = dev === 'webgpu'
      ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } // receita oficial whisper-webgpu
      : 'q8';
    post({ type: 'stage', jobId, stage: 'download', pct: 0, statusText: dev === 'webgpu' ? 'Preparando modelo (WebGPU)…' : 'Preparando modelo (CPU)…' });
    return await pipeline('automatic-speech-recognition', modelId, { dtype, device: dev, progress_callback });
  };

  let pipe: PipelineLike;
  try {
    pipe = await attempt(device);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (device === 'webgpu') {
      post({ type: 'log', jobId, msg: `WebGPU indisponível para o Whisper (${msg.slice(0, 120)}) — usando CPU (WASM).`, level: 'warn' });
      pipe = await attempt('wasm');
    } else {
      throw e;
    }
  }
  pipeSingleton = { key, pipe };
  return pipe;
}

// ------------------------------------------------------------------ execução

async function run(jobId: number, audio: Float32Array, modelKey: WhisperModelKey, language?: string, devicePref?: 'webgpu' | 'wasm') {
  const t0 = performance.now();
  const pipe = await getPipeline(modelKey, devicePref, jobId);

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

  // Três tentativas por segmento, da mais rica à mais simples. Falha num
  // segmento NÃO derruba a transcrição inteira: aproveita os demais e avisa.
  const attempts: Array<{ label: string; opts: Record<string, unknown>; word: boolean }> = [
    { label: 'palavra a palavra', opts: { return_timestamps: 'word' }, word: true },
    { label: 'por verso', opts: { return_timestamps: true }, word: false },
    { label: 'texto puro', opts: { return_timestamps: false }, word: false },
  ];

  for (let c = 0; c < nChunks; c++) {
    if (cancelled) throw new Error('__CANCEL__');

    const s = boundaries[c];
    const e = boundaries[c + 1];
    const seg = audio.slice(s, e);
    const offset = s / 16000;
    const segSec = seg.length / 16000;

    post({ type: 'stage', jobId, stage: 'infer', pct: c / nChunks, statusText: `Transcrevendo ${c + 1}/${nChunks} (Whisper ${modelKey})…` });

    let got: WhisperWord[] = [];
    let gotApproximate = false;
    let segmentError: unknown = null;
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
          break;
        }
        // saída vazia sem erro = trecho sem voz; não adianta tentar mais simples
        segmentError = null;
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === '__CANCEL__') throw err;
        segmentError = err;
        post({ type: 'log', jobId, msg: `Segmento ${c + 1}/${nChunks}: tentativa ${attempt.label} falhou (${msg.slice(0, 120)}) — tentando forma mais simples.`, level: 'warn' });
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
      post({ type: 'log', jobId, msg: `Segmento ${c + 1}/${nChunks} não transcreveu e foi pulado — o restante continua.`, level: 'warn' });
    } else {
      post({ type: 'log', jobId, msg: `Segmento ${c + 1}/${nChunks}: sem fala detectada (instrumental?).` });
    }
  }

  if (!allWords.length && failedSegments > 0) {
    // nada aproveitável: erro claro em português, original só no log
    const original = lastError instanceof Error ? lastError.message : String(lastError ?? '');
    post({ type: 'log', jobId, msg: `Transcrição falhou em todos os segmentos. Erro original: ${original.slice(0, 300)}`, level: 'error' });
    throw new Error(friendlyTranscribeError(lastError));
  }
  if (failedSegments > 0) {
    post({ type: 'log', jobId, msg: `${failedSegments} segmento(s) falharam e foram pulados — a letra veio parcial, confira os buracos no player.`, level: 'warn' });
  }

  post({ type: 'stage', jobId, stage: 'infer', pct: 1, statusText: 'Organizando versos…' });
  const lines = groupWordsIntoLines(allWords);
  const secs = ((performance.now() - t0) / 1000).toFixed(0);
  post({ type: 'log', jobId, msg: `Transcrição concluída em ${secs} s — ${lines.length} versos${wordLevel && !segmentsOnly ? ' (karaokê palavra a palavra)' : ''}.`, level: 'ok' });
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
      if (original !== '__CANCEL__') {
        post({ type: 'log', jobId: msg.jobId, msg: `Erro original da transcrição: ${original.slice(0, 300)}`, level: 'error' });
      }
      post({ type: 'error', jobId: msg.jobId, message: friendlyTranscribeError(err) });
    });
  }
};
