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
import { WHISPER_MODELS, planBoundaries, groupWordsIntoLines, type WhisperModelKey } from './whisper-core';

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
    text: string;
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
  const allWords: Array<{ text: string; start: number; end: number }> = [];
  let wordLevel = true;
  let segmentsOnly = 0;

  for (let c = 0; c < nChunks; c++) {
    if (cancelled) throw new Error('__CANCEL__');

    const s = boundaries[c];
    const e = boundaries[c + 1];
    const seg = audio.slice(s, e);
    const offset = s / 16000;

    post({ type: 'stage', jobId, stage: 'infer', pct: c / nChunks, statusText: `Transcrevendo ${c + 1}/${nChunks} (Whisper ${modelKey})…` });

    let chunks: Array<{ text: string; timestamp: [number | null, number | null] }> | undefined;
    try {
      const out = await pipe(seg, {
        return_timestamps: 'word',
        ...(lang ? { language: lang } : {}),
        task: 'transcribe',
      });
      chunks = out.chunks;
      if (!chunks || !chunks.length) {
        // trecho instrumental/sem voz — nada a transcrever aqui
        post({ type: 'log', jobId, msg: `Segmento ${c + 1}/${nChunks}: sem fala detectada (instrumental?).` });
        continue;
      }
    } catch (err) {
      // timestamps por palavra podem falhar em casos raros → tenta por segmento
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === '__CANCEL__') throw err;
      post({ type: 'log', jobId, msg: `Timestamps por palavra falharam aqui (${msg.slice(0, 80)}) — usando por verso.`, level: 'warn' });
      wordLevel = false;
      const out = await pipe(seg, {
        return_timestamps: true,
        ...(lang ? { language: lang } : {}),
        task: 'transcribe',
      });
      chunks = out.chunks;
      if (!chunks || !chunks.length) continue;
      segmentsOnly++;
    }

    for (const ch of chunks) {
      const text = ch.text.trim();
      if (!text) continue;
      const [a, b] = ch.timestamp;
      const start = (a ?? 0) + offset;
      const end = (b ?? a ?? 0) + offset;
      if (!isFinite(start)) continue;
      // chunk é uma palavra OU um verso (no fallback) — ambos entram na mesma lista
      const words = text.split(/\s+/).filter(Boolean);
      if (words.length === 1 || !wordLevel) {
        const per = words.length > 1 ? Math.max(0.12, (end - start) / words.length) : 0;
        words.forEach((w, i) => {
          allWords.push({ text: w, start: start + i * per, end: start + (i + 1) * per });
        });
      } else {
        allWords.push({ text, start, end });
      }
    }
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
      const message = err instanceof Error ? err.message : String(err);
      post({ type: 'error', jobId: msg.jobId, message });
    });
  }
};
