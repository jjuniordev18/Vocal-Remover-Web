'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { MonitorDown } from 'lucide-react';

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

/**
 * Botão "Instalar app" no header: aparece quando o navegador sinaliza que o
 * PWA é instalável (beforeinstallprompt) e some após a instalação.
 */
export function PwaInstallButton() {
  const [canInstall, setCanInstall] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      deferredPrompt = e as Event & { prompt: () => Promise<void> };
      // Já instalado (rodando como app)? Não mostra o botão.
      if (window.matchMedia('(display-mode: standalone)').matches) return;
      setCanInstall(true);
    };
    const onInstalled = () => {
      deferredPrompt = null;
      setCanInstall(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (!canInstall) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-8 shrink-0 border-[var(--accent)]/35 bg-[var(--accent)]/10 px-2 text-[12px] font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/20 hover:text-[var(--accent-hover)] sm:px-3"
      onClick={() => {
        void promptPwaInstall().then((ok) => {
          if (ok) setCanInstall(false);
        });
      }}
      aria-label="Instalar o app no dispositivo"
      title="Instalar o Vocal Remover Web como aplicativo (funciona offline)"
    >
      <MonitorDown className="size-4" />
      <span className="hidden md:inline">Instalar app</span>
    </Button>
  );
}
