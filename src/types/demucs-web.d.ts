declare module 'demucs-web' {
  export interface DemucsProcessorOptions {
    ort?: unknown;
    modelPath?: string;
    sessionOptions?: Record<string, unknown>;
    onProgress?: (info: { progress: number; currentSegment: number; totalSegments: number }) => void;
    onLog?: (phase: string, msg: string) => void;
    onDownloadProgress?: (loaded: number, total: number) => void;
  }
  export interface SeparationResult {
    drums: { left: Float32Array; right: Float32Array };
    bass: { left: Float32Array; right: Float32Array };
    other: { left: Float32Array; right: Float32Array };
    vocals: { left: Float32Array; right: Float32Array };
  }
  export class DemucsProcessor {
    constructor(options?: DemucsProcessorOptions);
    loadModel(pathOrBuffer?: string | ArrayBuffer): Promise<unknown>;
    separate(left: Float32Array, right: Float32Array): Promise<SeparationResult>;
  }
  export const CONSTANTS: {
    SAMPLE_RATE: number;
    DEFAULT_MODEL_URL: string;
    TRAINING_SAMPLES: number;
    SEGMENT_OVERLAP: number;
  };
}
