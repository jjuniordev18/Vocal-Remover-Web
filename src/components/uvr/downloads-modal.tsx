'use client';

import { useEffect, useState } from 'react';
import { useStudio } from '@/lib/studio-store';
import { MODEL_SIZE_MB } from '@/lib/types';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Download, CheckCircle2, AlertCircle, HardDriveDownload, Cpu, Gauge } from 'lucide-react';

export function DownloadsModal({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const model = useStudio((s) => s.model);
  const downloadModelNow = useStudio((s) => s.downloadModelNow);
  const addLog = useStudio((s) => s.addLog);
  // O Dialog só renderiza o conteúdo após interação do usuário (client-side), sem risco de hidratação.
  const [gpuOk] = useState(() => typeof navigator !== 'undefined' && 'gpu' in navigator);

  const startDownload = async () => {
    const ok = await downloadModelNow();
    if (ok) addLog('Modelo pronto para o motor IA.', 'ok');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg border-[#3d415a] bg-[#1e1f2b] text-[#e2e4ef]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[16px]">
            <HardDriveDownload className="size-5 text-[#4ade80]" /> Central de Downloads
          </DialogTitle>
          <DialogDescription className="text-[13px] text-[#8f93a8]">
            O modelo de IA roda no seu dispositivo — é baixado uma única vez e fica em cache.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border border-[#313548] bg-[#232532] p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[14px] font-semibold">HTDemucs (4 stems) · ONNX</p>
              <p className="mt-0.5 text-[12px] text-[#8f93a8]">
                Separa vozes, bateria, baixo e outros · ~{MODEL_SIZE_MB} MB · fonte: Hugging Face (timcsy/demucs-web-onnx)
              </p>
            </div>
            {model.status === 'pronto' ? (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-[#4ade80]/15 px-2.5 py-1 text-[11px] font-bold text-[#4ade80]">
                <CheckCircle2 className="size-3.5" /> Pronto
              </span>
            ) : model.status === 'erro' ? (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-[#f87171]/15 px-2.5 py-1 text-[11px] font-bold text-[#f87171]">
                <AlertCircle className="size-3.5" /> Erro
              </span>
            ) : null}
          </div>

          {model.status === 'baixando' && (
            <div className="mt-3 space-y-1">
              <Progress value={model.pct} className="h-2 bg-[#1b1d29] [&>div]:bg-[#4ade80]" />
              <p className="text-right font-mono text-[11px] text-[#8f93a8]">
                {model.loadedMB.toFixed(1)} / {model.totalMB > 0 ? model.totalMB.toFixed(1) : '?'} MB — {model.pct}%
              </p>
            </div>
          )}
          {model.status === 'erro' && model.error && (
            <p className="mt-2 rounded bg-[#2a1a1a] px-2.5 py-1.5 text-[12px] text-[#fca5a5]">{model.error}</p>
          )}

          <Button
            className="mt-3 h-9 w-full bg-[#4ade80] font-bold text-[#0d1117] hover:bg-[#5ee894]"
            onClick={() => void startDownload()}
            disabled={model.status === 'pronto' || model.status === 'baixando'}
          >
            <Download className="size-4" />
            {model.status === 'pronto' ? 'Já está em cache' : model.status === 'baixando' ? 'Baixando…' : 'Baixar modelo agora'}
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[12px]">
          <div className="flex items-center gap-2 rounded-md border border-[#313548] bg-[#232532] px-3 py-2">
            <Cpu className={`size-4 ${gpuOk ? 'text-[#4ade80]' : 'text-[#8f93a8]'}`} />
            <span className="text-[#c3c6d6]">{gpuOk ? 'WebGPU disponível' : 'Sem WebGPU — usa CPU (WASM)'}</span>
          </div>
          <div className="flex items-center gap-2 rounded-md border border-[#313548] bg-[#232532] px-3 py-2">
            <Gauge className="size-4 text-[#fbbf24]" />
            <span className="text-[#c3c6d6]">Sem download? Use o motor DSP</span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
