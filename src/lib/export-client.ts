'use client';

// ============================================================================
// Cliente da exportação (thread principal) — delega a codificação MP3/WAV e a
// montagem do ZIP ao Web Worker (src/lib/export.worker.ts), no mesmo padrão do
// whisper.ts. Aqui só: clonar os buffers (nunca detachar os do player/store),
// transferir os clones, repassar progresso e tratar cancelamento/erro.
// ============================================================================

import { sanitizeFileName } from '@/lib/save';

export interface ExportStemInput {
  /** nome do arquivo dentro do ZIP (ou nome final, no single) — será sanitizado */
  entryName: string;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export interface ExportExtraFile {
  entryName: string;
  text: string;
}

export interface ExportOptions {
  kind: 'single' | 'zip';
  format: 'wav' | 'mp3';
  mp3Kbps: number;
  stems: ExportStemInput[];
  /** arquivos de texto que acompanham o ZIP (ex.: legenda .lrc) */
  extraFiles?: ExportExtraFile[];
  onProgress?: (pct: number, label: string) => void;
}

export interface ExportJob {
  promise: Promise<Blob>;
  /** Pede o cancelamento; se o worker não confirmar rápido, ele é encerrado. */
  cancel: () => void;
}

/** Rejeição quando o usuário cancela a exportação. */
export class ExportCancelledError extends Error {
  constructor() {
    super('Exportação cancelada.');
    this.name = 'ExportCancelledError';
  }
}

interface WorkerMsg {
  type: 'progress' | 'done' | 'cancelled' | 'error';
  jobId: number;
  pct?: number;
  label?: string;
  buffer?: ArrayBuffer;
  mime?: string;
  message?: string;
}

let workerSingleton: Worker | null = null;
let jobIdSeq = 0;

function getWorker(): Worker {
  if (!workerSingleton) {
    workerSingleton = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
    // erro fatal do worker (ex.: OOM): derruba o singleton para a próxima
    // exportação recriar um worker novo.
    workerSingleton.onerror = () => {
      workerSingleton = null;
    };
  }
  return workerSingleton;
}

/** Garante nomes únicos dentro do ZIP após a sanitização ("nome (1).ext"…). */
function dedupeEntryNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 1; ; i++) {
      const candidate = `${base} (${i})${ext}`;
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
    }
  });
}

/**
 * Inicia a exportação em segundo plano. Retorna a promise do Blob final e um
 * `cancel()` que interrompe de verdade: primeiro pede o cancelamento gracioso
 * (flag checada entre blocos no worker); se não houver confirmação em 1,5 s
 * (ex.: preso montando um ZIP enorme), encerra o worker — a próxima
 * exportação cria outro.
 */
export function startExport(opts: ExportOptions): ExportJob {
  const { kind, format, mp3Kbps, stems, extraFiles = [], onProgress } = opts;

  if (stems.length === 0) {
    return { promise: Promise.reject(new Error('Nenhum stem selecionado para exportar.')), cancel: () => {} };
  }
  for (const s of stems) {
    if (s.left.length === 0 || s.right.length === 0) {
      return {
        promise: Promise.reject(new Error(`O stem "${s.entryName}" está vazio — nada para exportar.`)),
        cancel: () => {},
      };
    }
    if (s.left.length !== s.right.length) {
      return {
        promise: Promise.reject(new Error(`O stem "${s.entryName}" tem canais de tamanhos diferentes.`)),
        cancel: () => {},
      };
    }
  }

  // Sanitiza e deduplica os nomes que vão dentro do ZIP (stems + extras).
  const entryNames = dedupeEntryNames([
    ...stems.map((s) => sanitizeFileName(s.entryName)),
    ...extraFiles.map((f) => sanitizeFileName(f.entryName)),
  ]);
  const stemNames = entryNames.slice(0, stems.length);
  const extraNames = entryNames.slice(stems.length);

  // CLONES transferíveis: .slice() copia, então transferir o buffer do clone
  // não detacha os Float32Array do player/store.
  const clonedStems = stems.map((s, i) => ({
    entryName: stemNames[i],
    left: s.left.slice(),
    right: s.right.slice(),
    sampleRate: s.sampleRate,
  }));
  const transfer: Transferable[] = [];
  for (const s of clonedStems) transfer.push(s.left.buffer, s.right.buffer);

  const jobId = ++jobIdSeq;
  const worker = getWorker();
  let cancelTimer: ReturnType<typeof setTimeout> | null = null;
  let settled = false;
  let finish: (ok: boolean, value: Blob | Error) => void = () => {};

  const promise = new Promise<Blob>((resolve, reject) => {
    const onMessage = (e: MessageEvent) => {
      const m = e.data as WorkerMsg;
      if (m.jobId !== jobId || settled) return;
      if (m.type === 'progress') {
        onProgress?.(m.pct ?? 0, m.label ?? 'Exportando…');
      } else if (m.type === 'done') {
        if (m.buffer) finish(true, new Blob([m.buffer], { type: m.mime ?? 'application/octet-stream' }));
        else finish(false, new Error('O worker de exportação não devolveu o arquivo gerado.'));
      } else if (m.type === 'cancelled') {
        finish(false, new ExportCancelledError());
      } else if (m.type === 'error') {
        finish(false, new Error(m.message || 'Falha na exportação.'));
      }
    };

    const onError = (e: ErrorEvent) => {
      finish(false, new Error(e.message || 'Falha no worker de exportação.'));
    };

    finish = (ok, value) => {
      if (settled) return;
      settled = true;
      if (cancelTimer) clearTimeout(cancelTimer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      if (ok) resolve(value as Blob);
      else reject(value as Error);
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError, { once: true });

    onProgress?.(0, kind === 'zip' ? 'Preparando os stems…' : 'Preparando a exportação…');
    worker.postMessage(
      {
        type: 'run',
        jobId,
        kind,
        format,
        mp3Kbps,
        stems: clonedStems,
        extraFiles: extraFiles.map((f, i) => ({ entryName: extraNames[i], text: f.text })),
      },
      transfer
    );
  });

  const cancel = () => {
    if (settled) return;
    worker.postMessage({ type: 'cancel', jobId });
    // Se o worker não confirmar o cancelamento (preso fora dos blocos de
    // codificação), encerra na marra — garante que o clique sempre interrompe.
    cancelTimer = setTimeout(() => {
      if (settled) return;
      worker.terminate();
      if (workerSingleton === worker) workerSingleton = null;
      finish(false, new ExportCancelledError());
    }, 1500);
  };

  return { promise, cancel };
}
