import type { StereoData, StemKey } from '@/lib/types';
import { DemucsProcessor } from 'demucs-web';

export interface DemucsRunOptions {
  modelBuffer: ArrayBuffer | null;
  useGpu: boolean;
  /** duração do chunk externo em segundos (derivada do Segment Size) */
  chunkSeconds: number;
  /** crossfade entre chunks, fração 0..0.5 (derivada do Overlap) */
  overlapFrac: number;
  shifts: number;
  /** pausa entre blocos (modo leve); 0/ausente = só um frame para a UI */
  yieldMs?: number;
  /** sessão ONNX com 1 thread intra/inter-op (modo leve) */
  singleThread?: boolean;
  onProgress: (pct: number, statusText: string, etaSec: number | null) => void;
  onLog: (msg: string) => void;
  shouldStop: () => 'cancel' | 'pause' | null;
}

type Stems = Record<StemKey, StereoData>;

let processorSingleton: DemucsProcessor | null = null;
let loadedKey = '';

async function ensureSession(modelBuffer: ArrayBuffer, useGpu: boolean, singleThread: boolean, onLog: (m: string) => void) {
  const key = `${modelBuffer.byteLength}:${useGpu}:${singleThread}`;
  if (processorSingleton && loadedKey === key) return processorSingleton;

  const ort = await import('onnxruntime-web/webgpu');
  // WASMs servidos pela CDN oficial da mesma versão
  ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
  ort.env.wasm.numThreads = 1; // sem crossOriginIsolation, usa single-thread

  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const eps = useGpu && hasWebGpu ? (['webgpu', 'wasm'] as const) : (['wasm'] as const);
  onLog(`Iniciando ONNX Runtime (execução: ${eps.join(' → ')})`);

  const processor = new DemucsProcessor({
    ort,
    // arena de memória do EP wasm desligada: reduz muito o pico de RAM
    // (importante em dispositivos com pouca memória; custo pequeno de velocidade)
    sessionOptions: {
      executionProviders: [...eps],
      enableCpuMemArena: false,
      graphOptimizationLevel: 'basic',
      // Modo leve: 1 thread evita contenção de CPU com a UI em GPU integrada/
      // celular (o WASM já roda single-thread sem crossOriginIsolation).
      ...(singleThread ? { intraOpNumThreads: 1, interOpNumThreads: 1 } : {}),
    },
    onLog: (phase: string, msg: string) => onLog(`[${phase}] ${msg}`),
  });
  await processor.loadModel(modelBuffer);
  onLog('Modelo HTDemucs carregado com sucesso');
  processorSingleton = processor;
  loadedKey = key;
  return processor;
}

/**
 * Separação 4-stem com HTDemucs ONNX, com chunking externo configurável
 * (Segment Size → duração do chunk; Overlap → crossfade entre chunks) e Shifts (média de passes).
 */
export async function separateDemucs(
  src: StereoData,
  opts: DemucsRunOptions
): Promise<Stems> {
  const { sampleRate: fs } = src;
  const processor = await ensureSession(opts.modelBuffer!, opts.useGpu, opts.singleThread === true, opts.onLog);
  // o buffer bruto do modelo (172 MB) pode ser liberado: os pesos já vivem no heap WASM
  opts.modelBuffer = null;

  const chunkLen = Math.max(Math.floor(opts.chunkSeconds * fs), 3 * fs);
  const fadeLen = Math.min(
    Math.floor(chunkLen * Math.max(0, Math.min(0.45, opts.overlapFrac))),
    Math.floor(chunkLen / 3)
  );

  const total = src.left.length;
  const passes = 1 + Math.max(0, Math.min(3, Math.round(opts.shifts)));
  const boundaries: number[] = [];
  for (let s = 0; s < total; s += chunkLen - fadeLen) boundaries.push(s);
  const totalChunks = boundaries.length * passes;

  const acc: Record<StemKey, { left: Float32Array; right: Float32Array }> = {
    drums: { left: new Float32Array(total), right: new Float32Array(total) },
    bass: { left: new Float32Array(total), right: new Float32Array(total) },
    other: { left: new Float32Array(total), right: new Float32Array(total) },
    vocals: { left: new Float32Array(total), right: new Float32Array(total) },
  };
  const weight = new Float32Array(total);

  const t0 = performance.now();
  let done = 0;

  for (let pass = 0; pass < passes; pass++) {
    const shift = pass === 0 ? 0 : (pass % 2 === 1 ? 1 : -1) * Math.floor(fs * 0.12 * Math.ceil(pass / 2));
    for (const startRaw of boundaries) {
      const stop = opts.shouldStop();
      if (stop) throw new Error(stop === 'cancel' ? '__CANCEL__' : '__PAUSE__');

      const start = Math.max(0, Math.min(total - 1, startRaw + shift));
      const end = Math.min(total, start + chunkLen);
      const len = end - start;

      const segL = new Float32Array(len);
      const segR = new Float32Array(len);
      segL.set(src.left.subarray(start, end));
      segR.set(src.right.subarray(start, end));

      const out = await processor.separate(segL, segR);

      // fade triangular nas bordas do chunk
      for (let i = 0; i < len; i++) {
        const gi = start + i;
        let w = 1;
        if (fadeLen > 0) {
          const fadeIn = Math.min(i / fadeLen, 1);
          const fadeOut = Math.min((len - 1 - i) / fadeLen, 1);
          w = Math.min(fadeIn, fadeOut);
          w = w * w * (3 - 2 * w); // smoothstep
        }
        (acc.drums.left[gi] += out.drums.left[i] * w);
        (acc.drums.right[gi] += out.drums.right[i] * w);
        (acc.bass.left[gi] += out.bass.left[i] * w);
        (acc.bass.right[gi] += out.bass.right[i] * w);
        (acc.other.left[gi] += out.other.left[i] * w);
        (acc.other.right[gi] += out.other.right[i] * w);
        (acc.vocals.left[gi] += out.vocals.left[i] * w);
        (acc.vocals.right[gi] += out.vocals.right[i] * w);
        weight[gi] += w;
      }

      done++;
      const elapsed = (performance.now() - t0) / 1000;
      const eta = done > 0 ? ((elapsed / done) * (totalChunks - done)) : null;
      opts.onProgress(
        done / totalChunks,
        `Inferência IA — segmento ${done}/${totalChunks}${pass > 0 ? ` (passo ${pass + 1}/${passes})` : ''}`,
        eta
      );
      // Devolve um frame para a UI respirar; no modo leve, um respiro maior
      // entre blocos para a interface e o sistema não ficarem no talo.
      await new Promise((r) => setTimeout(r, opts.yieldMs ?? 0));
    }
  }

  const stems: Stems = {
    drums: { left: new Float32Array(total), right: new Float32Array(total), sampleRate: fs },
    bass: { left: new Float32Array(total), right: new Float32Array(total), sampleRate: fs },
    other: { left: new Float32Array(total), right: new Float32Array(total), sampleRate: fs },
    vocals: { left: new Float32Array(total), right: new Float32Array(total), sampleRate: fs },
  };
  for (const key of Object.keys(acc) as StemKey[]) {
    for (let i = 0; i < total; i++) {
      const w = weight[i] > 0 ? 1 / weight[i] : 0;
      stems[key].left[i] = acc[key].left[i] * w;
      stems[key].right[i] = acc[key].right[i] * w;
    }
  }
  return stems;
}
