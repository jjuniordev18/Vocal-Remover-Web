'use client';

import { Button } from '@/components/ui/button';
import { Sparkles, ShieldCheck, MousePointerClick, MonitorPlay, ExternalLink } from 'lucide-react';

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

export function LandingHero() {
  return (
    <section className="relative overflow-hidden border-b border-[#2b2e40]">
      <div
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          background:
            'radial-gradient(60% 80% at 80% 10%, rgba(74,222,128,0.10), transparent 60%), radial-gradient(50% 70% at 10% 90%, rgba(45,212,191,0.08), transparent 60%)',
        }}
      />
      <div className="relative mx-auto max-w-6xl px-4 pb-10 pt-14 sm:pt-20">
        <div className="mx-auto max-w-3xl text-center">
          <span className="mb-4 inline-flex items-center gap-1.5 rounded-full border border-[#4ade80]/30 bg-[#4ade80]/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-widest text-[#4ade80]">
            <ShieldCheck className="size-3.5" /> 100% no seu navegador · sem upload · sem cadastro
          </span>
          <h1 className="text-4xl font-black uppercase leading-none tracking-tight text-white sm:text-6xl">
            Vocal Remover <span className="text-[#4ade80]">Web</span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-[#a5a9bd] sm:text-base">
            O melhor removedor de vozes da internet — inspirado no Ultimate Vocal Remover — e roda direto
            no seu navegador, com total privacidade. Seus arquivos nunca saem do seu computador.
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Button
              size="lg"
              className="h-12 bg-[#4ade80] px-8 text-[15px] font-bold uppercase tracking-wide text-[#0d1117] shadow-[0_0_28px_rgba(74,222,128,0.3)] hover:bg-[#5ee894]"
              onClick={() => document.getElementById('app')?.scrollIntoView({ behavior: 'smooth' })}
            >
              Abrir o App
            </Button>
            <a
              href="https://ultimatevocalremover.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 items-center gap-1.5 rounded-md px-4 text-[13px] text-[#8f93a8] transition hover:text-white"
            >
              Conheça o UVR5 original <ExternalLink className="size-3.5" />
            </a>
          </div>
        </div>

        {/* mock da interface */}
        <div className="mx-auto mt-12 max-w-4xl rounded-xl border border-[#33364a] bg-[#1e1f2b] p-4 shadow-2xl">
          <div className="mb-3 flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-[#f87171]" />
            <span className="size-2.5 rounded-full bg-[#fbbf24]" />
            <span className="size-2.5 rounded-full bg-[#4ade80]" />
            <span className="ml-2 text-[10px] uppercase tracking-widest text-[#6c7089]">vocal remover web — preview</span>
          </div>
          <div className="grid grid-cols-5 gap-3">
            <div className="col-span-2 space-y-2">
              {[100, 80, 92, 64].map((wd, i) => (
                <div key={i} className="h-7 rounded-md border border-[#313548] bg-[#232532]" style={{ width: `${wd}%` }} />
              ))}
              <div className="h-9 rounded-md bg-[#4ade80]/90" />
            </div>
            <div className="col-span-3 space-y-2">
              <div className="flex h-20 items-end gap-1 rounded-md border border-[#313548] bg-[#161722] p-2">
                {Array.from({ length: 48 }).map((_, i) => (
                  <div
                    key={i}
                    className="flex-1 rounded-sm"
                    style={{
                      height: `${18 + Math.abs(Math.sin(i * 0.7)) * 70}%`,
                      backgroundColor: i % 3 === 0 ? '#fbbf24' : i % 3 === 1 ? '#2dd4bf' : '#8b8fa3',
                      opacity: 0.75,
                    }}
                  />
                ))}
              </div>
              <div className="grid grid-cols-4 gap-2">
                {['Vozes', 'Instrumental', 'Bateria', 'Baixo'].map((label, i) => (
                  <div key={label} className="rounded-md border border-[#313548] bg-[#232532] px-2 py-1.5 text-center text-[10px] text-[#a5a9bd]">
                    {label}
                    <span className="mx-auto mt-1 block h-1 w-8 rounded" style={{ backgroundColor: ['#fbbf24', '#2dd4bf', '#c084fc', '#22d3ee'][i] }} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* passos */}
        <div className="mx-auto mt-12 grid max-w-4xl gap-3 sm:grid-cols-3">
          {STEPS.map((s) => (
            <div key={s.title} className="rounded-lg border border-[#313548] bg-[#232532] p-4">
              <s.icon className="mb-2 size-5 text-[#4ade80]" />
              <h3 className="text-[14px] font-bold text-[#e2e4ef]">{s.title}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-[#8f93a8]">{s.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
