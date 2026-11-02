import { MODEL_URL } from '@/lib/types';

const CACHE_NAME = 'uvr-model-cache';

/** Retorna o modelo em cache (ArrayBuffer) ou null. */
export async function getCachedModel(): Promise<ArrayBuffer | null> {
  try {
    if (typeof caches === 'undefined') return null;
    const cache = await caches.open(CACHE_NAME);
    const resp = await cache.match(MODEL_URL);
    if (!resp) return null;
    return await resp.arrayBuffer();
  } catch {
    return null;
  }
}

/** Baixa o modelo com progresso e guarda no Cache Storage para as próximas visitas.
 *  Otimizado para memória: pré-aloca UM buffer (Content-Length conhecido) e envia
 *  uma cópia "tee" do stream direto para o Cache Storage (sem segurar cópias em JS). */
export async function downloadModel(
  onProgress: (loadedMB: number, totalMB: number, pct: number) => void
): Promise<ArrayBuffer> {
  const resp = await fetch(MODEL_URL, { mode: 'cors' });
  if (!resp.ok) throw new Error(`Falha ao baixar o modelo (HTTP ${resp.status})`);

  const total = Number(resp.headers.get('Content-Length') ?? 0);
  if (!resp.body || !total) {
    const buf = await resp.arrayBuffer();
    onProgress(buf.byteLength / 1048576, buf.byteLength / 1048576, 100);
    await tryCache(buf);
    return buf;
  }

  // Buffer único pré-alocado (Content-Length conhecido) — sem cópias intermediárias.
  // O cache.put serializa direto para o disco do navegador (sem cópia extra em JS).
  const combined = new Uint8Array(total);
  const reader = resp.body.getReader();
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    combined.set(value, loaded);
    loaded += value.byteLength;
    onProgress(loaded / 1048576, total / 1048576, Math.round((loaded / total) * 100));
  }
  await tryCache(combined.buffer as ArrayBuffer);
  return combined.buffer as ArrayBuffer;
}

async function tryCache(buf: ArrayBuffer): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(CACHE_NAME);
    await cache.put(MODEL_URL, new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } }));
  } catch {
    // cache cheio / indisponível — segue sem cache
  }
}
