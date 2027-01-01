// Projeto compartilhável (.json): ajustes + letra sincronizada + metadados.
// O áudio NÃO vai no arquivo (pesado e é do usuário) — ao importar, os ajustes
// são aplicados e a letra volta automaticamente quando o arquivo correspondente
// (mesmo nome) for adicionado à fila.

'use client';

import type { Settings, FileItem, VoiceMixSettings } from './types';
import { clampVoiceMix, parseVoiceMix } from './voice-recording';
import type { LyricDoc } from './lyrics';
import { parseLyricDoc } from './lyrics';
import { clampPitchTempo, parsePitchTempo, type PitchTempo } from './audio/pitch-tempo';

export interface ProjectFile {
  app: 'vocal-remover-web';
  version: string;
  exportedAt: string;
  file: { name: string; durationSec: number };
  engineUsed?: 'ia' | 'dsp';
  settings: Settings;
  /** Tom/tempo do player (Fase 1) — reaplicados ao importar. */
  pitchTempo?: PitchTempo;
  /** Ajustes da voz gravada (Fase 3) — o áudio do take NÃO vai no arquivo. */
  voiceMix?: VoiceMixSettings;
  quality?: { vocalResidualPct?: number };
  lyrics?: LyricDoc;
}

export const PROJECT_EXT = '.vrwproj.json';

export function buildProject(opts: {
  version: string;
  file: FileItem;
  settings: Settings;
  lyrics?: LyricDoc;
}): ProjectFile {
  return {
    app: 'vocal-remover-web',
    version: opts.version,
    exportedAt: new Date().toISOString(),
    file: { name: opts.file.name, durationSec: opts.file.durationSec },
    engineUsed: opts.file.engineUsed,
    settings: { ...opts.settings },
    pitchTempo: clampPitchTempo(opts.file.pitchSemitones ?? 0, opts.file.tempoRate ?? 1),
    voiceMix: opts.file.voiceMix ? clampVoiceMix(opts.file.voiceMix) : undefined,
    quality: { vocalResidualPct: opts.file.vocalResidualPct },
    lyrics: opts.lyrics,
  };
}

/** Valida e carrega um projeto. Lança Error com mensagem amigável se inválido. */
export function parseProject(json: string): ProjectFile {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('Arquivo de projeto inválido (JSON corrompido).');
  }
  const p = data as Partial<ProjectFile>;
  if (!p || p.app !== 'vocal-remover-web' || !p.settings || !p.file?.name) {
    throw new Error('Este arquivo não é um projeto do Vocal Remover Web.');
  }
  // Tom/tempo fora da faixa ou com tipo errado não entram no app: normaliza
  // para a faixa válida ou descarta o campo (projetos antigos não o têm).
  const pitchTempo = parsePitchTempo(p.pitchTempo);
  const voiceMix = parseVoiceMix(p.voiceMix);
  // Letra fora do formato não entra no app: valida/sanitiza ou descarta.
  const lyrics = parseLyricDoc(p.lyrics);
  return {
    ...(p as ProjectFile),
    pitchTempo: pitchTempo ?? undefined,
    voiceMix: voiceMix ?? undefined,
    lyrics: lyrics ?? undefined,
  };
}
