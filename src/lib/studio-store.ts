'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { FileItem, Settings, StereoData, VariantKey, VoiceMixSettings, VoiceTake } from '@/lib/types';
import { clampVoiceMix, DEFAULT_VOICE_MIX, loadPendingVoiceMix } from '@/lib/voice-recording';
import {
  DEFAULT_SETTINGS,
  SEPARATION_KEYS,
  MAX_FILE_BYTES,
  MAX_DURATION_SEC,
  MAX_FILES_PER_BATCH,
} from '@/lib/types';
import { decodeToStereo44k, generateDemoBuffers, buffersToWavFile } from '@/lib/audio/decode';
import {
  isSupportedInputFile,
  isVideoInputFile,
  decodeErrorMessage,
  SUPPORTED_FORMATS_LABEL,
} from '@/lib/audio/input-formats';
import { dspKaraoke, dspSeparateAsync, dspSeparateLegacyAsync, dspExtendedStemsAsync } from '@/lib/audio/dsp';
import { postProcessAsync, sumInstrumental } from '@/lib/postprocess';
import { separateDemucs } from '@/lib/inference/demucs';
import { resolveRunParams } from '@/lib/light-mode';
import { sanitizeOnlyFlags, wantedMainVariants, repairAvailable, availableFromVariants } from '@/lib/variants';
import { getCachedModel, downloadModel } from '@/lib/inference/model-cache';
import type { LyricDoc } from '@/lib/lyrics';
import { loadLyricsFromLocal, parseLyricDoc, saveLyricsToLocal } from '@/lib/lyrics';
import type { WhisperModelKey } from '@/lib/whisper';
import { transcribeStereo, WHISPER_MODELS, friendlyTranscribeError } from '@/lib/whisper';
import { toast } from '@/hooks/use-toast';
import {
  clampPitchTempo,
  loadPendingPitchTempo,
  pitchLabel,
  tempoLabel,
} from '@/lib/audio/pitch-tempo';
import {
  listProjects,
  putProject,
  deleteProject,
  clearAllProjects,
  storedToStereo,
  type PersistedProject,
} from '@/lib/project-db';

export interface LogEntry {
  t: string;
  msg: string;
  level: 'info' | 'warn' | 'error' | 'ok';
}

interface ModelState {
  status: 'nao-baixado' | 'baixando' | 'pronto' | 'erro';
  pct: number;
  loadedMB: number;
  totalMB: number;
  error?: string;
}

interface StudioState {
  settings: Settings;
  files: FileItem[];
  selectedFileId: string | null;
  isProcessing: boolean;
  globalProgress: { done: number; total: number };
  logs: LogEntry[];
  model: ModelState;
  outDirName: string | null;

  setSettings: (patch: Partial<Settings>) => void;
  addLog: (msg: string, level?: LogEntry['level']) => void;
  selectFile: (id: string | null) => void;
  addFiles: (files: File[]) => Promise<void>;
  addDemo: () => Promise<void>;
  removeFile: (id: string) => void;
  clearFinished: () => void;
  setOutDirName: (name: string | null) => void;

  /** Reordena a fila movendo o arquivo `fromId` para a posição de `toId`. */
  moveFile: (fromId: string, toId: string) => void;

  /** Processa a fila inteira — ou apenas os arquivos em `ids` ("processar selecionados"). */
  startProcessing: (ids?: string[]) => Promise<void>;
  pauseProcessing: () => void;
  cancelProcessing: () => void;

  downloadModelNow: () => Promise<boolean>;
  setModelStatus: (patch: Partial<ModelState>) => void;

  /** Garante que a variante existe (derivando instrumental/karaokê sob demanda). */
  ensureVariant: (fileId: string, key: VariantKey, karaokeIntensity?: number) => StereoData | null;

  /** Grava o resultado das ferramentas (tom/velocidade) como variante "custom". */
  setCustomVariant: (fileId: string, data: StereoData, label: string) => void;

  /** Tom/tempo do player e da exportação (Fase 1), por arquivo, persistido. */
  setPitchTempo: (fileId: string, pitchSemitones: number, tempoRate: number) => void;

  /** Takes da voz gravada (Fase 3) — salvos no projeto, só locais. */
  addVoiceTake: (fileId: string, take: VoiceTake) => void;
  removeVoiceTake: (fileId: string, takeId: string) => void;
  setActiveVoiceTake: (fileId: string, takeId: string | null) => void;
  setVoiceMix: (fileId: string, patch: Partial<VoiceMixSettings>) => void;

/**
 * Documento de letra por arquivo (legendas karaokê).
 */
  lyrics: Record<string, LyricDoc>;
  setLyricsDoc: (fileId: string, doc: LyricDoc | null) => void;

  /** Estado da transcrição automática de letra (Whisper). */
  transcribe: {
    fileId: string | null;
    active: boolean;
    stage: 'download' | 'infer' | '';
    pct: number;
    statusText: string;
  };
  transcribeLyrics: (
    fileId: string,
    opts?: { model?: WhisperModelKey; language?: string; maxDurationSec?: number; device?: 'webgpu' | 'wasm' }
  ) => Promise<boolean>;
  cancelTranscription: () => void;

  /** Restaura os projetos salvos no IndexedDB (chamado 1× no mount). */
  restoreProjects: () => Promise<void>;
  /** Apaga TODO o cache de projetos do armazenamento local. */
  clearProjectCache: () => Promise<void>;
}

// Flags de controle da fila (fora do estado p/ não causar re-render)
const ctrl = { pause: false, cancel: false };
// Blobs originais (File do upload / WAV da demo) para o cache IndexedDB —
// fora do estado: nunca disparam render.
const originalBlobs = new Map<string, Blob>();
// Cancelamento da transcrição de letra
let transcribeCancel = false;

// Marcador de build — aparece no log inicial. Se o navegador do usuário estiver
// com bundle antigo em cache, o log não mostrará esta versão (diagnóstico rápido).
export const APP_BUILD = 'v1.0.0';

// Debounce da re-fila automática (evita reprocessar a cada tick de um slider)
let reprocessTimer: ReturnType<typeof setTimeout> | null = null;
// Ajuste mudou DURANTE o processamento → refaz a separação ao terminar a fila.
let reprocessPending = false;
const REPROCESS_DEBOUNCE_MS = 600;

function now(): string {
  return new Date().toLocaleTimeString('pt-BR', { hour12: false });
}

/**
 * ID único com fallback — `crypto.randomUUID()` não existe em contextos
 * não seguros (HTTP) nem em navegadores antigos (Safari < 15.4, WebViews),
 * o que fazia o upload falhar silenciosamente.
 */
