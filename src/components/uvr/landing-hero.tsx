'use client';

import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import {
  Sparkles, ShieldCheck, MousePointerClick, MonitorPlay, GraduationCap, Cpu, Mic2, WifiOff,
} from 'lucide-react';

const STEPS = [
  {
    icon: MousePointerClick,
    title: '1. Escolha a música',
    text: 'Arraste um MP3, WAV, FLAC ou OGG para a janela. Nada é enviado para nenhum servidor.',
  },
  {
    icon: Sparkles,
    title: '2. A IA separa no seu dispositivo',
    text: 'HTDemucs roda 100% no navegador via WebGPU/WASM — ou use o motor DSP instantâneo.',
  },
  {
    icon: MonitorPlay,
    title: '3. Ouça e baixe os stems',
    text: 'Alterne entre vozes e instrumental ao vivo, mixe os 4 stems e exporte em WAV ou MP3.',
  },
];

const FEATURES = [
  { icon: ShieldCheck, label: '100% privado' },
  { icon: Cpu, label: 'IA local (HTDemucs)' },
  { icon: Mic2, label: 'Karaokê + letras' },
  { icon: WifiOff, label: 'Funciona offline' },
];

/** Card com halo "spotlight" que segue o cursor (usa .spot-card do globals.css). */
function SpotCard({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      onMouseMove={(e) => {
        const el = ref.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${e.clientX - r.left}px`);
        el.style.setProperty('--my', `${e.clientY - r.top}px`);
      }}
      className={`spot-card rounded-lg border border-[var(--line-strong)] bg-[var(--bg-surface)] ${className}`}
    >
      {children}
    </div>
  );
}

/** Ativa .is-visible nos elementos .reveal ao entrarem na viewport. */
function useReveal() {
  useEffect(() => {
    const els = Array.from(document.querySelectorAll('.reveal'));
    const io = new IntersectionObserver(
      (entries) => entries.forEach((en) => en.isIntersecting && en.target.classList.add('is-visible')),
      { threshold: 0.15 },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}

export function LandingHero({ onOpenTutorial }: { onOpenTutorial?: () => void }) {
  useReveal();

  return (
    <section className="relative overflow-hidden border-b border-[var(--line)]">
      {/* Fundo: imagem incorporada + véus de gradiente (vars por tema) */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: "url('/bg-hero.jpg')", opacity: 'var(--hero-img-o)' }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'var(--hero-veil), radial-gradient(60% 80% at 80% 10%, rgba(74,222,128,0.10), transparent 60%), radial-gradient(50% 70% at 10% 90%, rgba(45,212,191,0.10), transparent 60%)',
        }}
      />

      <div className="relative mx-auto max-w-6xl px-4 pb-10 pt-14 sm:pt-20">
        <div className="mx-auto max-w-3xl text-center">
          <span
            className="reveal mb-4 inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-widest text-[var(--accent)] backdrop-blur-sm"
            style={{ transitionDelay: '0ms' }}
          >
            <ShieldCheck className="size-3.5" /> 100% no seu navegador · sem upload · sem cadastro
          </span>
          <h1
            className="reveal text-4xl font-black uppercase leading-none tracking-tight sm:text-6xl"
            style={{ transitionDelay: '80ms' }}
          >
            <span className="text-[var(--text-1)]">Vocal Remover</span> <span className="text-shine">Web</span>
          </h1>
          <p
            className="reveal mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-[var(--text-3)] sm:text-base"
            style={{ transitionDelay: '160ms' }}
          >
            Separe vozes e instrumental com IA de verdade, direto no seu navegador, com total privacidade.
            Seus arquivos nunca saem do seu computador.
          </p>
          <div
            className="reveal mt-7 flex flex-wrap items-center justify-center gap-3"
            style={{ transitionDelay: '240ms' }}
          >
            <Button
              size="lg"
              className="pulse-glow h-12 bg-[var(--accent)] px-8 text-[15px] font-bold uppercase tracking-wide text-[var(--accent-fg)] transition-transform hover:scale-[1.03] hover:bg-[var(--accent-hover)] active:scale-[0.98]"
              onClick={() => document.getElementById('app')?.scrollIntoView({ behavior: 'smooth' })}
            >
              Abrir o App
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-12 border-[var(--line-accent)] bg-[var(--bg-elev)]/70 px-6 text-[14px] font-semibold text-[var(--text-2)] backdrop-blur-sm transition hover:border-[var(--accent)]/50 hover:bg-[var(--bg-surface)] hover:text-[var(--text-1)]"
              onClick={onOpenTutorial}
            >
              <GraduationCap className="size-4.5 text-[var(--accent)]" /> Ver o Tutorial
            </Button>
          </div>

          {/* chips de features */}
          <div
            className="reveal mt-7 flex flex-wrap items-center justify-center gap-2"
            style={{ transitionDelay: '320ms' }}
          >
            {FEATURES.map((f) => (
              <span
                key={f.label}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--bg-elev)]/70 px-3 py-1 text-[11.5px] font-medium text-[var(--text-3)] backdrop-blur-sm transition-colors hover:border-[var(--accent)]/40 hover:text-[var(--text-1)]"
              >
                <f.icon className="size-3.5 text-[var(--accent)]" /> {f.label}
              </span>
            ))}
          </div>
        </div>

        {/* mock da interface */}
        <div className="float-slow mx-auto mt-12 max-w-4xl rounded-xl border border-[var(--line-strong)] bg-[var(--bg-elev)]/85 p-4 shadow-2xl backdrop-blur-md">
          <div className="mb-3 flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-[var(--danger)]" />
            <span className="size-2.5 rounded-full bg-[var(--warn)]" />
            <span className="size-2.5 rounded-full bg-[var(--accent)]" />
            <span className="ml-2 text-[10px] uppercase tracking-widest text-[var(--text-5)]">vocal remover web — preview</span>
          </div>
          <div className="grid grid-cols-5 gap-3">
            <div className="col-span-2 space-y-2">
              {[100, 80, 92, 64].map((wd, i) => (
                <div key={i} className="h-7 rounded-md border border-[var(--line-strong)] bg-[var(--bg-surface)]" style={{ width: `${wd}%` }} />
              ))}
              <div className="h-9 rounded-md bg-[var(--accent)]/90 shadow-[0_0_18px_rgba(74,222,128,0.35)]" />
            </div>
            <div className="col-span-3 space-y-2">
              <div className="relative flex h-20 items-end gap-1 overflow-hidden rounded-md border border-[var(--line-strong)] bg-[var(--bg-inset)] p-2">
                {Array.from({ length: 48 }).map((_, i) => (
                  <div
                    key={i}
                    className="bar-dance flex-1 rounded-sm motion-reduce:animate-none"
                    style={{
                      height: `${18 + Math.abs(Math.sin(i * 0.7)) * 70}%`,
                      backgroundColor: i % 3 === 0 ? 'var(--warn)' : i % 3 === 1 ? '#2dd4bf' : '#8b8fa3',
                      opacity: 0.75,
                      animationDelay: `${(i % 12) * 0.13}s`,
                      animationDuration: `${1.4 + (i % 5) * 0.18}s`,
                    }}
                  />
                ))}
                <div aria-hidden className="scan-line absolute inset-y-1 w-px bg-gradient-to-b from-transparent via-[var(--accent)]/70 to-transparent" />
              </div>
              <div className="grid grid-cols-4 gap-2">
                {['Vozes', 'Instrumental', 'Bateria', 'Baixo'].map((label, i) => (
                  <div
                    key={label}
                    className="rounded-md border border-[var(--line-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-center text-[10px] text-[var(--text-3)] transition-colors hover:border-[var(--accent)]/40 hover:text-[var(--text-1)]"
                  >
                    {label}
                    <span className="mx-auto mt-1 block h-1 w-8 rounded" style={{ backgroundColor: ['var(--warn)', '#2dd4bf', '#c084fc', '#22d3ee'][i] }} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* passos */}
        <div className="mx-auto mt-12 grid max-w-4xl gap-3 sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <SpotCard key={s.title} className="reveal p-4" >
              <s.icon className="mb-2 size-5 text-[var(--accent)]" />
              <h3 className="text-[14px] font-bold text-[var(--text-1)]">{s.title}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--text-4)]">{s.text}</p>
              <span aria-hidden className="pointer-events-none absolute -right-3 -top-4 text-[64px] font-black leading-none text-[var(--text-1)]/[0.05]">
                {i + 1}
              </span>
            </SpotCard>
          ))}
        </div>
      </div>
    </section>
  );
}
