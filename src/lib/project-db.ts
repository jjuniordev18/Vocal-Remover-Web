'use client';

/**
 * Persistência de projetos em IndexedDB — faz a fila sobreviver ao refresh.
 *
 * O que é salvo por arquivo:
 *  - metadados (nome, duração, status, variantes disponíveis, métricas);
 *  - o arquivo original (Blob) — ao restaurar ele é re-decodificado e cortado
 *    no tamanho exato do "original" da sessão (necessário p/ Modo Amostra);
 *  - os stems como PCM 16 bits (metade do espaço do Float32; fidelidade total
 *    para audição/exportação). O karaokê NÃO é salvo — ele é derivável de
 *    original + vozes em tempo real (ensureVariant).
 *
 * Cota: mantemos no máximo ~400 MB; o projeto mais antigo é removido (LRU)
 * quando um novo não cabe. Falhas de cota são reportadas ao log, nunca
 * quebram o app (o comportamento volta a ser "não persistir").
 */

import type { FileItem, StereoData, VariantKey, VoiceMixSettings } from './types';
import { clampVoiceMix } from './voice-recording';
import type { LyricDoc } from './lyrics';

const DB_NAME = 'vrw-projects-v1';
const STORE = 'files';
export const MAX_PROJECT_CACHE_BYTES = 400 * 1024 * 1024;

interface StoredVariant {
  l: ArrayBuffer; // PCM 16 bits canal esquerdo
  r: ArrayBuffer; // PCM 16 bits canal direito
}

export interface PersistedProject {
  id: string;
  name: string;
  sizeBytes: number;
  durationSec: number;
  status: FileItem['status'];
  statusText: string;
  available: VariantKey[];
  engineUsed?: 'ia' | 'dsp';
  karaokeCachedAt?: number;
  vocalResidualPct?: number;
  /** Tom/tempo do player (Fase 1) — restaurados junto com o projeto. */
  pitchSemitones?: number;
  tempoRate?: number;
  /** Takes da voz gravada (Fase 3) em PCM 16 bits + ajustes da mixagem. */
  voiceTakes?: Array<{
    id: string;
    createdAt: number;
    startSec: number;
    durationSec: number;
    pitchSemitones: number;
    tempoRate: number;
    sampleRate: number;
    stored: StoredVariant;
  }>;
  activeVoiceTakeId?: string | null;
  voiceMix?: VoiceMixSettings;
  /** Letra (editada ou não) — Fase 4: volta junto com o projeto restaurado. */
  lyrics?: LyricDoc;
  /** Amostras do "original" desta sessão (restaurações cortam o blob nisso). */
  originalSamples: number;
  sampleRate: number;
  savedAt: number;
  audioBytes: number;
  /** Arquivo original de entrada (re-decodificado ao restaurar). */
  blob: Blob | null;
  /** Fallback: original em PCM quando não há blob (ex.: demo gerada). */
  variants: Partial<Record<VariantKey | '__original', StoredVariant>>;
}

// ---------------------------------------------------------------- helpers

function f32ToI16(src: Float32Array): ArrayBuffer {
  const out = new Int16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    out[i] = v <= -1 ? -32768 : v >= 1 ? 32767 : (v * 32768) | 0;
  }
  return out.buffer;
}

function i16ToF32(buf: ArrayBuffer): Float32Array {
  const src = new Int16Array(buf);
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = src[i] / 32768;
  return out;
}

export function stereoToStored(d: StereoData): StoredVariant {
  return { l: f32ToI16(d.left), r: f32ToI16(d.right) };
}

export function storedToStereo(v: StoredVariant, sampleRate: number): StereoData {
  return { left: i16ToF32(v.l), right: i16ToF32(v.r), sampleRate };
}

// ---------------------------------------------------------------- db access

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, 1);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

function txDone(tx: IDBTransaction, request: IDBRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB falhou'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB abortada'));
    void request;
  });
}