function makeId(): string {
  const c = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') {
    try {
      return c.randomUUID();
    } catch {
      /* segue para o fallback */
    }
  }
  if (c && typeof c.getRandomValues === 'function') {
    const buf = new Uint8Array(16);
    c.getRandomValues(buf);
    buf[6] = (buf[6] & 0x0f) | 0x40; // versão 4
    buf[8] = (buf[8] & 0x3f) | 0x80; // variante RFC
    const hex = Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function chunkSecondsFromSegment(seg: number): number {
  // 32→~4,6 s … 256→~9 s … 772→~19,5 s (afeta memória/latência do janelamento)
  return 4 + seg * 0.02;
}

/**
 * Reprocessa automaticamente os arquivos concluídos quando um ajuste que
 * afeta a separação muda (ex.: ativar o Modo Karaokê depois de processar).
 * Antes disso o botão "Iniciar" ficava desabilitado e nada acontecia.
 */
function scheduleReprocess(): void {
  if (reprocessTimer) clearTimeout(reprocessTimer);
  reprocessTimer = setTimeout(() => {
    reprocessTimer = null;
    const st = useStudio.getState();
    const hasDone = st.files.some((f) => f.status === 'concluido');
    if (!hasDone) return;
    if (st.isProcessing) {
      // Antes o ajuste era simplesmente ENGOLIDO aqui (o timer abortava e nada
      // acontecia — ex.: ativar Karaokê durante o processamento não gerava a
      // variante). Agora fica pendente e a fila refaz ao terminar.
      reprocessPending = true;
      return;
    }
    reenqueueDone();
    if (useStudio.getState().settings.autoProcess) void useStudio.getState().startProcessing();
  }, REPROCESS_DEBOUNCE_MS);
}

/** Marca os concluídos como "fila" com o motivo "Ajustes alterados". */
function reenqueueDone(): void {
  useStudio.setState((s) => ({
    files: s.files.map((f) =>
      f.status === 'concluido'
        ? { ...f, status: 'fila', progress: 0, etaSec: null, statusText: 'Ajustes alterados' }
        : f
    ),
  }));
  useStudio.getState().addLog('Ajustes alterados — arquivos concluídos voltaram para a fila para refazer a separação.', 'info');
}

/** Inicia o processamento automaticamente (se o ajuste estiver ativo e a fila livre). */
function maybeAutoStart(): void {
  const st = useStudio.getState();
  if (!st.settings.autoProcess) return;
  if (st.isProcessing) return;
  if (!st.files.some((f) => f.status === 'fila' || f.status === 'pausado')) return;
  void st.startProcessing();
}

const pitchTempoPersistTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Persiste o projeto no IndexedDB (fire-and-forget) — é isso que faz a fila
 * sobreviver ao refresh. Falhas de cota/IO viram aviso no log, nunca erro fatal.
 */
function persistProjectSafe(fileId: string): void {
  const st = useStudio.getState();
  if (!st.settings.persistProjects) return;
  const item = st.files.find((f) => f.id === fileId);
  if (!item || item.original.left.length === 0) return;
  putProject(item, originalBlobs.get(fileId) ?? null, st.lyrics[fileId] ?? null).catch((e) => {
    const msg = e instanceof Error ? e.message : String(e);
    st.addLog(`Não foi possível salvar "${item.name}" no cache local: ${msg}`, 'warn');
  });
}

export const useStudio = create<StudioState>()(
  persist(
    (set, get) => ({
  settings: { ...DEFAULT_SETTINGS },
  files: [],
  selectedFileId: null,
  isProcessing: false,
  globalProgress: { done: 0, total: 0 },
  logs: [
    { t: now(), msg: `Vocal Remover Web iniciado — build ${APP_BUILD}. Nenhum áudio sai do seu dispositivo.`, level: 'ok' },
  ],
  model: { status: 'nao-baixado', pct: 0, loadedMB: 0, totalMB: 0 },
  outDirName: null,
  lyrics: {},
  transcribe: { fileId: null, active: false, stage: '', pct: 0, statusText: '' },

  setSettings: (patch) => {
    const prev = get().settings;
    // "Apenas Vozes" × "Apenas Instrumental" são exclusivos: marcados juntos
    // anulavam as duas variantes principais no processamento (bug 2027-01-01).
    const next = { ...prev, ...patch, ...sanitizeOnlyFlags({ ...prev, ...patch }, patch) };
    set(() => ({ settings: next }));

    // Um ajuste que afeta a separação mudou? Reprocessa os arquivos concluídos
    // automaticamente (com debounce para não disparar a cada tick de slider).
    const affectsSeparation = SEPARATION_KEYS.some((k) => prev[k] !== next[k]);
    if (affectsSeparation) scheduleReprocess();
  },

  addLog: (msg, level = 'info') =>
    set((s) => ({ logs: [...s.logs.slice(-300), { t: now(), msg, level }] })),

  /* nota: reprocessPending é consumido dentro de startProcessing (ver loop abaixo) */

  selectFile: (id) => set({ selectedFileId: id }),

  addFiles: async (files) => {
    // Limites de entrada (valem para seletor E arrastar-e-soltar, que não
    // respeita o `accept` do input): tudo é decodificado inteiro na RAM,
    // então arquivo gigante / lote enorme matava a aba sem aviso.
    let batch = files;
    if (batch.length > MAX_FILES_PER_BATCH) {
      const msg = `Limite de ${MAX_FILES_PER_BATCH} arquivos por vez — ${batch.length - MAX_FILES_PER_BATCH} ficaram de fora. Adicione o restante depois.`;
      get().addLog(msg, 'warn');
      toast({ title: 'Arquivos demais de uma vez', description: msg, variant: 'destructive' });
      batch = batch.slice(0, MAX_FILES_PER_BATCH);
    }
    for (const f of batch) {
      if (!isSupportedInputFile(f.name, f.type)) {
        const msg = `"${f.name}" não é um arquivo suportado (${SUPPORTED_FORMATS_LABEL}) e foi ignorado.`;
        get().addLog(msg, 'warn');
        toast({ title: 'Arquivo ignorado', description: msg, variant: 'destructive' });
        continue;
      }
      if (f.size > MAX_FILE_BYTES) {
        const msg = `"${f.name}" tem ${(f.size / 1048576).toFixed(0)} MB — o limite é ${MAX_FILE_BYTES / 1048576} MB por arquivo (tudo é processado na memória do navegador). Comprima ou corte o arquivo e tente de novo.`;
        get().addLog(msg, 'error');
        toast({ title: 'Arquivo grande demais', description: msg, variant: 'destructive' });
        continue;
      }
      const id = makeId();
      const item: FileItem = {
        id,
        name: f.name,
        sizeBytes: f.size,
        durationSec: 0,
        status: 'fila',
        progress: 0,
        etaSec: null,
        statusText: isVideoInputFile(f.name, f.type) ? 'Extraindo áudio do vídeo…' : 'Decodificando…',
        original: { left: new Float32Array(0), right: new Float32Array(0), sampleRate: 44100 },
        variants: {},
        available: ['original'],
      };
      set((s) => ({ files: [...s.files, item], selectedFileId: s.selectedFileId ?? id }));
      try {
        const buf = await f.arrayBuffer();
        const decoded = await decodeToStereo44k(buf, f.name);
        const dur = decoded.durationSec;
        if (dur > MAX_DURATION_SEC) {
          set((s) => ({
            files: s.files.filter((it) => it.id !== id),
            selectedFileId: s.selectedFileId === id ? null : s.selectedFileId,
          }));
          const msg = `"${f.name}" tem ${(dur / 60).toFixed(1)} min — o limite é ${MAX_DURATION_SEC / 60} min por arquivo (tudo é processado na memória do navegador). Corte o arquivo e tente de novo.`;
          get().addLog(msg, 'error');
          toast({ title: 'Áudio longo demais', description: msg, variant: 'destructive' });
          continue;
        }
        set((s) => ({
          files: s.files.map((it) =>
            it.id === id
              ? {
                  ...it,
                  durationSec: dur,
                  original: { left: decoded.left, right: decoded.right, sampleRate: decoded.sampleRate },
                  statusText: 'Na fila',
                }
              : it
          ),
        }));
        get().addLog(
          isVideoInputFile(f.name, f.type)
            ? `"${f.name}" carregado — áudio extraído do vídeo, ${dur.toFixed(1)} s.`
            : `"${f.name}" carregado — ${dur.toFixed(1)} s, ${f.name.split('.').pop()?.toUpperCase()}`,
          'ok'
        );
        // Guarda o original e já persiste o projeto (sobrevive ao refresh mesmo
        // que o usuário feche antes de processar).
        originalBlobs.set(id, f);
        persistProjectSafe(id);
        // Tom/tempo de um projeto importado antes de carregar o arquivo?
        const pendingPt = loadPendingPitchTempo(f.name);
        if (pendingPt) {
          set((s) => ({
            files: s.files.map((it) =>
              it.id === id
                ? { ...it, pitchSemitones: pendingPt.pitchSemitones, tempoRate: pendingPt.tempoRate }
                : it
            ),
          }));
          get().addLog(
            `Tom/tempo do projeto importado reaplicados a "${f.name}": ${pitchLabel(pendingPt.pitchSemitones)}, ${tempoLabel(pendingPt.tempoRate)}.`,
            'ok'
          );
          persistProjectSafe(id);
        }
        // Ajustes de voz de um projeto importado antes de carregar o arquivo?
        const pendingVoice = loadPendingVoiceMix(f.name);
        if (pendingVoice) {
          set((s) => ({
            files: s.files.map((it) => (it.id === id ? { ...it, voiceMix: pendingVoice } : it)),
          }));
          get().addLog(`Ajustes de voz do projeto importado reaplicados a "${f.name}".`, 'ok');
          persistProjectSafe(id);
        }
        // Letra salva anteriormente para este arquivo? Restaura automaticamente.
        const savedDoc = loadLyricsFromLocal(f.name);
        if (savedDoc) {
          set((s) => ({ lyrics: { ...s.lyrics, [id]: savedDoc } }));
          get().addLog(`Letra restaurada para "${f.name}" (${savedDoc.lines.length} linhas${savedDoc.hasTimes ? ' sincronizadas' : ', sem tempos'}).`, 'info');
        }
        if (dur > 360) {
          get().addLog(`Aviso: "${f.name}" tem mais de 6 min — no motor IA o tempo pode ser longo. Considere o Modo Amostra (30 s).`, 'warn');
        }
        try {
          maybeAutoStart();
        } catch (autoErr) {
          // Se o disparo automático falhar, o arquivo ficava "Na fila" para sempre
          // sem explicação — agora o motivo aparece no registro.
          const m = autoErr instanceof Error ? autoErr.message : String(autoErr);
          get().addLog(`Falha ao iniciar o processamento automático: ${m}. Clique em “Iniciar Processamento”.`, 'error');
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const friendly = decodeErrorMessage(f.name, f.type);
        set((s) => ({
          files: s.files.map((it) =>
            it.id === id
              ? { ...it, status: 'erro', statusText: 'Erro', error: friendly }
              : it
          ),
        }));
        get().addLog(`Erro ao decodificar "${f.name}": ${friendly} (${msg})`, 'error');
        toast({
          title: isVideoInputFile(f.name, f.type)
            ? 'Não foi possível extrair o áudio do vídeo'
            : 'Não foi possível decodificar o arquivo',
          description: friendly,
          variant: 'destructive',
        });
      }
    }
  },

  addDemo: async () => {
    const id = makeId();
    const { left, right } = generateDemoBuffers();
    const dur = left.length / 44100;
    const item: FileItem = {
      id,
      name: 'tom-de-demonstracao.wav',
      sizeBytes: left.length * 4,
      durationSec: dur,
      status: 'fila',
      progress: 0,
      etaSec: null,
      statusText: 'Na fila',
      original: { left, right, sampleRate: 44100 },
      variants: {},
      available: ['original'],
    };
    set((s) => ({ files: [...s.files, item], selectedFileId: id }));
    get().addLog('Tom de demonstração gerado (voz central + backing lateral + baixo + percussão).', 'ok');
    try {
      originalBlobs.set(id, buffersToWavFile(left, right, 44100, 'tom-de-demonstracao.wav'));
      persistProjectSafe(id);
    } catch {
      /* demo sem blob — o fallback PCM do project-db cobre a restauração */
    }
    maybeAutoStart();
  },

  removeFile: (id) => {
    originalBlobs.delete(id);
    void deleteProject(id).catch(() => undefined);
    set((s) => {
      const files = s.files.filter((f) => f.id !== id);
      const lyrics = { ...s.lyrics };
      delete lyrics[id];
      return { files, lyrics, selectedFileId: s.selectedFileId === id ? (files[0]?.id ?? null) : s.selectedFileId };
    });
  },

  clearFinished: () => {
    for (const r of get().files.filter((f) => f.status === 'concluido')) {
      originalBlobs.delete(r.id);
      void deleteProject(r.id).catch(() => undefined);
    }
    set((s) => {
      const files = s.files.filter((f) => f.status !== 'concluido');
      return { files, selectedFileId: files.some((f) => f.id === s.selectedFileId) ? s.selectedFileId : (files[0]?.id ?? null) };
    });
  },

  setOutDirName: (name) => set({ outDirName: name }),

  moveFile: (fromId, toId) =>
    set((s) => {
      if (fromId === toId) return s;
      const arr = [...s.files];
      const from = arr.findIndex((f) => f.id === fromId);
      const to = arr.findIndex((f) => f.id === toId);
      if (from < 0 || to < 0) return s;
      const [moved] = arr.splice(from, 1);
      arr.splice(to, 0, moved);
      return { files: arr };
    }),

  pauseProcessing: () => {
    ctrl.pause = true;
    get().addLog('Pausa solicitada — concluindo o segmento atual…', 'warn');
  },

  cancelProcessing: () => {
    ctrl.cancel = true;
    get().addLog('Cancelamento solicitado…', 'warn');
  },

  setModelStatus: (patch) => set((s) => ({ model: { ...s.model, ...patch } })),

  downloadModelNow: async () => {
    const st = get().model;
    if (st.status === 'pronto') return true;
    if (st.status === 'baixando') return false;

    const cached = await getCachedModel();
    if (cached) {
      set({ model: { status: 'pronto', pct: 100, loadedMB: cached.byteLength / 1048576, totalMB: cached.byteLength / 1048576 } });
      get().addLog('Modelo HTDemucs encontrado em cache — pronto para uso.', 'ok');
      return true;
    }

    set({ model: { status: 'baixando', pct: 0, loadedMB: 0, totalMB: 0 } });
    get().addLog('Baixando modelo HTDemucs ONNX (~164 MB) do Hugging Face…');
    try {
      const buf = await downloadModel((loadedMB, totalMB, pct) => {
        set({ model: { status: 'baixando', pct, loadedMB, totalMB } });
      });
      set({ model: { status: 'pronto', pct: 100, loadedMB: buf.byteLength / 1048576, totalMB: buf.byteLength / 1048576 } });
      get().addLog(`Modelo baixado e salvo em cache (${(buf.byteLength / 1048576).toFixed(0)} MB). Próximas visitas não baixam de novo.`, 'ok');
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Falha desconhecida';
      set({ model: { status: 'erro', pct: 0, loadedMB: 0, totalMB: 0, error: msg } });
      get().addLog(`Erro ao baixar o modelo: ${msg}`, 'error');
      return false;
    }
  },

  ensureVariant: (fileId, key, karaokeIntensity) => {
    const file = get().files.find((f) => f.id === fileId);
    if (!file) return null;
    if (key === 'original') return file.original;
    // Karaokê materializado só vale para a intensidade em que foi gerado —
    // intensidade nova (ou reprocesso, que limpa karaokeCachedAt) regenera.
    if (key === 'karaoke' && file.variants.karaoke) {
      const intensity = karaokeIntensity ?? get().settings.karaokeIntensity;
      if (file.karaokeCachedAt === intensity) return file.variants.karaoke;
    } else if (file.variants[key]) {
      return file.variants[key]!;
    }
    const fs = file.original.sampleRate;
    // No Modo Amostra os stems têm 30 s e o original segue inteiro:
    // derivações usam o original cortado no tamanho do stem.
    const originalSlice = (n: number): StereoData =>
      file.original.left.length === n
        ? file.original
        : {
            left: file.original.left.slice(0, n),
            right: file.original.right.slice(0, n),
            sampleRate: fs,
          };

    if (key === 'instrumental') {
      const parts: StereoData[] = [];
      if (file.variants.drums && file.variants.bass && file.variants.other) {
        parts.push(file.variants.drums, file.variants.bass, file.variants.other);
      } else if (file.variants.vocals) {
        const n = Math.min(file.original.left.length, file.variants.vocals.left.length);
        const left = new Float32Array(n);
        const right = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          left[i] = file.original.left[i] - file.variants.vocals.left[i];
          right[i] = file.original.right[i] - file.variants.vocals.right[i];
        }
        parts.push({ left, right, sampleRate: fs });
      }
      if (!parts.length) return null;
      const inst = sumInstrumental(parts, fs);
      set((s) => ({
        files: s.files.map((f) =>
          f.id === fileId
            ? {
                ...f,
                variants: { ...f.variants, instrumental: inst },
                available: repairAvailable(f.available, { ...f.variants, instrumental: inst }, f.engineUsed),
              }
            : f
        ),
      }));
      return inst;
    }

    if (key === 'vocals') {
      // Recupera a voz de projeto processado no estado quebrado (sem voz nem
      // instrumental, só a partição do IA): voz = original − instrumental,
      // onde instrumental = bateria + baixo + outros. Sem reprocessar.
      const inst =
        file.variants.instrumental ??
        (file.engineUsed !== 'dsp' && file.variants.drums && file.variants.bass && file.variants.other
          ? sumInstrumental([file.variants.drums, file.variants.bass, file.variants.other], fs)
          : null);
      if (!inst) return null;
      const n = Math.min(file.original.left.length, inst.left.length);
      const left = new Float32Array(n);
      const right = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        left[i] = file.original.left[i] - inst.left[i];
        right[i] = file.original.right[i] - inst.right[i];
      }
      const voc: StereoData = { left, right, sampleRate: fs };
      set((s) => ({
        files: s.files.map((f) =>
          f.id === fileId
            ? {
                ...f,
                variants: { ...f.variants, vocals: voc },
                available: repairAvailable(f.available, { ...f.variants, vocals: voc }, f.engineUsed),
              }
            : f
        ),
      }));
      return voc;
    }

    if (key === 'karaoke') {
      const vocals = file.variants.vocals ?? get().ensureVariant(fileId, 'vocals');
      if (!vocals) return null;
      const intensity = karaokeIntensity ?? get().settings.karaokeIntensity;
      const kar = dspKaraoke(originalSlice(vocals.left.length), vocals, intensity);
      set((s) => ({
        files: s.files.map((f) =>
          f.id === fileId ? { ...f, variants: { ...f.variants, karaoke: kar }, karaokeCachedAt: intensity } : f
        ),
      }));
      return kar;
    }
    return null;
  },

  setCustomVariant: (fileId, data, label) => {
    set((s) => ({
      files: s.files.map((f) =>
        f.id === fileId
          ? {
              ...f,
              variants: { ...f.variants, custom: data },
              available: Array.from(new Set([...f.available, 'custom' as VariantKey])),
              statusText: label,
            }
          : f
      ),
    }));
    get().addLog(`Nova variante criada: ${label}`, 'ok');
  },

  setPitchTempo: (fileId, pitchSemitones, tempoRate) => {
    const pt = clampPitchTempo(pitchSemitones, tempoRate);
    set((s) => ({
      files: s.files.map((f) =>
        f.id === fileId ? { ...f, pitchSemitones: pt.pitchSemitones, tempoRate: pt.tempoRate } : f
      ),
    }));
    // Persiste no IndexedDB com debounce: arrastar o slider não pode regravar
    // o projeto inteiro (audio + stems) a cada tick.
    const prev = pitchTempoPersistTimers.get(fileId);
    if (prev) clearTimeout(prev);
    pitchTempoPersistTimers.set(
      fileId,
      setTimeout(() => {
        pitchTempoPersistTimers.delete(fileId);
        persistProjectSafe(fileId);
      }, 800)
    );
  },

  addVoiceTake: (fileId, take) => {
    set((s) => ({
      files: s.files.map((f) =>
        f.id === fileId
          ? { ...f, voiceTakes: [...(f.voiceTakes ?? []), take], activeVoiceTakeId: take.id }
          : f
      ),
    }));
    persistProjectSafe(fileId);
    get().addLog('Take de voz gravado e salvo no projeto (só neste dispositivo).', 'ok');
  },

  removeVoiceTake: (fileId, takeId) => {
    set((s) => ({
      files: s.files.map((f) => {
        if (f.id !== fileId) return f;
        const voiceTakes = (f.voiceTakes ?? []).filter((t) => t.id !== takeId);
        return {
          ...f,
          voiceTakes,
          activeVoiceTakeId:
            f.activeVoiceTakeId === takeId ? (voiceTakes[voiceTakes.length - 1]?.id ?? null) : f.activeVoiceTakeId,
        };
      }),
    }));
    persistProjectSafe(fileId);
  },

  setActiveVoiceTake: (fileId, takeId) => {
    set((s) => ({
      files: s.files.map((f) => (f.id === fileId ? { ...f, activeVoiceTakeId: takeId } : f)),
    }));
    persistProjectSafe(fileId);
  },

  setVoiceMix: (fileId, patch) => {
    set((s) => ({
      files: s.files.map((f) =>
        f.id === fileId
          ? { ...f, voiceMix: clampVoiceMix({ ...(f.voiceMix ?? DEFAULT_VOICE_MIX), ...patch }) }
          : f
      ),
    }));
    // Debounce igual ao tom/tempo: slider não regrava o projeto a cada tick.
    const prev = pitchTempoPersistTimers.get(fileId);
    if (prev) clearTimeout(prev);
    pitchTempoPersistTimers.set(
      fileId,
      setTimeout(() => {
        pitchTempoPersistTimers.delete(fileId);
        persistProjectSafe(fileId);
      }, 800)
    );
  },

  setLyricsDoc: (fileId, doc) => {
    const file = get().files.find((f) => f.id === fileId);
    set((s) => {
      const lyrics = { ...s.lyrics };
      if (doc) lyrics[fileId] = doc;
      else delete lyrics[fileId];
      return { lyrics };
    });
    // Persiste por NOME do arquivo (sobrevive a recarregamentos; a letra volta
    // sozinha quando o mesmo arquivo for adicionado de novo).
    if (file) saveLyricsToLocal(file.name, doc);
    // E dentro do projeto no IndexedDB (Fase 4), com debounce: editar linha a
    // linha não regrava o projeto inteiro a cada tecla.
    const prev = pitchTempoPersistTimers.get(fileId);
    if (prev) clearTimeout(prev);
    pitchTempoPersistTimers.set(
      fileId,
      setTimeout(() => {
        pitchTempoPersistTimers.delete(fileId);
        persistProjectSafe(fileId);
      }, 800)
    );
  },

  cancelTranscription: () => {
    if (get().transcribe.active) {
      transcribeCancel = true;
      get().addLog('Cancelamento da transcrição solicitado…', 'warn');
    }
  },

  restoreProjects: async () => {
    if (get().files.length) return; // sessão já ativa (ex.: HMR) — não duplica
    const saved = await listProjects();
    if (!saved.length || !get().settings.persistProjects) return;

    const restored: FileItem[] = [];
    let failed = 0;
    for (const rec of saved) {
      try {
        let original: StereoData | null = null;
        const pcmOriginal = rec.variants.__original;
        if (pcmOriginal) {
          original = storedToStereo(pcmOriginal, rec.sampleRate);
        } else if (rec.blob) {
          const buf = await rec.blob.arrayBuffer();
          const decoded = await decodeToStereo44k(buf, rec.name);
          // Original sempre inteiro. (Versões antigas cortavam o original no
          // Modo Amostra e gravavam originalSamples=30 s; ignorar esse corte
          // aqui recupera a música inteira dos projetos já salvos.)
          original = {
            left: decoded.left,
            right: decoded.right,
            sampleRate: decoded.sampleRate,
          };
        }
        if (!original || original.left.length === 0) throw new Error('áudio original ausente');

        const variants: Partial<Record<VariantKey, StereoData>> = {};
        for (const key of Object.keys(rec.variants) as Array<keyof PersistedProject['variants']>) {
          if (key === '__original') continue;
          const v = rec.variants[key];
          if (v) variants[key as VariantKey] = storedToStereo(v, rec.sampleRate);
        }

        restored.push({
          id: rec.id,
          name: rec.name,
          sizeBytes: rec.sizeBytes,
          durationSec: original.left.length / original.sampleRate,
          status: rec.status === 'concluido' ? 'concluido' : 'fila',
          progress: rec.status === 'concluido' ? 1 : 0,
          etaSec: null,
          statusText: rec.status === 'concluido' ? 'Restaurado do cache' : 'Na fila',
          original,
          variants,
          available: repairAvailable(rec.available, variants, rec.engineUsed),
          engineUsed: rec.engineUsed,
          karaokeCachedAt: rec.karaokeCachedAt,
          vocalResidualPct: rec.vocalResidualPct,
          ...clampPitchTempo(rec.pitchSemitones ?? 0, rec.tempoRate ?? 1),
          voiceTakes: (rec.voiceTakes ?? []).map((t) => ({
            id: t.id,
            createdAt: t.createdAt,
            startSec: t.startSec,
            durationSec: t.durationSec,
            pitchSemitones: t.pitchSemitones,
            tempoRate: t.tempoRate,
            data: storedToStereo(t.stored, t.sampleRate),
          })),
          activeVoiceTakeId: rec.activeVoiceTakeId ?? null,
          voiceMix: rec.voiceMix ? clampVoiceMix(rec.voiceMix) : undefined,
        });
      } catch {
        failed++;
        void deleteProject(rec.id).catch(() => undefined);
      }
    }

    if (!restored.length) {
      if (failed) get().addLog(`${failed} projeto(s) do cache local estavam ilegíveis e foram descartados.`, 'warn');
      return;
    }
    // Letras salvas dentro dos projetos (Fase 4) voltam junto — inclusive as
    // correções manuais. Projeto antigo sem letra no IndexedDB cai no
    // localStorage por nome, como antes.
    const restoredLyrics: Record<string, LyricDoc> = {};
    for (const rec of saved) {
      if (!restored.some((f) => f.id === rec.id)) continue;
      const fromProject = parseLyricDoc(rec.lyrics);
      const doc = fromProject ?? loadLyricsFromLocal(rec.name);
      if (doc) restoredLyrics[rec.id] = doc;
    }
    set((s) => ({
      files: [...restored, ...s.files],
      lyrics: { ...restoredLyrics, ...s.lyrics },
      selectedFileId:
        s.selectedFileId ?? (restored.find((f) => f.status === 'concluido') ?? restored[0]).id,
    }));
    get().addLog(
      `${restored.length} projeto(s) restaurado(s) do armazenamento local — stems prontos para tocar e baixar.${failed ? ` ${failed} ilegível(is) descartado(s).` : ''}`,
      'ok'
    );
  },

  clearProjectCache: async () => {
    await clearAllProjects();
    get().addLog('Cache de projetos apagado do armazenamento local.', 'warn');
  },

  transcribeLyrics: async (fileId, opts) => {
    const st = get();
    if (st.transcribe.active) {
      st.addLog('Já existe uma transcrição em andamento.', 'warn');
      return false;
    }
    const file = st.files.find((f) => f.id === fileId);
    if (!file) return false;
    // Fonte ideal: o stem de VOZES (menos instrumento → acurácia muito maior).
    const source = file.variants.vocals ?? file.original;
    if (!source.left.length) {
      toast({ title: 'Nada para transcrever', description: 'Carregue/processse o áudio primeiro.', variant: 'destructive' });
      return false;
    }
    const model = opts?.model ?? 'base';
    transcribeCancel = false;
    set({ transcribe: { fileId, active: true, stage: 'download', pct: 0, statusText: 'Preparando…' } });
    get().addLog(`Transcrição automática iniciada para "${file.name}" (${WHISPER_MODELS[model].label}${source === file.variants.vocals ? ', fonte: stem de vozes' : ', fonte: áudio original — separe as vozes para mais acurácia'}).`);

    try {
      const result = await transcribeStereo(source, {
        model,
        language: opts?.language,
        maxDurationSec: opts?.maxDurationSec,
        device: opts?.device,
        onStage: (stage, pct, statusText) =>
          set({ transcribe: { fileId, active: true, stage, pct, statusText } }),
        onLog: (msg, level) => get().addLog(msg, level),
        shouldStop: () => (transcribeCancel ? 'cancel' : null),
      });
      if (!result.lines.length) {
        toast({
          title: 'Nenhuma letra detectada',
          description: 'O Whisper não encontrou fala/voz cantada neste áudio (instrumental?). Tente o modelo Base ou Small, ou transcreva a partir do áudio original.',
        });
        get().addLog('Transcrição não produziu versos.', 'warn');
        return false;
      }
      const doc: LyricDoc = {
        title: `Auto · Whisper ${model === 'small' ? 'Small' : model === 'base' ? 'Base' : 'Tiny'}`,
        lines: result.lines,
        offset: 0,
        hasTimes: true,
        source: 'whisper',
      };
      get().setLyricsDoc(fileId, doc);
      get().addLog(`Letra transcrita automaticamente: ${result.lines.length} versos salvos como legenda karaokê.`, 'ok');
      toast({
        title: 'Letra gerada automaticamente!',
        description: `${result.lines.length} versos sincronizados${result.wordLevel ? ' (karaokê palavra a palavra)' : ''}. Toque no player e veja a letra rolar.`,
      });
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === '__CANCEL__') {
        get().addLog('Transcrição cancelada pelo usuário.', 'warn');
      } else {
        // Tela só em português acionável; o erro original fica no registro.
        get().addLog(`Erro na transcrição (original): ${msg}`, 'error');
        toast({
          title: 'Erro na transcrição automática',
          description: friendlyTranscribeError(msg).slice(0, 220),
          variant: 'destructive',
        });
      }
      return false;
    } finally {
      set({ transcribe: { fileId: null, active: false, stage: '', pct: 0, statusText: '' } });
    }
  },

  startProcessing: async (ids) => {
    const st = get();
    if (st.isProcessing) return;

    const scopeIds = ids && ids.length ? new Set(ids) : null;
    const inScope = (f: FileItem) => !scopeIds || scopeIds.has(f.id);
    const initial = st.files.filter(
      (f) => inScope(f) && (f.status === 'fila' || f.status === 'pausado' || (f.status === 'erro' && f.original.left.length > 0))
    );
    if (!initial.length) {
      st.addLog('Nenhum arquivo na fila. Adicione músicas primeiro.', 'warn');
      return;
    }

    ctrl.pause = false;
    ctrl.cancel = false;
    set({ isProcessing: true, globalProgress: { done: 0, total: initial.length } });

    if (st.settings.engine === 'ia') {
      st.addLog('Motor selecionado: IA — Demucs (HTDemucs 4 stems).');
      const ok = await get().downloadModelNow();
      if (!ok) {
        set({ isProcessing: false });
        get().addLog('Processamento cancelado: o modelo de IA não está disponível. Tente o motor Rápido (DSP).', 'error');
        return;
      }
    } else {
      get().addLog('Motor selecionado: Rápido — DSP v3 (coerência de centro + supressão de fundo repetitivo, sem download).');
    }

    let done = 0;
    let total = initial.length;
    let okCount = 0;
    let firstPass = true;

    // Watchdog: se o progresso não mudar por >60 s (aba em segundo plano suspensa,
    // download travado, etc.) avisa no registro — antes o usuário via só "não separa".
    let lastSig = '';
    let lastSigAt = Date.now();
    let stalledWarned = false;
    const watchdog = setInterval(() => {
      const st = get();
      if (!st.isProcessing) return;
      const cur = st.files.find((f) => f.status === 'processando');
      const modelPart = st.model.status === 'baixando' ? `|mdl:${st.model.pct}` : '';
      const sig = `${cur?.id ?? ''}|${cur ? `${cur.progress.toFixed(3)}${cur.statusText}` : ''}${modelPart}`;
      if (sig !== lastSig) {
        lastSig = sig;
        lastSigAt = Date.now();
        stalledWarned = false;
        return;
      }
      if (!stalledWarned && Date.now() - lastSigAt > 60000) {
        stalledWarned = true;
        const where = cur ? `em “${cur.statusText}”` : 'no download do modelo';
        get().addLog(`Atenção: o processamento está sem avançar há mais de 1 minuto (${where}). Mantenha a aba visível — navegadores suspendem abas em segundo plano. Se não avançar, cancele e recomece.`, 'warn');
      }
    }, 5000);

    // Loop externo: drena a fila — arquivos adicionados (ou re-enfileirados por
    // mudança de ajustes) durante a execução também são processados.
    try {
      while (!ctrl.cancel) {
        const queue = get().files.filter((f) => {
          if (!inScope(f)) return false;
          if (f.status === 'fila' || f.status === 'pausado') return true;
          return firstPass && f.status === 'erro' && f.original.left.length > 0;
        });
        firstPass = false;
        if (!queue.length) {
          // Ajuste de separação mudou enquanto a fila rodava → refaz agora.
          if (reprocessPending && !ctrl.cancel) {
            reprocessPending = false;
            reenqueueDone();
            continue;
          }
          break;
        }

        total = Math.max(total, done + queue.length);
        set((s) => ({ globalProgress: { done, total } }));

        for (const file of queue) {
          if (ctrl.cancel) break;
          while (ctrl.pause && !ctrl.cancel) {
            await new Promise((r) => setTimeout(r, 300));
          }
          if (ctrl.cancel) break;

          try {
            await processOne(file.id, set, get);
            okCount++;
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            if (msg === '__CANCEL__') break;
            set((s) => ({
              files: s.files.map((f) => (f.id === file.id ? { ...f, status: 'pausado', statusText: 'Pausado' } : f)),
            }));
            if (msg === '__PAUSE__') {
              get().addLog(`"${file.name}" pausado. Clique em Iniciar Processamento para continuar.`, 'warn');
            } else {
              set((s) => ({
                files: s.files.map((f) =>
                  f.id === file.id ? { ...f, status: 'erro', statusText: 'Erro', error: msg } : f
                ),
              }));
              get().addLog(`Erro ao processar "${file.name}": ${msg}`, 'error');
              toast({
                title: `Erro ao processar "${file.name}"`,
                description: msg,
                variant: 'destructive',
              });
            }
          }
          done++;
          set((s) => ({ globalProgress: { done, total } }));
        }
      }
    } finally {
      clearInterval(watchdog);
    }

    set({ isProcessing: false });
    if (ctrl.cancel) {
      get().addLog('Processamento cancelado pelo usuário.', 'warn');
    } else {
      get().addLog('Fila concluída. Ouça e baixe os stems no player.', 'ok');
      if (okCount > 0) {
        toast({
          title: okCount === 1 ? 'Separação concluída' : `${okCount} músicas separadas`,
          description: 'Troque entre Original / Vozes / Instrumental no player ou baixe os stems.',
        });
      }
    }
  },
    }),
    {
      // Persiste apenas as preferências (nunca o áudio — buffers são voláteis).
      name: 'vrw-settings-v1',
      partialize: (s) => ({ settings: s.settings }) as unknown as StudioState,
      // Merge profundo dos ajustes: campos novos (volume, persistProjects…)
      // ganham o default mesmo com settings antigos já salvos no navegador.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<StudioState>;
        return {
          ...current,
          ...p,
          settings: (() => { const merged = { ...DEFAULT_SETTINGS, ...current.settings, ...(p.settings ?? {}) }; return { ...merged, ...sanitizeOnlyFlags(merged) }; })(),
        } as StudioState;
      },
      skipHydration: true, // rehidratado manualmente após o mount (evita mismatch SSR)
    }
  )
);

