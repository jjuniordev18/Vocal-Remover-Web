'use client';

import { useEffect, useRef, useState } from 'react';
import { useStudio, APP_BUILD } from '@/lib/studio-store';
import { installErrorTrap } from '@/lib/error-trap';
import Link from 'next/link';
import { ControlPanel, ProcessPanel } from '@/components/uvr/control-panel';
import { FileQueue } from '@/components/uvr/file-queue';
import { PlayerPanel, LogView } from '@/components/uvr/player-panel';
import { DownloadsModal } from '@/components/uvr/downloads-modal';
import { TutorialModal } from '@/components/uvr/tutorial-modal';
import { ThemeToggle } from '@/components/uvr/theme-toggle';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { AudioLines, ArrowLeft, Download, GraduationCap, Info, UploadCloud, ShieldCheck, Cpu, Mic2, ArrowLeftRight, SlidersHorizontal } from 'lucide-react';
import { PwaRegister, PwaInstallButton } from '@/components/uvr/pwa-register';
import { Hint } from '@/components/uvr/hint';
import { ONDA_ESTUDIO } from '@/lib/landing-images';
import { useReveal } from '@/hooks/use-reveal';

/** Barra de progresso de leitura no rodapé do header (estilo ScrollTrigger). */
function ScrollProgress() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const p = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      el.style.transform = `scaleX(${p.toFixed(4)})`;
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <div aria-hidden className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden">
      <div
        ref={ref}
        className="h-full w-full origin-left bg-gradient-to-r from-[var(--accent)] via-[#2dd4bf] to-[var(--accent)]"
        style={{ transform: 'scaleX(0)' }}
      />
    </div>
  );
}

/** Faixa de dicas sob o player: atalhos e recursos reais do estúdio. */
function StudioTips() {
  const tips = [
    {
      icon: ArrowLeftRight,
      title: 'A/B com 1 tecla',
      text: 'Com uma faixa selecionada, pressione B para alternar entre ela e o Original no mesmo ponto da música.',
    },
    {
      icon: SlidersHorizontal,
      title: 'Mixer ao vivo',
      text: 'No modo Mixer, mute/solo e volume por stem — vozes, instrumental, bateria e baixo — em tempo real.',
    },
    {
      icon: ShieldCheck,
      title: 'Privacidade por construção',
      text: 'Decodificação, IA e exportação acontecem no seu dispositivo. Nenhum áudio é enviado a servidores.',
    },
  ];
  return (
    <section aria-label="Dicas do estúdio" className="grid gap-3 sm:grid-cols-3">
      {tips.map((t) => (
        <div
          key={t.title}
          className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-surface)] p-3 transition-colors hover:border-[var(--line-accent)]"
        >
          <div className="flex items-center gap-1.5">
            <t.icon className="size-4 shrink-0 text-[var(--accent)]" />
            <span className="text-[12px] font-bold text-[var(--text-1)]">{t.title}</span>
          </div>
          <p className="mt-1 text-[11.5px] leading-snug text-[var(--text-4)]">{t.text}</p>
        </div>
      ))}
    </section>
  );
}

