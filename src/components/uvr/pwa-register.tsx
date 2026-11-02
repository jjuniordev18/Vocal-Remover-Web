'use client';

import { useEffect } from 'react';

/**
 * Registro do service worker (PWA instalável).
 * O sw.js só cacheia assets imutáveis (_next/static, /icons, bg) e faz
 * network-first nas navegações — dev server e HMR continuam funcionando.
 */
export function PwaRegister() {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost') return;
    const t = setTimeout(() => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          // Procura atualizações a cada carregamento; quando houver, o SW
          // novo assume na próxima visita (sem interromper a sessão atual).
          void reg.update().catch(() => undefined);
        })
        .catch(() => {
          /* sem SW: o app continua funcionando normalmente */
        });
    }, 1200);
    return () => clearTimeout(t);
  }, []);

  return null;
}

/** Dispara o prompt de instalação do PWA, se disponível (Chrome/Edge). */
let deferredPrompt: (Event & { prompt: () => Promise<void> }) | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as Event & { prompt: () => Promise<void> };
  });
}

export async function promptPwaInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  try {
    await deferredPrompt.prompt();
    deferredPrompt = null;
    return true;
  } catch {
    return false;
  }
}
