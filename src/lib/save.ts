'use client';

import { useStudio } from '@/lib/studio-store';

let outDirHandle: FileSystemDirectoryHandle | null = null;

/** Tamanho máximo do nome final (base + extensão), seguro p/ Windows/macOS/Linux. */
const MAX_NAME_LENGTH = 120;

/** Nomes reservados do Windows (não podem ser nome de arquivo, com ou sem extensão). */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * Sanitiza um nome de arquivo para salvar/baixar ou para entrar num ZIP:
 * - remove caracteres proibidos no Windows/POSIX: / \ : * ? " < > | e controles;
 * - tira pontos e espaços das bordas (o Windows rejeita/renomeia esses nomes);
 * - limita o tamanho total preservando a extensão;
 * - evita nomes reservados do Windows (CON, AUX, COM1…);
 * - se sobrar nada utilizável, usa o fallback 'audio' (mantendo a extensão).
 */
export function sanitizeFileName(name: string): string {
  const raw = String(name ?? '');

  // Separa a extensão (último ponto, curta e alfanumérica) para preservá-la
  // ao truncar. Nomes como "musica.vrwproj.json" mantêm ".json" e o restante
  // vira base — os pontos internos da base são permitidos.
  let base = raw;
  let ext = '';
  const dot = raw.lastIndexOf('.');
  if (dot > 0) {
    const candidate = raw.slice(dot + 1);
    if (/^[a-z0-9]{1,10}$/i.test(candidate)) {
      base = raw.slice(0, dot);
      ext = `.${candidate}`;
    }
  }

  base = base
    // proibidos + caracteres de controle (incl. DEL) viram hífen, sem colar palavras
    .replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, '-')
    // hífens repetidos/espaços múltiplos vindos da troca acima
    .replace(/-{2,}/g, '-')
    .replace(/\s{2,}/g, ' ')
    // pontos/espaços/hífens nas bordas
    .replace(/^[\s.-]+/, '')
    .replace(/[\s.-]+$/, '');

  if (!base) base = 'audio';
  if (WINDOWS_RESERVED.test(base)) base = `${base}_`;

  // Limita o tamanho total preservando a extensão e sem terminar em ponto/espaço.
  const maxBase = Math.max(1, MAX_NAME_LENGTH - ext.length);
  if (base.length > maxBase) {
    base = base.slice(0, maxBase).replace(/[\s.-]+$/, '') || 'audio';
  }

  return `${base}${ext}`;
}

/** Pede ao usuário uma pasta de saída (File System Access API). Se não suportado, avisa. */
export async function pickOutDir(): Promise<void> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;
  if (!picker) {
    useStudio.getState().addLog('Este navegador não permite escolher pasta de destino — os arquivos irão para a pasta de Downloads padrão.', 'warn');
    useStudio.getState().setOutDirName(null);
    return;
  }
  try {
    outDirHandle = await picker();
    useStudio.getState().setOutDirName(outDirHandle.name);
    useStudio.getState().addLog(`Pasta de saída definida: ${outDirHandle.name}`, 'ok');
  } catch {
    /* usuário cancelou */
  }
}

/**
 * Acha um nome livre na pasta escolhida: se "nome.ext" já existir, tenta
 * "nome (1).ext", "nome (2).ext"… — nunca sobrescreve em silêncio.
 * Lança em erro que não seja "arquivo não existe" (ex.: permissão revogada),
 * para o chamador cair no download padrão.
 */
async function findFreeName(dir: FileSystemDirectoryHandle, filename: string): Promise<string> {
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : '';

  for (let i = 0; i <= 999; i++) {
    const candidate = i === 0 ? filename : `${base} (${i})${ext}`;
    try {
      await dir.getFileHandle(candidate, { create: false });
      // existe → tenta o próximo número
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') return candidate;
      throw err;
    }
  }
  throw new Error(`Já existem muitos arquivos chamados "${filename}" na pasta de saída.`);
}

/**
 * Salva o blob na pasta escolhida (se houver) ou dispara o download padrão.
 * O nome é sanitizado e, na pasta escolhida, nunca sobrescreve um arquivo
 * existente (renomeia para "nome (1).ext" etc.).
 * Retorna o nome final usado — no download padrão o navegador pode renomear
 * sozinho em caso de conflito, então o retorno é o nome solicitado.
 */
export async function saveBlob(blob: Blob, filename: string): Promise<string> {
  const safeName = sanitizeFileName(filename);

  if (outDirHandle) {
    try {
      const finalName = await findFreeName(outDirHandle, safeName);
      const fh = await outDirHandle.getFileHandle(finalName, { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
      if (finalName !== safeName) {
        useStudio
          .getState()
          .addLog(`"${safeName}" já existia na pasta de saída — salvo como "${finalName}" para não sobrescrever.`, 'warn');
      }
      return finalName;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      useStudio
        .getState()
        .addLog(`Não foi possível salvar na pasta escolhida (${msg}) — usando o download padrão do navegador.`, 'warn');
      /* cai para o download padrão */
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return safeName;
}