// ------------------------------------------------------------------

type SetFn = typeof useStudio.setState;
type GetFn = typeof useStudio.getState;

async function processOne(fileId: string, set: SetFn, get: GetFn): Promise<void> {
  const settings = get().settings;
  const file = get().files.find((f) => f.id === fileId);
  if (!file) return;

  const update = (patch: Partial<FileItem>) =>
    set((s) => ({ files: s.files.map((f) => (f.id === fileId ? { ...f, ...patch } : f)) }));

  update({ status: 'processando', progress: 0, statusText: 'Preparando…', error: undefined });

  if (file.original.left.length === 0) {
    throw new Error('O áudio não foi decodificado — remova o arquivo da fila e carregue novamente.');
  }

  const fs = file.original.sampleRate;

  // Modo Amostra: corta em 30 s
  let src: StereoData = file.original;
  if (settings.sampleMode) {
    const len = Math.min(src.left.length, Math.floor(30 * fs));
    src = { left: src.left.slice(0, len), right: src.right.slice(0, len), sampleRate: fs };
    update({ statusText: 'Modo Amostra (30 s)' });
  }

  const onProgress = (pct: number, statusText: string, etaSec: number | null) =>
    update({ progress: pct, statusText, etaSec });

  const shouldStop = () => (ctrl.cancel ? 'cancel' : ctrl.pause ? 'pause' : null);
  const onLog = (msg: string) => get().addLog(msg);

  let stems: Partial<Record<VariantKey, StereoData>> = {};
  let available: VariantKey[] = ['original'];
  // No DSP os stems extras (HPSS) NÃO particionam a voz: drums+bass+other = original.
  // O instrumental correto continua sendo o complemento exato do motor v3 (orig − voz).
  let dspOwnInst = false;

  if (settings.engine === 'dsp') {
    // Diagnóstico de gravações ao vivo / mixagens quase mono: o DSP depende da
    // diferença entre canais (mid/side) — em áudio quase mono ele perde a voz.
    // Avisamos ANTES de gastar tempo de processamento.
    const corr = stereoCorrelation(src);
    if (corr > 0.93) {
      get().addLog(
        `Aviso: este áudio é quase mono (correlação L/R ${corr.toFixed(2)}) — típico de gravações ao vivo. O motor Rápido (DSP) perde eficiência nesse caso; para separar vozes de verdade, troque para o motor IA (Demucs).`,
        'warn'
      );
    }
    // Motor v3: máscara espectral de coerência + REPET. Se falhar (ex.: memória
    // baixa em celular), cai para o crossover simples em vez de abortar.
    let res;
    try {
      res = await dspSeparateAsync(src, {
        onProgress: (p) => onProgress(0.05 + p * 0.4, 'Separando (DSP)…', null),
        shouldStop,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === '__CANCEL__' || msg === '__PAUSE__') throw e;
      get().addLog(`DSP avançado falhou (${msg}) — usando separação rápida simples.`, 'warn');
      res = await dspSeparateLegacyAsync(src, {
        onProgress: (p) => onProgress(0.05 + p * 0.4, 'Separando (DSP simples)…', null),
        shouldStop,
      });
    }
    stems = { vocals: res.vocals, instrumental: res.instrumental };
    available = ['original', 'vocals', 'instrumental'];
    dspOwnInst = true;

    // Stems extras do DSP (bateria/baixo/outros) — HPSS heurístico. Falha
    // (memória/áudio curto) não aborta: segue só com vozes + instrumental.
    if (settings.fourStems) {
      try {
        const ext = await dspExtendedStemsAsync(src, {
          onProgress: (p) => onProgress(0.45 + p * 0.2, 'Extraindo bateria/baixo/outros (DSP)…', null),
          shouldStop,
        });
        stems.drums = ext.drums;
        stems.bass = ext.bass;
        stems.other = ext.other;
        available = [...available, 'drums', 'bass', 'other'];
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === '__CANCEL__' || msg === '__PAUSE__') throw e;
        get().addLog(`Stems extras falharam (${msg}) — mantendo vozes + instrumental.`, 'warn');
      }
    }
  } else {
    // Modo leve resolve blocos menores, sem shifts/ensemble e com respiro
    // entre blocos (src/lib/light-mode.ts); desligado = parâmetros de sempre.
    const run = resolveRunParams({
      lightMode: settings.lightMode,
      chunkSeconds: chunkSecondsFromSegment(settings.segmentSize),
      overlapFrac: settings.overlapPct / 100,
      shifts: settings.shifts,
      ensemble: settings.ensemble,
    });
    if (settings.lightMode) {
      get().addLog('Modo leve ativo: blocos menores, sem passes extras/ensemble, respiro entre blocos.');
    }
    const runOpts = {
      modelBuffer: await getCachedModel(),
      useGpu: settings.gpu && typeof navigator !== 'undefined' && 'gpu' in navigator,
      chunkSeconds: run.chunkSeconds,
      overlapFrac: run.overlapFrac,
      shifts: run.shifts,
      yieldMs: run.yieldMs,
      singleThread: run.singleThread,
      onProgress,
      onLog,
      shouldStop,
    };
    if (!runOpts.modelBuffer) throw new Error('Modelo não encontrado em cache');

    const first = await separateDemucs(src, runOpts);
    stems = { vocals: first.vocals, drums: first.drums, bass: first.bass, other: first.other };
    available = ['original', 'vocals', 'drums', 'bass', 'other'];

    if (run.ensemble) {
      get().addLog('Ensemble: 2ª passada com janelamento diferente…');
      const second = await separateDemucs(src, {
        ...runOpts,
        chunkSeconds: chunkSecondsFromSegment(Math.min(772, settings.segmentSize * 2)),
        overlapFrac: Math.min(0.45, (settings.overlapPct * 1.5) / 100),
      });
      onProgress(0.97, 'Combinando ensemble…', null);
      for (const k of ['vocals', 'drums', 'bass', 'other'] as const) {
        const a = stems[k]!;
        const b = second[k];
        for (let i = 0; i < a.left.length; i++) {
          a.left[i] = (a.left[i] + b.left[i]) / 2;
          a.right[i] = (a.right[i] + b.right[i]) / 2;
        }
      }
      get().addLog('Ensemble concluído (média das 2 execuções).', 'ok');
    }
  }

  // Materializa e pós-processa as variantes pedidas (em blocos, sem travar a UI)
  const postTargets: Array<{ key: VariantKey; data: StereoData }> = [];
  const wanted = wantedMainVariants(settings);
  const wantVocals = wanted.vocals;
  const wantInst = wanted.instrumental;

  if (stems.vocals && wantVocals) postTargets.push({ key: 'vocals', data: stems.vocals });
  if (stems.drums && stems.bass && stems.other) {
    if (settings.fourStems) {
      postTargets.push({ key: 'drums', data: stems.drums });
      postTargets.push({ key: 'bass', data: stems.bass });
      postTargets.push({ key: 'other', data: stems.other });
      available = Array.from(new Set([...available, 'drums', 'bass', 'other']));
    }
    if (wantInst) {
      // IA: Demucs particiona 4 stems → instrumental = drums + bass + other.
      // DSP: drums+bass+other = mix inteiro (HPSS não separa voz) → usa o
      // instrumental complementar do motor v3 (original − vozes).
      if (dspOwnInst && stems.instrumental) {
        postTargets.push({ key: 'instrumental', data: stems.instrumental });
      } else {
        const inst = sumInstrumental([stems.drums, stems.bass, stems.other], fs);
        postTargets.push({ key: 'instrumental', data: inst });
      }
    }
  } else if (stems.instrumental && wantInst) {
    postTargets.push({ key: 'instrumental', data: stems.instrumental });
  }

  const finalVariants: Partial<Record<VariantKey, StereoData>> = {};
  for (let i = 0; i < postTargets.length; i++) {
    const t = postTargets[i];
    onProgress(0.65 + ((i / postTargets.length) * 0.33), `Pós-processando ${VARIANT_LABEL_PT[t.key]}…`, null);
    finalVariants[t.key] = await postProcessAsync(t.data, t.key, settings, {
      onProgress: (p) => onProgress(0.65 + ((i + p) / postTargets.length) * 0.33, `Pós-processando ${VARIANT_LABEL_PT[t.key]}…`, null),
      shouldStop,
    });
  }
  onProgress(0.98, 'Finalizando…', null);

  // Karaokê entra sempre que há voz (derivado sob demanda em ensureVariant).
  const finalAvail = availableFromVariants(finalVariants, settings.engine);

  // Métrica de qualidade: resíduo de voz no instrumental — energia RMS do canal
  // central do instrumental relativa à da mix. A voz mora no centro (mid);
  // quanto menos energia central sobrou no instrumental, melhor a separação.
  let vocalResidual: number | undefined;
  if (finalVariants.instrumental) {
    vocalResidual = vocalResidualPct(src, finalVariants.instrumental);
    const cls =
      vocalResidual < 4 ? 'Excelente' : vocalResidual < 10 ? 'Bom' : vocalResidual < 20 ? 'Razoável' : 'Alto';
    const tip =
      vocalResidual >= 20
        ? settings.engine === 'dsp'
          ? ' — sugestão: use o motor IA (Demucs)'
          : ' — sugestão: aumente Overlap e/ou Shifts'
        : vocalResidual >= 10
          ? settings.engine === 'dsp'
            ? ' — considere o motor IA para mais limpeza'
            : ' — considere aumentar Overlap/Shifts'
          : '';
    get().addLog(
      `Qualidade: resíduo de voz no instrumental ≈ ${vocalResidual.toFixed(1)}% (${cls})${tip}.`,
      vocalResidual >= 20 ? 'warn' : 'ok'
    );
  }

  update({
    status: 'concluido',
    progress: 1,
    statusText: 'Concluído',
    etaSec: null,
    // Variantes substituídas por inteiro: nada da separação anterior
    // sobrevive (karaokê/custom derivados dos stems velhos incluídos).
    variants: { ...finalVariants },
    available: finalAvail,
    engineUsed: settings.engine,
    vocalResidualPct: vocalResidual,
    karaokeCachedAt: undefined,
    processedVersion: (file.processedVersion ?? 0) + 1,
    // Modo Amostra NÃO toca no original: os stems têm 30 s, a música segue
    // inteira e recuperável ao desligar o modo e reprocessar.
  });
  get().addLog(
    `"${file.name}" concluído (${settings.engine === 'ia' ? 'IA · Demucs' : 'DSP'}${settings.ensemble ? ' + ensemble' : ''}) — ${finalAvail.length} variantes.`,
    'ok'
  );

  // Projeto salvo no IndexedDB — é isso que faz a fila sobreviver ao refresh.
  persistProjectSafe(fileId);
}

