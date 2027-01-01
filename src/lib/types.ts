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

/** Preset de voz gravada (Fase 3) — kit enxuto, sem prometer estúdio. */
export type VoiceMixPreset = 'seco' | 'sala' | 'palco';

/** Ajustes da gravação/mixagem da própria voz, por arquivo. */
export interface VoiceMixSettings {
  /** Volume da voz original de referência (guia) ao gravar, 0..1. */
  guideVolume: number;
  /** Ouvir a própria voz no fone ao gravar (padrão desligado: eco sem fone). */
  monitor: boolean;
  /** Volume da voz gravada na mixagem, em dB (−24..+12). */
  volumeDb: number;
  preset: VoiceMixPreset;
  /** Ajuste fino manual de sincronia, em ms (−500..+500). */
  latencyMs: number;
}

/** Um take da voz do usuário sobre a base (Fase 3). Áudio só local. */
export interface VoiceTake {
  id: string;
  createdAt: number;
  /** Início na linha do tempo musical original (segundos). */
  startSec: number;
  durationSec: number;
  /** Tom/tempo da base quando o take foi cantado (a voz não é pitch-shiftada). */
  pitchSemitones: number;
  tempoRate: number;
  data: StereoData;
}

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
  /** Incrementa a cada (re)processamento — invalida caches derivados (player). */
  processedVersion?: number;
  /** Resíduo de voz no instrumental (% RMS central). Menor = separação melhor. */
  vocalResidualPct?: number;
  /** Tom do player/exportação em semitons inteiros (−6..+6; ausente = 0). */
  pitchSemitones?: number;
  /** Andamento do player/exportação (0,75..1,25; ausente = 1, sem mudar o tom). */
  tempoRate?: number;
  /** Takes da voz gravada (Fase 3) — salvos no projeto (IndexedDB). */
  voiceTakes?: VoiceTake[];
  activeVoiceTakeId?: string | null;
  voiceMix?: VoiceMixSettings;
}

export interface Settings {
  engine: 'ia' | 'dsp';
  gpu: boolean;
  /** Modo leve (GPU integrada/celular): blocos menores, sem shifts/ensemble
   *  na execução, respiro entre blocos — ver src/lib/light-mode.ts. */
  lightMode: boolean;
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
  engine: 'ia', // padrão: motor de IA (HTDemucs); preferência salva do usuário vence no merge do persist
  gpu: true,
  lightMode: false, // padrão desligado; a UI sugere em dispositivo fraco, sem forçar
  segmentSize: 256,
  overlapPct: 8,
  shifts: 0,
  sampleMode: false,
  autoProcess: false, // padrão desmarcado: usuário monta a fila e clica em processar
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

/** Chaves que afetam o resultado da separação (mudou → reprocura os arquivos concluídos).
 *  Fora da lista de propósito:
 *  - 'karaokeIntensity': o karaokê é derivado sob demanda em ensureVariant
 *    (studio-store) a partir dos stems já separados, regenerando quando a
 *    intensidade muda (karaokeCachedAt) — reprocessar a separação inteira a
 *    cada tick do slider era desperdício.
 *  - 'gpu': só troca o execution provider (WebGPU × WASM), não o resultado;
 *    vale a partir do próximo processamento manual.
 *  - 'lightMode': idem — muda como executa (blocos/passes), vale no próximo
 *    processamento manual, sem reprocessar sozinho o que já está pronto. */
export const SEPARATION_KEYS: ReadonlyArray<keyof Settings> = [
  'engine', 'segmentSize', 'overlapPct', 'shifts', 'sampleMode',
  'onlyVocals', 'onlyInstrumental', 'fourStems', 'karaoke',
  'gainDb', 'normalize', 'artifactFilter', 'ensemble',
];

/** Revisão fixada (não usar `main`): garante que o arquivo baixado é o mesmo
 *  já validado (tamanho em MODEL_EXPECTED_BYTES) e não muda sob os pés do app. */
export const MODEL_URL =
  'https://huggingface.co/timcsy/demucs-web-onnx/resolve/92e33df61cfc9eb820272aaa62d2ef6dcf4d950d/htdemucs_embedded.onnx';
export const MODEL_SIZE_MB = 164;
/** Tamanho exato do htdemucs_embedded.onnx publicado (X-Linked-Size do HF).
 *  Usado para validar o cache legado (sem metadados de integridade). */
export const MODEL_EXPECTED_BYTES = 180_534_758;

/** Limites de entrada — tudo é decodificado inteiro na RAM do navegador. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024; // 100 MB por arquivo
export const MAX_DURATION_SEC = 15 * 60; // 15 min por arquivo
export const MAX_FILES_PER_BATCH = 10; // arquivos por seleção/arrasto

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
