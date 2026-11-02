'use client';

import { useStudio } from '@/lib/studio-store';

let outDirHandle: FileSystemDirectoryHandle | null = null;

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

/** Salva o blob na pasta escolhida (se houver) ou dispara o download padrão. */
export async function saveBlob(blob: Blob, filename: string): Promise<void> {
  if (outDirHandle) {
    try {
      const fh = await outDirHandle.getFileHandle(filename, { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
      return;
    } catch {
      /* cai para o download padrão */
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
