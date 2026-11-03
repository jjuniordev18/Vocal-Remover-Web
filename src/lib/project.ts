// Projeto compartilhável (.json): ajustes + letra sincronizada + metadados.
// O áudio NÃO vai no arquivo (pesado e é do usuário) — ao importar, os ajustes
// são aplicados e a letra volta automaticamente quando o arquivo correspondente
// (mesmo nome) for adicionado à fila.

'use client';

import type { Settings, FileItem } from './types';
import type { LyricDoc } from './lyrics';

export interface ProjectFile {
  app: 'vocal-remover-web';
  version: string;
  exportedAt: string;
  file: { name: string; durationSec: number };
  engineUsed?: 'ia' | 'dsp';
  settings: Settings;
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
  return p as ProjectFile;
}
