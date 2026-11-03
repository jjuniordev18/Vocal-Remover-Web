'use client';

import { useSyncExternalStore } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Check, Palette, Moon, Sun, MonitorCog, Trees } from 'lucide-react';
import { Hint } from './hint';

export type ThemeId = 'dark' | 'light' | 'oled' | 'emerald';

export const THEMES: { id: ThemeId; label: string; icon: React.ComponentType<{ className?: string }>; swatch: string }[] = [
  { id: 'dark', label: 'Escuro', icon: Moon, swatch: 'linear-gradient(135deg, #1e1f2b, #313548)' },
  { id: 'light', label: 'Claro suave', icon: Sun, swatch: 'linear-gradient(135deg, #f7f8f4, #c5c9bc)' },
  { id: 'oled', label: 'OLED preto puro', icon: MonitorCog, swatch: 'linear-gradient(135deg, #000000, #21212c)' },
  { id: 'emerald', label: 'Esmeralda', icon: Trees, swatch: 'linear-gradient(135deg, #0c1411, #2f5244)' },
];

export const THEME_STORAGE_KEY = 'vrw-theme';

/** Aplica o tema no <html>: data-theme + classe .dark (para os tokens shadcn). */
export function applyTheme(id: ThemeId): void {
  const el = document.documentElement;
  el.dataset.theme = id;
  el.classList.toggle('dark', id !== 'light');
}

// ---- mini-store do tema (leitura síncrona via useSyncExternalStore) ----
let listeners: (() => void)[] = [];
function subscribe(cb: () => void): () => void {
  listeners.push(cb);
  return () => {
    listeners = listeners.filter((l) => l !== cb);
  };
}
function notify(): void {
  for (const l of [...listeners]) l();
}
function getThemeSnapshot(): ThemeId {
  return (document.documentElement.dataset.theme as ThemeId) || 'dark';
}
function getThemeServerSnapshot(): ThemeId {
  return 'dark';
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, getThemeSnapshot, getThemeServerSnapshot);

  const choose = (id: ThemeId) => {
    applyTheme(id);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, id);
    } catch {
      /* storage bloqueado */
    }
    notify();
  };

  const CurrentIcon = THEMES.find((t) => t.id === theme)?.icon ?? Palette;

  return (
    <Hint label="Escolher tema: escuro, claro ou acompanhar o sistema" side="bottom">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            className="size-8 shrink-0 text-[var(--text-4)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-1)]"
            aria-label="Escolher tema"
          >
            <CurrentIcon className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="border-[var(--line-accent)] bg-[var(--bg-elev)] text-[var(--text-1)]">
          <DropdownMenuLabel className="text-[11px] uppercase tracking-widest text-[var(--text-4)]">Tema</DropdownMenuLabel>
          <DropdownMenuSeparator className="bg-[var(--line)]" />
          {THEMES.map((t) => (
            <DropdownMenuItem
              key={t.id}
              onClick={() => choose(t.id)}
              className="gap-2.5 text-[13px] data-[highlighted]:bg-[var(--bg-hover)] data-[highlighted]:text-[var(--text-1)]"
            >
              <span aria-hidden className="size-4 shrink-0 rounded-full border border-[var(--line-accent)]" style={{ background: t.swatch }} />
              <t.icon className="size-4 shrink-0 text-[var(--text-4)]" />
              {t.label}
              {theme === t.id && <Check className="ml-auto size-4 text-[var(--accent)]" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </Hint>
  );
}
