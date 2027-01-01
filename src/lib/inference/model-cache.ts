import { MODEL_URL, MODEL_EXPECTED_BYTES } from '@/lib/types';

const CACHE_NAME = 'uvr-model-cache';
/** Sem bytes novos por este período → aborta com erro claro (antes travava para sempre). */
const STALL_TIMEOUT_MS = 30_000;
/** Piso de sanidade: abaixo disso não é o modelo (página de erro, truncado…). */
const MIN_MODEL_BYTES = 50 * 1024 * 1024;

let verifiedMemo: ArrayBuffer | null = null;

async function sha256Hex(buf: ArrayBuffer): Promise<string | null> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return null;
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/** Sanidade mínima do conteúdo: tamanho plausível e cara de ONNX (protobuf),
 *  não de página HTML/JSON de erro. */
function looksLikeModel(buf: ArrayBuffer): boolean {
  if (buf.byteLength < MIN_MODEL_BYTES) return false;
  const head = new Uint8Array(buf, 0, 64);
  // ONNX é protobuf: o 1º campo (ir_version) começa com 0x08. Isso rejeita
  // HTML/JSON de erro e o buffer zerado que versões antigas cacheavam
  // quando o download truncava.
  if (head[0] !== 0x08) return false;
  // Cauda toda zerada = download truncado pré-alocado (cache legado).
  const tail = new Uint8Array(buf, buf.byteLength - 4096, 4096);
  return tail.some((b) => b !== 0);
}

async function invalidateCache(): Promise<void> {
  verifiedMemo = null;
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(CACHE_NAME);
    await cache.delete(MODEL_URL);
  } catch {
    // segue — o próximo download sobrescreve
  }
}

/** Retorna o modelo em cache (ArrayBuffer) ou null.
 *  Valida integridade: metadados (bytes + SHA-256) gravados no download;
 *  cache legado sem metadados só é aceito com o tamanho exato publicado.
 *  Cache inválido é apagado para o próximo download não travar para sempre. */
export async function getCachedModel(): Promise<ArrayBuffer | null> {
  if (verifiedMemo) return verifiedMemo;
  try {
    if (typeof caches === 'undefined') return null;
    const cache = await caches.open(CACHE_NAME);
    const resp = await cache.match(MODEL_URL);
    if (!resp) return null;
    const buf = await resp.arrayBuffer();

    const metaBytes = Number(resp.headers.get('x-vrw-model-bytes') ?? 0);
    const metaSha = resp.headers.get('x-vrw-model-sha256');
    let valid: boolean;
    if (metaBytes > 0) {
      valid = buf.byteLength === metaBytes && looksLikeModel(buf);
      if (valid && metaSha) {
        const sha = await sha256Hex(buf);
        valid = sha === null || sha === metaSha;
      }
    } else {
      // Cache de versões anteriores (sem metadados): tamanho exato ou nada.
      valid = buf.byteLength === MODEL_EXPECTED_BYTES && looksLikeModel(buf);
    }

    if (!valid) {
      await invalidateCache();
      return null;
    }
    verifiedMemo = buf;
    return buf;
  } catch {
    return null;
  }
}

/** Baixa o modelo com progresso e guarda no Cache Storage para as próximas visitas.
 *  Coleta em chunks (sem pré-alocar pelo Content-Length: com gzip o corpo
 *  descomprimido é maior que o header e o `combined.set` estourava) e só
 *  cacheia depois de validar tamanho e conteúdo — download truncado vira
 *  erro claro, nunca um "pronto" corrompido em cache. */
export async function downloadModel(
  onProgress: (loadedMB: number, totalMB: number, pct: number) => void
): Promise<ArrayBuffer> {
  const abort = new AbortController();
  let lastDataAt = Date.now();
  const stallTimer = setInterval(() => {
    if (Date.now() - lastDataAt > STALL_TIMEOUT_MS) abort.abort();
  }, 3000);

  try {
    const resp = await fetch(MODEL_URL, { mode: 'cors', signal: abort.signal });
    if (!resp.ok) throw new Error(`Falha ao baixar o modelo (HTTP ${resp.status})`);

    const encoding = (resp.headers.get('Content-Encoding') ?? '').toLowerCase();
    const total = Number(resp.headers.get('Content-Length') ?? 0);
    // Com Content-Encoding, o Content-Length é do corpo comprimido e não
    // serve como total esperado do buffer descomprimido.
    const expected = encoding && encoding !== 'identity' ? 0 : total;

    let buf: ArrayBuffer;
    if (!resp.body) {
      buf = await resp.arrayBuffer();
      onProgress(buf.byteLength / 1048576, buf.byteLength / 1048576, 100);
    } else {
      const reader = resp.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        lastDataAt = Date.now();
        chunks.push(value);
        loaded += value.byteLength;
        const denom = expected || MODEL_EXPECTED_BYTES;
        onProgress(
          loaded / 1048576,
          denom / 1048576,
          Math.min(99, Math.round((loaded / denom) * 100))
        );
      }
      if (expected > 0 && loaded !== expected) {
        throw new Error(
          `Download do modelo incompleto (${(loaded / 1048576).toFixed(0)} de ${(expected / 1048576).toFixed(0)} MB) — tente de novo com uma conexão estável.`
        );
      }
      const combined = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      buf = combined.buffer as ArrayBuffer;
      onProgress(buf.byteLength / 1048576, buf.byteLength / 1048576, 100);
    }

    if (!looksLikeModel(buf)) {
      throw new Error(
        'O arquivo baixado não parece ser o modelo de IA (conteúdo inválido) — nada foi salvo em cache. Tente de novo ou use o motor Rápido (DSP).'
      );
    }
    verifiedMemo = buf;
    await tryCache(buf);
    return buf;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error(
        'O download do modelo ficou travado (sem dados por 30 s) — rede/proxy bloqueando o Hugging Face. Verifique a conexão ou use o motor Rápido (DSP), que não precisa de download.'
      );
    }
    throw e;
  } finally {
    clearInterval(stallTimer);
  }
}

async function tryCache(buf: ArrayBuffer): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(CACHE_NAME);
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'x-vrw-model-bytes': String(buf.byteLength),
    };
    const sha = await sha256Hex(buf);
    if (sha) headers['x-vrw-model-sha256'] = sha;
    await cache.put(MODEL_URL, new Response(buf, { headers }));
  } catch {
    // cache cheio / indisponível — segue sem cache
  }
}
