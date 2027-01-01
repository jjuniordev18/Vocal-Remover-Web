// ============================================================================
// Web Worker de exportação — codifica MP3/WAV e monta o ZIP fora da thread
// principal: a UI nunca congela, o progresso é real (amostras codificadas) e
// o cancelamento é checado entre blocos (os encoders cedem o event loop).
// Protocolo:
//   main → worker : { type:'run', jobId, kind, format, mp3Kbps, stems, extraFiles }
//                   { type:'cancel', jobId }
//   worker → main : { type:'progress', jobId, pct, label }
//                   { type:'done', jobId, buffer, mime }   (buffer transferido)
//                   { type:'cancelled', jobId }
//                   { type:'error', jobId, message }
// Os Float32Array recebidos são CLONES transferidos pelo cliente — os buffers
// do player/store nunca são detachados.
// ============================================================================

import JSZip from 'jszip';
import { encodeMp3ArrayBuffer } from './audio/mp3';
import { encodeWavArrayBuffer, EncodeCancelledError } from './audio/decode';

/** Escopo do worker (evita referenciar a lib DOM dentro do arquivo). */
const ctx = self as unknown as {
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
  onmessage: ((e: MessageEvent) => void) | null;
};

export interface ExportStemMsg {
  /** nome já sanitizado pelo cliente, com extensão (ex.: "musica_vozes.mp3") */
  entryName: string;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export interface ExportExtraFileMsg {
  entryName: string;
  text: string;
}

type WorkerReq =
  | {
      type: 'run';
      jobId: number;
      kind: 'single' | 'zip';
      format: 'wav' | 'mp3';
      mp3Kbps: number;
      stems: ExportStemMsg[];
      extraFiles: ExportExtraFileMsg[];
    }
  | { type: 'cancel'; jobId: number };

/** Jobs cancelados — checado entre blocos de codificação. */
const cancelledJobs = new Set<number>();

const post = (m: Record<string, unknown>, transfer?: Transferable[]) => ctx.postMessage(m, transfer);

async function runJob(req: Extract<WorkerReq, { type: 'run' }>): Promise<void> {
  const { jobId, kind, format, mp3Kbps } = req;
  const stems = Array.isArray(req.stems) ? req.stems.filter((x) => x?.left && x?.right) : [];
  const extraFiles = Array.isArray(req.extraFiles) ? req.extraFiles : [];
  const isCancelled = () => cancelledJobs.has(jobId);

  const totalSamples = stems.reduce((acc, s) => acc + s.left.length, 0);
  if (stems.length === 0 || totalSamples === 0) {
    throw new Error('Nenhum stem com áudio para exportar.');
  }
  // No ZIP, a codificação vale 90% e a montagem do arquivo os 10% finais.
  const encodeWeight = kind === 'zip' ? 0.9 : 1;
  let doneSamples = 0;
  let lastPct = -1;

  const report = (fraction: number, label: string) => {
    const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
    if (pct === lastPct) return;
    lastPct = pct;
    post({ type: 'progress', jobId, pct, label });
  };

  const encoded: Array<{ entryName: string; buffer: ArrayBuffer }> = [];
  for (const stem of stems) {
    if (isCancelled()) throw new EncodeCancelledError();
    const stemSamples = stem.left.length;
    const hooks = {
      isCancelled,
      onProgress: (f: number) =>
        report(((doneSamples + f * stemSamples) / totalSamples) * encodeWeight, `Codificando ${stem.entryName}…`),
    };
    const buffer =
      format === 'mp3'
        ? await encodeMp3ArrayBuffer(stem.left, stem.right, stem.sampleRate, mp3Kbps, hooks)
        : await encodeWavArrayBuffer([stem.left, stem.right], stem.sampleRate, hooks);
    encoded.push({ entryName: stem.entryName, buffer });
    doneSamples += stemSamples;
    report((doneSamples / totalSamples) * encodeWeight, `Codificando ${stem.entryName}…`);
  }

  if (kind === 'single') {
    if (isCancelled()) throw new EncodeCancelledError();
    const buffer = encoded[0].buffer;
    post(
      { type: 'done', jobId, buffer, mime: format === 'mp3' ? 'audio/mpeg' : 'audio/wav' },
      [buffer]
    );
    return;
  }

  if (isCancelled()) throw new EncodeCancelledError();
  const zip = new JSZip();
  for (const file of encoded) zip.file(file.entryName, file.buffer);
  for (const extra of extraFiles) zip.file(extra.entryName, extra.text);
  report(encodeWeight, 'Montando o ZIP…');
  // STORE: MP3/WAV já são (quase) incompressíveis — sem gastar CPU deflacionando.
  const buffer = await zip.generateAsync(
    { type: 'arraybuffer', compression: 'STORE' },
    (meta) => report(encodeWeight + (meta.percent / 100) * (1 - encodeWeight), 'Montando o ZIP…')
  );
  if (isCancelled()) throw new EncodeCancelledError();
  post({ type: 'done', jobId, buffer, mime: 'application/zip' }, [buffer]);
}

ctx.onmessage = (e: MessageEvent) => {
  const req = e.data as WorkerReq;
  if (req.type === 'cancel') {
    cancelledJobs.add(req.jobId);
    return;
  }
  if (req.type !== 'run') return;
  void runJob(req)
    .catch((err: unknown) => {
      if (err instanceof EncodeCancelledError || cancelledJobs.has(req.jobId)) {
        post({ type: 'cancelled', jobId: req.jobId });
      } else {
        const message = err instanceof Error ? err.message : String(err);
        post({ type: 'error', jobId: req.jobId, message: `Falha ao gerar o arquivo: ${message}` });
      }
    })
    .finally(() => {
      cancelledJobs.delete(req.jobId);
    });
};
