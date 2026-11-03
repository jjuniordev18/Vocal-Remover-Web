// Tipos centrais do Vocal Remover Web

export type StemKey = 'vocals' | 'drums' | 'bass' | 'other';
export type VariantKey =
  | 'original'
  | 'vocals'
  | 'instrumental'
  | 'karaoke'
  | 'drums'
  | 'bass'
  | 'other'
  | 'custom';

export interface StereoData {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export interface Peaks {
  min: Float32Array;
  max: Float32Array;
}

export type FileStatus = 'fila' | 'processando' | 'pausado' | 'concluido' | 'erro';

export interface FileItem {
  id: string;
  name: string;
  sizeBytes: number;
  durationSec: number;
  status: FileStatus;
  progress: number; // 0..1 do arquivo atual
  etaSec: number | null;
  statusText: string;
  error?: string;
  original: StereoData;
  /** Variantes materializadas (stems). instrumental/karaoke podem ser derivados. */
  variants: Partial<Record<VariantKey, StereoData>>;
  /** Variantes disponíveis para o usuário tocar/baixar */
  available: VariantKey[];
  engineUsed?: 'ia' | 'dsp';
  karaokeCachedAt?: number; // intensidade usada quando o karaokê foi materializado
  /** Resíduo de voz no instrumental (% RMS central). Menor = separação melhor. */
  vocalResidualPct?: number;
}

export interface Settings {
  engine: 'ia' | 'dsp';
  gpu: boolean;
  segmentSize: number; // 32..772
  overlapPct: number; // 2..50 (% do chunk usado como crossfade)
  shifts: number; // 0..3
  sampleMode: boolean;
  autoProcess: boolean; // separa automaticamente ao carregar / ao mudar ajustes
  onlyVocals: boolean;
  onlyInstrumental: boolean;
  fourStems: boolean;
  karaoke: boolean;
  karaokeIntensity: number; // 0..100
  gainDb: number; // -12..12
  normalize: boolean;
  artifactFilter: boolean;
  format: 'wav' | 'mp3';
  mp3Kbps: 128 | 192 | 320;
  ensemble: boolean;
  /** Volume mestre do player (0..1,5) — persistido. */
  volume: number;
  volumeMuted: boolean;
  /** Salva os projetos (áudio + stems) no IndexedDB para sobreviver ao refresh. */
  persistProjects: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  engine: 'dsp',
  gpu: true,
  segmentSize: 256,
  overlapPct: 8,
  shifts: 0,
  sampleMode: false,
  autoProcess: true,
  onlyVocals: false,
  onlyInstrumental: false,
  fourStems: true,
  karaoke: false,
  karaokeIntensity: 70,
  gainDb: 0,
  normalize: false,
  artifactFilter: true,
  format: 'wav',
  mp3Kbps: 192,
  ensemble: false,
  volume: 1,
  volumeMuted: false,
  persistProjects: true,
};

/** Chaves que afetam o resultado da separação (mudou → reprocura os arquivos concluídos). */
export const SEPARATION_KEYS: ReadonlyArray<keyof Settings> = [
  'engine', 'gpu', 'segmentSize', 'overlapPct', 'shifts', 'sampleMode',
  'onlyVocals', 'onlyInstrumental', 'fourStems', 'karaoke', 'karaokeIntensity',
  'gainDb', 'normalize', 'artifactFilter', 'ensemble',
];

export const MODEL_URL =
  'https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx';
export const MODEL_SIZE_MB = 164;

export const VARIANT_LABELS: Record<VariantKey, string> = {
  original: 'Original',
  vocals: 'Vozes',
  instrumental: 'Instrumental',
  karaoke: 'Karaokê',
  drums: 'Bateria',
  bass: 'Baixo',
  other: 'Outros',
  custom: 'Personalizada',
};

export const VARIANT_COLORS: Record<VariantKey, string> = {
  original: '#8b8fa3',
  vocals: '#fbbf24', // âmbar
  instrumental: '#2dd4bf', // verde-água
  karaoke: '#a3e635', // lima
  drums: '#c084fc', // roxo
  bass: '#22d3ee', // ciano
  other: '#f472b6', // rosa
  custom: '#e879f9', // fúcsia
};

export function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}
