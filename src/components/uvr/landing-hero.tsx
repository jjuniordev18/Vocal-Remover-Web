'use client';

import { useEffect, useRef } from 'react';
import {
  Sparkles, ShieldCheck, MousePointerClick, MonitorPlay, Cpu, Mic2, WifiOff,
  Play, SkipBack, SkipForward, Check, Loader2, Hourglass, AudioLines,
} from 'lucide-react';

type Step = {
  icon: typeof MousePointerClick;
  title: string;
  text?: string;
  bullets?: string[];
};

const STEPS: Step[] = [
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
    title: '3. Ouça, mixe e baixe os stems',
    bullets: [
      'Dê play apenas nas vozes ou apenas no instrumental e compare com a música original no modo A/B.',
      'Ajuste o volume de cada stem — vozes, instrumental, bateria e baixo — como em uma mesa de som.',
      'Baixe o resultado em WAV ou MP3, pronto para karaokê, remixes ou vídeos.',
    ],
  },
];

const FEATURES = [
  { icon: ShieldCheck, label: '100% privado' },
  { icon: Cpu, label: 'IA local (HTDemucs)' },
  { icon: Mic2, label: 'Karaokê + letras' },
  { icon: WifiOff, label: 'Funciona offline' },
];

const QUEUE = [
  { name: 'minha-musica.mp3', meta: '4:12 · 8,3 MB', state: 'done' },
  { name: 'demo-ao-vivo.wav', meta: '2:58 · 31,7 MB', state: 'run' },
  { name: 'beat-final.flac', meta: '3:41 · 42,0 MB', state: 'wait' },
] as const;

const STEMS = [
  { name: 'Vozes', color: 'var(--accent)', gain: '+0,0 dB', pos: '62%' },
  { name: 'Instrumental', color: '#2dd4bf', gain: '-1,5 dB', pos: '40%' },
  { name: 'Bateria', color: '#c084fc', gain: '-3,0 dB', pos: '28%' },
  { name: 'Baixo', color: '#22d3ee', gain: '-2,0 dB', pos: '50%' },
];

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

/** Tilt 3D sutil conforme o cursor (estilo GSAP Observer). */
function Tilt({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div style={{ perspective: '1200px' }} className={className}>
      <div
        ref={ref}
        onMouseMove={(e) => {
          const el = ref.current;
          if (!el || prefersReducedMotion()) return;
          const r = el.getBoundingClientRect();
          const px = (e.clientX - r.left) / r.width - 0.5;
          const py = (e.clientY - r.top) / r.height - 0.5;
          el.style.transform = `rotateX(${(-py * 4.5).toFixed(2)}deg) rotateY(${(px * 6.5).toFixed(2)}deg)`;
        }}
        onMouseLeave={() => {
          const el = ref.current;
          if (el) el.style.transform = '';
        }}
        className="h-full transition-transform duration-300 ease-out will-change-transform [transform-style:preserve-3d]"
      >
        {children}
      </div>
    </div>
  );
}

