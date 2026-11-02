// Presets de processamento — conjuntos nomeados de ajustes.
// Os 3 embutidos cobrem os fluxos mais comuns; o usuário pode salvar os seus.

'use client';

import type { Settings } from './types';

export interface Preset {
  id: string;
  name: string;
  builtin?: boolean;
  /** Campos aplicados sobre as configurações atuais. */
  settings: Partial<Settings>;
}

export const BUILTIN_PRESETS: Preset[] = [
  {
    id: 'builtin-karaoke',
    name: 'Karaokê',
    builtin: true,
    settings: {
      engine: 'ia',
      onlyVocals: false,
      onlyInstrumental: false,
      fourStems: false,
      karaoke: true,
      karaokeIntensity: 55,
      format: 'mp3',
      mp3Kbps: 320,
      normalize: true,
      artifactFilter: true,
    },
  },
  {
    id: 'builtin-acapella',
    name: 'Acapella limpo',
    builtin: true,
    settings: {
      engine: 'ia',
      onlyVocals: true,
      onlyInstrumental: false,
      fourStems: false,
      karaoke: false,
      format: 'wav',
      normalize: true,
      artifactFilter: true,
    },
  },
  {
    id: 'builtin-sample',
    name: 'Sample p/ beat',
    builtin: true,
    settings: {
      engine: 'ia',
      sampleMode: true,
      onlyVocals: false,
      onlyInstrumental: true,
      fourStems: false,
      karaoke: false,
      format: 'wav',
      normalize: true,
      gainDb: 0,
    },
  },
];

const KEY = 'vrw-custom-presets-v1';

export function loadCustomPresets(): Preset[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? (JSON.parse(raw) as Preset[]) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function persistCustomPresets(list: Preset[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage cheio/bloqueado */
  }
}

export function makeCustomPreset(name: string, settings: Settings): Preset {
  return {
    id: `custom-${Date.now().toString(36)}`,
    name,
    settings: { ...settings },
  };
}