/**
 * Resíduo de voz no instrumental (%): √(energia central do instrumental /
 * energia central da mix) × 100, amostrado. 0% = toda a voz saiu.
 */
function vocalResidualPct(original: StereoData, instrumental: StereoData): number {
  const n = Math.min(original.left.length, instrumental.left.length);
  const step = Math.max(1, Math.floor(n / 400000));
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += step) {
    const om = (original.left[i] + original.right[i]) / 2;
    const im = (instrumental.left[i] + instrumental.right[i]) / 2;
    num += im * im;
    den += om * om;
  }
  if (den <= 1e-12) return 0;
  return Math.sqrt(num / den) * 100;
}

/** Correlação Pearson L×R (amostrada) — perto de 1 = mixagem quase mono. */
function stereoCorrelation(data: { left: Float32Array; right: Float32Array }): number {
  const n = data.left.length;
  const step = Math.max(1, Math.floor(n / 200000)); // ~200k amostras no máximo
  let sl = 0;
  let sr = 0;
  let sll = 0;
  let srr = 0;
  let slr = 0;
  let count = 0;
  for (let i = 0; i < n; i += step) {
    const l = data.left[i];
    const r = data.right[i];
    sl += l;
    sr += r;
    sll += l * l;
    srr += r * r;
    slr += l * r;
    count++;
  }
  if (!count) return 0;
  const cov = slr / count - (sl / count) * (sr / count);
  const vl = sll / count - (sl / count) ** 2;
  const vr = srr / count - (sr / count) ** 2;
  const den = Math.sqrt(vl * vr);
  return den > 1e-12 ? cov / den : 0;
}

/** Rótulos curtos usados nos status de progresso. */
const VARIANT_LABEL_PT: Partial<Record<VariantKey, string>> = {
  vocals: 'Vozes',
  instrumental: 'Instrumental',
  karaoke: 'Karaokê',
  drums: 'Bateria',
  bass: 'Baixo',
  other: 'Outros',
  custom: 'Personalizada',
};

/** Exporta helper usado pela UI para salvar o tom de demonstração como arquivo real. */
export { buffersToWavFile };

// (debug/e2e) acesso ao store via console do navegador: __studio.getState()
if (typeof window !== 'undefined') {
  (window as unknown as { __studio: typeof useStudio }).__studio = useStudio;
}