/** SplitText caseiro: cada palavra sobe com blur, em stagger. */
function SplitWords({ text, baseDelay = 0 }: { text: string; baseDelay?: number }) {
  const words = text.split(' ');
  return (
    <>
      {words.map((w, i) => (
        <span key={`${w}-${i}`} className="word-clip">
          <span className="word-rise" style={{ animationDelay: `${baseDelay + i * 90}ms` }}>
            {w}
          </span>
        </span>
      ))}
    </>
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

export function LandingHero() {
  useReveal();
  const bgRef = useRef<HTMLDivElement>(null);
  const mockRef = useRef<HTMLDivElement>(null);

  // Parallax duplo no hero: fundo desce mais devagar, mockup sobe levemente
  // (estilo ScrollTrigger, tudo num único listener com rAF)
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const y = window.scrollY;
        const lim = window.innerHeight * 1.2;
        if (y < lim) {
          if (bgRef.current) {
            bgRef.current.style.transform = `translateY(${(y * 0.22).toFixed(1)}px) scale(1.08)`;
          }
          if (mockRef.current) {
            mockRef.current.style.transform = `translateY(${(y * -0.045).toFixed(1)}px)`;
          }
        }
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <section className="relative overflow-hidden border-b border-[var(--line)]">
      {/* Fundo: imagem com parallax + auroras + véus de gradiente (vars por tema) */}
      <div
        ref={bgRef}
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-cover bg-center bg-no-repeat will-change-transform"
        style={{ backgroundImage: "url('/bg-hero.jpg')", opacity: 'var(--hero-img-o)', transform: 'scale(1.08)' }}
      />
      <div
        aria-hidden
        className="aurora left-[8%] top-[12%] size-[340px] bg-[var(--accent)]/14 motion-reduce:animate-none"
        style={{ animationDuration: '18s' }}
      />
      <div
        aria-hidden
        className="aurora right-[6%] top-[38%] size-[300px] bg-teal-400/12 motion-reduce:animate-none"
        style={{ animationDuration: '22s', animationDelay: '-8s' }}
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
          <h1 className="text-4xl font-black uppercase leading-none tracking-tight sm:text-6xl">
            <SplitWords text="Vocal Remover" baseDelay={120} />
            <span className="word-clip">
              <span className="word-rise text-shine" style={{ animationDelay: '400ms' }}>
                Web
              </span>
            </span>
          </h1>
          <p
            className="reveal mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-[var(--text-3)] sm:text-base"
            style={{ transitionDelay: '160ms' }}
          >
            Separe vozes e instrumental com IA de verdade, direto no seu navegador, com total privacidade.
            Seus arquivos nunca saem do seu computador.
          </p>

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

        {/* mock vivo da interface (com parallax de scroll) */}
        <div ref={mockRef} className="will-change-transform">
          <Tilt className="mx-auto mt-12 max-w-4xl">
          <div className="float-slow rounded-xl border border-[var(--line-strong)] bg-[var(--bg-elev)]/90 p-4 shadow-2xl shadow-black/25 backdrop-blur-md">
            {/* barra da janela */}
            <div className="mb-3 flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-[var(--danger)]" />
              <span className="size-2.5 rounded-full bg-[var(--warn)]" />
              <span className="size-2.5 rounded-full bg-[var(--accent)]" />
              <span className="ml-2 text-[10px] font-semibold uppercase tracking-widest text-[var(--text-5)]">
                vocal remover web — preview
              </span>
              <span className="ml-auto hidden items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[var(--text-4)] sm:inline-flex">
                <span className="relative flex size-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent)] opacity-60 motion-reduce:animate-none" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-[var(--accent)]" />
                </span>
                WebGPU
              </span>
            </div>

            <div className="grid grid-cols-5 gap-3">
              {/* coluna esquerda: fila de arquivos */}
              <div className="col-span-2 flex flex-col gap-2">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[var(--text-5)]">
                  <span>Fila de arquivos</span>
                  <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono">3</span>
                </div>
                {QUEUE.map((q) => (
                  <div key={q.name} className="rounded-md border border-[var(--line-strong)] bg-[var(--bg-surface)] px-2.5 py-2">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[11px] font-semibold text-[var(--text-2)]">{q.name}</span>
                      <span className="ml-auto flex shrink-0 items-center gap-1 text-[9.5px] font-bold uppercase tracking-wider">
                        {q.state === 'done' && (
                          <>
                            <Check className="size-3 text-[var(--accent)]" />
                            <span className="text-[var(--accent)]">Pronto</span>
                          </>
                        )}
                        {q.state === 'run' && (
                          <>
                            <Loader2 className="size-3 animate-spin text-[var(--warn)] motion-reduce:animate-none" />
                            <span className="text-[var(--warn)]">64%</span>
                          </>
                        )}
                        {q.state === 'wait' && (
                          <>
                            <Hourglass className="size-3 text-[var(--text-5)]" />
                            <span className="text-[var(--text-5)]">Fila</span>
                          </>
                        )}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[9.5px] text-[var(--text-6)]">
                      <span>{q.meta}</span>
                      <span className="font-mono">{q.state === 'done' ? '4 stems' : q.state === 'run' ? 'IA · WebGPU' : 'aguardando'}</span>
                    </div>
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--bg-active)]">
                      <div
                        className={`h-full rounded-full ${
                          q.state === 'run'
                            ? 'progress-ind w-[64%] bg-[var(--warn)]'
                            : q.state === 'done'
                              ? 'w-full bg-[var(--accent)]'
                              : 'w-0'
                        }`}
                      />
                    </div>
                  </div>
                ))}
                <div className="mt-auto flex gap-2">
                  <div className="flex h-8 flex-1 items-center justify-center rounded-md bg-[var(--accent)] text-[10.5px] font-bold uppercase tracking-wide text-[var(--accent-fg)] shadow-[0_0_16px_rgba(74,222,128,0.3)]">
                    Separar vozes
                  </div>
                  <div className="grid size-8 place-items-center rounded-md border border-[var(--line-strong)] bg-[var(--bg-surface)] text-[var(--text-4)]">
                    <AudioLines className="size-3.5" />
                  </div>
                </div>
              </div>

              {/* coluna direita: player */}
              <div className="col-span-3 space-y-2">
                {/* waveform espelhada */}
                <div className="relative flex h-24 items-center gap-[2.5px] overflow-hidden rounded-md border border-[var(--line-strong)] bg-[var(--bg-inset)] px-2">
                  <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-[var(--line-strong)]" />
                  {Array.from({ length: 46 }).map((_, i) => {
                    const vocal = i < 19;
                    // toFixed: o SSR do React arredonda % a 4 decimais — sem isso dá
                    // mismatch de hidratação contra a precisão total do cliente
                    const h = (16 + Math.abs(Math.sin(i * 0.55 + (vocal ? 0 : 1.4))) * (vocal ? 76 : 56)).toFixed(2);
                    return (
                      <div
                        key={i}
                        className="bar-dance bar-mid flex-1 rounded-sm motion-reduce:animate-none"
                        style={{
                          height: `${h}%`,
                          backgroundColor: vocal ? 'var(--accent)' : i % 3 === 0 ? '#2dd4bf' : 'var(--karaoke-rest)',
                          opacity: vocal ? '0.9' : '0.55',
                          animationDelay: `${((i % 12) * 0.13).toFixed(2)}s`,
                          animationDuration: `${(1.4 + (i % 5) * 0.18).toFixed(2)}s`,
                        }}
                      />
                    );
                  })}
                  <span aria-hidden className="absolute bottom-0 left-[34%] top-0 w-px bg-[var(--text-1)]/45">
                    <span className="absolute -left-[5px] top-1 size-2.5 rounded-sm bg-[var(--text-1)]/70" />
                  </span>
                  <span
                    aria-hidden
                    className="scan-line absolute inset-y-1 w-px bg-gradient-to-b from-transparent via-[var(--accent)]/70 to-transparent"
                  />
                  <span className="absolute right-2 top-1.5 flex items-center gap-2 text-[8.5px] font-semibold uppercase tracking-wider text-[var(--text-5)]">
                    <span className="flex items-center gap-1">
                      <span className="size-1.5 rounded-full bg-[var(--accent)]" /> vozes
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="size-1.5 rounded-full bg-[#2dd4bf]" /> instrumental
                    </span>
                  </span>
                </div>

                {/* transport */}
                <div className="flex items-center gap-2.5 rounded-md border border-[var(--line-strong)] bg-[var(--bg-surface)] px-3 py-2">
                  <div className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_14px_rgba(74,222,128,0.45)]">
                    <Play className="size-3.5 fill-current" />
                  </div>
                  <SkipBack className="size-3.5 text-[var(--text-4)]" />
                  <SkipForward className="size-3.5 text-[var(--text-4)]" />
                  <span className="ml-1 font-mono text-[10.5px] text-[var(--text-3)]">
                    1:24 <span className="text-[var(--text-6)]">/ 3:56</span>
                  </span>
                  <span className="ml-auto hidden rounded-full border border-[var(--line-strong)] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[var(--text-5)] sm:inline">
                    A/B Original
                  </span>
                </div>

                {/* stems com medidores e faders */}
                <div className="grid grid-cols-4 gap-2">
                  {STEMS.map((s) => (
                    <div key={s.name} className="rounded-md border border-[var(--line-strong)] bg-[var(--bg-surface)] p-2">
                      <div className="flex items-center justify-between gap-1">
                        <span className="flex min-w-0 items-center gap-1 text-[10px] font-semibold text-[var(--text-2)]">
                          <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                          <span className="truncate">{s.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[8.5px] text-[var(--text-5)]">{s.gain}</span>
                      </div>
                      <div className="mt-1.5 flex h-6 items-end gap-[3px]">
                        {[0, 1, 2].map((b) => (
                          <span
                            key={b}
                            className="meter-bar w-[5px] rounded-sm motion-reduce:animate-none"
                            style={{
                              height: `${[58, 92, 72][b]}%`,
                              backgroundColor: s.color,
                              opacity: 0.75,
                              animationDelay: `${b * 0.28}s`,
                              animationDuration: `${0.95 + b * 0.22}s`,
                            }}
                          />
                        ))}
                        <span className="ml-auto font-mono text-[8px] text-[var(--text-6)]">L · R</span>
                      </div>
                      <div className="relative mt-1.5 h-0.5 rounded bg-[var(--bg-active)]">
                        <span
                          className="absolute -top-[3.5px] size-2.5 rounded-full border-2 border-[var(--accent)] bg-[var(--bg-elev)]"
                          style={{ left: s.pos }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

              </div>
            </div>

            {/* espectrograma animado — faixa de largura total, mais alta e densa */}
            <div className="relative mt-2.5 flex h-20 items-center gap-[3px] overflow-hidden rounded-md border border-[var(--line-strong)] bg-[var(--bg-inset)] px-2 sm:h-24">
              {Array.from({ length: 60 }).map((_, i) => {
                const colors = ['var(--accent)', '#2dd4bf', '#c084fc', '#22d3ee'];
                // onda composta (2 senoides) = silhueta mais orgânica;
                // toFixed: o SSR do React arredonda % a 4 decimais — sem isso dá mismatch de hidratação
                const t = Math.abs(Math.sin(i * 0.31) * 0.6 + Math.sin(i * 0.11 + 1.7) * 0.4);
                const h = (14 + t * 76).toFixed(2);
                return (
                  <div
                    key={i}
                    className={`bar-dance bar-mid flex-1 rounded-sm motion-reduce:animate-none${
                      i % 2 === 1 ? ' hidden sm:block' : ''
                    }`}
                    style={{
                      height: `${h}%`,
                      backgroundColor: colors[i % 4],
                      opacity: '0.62',
                      animationDelay: `${((i % 10) * 0.17).toFixed(2)}s`,
                      animationDuration: `${(1.2 + (i % 4) * 0.23).toFixed(2)}s`,
                    }}
                  />
                );
              })}
              <span
                aria-hidden
                className="scan-line absolute inset-y-1 w-px bg-gradient-to-b from-transparent via-[var(--accent)]/60 to-transparent"
              />
              <span className="absolute right-2 top-1.5 flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--bg-elev)]/80 px-2 py-0.5 text-[8.5px] font-semibold uppercase tracking-wider text-[var(--text-5)] backdrop-blur-sm">
                <span className="relative flex size-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent)] opacity-60 motion-reduce:animate-none" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-[var(--accent)]" />
                </span>
                espectrograma · ao vivo
              </span>
            </div>

            {/* faixa de status */}
            <div className="mt-3 flex items-center gap-2 border-t border-[var(--line)] pt-2.5 text-[10px] text-[var(--text-4)]">
              <AudioLines className="size-3.5 text-[var(--accent)]" />
              <span>
                Motor: <strong className="font-semibold text-[var(--text-2)]">IA · HTDemucs</strong>
              </span>
              <span className="text-[var(--text-6)]">·</span>
              <span className="flex items-center gap-1">
                <span className="relative flex size-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent)] opacity-60 motion-reduce:animate-none" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-[var(--accent)]" />
                </span>
                WebGPU ativo
              </span>
            </div>
          </div>
        </Tilt>
        </div>

        {/* passos (com tilt 3D) */}
        <div className="mx-auto mt-12 grid max-w-4xl gap-3 sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <Tilt key={s.title} className="h-full">
              <SpotCard className="reveal h-full p-4">
                <s.icon className="mb-2 size-5 text-[var(--accent)]" />
                <h3 className="text-[14px] font-bold text-[var(--text-1)]">{s.title}</h3>
                {s.text && (
                  <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--text-4)]">{s.text}</p>
                )}
                {s.bullets && (
                  <ul className="mt-1.5 space-y-1.5">
                    {s.bullets.map((b) => (
                      <li
                        key={b.slice(0, 18)}
                        className="flex items-start gap-1.5 text-[11.5px] leading-snug text-[var(--text-4)]"
                      >
                        <Check className="mt-[2px] size-3 shrink-0 text-[var(--accent)]" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <span
                  aria-hidden
                  className="pointer-events-none absolute -right-3 -top-4 text-[64px] font-black leading-none text-[var(--text-1)]/[0.05]"
                >
                  {i + 1}
                </span>
              </SpotCard>
            </Tilt>
          ))}
        </div>
      </div>
    </section>
  );
}