export default function Home() {
  const addFiles = useStudio((s) => s.addFiles);
  const addLog = useStudio((s) => s.addLog);
  const [dragOver, setDragOver] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  // Preset ativo compartilhado: mudar formato/ensemble (junto da fila)
  // também devolve o seletor de presets a “Personalizado”.
  const [presetId, setPresetId] = useState('custom');
  const dragCount = useRef(0);
  useReveal();

  // Rede de segurança: qualquer erro não tratado aparece no painel de registro
  // (nada falha mais em silêncio — sem isso a fila simplesmente "não anda").
  useEffect(() => {
    installErrorTrap(addLog);
    // Restaura as preferências salvas (ajustes do estúdio) e, em seguida,
    // os PROJETOS salvos no IndexedDB — a fila sobrevive ao refresh.
    void Promise.resolve(useStudio.persist.rehydrate())
      .then(() => useStudio.getState().restoreProjects())
      .catch(() => undefined);
  }, [addLog]);

  // Drag & drop na janela inteira
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      dragCount.current++;
      setDragOver(true);
    };
    const onDragLeave = () => {
      dragCount.current = Math.max(0, dragCount.current - 1);
      if (dragCount.current === 0) setDragOver(false);
    };
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragCount.current = 0;
      setDragOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) void addFiles(files);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [addFiles]);

  return (
    <div className="relative isolate flex min-h-screen flex-col overflow-x-clip bg-[var(--bg-base)] text-[var(--text-1)]">
      {/* Fundo integrado de página inteira: onda de Gomes fixa atrás dos
          cards, com véu forte por tema (--studio-veil) para manter texto,
          controles e sliders legíveis. Sem backdrop-filter (GPU integrada). */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10 bg-cover bg-center"
        style={{ backgroundImage: `var(--studio-veil), url(${ONDA_ESTUDIO})` }}
      />
      {/* HEADER */}
      <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[var(--bg-base)]/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:gap-3">
          <Hint label="Voltar para a página inicial">
            <Link
              href="/"
              aria-label="Voltar para a página inicial"
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--line-accent)] px-2 text-[12px] font-semibold text-[var(--text-2)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-1)] sm:px-3"
            >
              <ArrowLeft className="size-4" aria-hidden />
              <span className="hidden md:inline">Página inicial</span>
            </Link>
          </Hint>
          <Link href="/" aria-label="Vocal Remover Web — página inicial" className="flex min-w-0 items-center gap-2">
            <AudioLines className="size-6 shrink-0 text-[var(--accent)]" aria-hidden />
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate text-[13px] font-black uppercase tracking-wide text-[var(--text-1)] sm:text-[15px]">Vocal Remover Web</span>
              <span className="hidden shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--text-4)] sm:inline-block">{APP_BUILD}</span>
            </span>
          </Link>
          <div className="flex-1" />
          <Hint label="Passo a passo completo: carregar, separar, ouvir e baixar">
            <Button
              size="sm"
              variant="outline"
              className="h-8 shrink-0 border-[var(--accent)]/35 bg-[var(--accent)]/10 text-[12px] font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/20 hover:text-[var(--accent-hover)]"
              onClick={() => setTutorialOpen(true)}
            >
              <GraduationCap className="size-4" /> <span className="hidden sm:inline">Tutorial</span>
            </Button>
          </Hint>
          <Hint label="Baixe o modelo de IA (HTDemucs) e acompanhe o progresso">
            <Button
              size="sm"
              variant="outline"
              className="h-8 w-8 shrink-0 border-[var(--line-accent)] bg-transparent p-0 text-[var(--text-2)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-1)] sm:w-auto sm:px-3"
              onClick={() => setDownloadsOpen(true)}
              aria-label="Central de Downloads"
            >
              <Download className="size-4" />
              <span className="hidden text-[12px] sm:inline">Central de Downloads</span>
            </Button>
          </Hint>
          <PwaInstallButton />
          <ThemeToggle />
          <Hint label="Sobre o projeto — privacidade, tecnologias e como funciona">
            <Button size="icon" variant="ghost" className="size-8 shrink-0 text-[var(--text-4)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-1)]" onClick={() => setAboutOpen(true)} aria-label="Sobre o projeto">
              <Info className="size-4" />
            </Button>
          </Hint>
        </div>
        <ScrollProgress />
      </header>

      <main className="flex-1">
        {/* APP */}
        <section id="app" className="relative mx-auto w-full max-w-6xl scroll-mt-16 overflow-x-clip px-4 py-8">
          {/* aurora decorativa atrás do estúdio (mesma linguagem da landing) */}
          <div
            aria-hidden
            className="aurora right-[-3%] top-[36%] -z-10 size-[300px] bg-[var(--accent)]/10 motion-reduce:animate-none"
            style={{ animationDuration: '20s' }}
          />
          <h2 className="mb-4 text-[18px] font-bold text-[var(--text-1)]">
            Estúdio de separação <span className="text-[var(--accent)]">·</span> <span className="text-[13px] font-normal text-[var(--text-4)]">tudo processado localmente no seu dispositivo</span>
          </h2>

          <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
            {/* coluna esquerda: controles */}
            <div className="min-w-0">
              <ControlPanel onOpenDownloads={() => setDownloadsOpen(true)} presetId={presetId} setPresetId={setPresetId} />
            </div>

            {/* coluna direita: fila + player */}
            <div className="min-w-0 space-y-4">
              <FileQueue />
              {/* formato/ensemble/processar junto da música — sem rolar até o fim */}
              <ProcessPanel setPresetId={setPresetId} />
              <PlayerPanel />
              <StudioTips />
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="mt-auto border-t border-[var(--line)] bg-[var(--bg-deep)]/85">
        <div className="mx-auto max-w-6xl px-4 py-5">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-between">
            <div className="flex items-center gap-2">
              <AudioLines className="size-4 text-[var(--accent)]" />
              <span className="text-[12.5px] font-bold text-[var(--text-2)]">Vocal Remover Web</span>
              <span className="text-[11px] text-[var(--text-5)]">· {APP_BUILD}</span>
            </div>
            <nav aria-label="Rodapé" className="flex flex-wrap items-center justify-center gap-4 text-[12px]">
              <button type="button" className="text-[var(--text-4)] transition-colors hover:text-[var(--accent)]" onClick={() => setTutorialOpen(true)}>
                Tutorial
              </button>
              <button type="button" className="text-[var(--text-4)] transition-colors hover:text-[var(--accent)]" onClick={() => setDownloadsOpen(true)}>
                Central de Downloads
              </button>
              <button type="button" className="text-[var(--text-4)] transition-colors hover:text-[var(--accent)]" onClick={() => setAboutOpen(true)}>
                Sobre
              </button>
              <Link href="/" className="text-[var(--text-4)] transition-colors hover:text-[var(--accent)]">Página inicial</Link>
              <Link href="/sobre" className="text-[var(--text-4)] transition-colors hover:text-[var(--accent)]">Sobre o projeto</Link>
              <Link href="/privacidade" className="text-[var(--text-4)] transition-colors hover:text-[var(--accent)]">Privacidade</Link>
              <Link href="/contato" className="text-[var(--text-4)] transition-colors hover:text-[var(--accent)]">Contato</Link>
            </nav>
          </div>
          <p className="mt-3 text-center text-[11.5px] leading-relaxed text-[var(--text-5)]">
            Separação de vozes com IA local · ONNX Runtime Web + HTDemucs · transcrição de letras com Whisper · nenhum áudio sai do seu dispositivo.
          </p>
          <p className="mx-auto mt-1.5 max-w-2xl text-center text-[11px] leading-relaxed text-[var(--text-5)]">
            O áudio nunca é enviado para servidores. O que o navegador baixa de fora é só o modelo de IA
            (~164 MB, do Hugging Face), o motor WASM (do jsDelivr) e, se você usar a transcrição de letras,
            o modelo Whisper — tudo fica em cache no seu navegador para os próximos usos.
          </p>
        </div>
      </footer>

      {/* OVERLAY DRAG & DROP */}
      {dragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)]/80 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--bg-elev)]/90 px-14 py-10">
            <UploadCloud className="size-12 text-[var(--accent)]" />
            <p className="text-[16px] font-bold text-[var(--text-1)]">Solte as músicas para adicionar à fila</p>
            <p className="text-[12px] text-[var(--text-4)]">MP3 · WAV · FLAC · OGG · M4A · MP4</p>
          </div>
        </div>
      )}

      <DownloadsModal open={downloadsOpen} onOpenChange={setDownloadsOpen} />
      <TutorialModal open={tutorialOpen} onOpenChange={setTutorialOpen} />
      <PwaRegister />

      <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent className="max-w-md border-[var(--line-accent)] bg-[var(--bg-elev)] text-[var(--text-1)]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[16px]">
              <AudioLines className="size-5 text-[var(--accent)]" /> Sobre o Vocal Remover Web
            </DialogTitle>
            <DialogDescription className="text-[13px] text-[var(--text-4)]">
              Estúdio de separação de vozes que roda inteiro no seu navegador.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-[13px] leading-relaxed text-[var(--text-2)]">
            <p>
              Todo o processamento acontece <strong>no seu dispositivo</strong>: decodificação de áudio, inferência de IA,
              transcrição de letras e exportação. Nenhum arquivo é enviado para servidores — a privacidade é total, por construção.
            </p>
            <ul className="space-y-1.5 text-[12.5px] text-[var(--text-3)]">
              <li className="flex items-center gap-2"><Cpu className="size-4 shrink-0 text-[var(--accent)]" /> IA local com HTDemucs (ONNX Runtime Web, WebGPU/WASM)</li>
              <li className="flex items-center gap-2"><Mic2 className="size-4 shrink-0 text-[var(--accent)]" /> Karaokê com transcrição de letras (Whisper local)</li>
              <li className="flex items-center gap-2"><ShieldCheck className="size-4 shrink-0 text-[var(--accent)]" /> Motor DSP instantâneo, sem download de modelo</li>
            </ul>
            <p className="text-[12px] text-[var(--text-4)]">
              Novo por aqui? Abra o <button type="button" className="text-[var(--accent)] underline decoration-dotted underline-offset-2 hover:text-[var(--accent-hover)]" onClick={() => { setAboutOpen(false); setTutorialOpen(true); }}>Tutorial</button> para um passo a passo completo.
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