/** Lista todos os projetos salvos (mais recentes primeiro). */
export async function listProjects(): Promise<PersistedProject[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => {
        const rows = (req.result ?? []) as PersistedProject[];
        resolve(rows.sort((a, b) => b.savedAt - a.savedAt));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function allProjectsBytes(db: IDBDatabase, excludeId?: string): Promise<Array<Pick<PersistedProject, 'id' | 'savedAt' | 'audioBytes'>>> {
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => {
        const rows = (req.result ?? []) as PersistedProject[];
        resolve(
          rows
            .filter((r) => r.id !== excludeId)
            .map((r) => ({ id: r.id, savedAt: r.savedAt, audioBytes: r.audioBytes ?? 0 }))
        );
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function deleteById(db: IDBDatabase, id: string): Promise<void> {
  try {
    const tx = db.transaction(STORE, 'readwrite');
    void txDone(tx, tx.objectStore(STORE).delete(id));
  } catch {
    /* best effort */
  }
}

/**
 * Salva/atualiza um projeto. Aplica a cota LRU (~400 MB): se não couber,
 * os projetos mais antigos são removidos. Erros de cota são propagados
 * para o chamador reportar no log.
 */
export async function putProject(item: FileItem, blob: Blob | null, lyrics?: LyricDoc | null): Promise<void> {
  const db = await openDb();
  if (!db) throw new Error('IndexedDB indisponível neste navegador');

  const variants: PersistedProject['variants'] = {};
  let audioBytes = blob?.size ?? 0;
  for (const key of Object.keys(item.variants) as VariantKey[]) {
    if (key === 'karaoke') continue; // derivável em tempo real
    const v = item.variants[key];
    if (!v || v.left.length === 0) continue;
    const stored = stereoToStored(v);
    variants[key] = stored;
    audioBytes += stored.l.byteLength + stored.r.byteLength;
  }
  if (!blob && item.original.left.length > 0) {
    const stored = stereoToStored(item.original);
    variants.__original = stored;
    audioBytes += stored.l.byteLength + stored.r.byteLength;
  }

  const voiceTakes: NonNullable<PersistedProject['voiceTakes']> = [];
  for (const take of item.voiceTakes ?? []) {
    if (!take.data || take.data.left.length === 0) continue;
    const stored = stereoToStored(take.data);
    voiceTakes.push({
      id: take.id,
      createdAt: take.createdAt,
      startSec: take.startSec,
      durationSec: take.durationSec,
      pitchSemitones: take.pitchSemitones,
      tempoRate: take.tempoRate,
      sampleRate: take.data.sampleRate,
      stored,
    });
    audioBytes += stored.l.byteLength + stored.r.byteLength;
  }

  const rec: PersistedProject = {
    id: item.id,
    name: item.name,
    sizeBytes: item.sizeBytes,
    durationSec: item.durationSec,
    status: item.status,
    statusText: item.statusText,
    available: item.available,
    engineUsed: item.engineUsed,
    karaokeCachedAt: item.karaokeCachedAt,
    vocalResidualPct: item.vocalResidualPct,
    pitchSemitones: item.pitchSemitones,
    tempoRate: item.tempoRate,
    voiceTakes,
    activeVoiceTakeId: item.activeVoiceTakeId ?? null,
    voiceMix: item.voiceMix ? clampVoiceMix(item.voiceMix) : undefined,
    lyrics: lyrics ?? undefined,
    originalSamples: item.original.left.length,
    sampleRate: item.original.sampleRate,
    savedAt: Date.now(),
    audioBytes,
    blob,
    variants,
  };

  // Cota LRU: remova os mais antigos até o novo projeto caber.
  const others = await allProjectsBytes(db, item.id);
  const totalOthers = others.reduce((acc, r) => acc + (r.audioBytes ?? 0), 0);
  if (totalOthers + audioBytes > MAX_PROJECT_CACHE_BYTES) {
    const oldest = [...others].sort((a, b) => a.savedAt - b.savedAt);
    let budget = MAX_PROJECT_CACHE_BYTES - audioBytes;
    for (const row of oldest) {
      if (budget - row.audioBytes >= 0 || budget < 0) {
        budget -= row.audioBytes;
        await deleteById(db, row.id);
      }
      if (budget >= 0) break;
    }
  }

  const tx = db.transaction(STORE, 'readwrite');
  await txDone(tx, tx.objectStore(STORE).put(rec));
}

export async function deleteProject(id: string): Promise<void> {
  const db = await openDb();
  if (db) await deleteById(db, id);
}

export async function clearAllProjects(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const tx = db.transaction(STORE, 'readwrite');
  await txDone(tx, tx.objectStore(STORE).clear());
}

/** Uso atual do cache de projetos (bytes) + quantidade salva. */
export async function projectsUsage(): Promise<{ bytes: number; count: number }> {
  const rows = await listProjects();
  return { bytes: rows.reduce((acc, r) => acc + (r.audioBytes ?? 0), 0), count: rows.length };
}
