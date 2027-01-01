// ============================================================================
// Cliente da transcrição (thread principal) — prepara o áudio a 16 kHz e
// delega a inferência pesada ao Web Worker (src/lib/whisper.worker.ts).
// A API `transcribeStereo` é a mesma de antes: o store não muda.
// ============================================================================

import type { StereoData } from '@/lib/types';
import type { TimedLyric } from '@/lib/lyrics';
import {
  WHISPER_MODELS,
  friendlyTranscribeError,
  planBoundaries,
  groupWordsIntoLines,
  toMono16k,
  type WhisperModelKey,
} from './whisper-core';

// re-exportações: a UI e os testes continuam importando de '@/lib/whisper'
export { WHISPER_MODELS, planBoundaries, groupWordsIntoLines, friendlyTranscribeError } from './whisper-core';
export type { WhisperModelKey } from './whisper-core';

export interface WhisperOptions {
  model: WhisperModelKey;
  /** código ISO-639-1 ('pt','en','es'…) — a lib força inglês se vazio */
  language?: string;
  /** recorta o áudio (s) — útil para testes e prévia rápida */
  maxDurationSec?: number;
  /** força o dispositivo (testes); default: webgpu se disponível */
  device?: 'webgpu' | 'wasm';
  onStage: (stage: 'download' | 'infer', pct: number, statusText: string) => void;
  onLog: (msg: string, level?: 'info' | 'warn' | 'error' | 'ok') => void;
  shouldStop: () => 'cancel' | null;
}

export interface TranscribeResult {
  lines: TimedLyric[];
  wordLevel: boolean;
  modelId: string;
}

// ------------------------------------------------------------------ worker

interface WorkerMsg {
  type: 'stage' | 'log' | 'done' | 'error';
  jobId: number;
  stage?: 'download' | 'infer';
  pct?: number;
  statusText?: string;
  msg?: string;
  level?: 'info' | 'warn' | 'error' | 'ok';
  lines?: TimedLyric[];
  wordLevel?: boolean;
  message?: string;
}

let workerSingleton: Worker | null = null;
let jobIdSeq = 0;

function getWorker(): Worker {
  if (!workerSingleton) {
    workerSingleton = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' });
    // erro fatal do worker (ex.: OOM): derruba o singleton para a próxima job
    // recriar um worker novo com o modelo em cache do navegador.
    workerSingleton.onerror = () => {
      workerSingleton = null;
    };
  }
  return workerSingleton;
}

/**
 * Transcreve a letra de um áudio estéreo (de preferência o stem de VOZES) e
 * devolve versos cronometrados — com palavras quando o modelo suportar.
 * A inferência roda em Web Worker; esta função só prepara o áudio e repassa
 * progresso/resultado.
 */
export async function transcribeStereo(src: StereoData, opts: WhisperOptions): Promise<TranscribeResult> {
  opts.onStage('infer', 0, 'Preparando áudio (16 kHz mono)…');

  // OfflineAudioContext só existe na thread principal — prepara aqui e
  // transfere o buffer (zero-cópia) para o worker.
  const mono = await toMono16k(src, opts.maxDurationSec);
  const durSec = mono.length / 16000;
  opts.onLog(
    `Transcrição: ${durSec.toFixed(1)} s de áudio (${opts.model === 'small' ? 'Small' : opts.model === 'base' ? 'Base' : 'Tiny'}, ${opts.language ? `idioma ${opts.language}` : 'idioma auto'}) em Web Worker.`
  );

  const jobId = ++jobIdSeq;
  const worker = getWorker();

  return await new Promise<TranscribeResult>((resolve, reject) => {
    let settled = false;

    // o usuário pode cancelar a qualquer momento — o polling repassa ao worker
    const cancelTimer = setInterval(() => {
      if (opts.shouldStop() === 'cancel') {
        worker.postMessage({ type: 'cancel' });
      }
    }, 250);

    const finish = (ok: boolean, value: TranscribeResult | Error) => {
      if (settled) return;
      settled = true;
      clearInterval(cancelTimer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      if (ok) resolve(value as TranscribeResult);
      else reject(value as Error);
    };

    const onMessage = (e: MessageEvent) => {
      const m = e.data as WorkerMsg;
      if (m.jobId !== jobId || settled) return;
      if (m.type === 'stage') {
        opts.onStage(m.stage ?? 'infer', m.pct ?? 0, m.statusText ?? '');
      } else if (m.type === 'log') {
        opts.onLog(m.msg ?? '', m.level);
      } else if (m.type === 'done') {
        finish(true, {
          lines: m.lines ?? [],
          wordLevel: m.wordLevel ?? false,
          modelId: WHISPER_MODELS[opts.model].id,
        });
      } else if (m.type === 'error') {
        finish(false, new Error(friendlyTranscribeError(m.message || 'Falha na transcrição')));
      }
    };

    const onError = (e: ErrorEvent) => {
      opts.onLog(`Erro original do worker de transcrição: ${(e.message || '').slice(0, 300)}`, 'error');
      finish(false, new Error(friendlyTranscribeError(e.message || 'Falha no worker de transcrição')));
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError, { once: true });

    worker.postMessage(
      { type: 'run', jobId, audio: mono, model: opts.model, language: opts.language, device: opts.device },
      [mono.buffer]
    );
  });
}
