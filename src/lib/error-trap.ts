'use client';

import { toast } from '@/hooks/use-toast';

type AddLog = (msg: string, level?: 'info' | 'warn' | 'error' | 'ok') => void;

let installed = false;

/**
 * Rede de segurança global: qualquer exceção não tratada ou promise rejeitada
 * passa a aparecer no painel de log e num toast — nada falha mais em silêncio.
 * Sem isso, um erro dentro da cadeia async do processamento é invisível para
 * o usuário (a fila simplesmente "não anda").
 */
export function installErrorTrap(addLog: AddLog): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const report = (kind: string, msg: string) => {
    // Fluxo normal de pausa/cancelamento não é erro
    if (msg === '__CANCEL__' || msg === '__PAUSE__') return;
    addLog(`⚠ ${kind}: ${msg}`, 'error');
    toast({
      title: 'Erro inesperado (veja o registro abaixo)',
      description: msg.slice(0, 180),
      variant: 'destructive',
    });
  };

  window.addEventListener('error', (e) => {
    const m = e.message || (e.error instanceof Error ? e.error.message : '');
    if (!m) return; // erros de recurso (script/img) sem mensagem útil
    const file = e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : '';
    report('erro de script', `${m}${file}`);
  });

  window.addEventListener('unhandledrejection', (e) => {
    const r: unknown = e.reason;
    const msg = r instanceof Error ? r.message : typeof r === 'string' ? r : String(r ?? 'motivo desconhecido');
    report('promise rejeitada', msg);
  });

  // Diagnóstico do ambiente — ajuda a identificar limitações do navegador do usuário
  const nav = navigator as Navigator & { deviceMemory?: number };
  const ua = nav.userAgent;
  const gpuOk = 'gpu' in nav ? 'WebGPU ✓' : 'WebGPU ✗';
  const cacheOk = typeof caches !== 'undefined' ? 'CacheStorage ✓' : 'CacheStorage ✗';
  const mem = nav.deviceMemory ? ` · RAM≈${nav.deviceMemory}GB` : '';
  setTimeout(() => {
    addLog(`Ambiente: ${gpuOk} · ${cacheOk}${mem} · ${ua.slice(0, 90)}${ua.length > 90 ? '…' : ''}`, 'info');
  }, 400);
}
