'use client';

import { useEffect, useRef, useState } from 'react';
import { useStudio, APP_BUILD } from '@/lib/studio-store';
import { installErrorTrap } from '@/lib/error-trap';
import { LandingHero } from '@/components/uvr/landing-hero';
import { ControlPanel } from '@/components/uvr/control-panel';
import { FileQueue } from '@/components/uvr/file-queue';
import { PlayerPanel, LogView } from '@/components/uvr/player-panel';
import { DownloadsModal } from '@/components/uvr/downloads-modal';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { AudioLines, Info, UploadCloud } from 'lucide-react';

export default function Home() {
  const addFiles = useStudio((s) => s.addFiles);
  const addLog = useStudio((s) => s.addLog);
  const [dragOver, setDragOver] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const dragCount = useRef(0);

  // Rede de segurança: qualquer erro não tratado aparece no painel de registro
  // (nada falha mais em silêncio — sem isso a fila simplesmente "não anda").
  useEffect(() => {
    installErrorTrap(addLog);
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
    <div className="flex min-h-screen flex-col bg-[#171821] text-[#e2e4ef]">
      {/* HEADER */}
      <header className="sticky top-0 z-40 border-b border-[#2b2e40] bg-[#171821]/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <AudioLines className="size-6 text-[#4ade80]" />
          <div className="flex items-baseline gap-2">
            <span className="text-[15px] font-black uppercase tracking-wide text-white">Vocal Remover Web</span>
            <span className="rounded bg-[#232532] px-1.5 py-0.5 text-[10px] font-bold text-[#8f93a8]">{APP_BUILD}</span>
          </div>
          <div className="flex-1" />
          <Button size="sm" variant="outline" className="h-8 border-[#3d415a] bg-transparent text-[12px] text-[#c3c6d6] hover:bg-[#232532] hover:text-white" onClick={() => setDownloadsOpen(true)}>
            Central de Downloads
          </Button>
          <Button size="icon" variant="ghost" className="size-8 text-[#8f93a8] hover:bg-[#232532] hover:text-white" onClick={() => setAboutOpen(true)} aria-label="Sobre o projeto">
            <Info className="size-4" />
          </Button>
        </div>
      </header>

      <main className="flex-1">
        <LandingHero />

        {/* APP */}
        <section id="app" className="mx-auto w-full max-w-6xl scroll-mt-16 px-4 py-8">
          <h2 className="mb-4 text-[18px] font-bold text-white">
            Estúdio de separação <span className="text-[#4ade80]">·</span> <span className="text-[13px] font-normal text-[#8f93a8]">tudo processado localmente no seu dispositivo</span>
          </h2>

          <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
            {/* coluna esquerda: controles */}
            <div>
              <ControlPanel onOpenDownloads={() => setDownloadsOpen(true)} />
            </div>

            {/* coluna direita: fila + player */}
            <div className="space-y-4">
              <FileQueue />
              <PlayerPanel />
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="mt-auto border-t border-[#2b2e40] bg-[#14151f]">
        <div className="mx-auto max-w-6xl px-4 py-4 text-center text-[12px] leading-relaxed text-[#6c7089]">
          Clone educativo em tributo ao <a className="text-[#8f93a8] underline decoration-dotted hover:text-white" href="https://ultimatevocalremover.com/" target="_blank" rel="noreferrer">Ultimate Vocal Remover v5</a> (Anjok07 &amp; contribuidores · MIT) ·
          separação por ONNX Runtime Web + HTDemucs · nenhum áudio sai do seu dispositivo.
        </div>
      </footer>

      {/* OVERLAY DRAG & DROP */}
      {dragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#0d0e15]/80 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-[#4ade80] bg-[#1e1f2b]/90 px-14 py-10">
            <UploadCloud className="size-12 text-[#4ade80]" />
            <p className="text-[16px] font-bold text-white">Solte as músicas para adicionar à fila</p>
            <p className="text-[12px] text-[#8f93a8]">MP3 · WAV · FLAC · OGG · M4A</p>
          </div>
        </div>
      )}

      <DownloadsModal open={downloadsOpen} onOpenChange={setDownloadsOpen} />

      <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent className="max-w-md border-[#3d415a] bg-[#1e1f2b] text-[#e2e4ef]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[16px]">
              <AudioLines className="size-5 text-[#4ade80]" /> Sobre o Vocal Remover Web
            </DialogTitle>
            <DialogDescription className="text-[13px] text-[#8f93a8]">
              Um clone em navegador do Ultimate Vocal Remover v5.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-[13px] leading-relaxed text-[#c3c6d6]">
            <p>
              Todo o processamento acontece <strong>no seu dispositivo</strong>: decodificação, inferência de IA
              (ONNX Runtime Web com WebGPU/WASM) e exportação. Nenhum áudio é enviado para servidores.
            </p>
            <p>
              O projeto original <a className="text-[#4ade80] underline decoration-dotted" href="https://ultimatevocalremover.com/" target="_blank" rel="noreferrer">Ultimate Vocal Remover</a> é
              um software livre distribuído sob licença MIT, criado por Anjok07 com a comunidade audioSEO.
              Este clone é um tributo educativo, sem qualquer vínculo com o projeto original.
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
