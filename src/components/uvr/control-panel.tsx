'use client';

import { useRef } from 'react';
import { useStudio } from '@/lib/studio-store';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Progress } from '@/components/ui/progress';
import { pickOutDir } from '@/lib/save';
import { FolderInput, FolderOutput, Download, Play, Pause, X, ChevronDown, Sparkles, Zap, Info } from 'lucide-react';

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-[#313548] bg-[#232532] p-3 transition-colors duration-300 hover:border-[#414664]">
      <h3 className="mb-2.5 text-[11px] font-bold uppercase tracking-widest text-[#8f93a8]">{title}</h3>
      <div className="space-y-2.5">{children}</div>
    </div>
  );
}

function CheckRow({
  id,
  label,
  checked,
  onChange,
  disabled,
  hint,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const row = (
    <div className="flex items-center gap-2.5">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} disabled={disabled} className="border-[#4a4e66] data-[state=checked]:border-[#4ade80] data-[state=checked]:bg-[#4ade80] data-[state=checked]:text-[#101218]" />
      <Label htmlFor={id} className={`text-[13px] leading-tight ${disabled ? 'text-[#5b5f75]' : 'text-[#d7d9e6]'}`}>
        {label}
      </Label>
    </div>
  );
  if (!hint) return row;
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>{row}</TooltipTrigger>
        <TooltipContent side="right" className="max-w-56 text-xs">
          {hint}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function ControlPanel({ onOpenDownloads }: { onOpenDownloads: () => void }) {
  const s = useStudio();
  const inputRef = useRef<HTMLInputElement>(null);
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const modelBadge =
    s.model.status === 'pronto' ? 'Pronto ✓' : s.model.status === 'baixando' ? `${s.model.pct}%` : `Baixar (~164 MB)`;

  const handleFiles = (list: FileList | null) => {
    if (!list) return;
    void s.addFiles(Array.from(list));
  };

  const processing = s.isProcessing;
  const anyQueued = s.files.some((f) => f.status === 'fila' || f.status === 'pausado');

  return (
    <div className="space-y-3">
      {/* sr-only em vez de `hidden`: display:none impede o seletor de arquivos
          de abrir no iOS Safari e em WebViews in-app (bug conhecido). */}
      <input
        ref={inputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }}
      />

      {/* ENTRADA */}
      <Group title="Entrada">
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-9 border-[#3d415a] bg-[#1b1d29] text-[13px] text-[#d7d9e6] hover:bg-[#262939] hover:text-white" onClick={() => inputRef.current?.click()}>
            <FolderInput className="size-4" /> Selecionar Entrada
          </Button>
          <Button variant="outline" className="h-9 border-[#3d415a] bg-[#1b1d29] text-[13px] text-[#d7d9e6] hover:bg-[#262939] hover:text-white" onClick={() => void pickOutDir()} title="Escolher pasta de saída (navegadores com File System Access API)">
            <FolderOutput className="size-4" /> {s.outDirName ? `Saída: ${s.outDirName}` : 'Selecionar Saída'}
          </Button>
        </div>
        <CheckRow id="sample" label="Modo Amostra — só os primeiros 30 s" checked={s.settings.sampleMode} onChange={(v) => s.setSettings({ sampleMode: v })} hint="Processa apenas 30 segundos — ideal para testar modelos e configurações antes de rodar a música inteira" />
        <CheckRow
          id="autoproc"
          label="Processar automaticamente"
          checked={s.settings.autoProcess}
          onChange={(v) => s.setSettings({ autoProcess: v })}
          hint="Separa as vozes assim que o arquivo carrega e refaz a separação quando você muda um ajuste. Desative para montar a fila primeiro."
        />
        <button
          type="button"
          onClick={() => void s.addDemo()}
          className="w-full rounded-md border border-dashed border-[#3d415a] px-3 py-1.5 text-center text-[12px] text-[#8f93a8] transition hover:border-[#4ade80] hover:text-[#4ade80]"
        >
          Não tem um arquivo? Gerar tom de demonstração
        </button>
      </Group>

      {/* MÉTODO */}
      <Group title="Método de Processamento">
        <Select value={s.settings.engine} onValueChange={(v) => s.setSettings({ engine: v as 'ia' | 'dsp' })}>
          <SelectTrigger className="h-9 border-[#3d415a] bg-[#1b1d29] text-[13px] text-[#d7d9e6]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-[#3d415a] bg-[#232532] text-[#d7d9e6]">
            <SelectItem value="dsp">
              <span className="flex items-center gap-2"><Zap className="size-3.5 text-[#4ade80]" /> Rápido — DSP (sem download)</span>
            </SelectItem>
            <SelectItem value="ia">
              <span className="flex items-center gap-2"><Sparkles className="size-3.5 text-[#fbbf24]" /> IA — Demucs · HTDemucs (4 stems)</span>
            </SelectItem>
          </SelectContent>
        </Select>

        {s.settings.engine === 'ia' && (
          <>
            <div className="flex items-center gap-2">
              <div className="flex h-9 flex-1 items-center justify-between rounded-md border border-[#3d415a] bg-[#1b1d29] px-3 text-[12px] text-[#d7d9e6]">
                <span className="truncate">HTDemucs · ONNX</span>
                <span className={`ml-2 text-[11px] ${s.model.status === 'pronto' ? 'text-[#4ade80]' : 'text-[#8f93a8]'}`}>{modelBadge}</span>
              </div>
              <Button size="sm" variant="outline" className="h-9 border-[#3d415a] bg-[#1b1d29] px-2.5 text-[#d7d9e6] hover:bg-[#262939] hover:text-white" onClick={onOpenDownloads}>
                <Download className="size-4" />
              </Button>
            </div>

            <CheckRow id="gpu" label="GPU Conversion (WebGPU)" checked={s.settings.gpu && hasWebGpu} onChange={(v) => s.setSettings({ gpu: v })} disabled={!hasWebGpu} hint={hasWebGpu ? 'Usa a GPU via WebGPU — muito mais rápido' : 'Este navegador não suporta WebGPU — usando WASM (CPU)'} />

            <div>
              <div className="mb-1 flex items-center justify-between text-[12px] text-[#8f93a8]">
                <span className="flex items-center gap-1"><Info className="size-3" /> Segment Size</span>
                <span className="font-mono text-[#d7d9e6]">{s.settings.segmentSize}</span>
              </div>
              <Slider value={[s.settings.segmentSize]} min={32} max={772} step={4} onValueChange={([v]) => s.setSettings({ segmentSize: v })} className="py-1 [&_[role=slider]]:border-[#4ade80] [&_[role=slider]]:bg-[#4ade80]" />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[12px] text-[#8f93a8]">
                <span>Overlap</span>
                <span className="font-mono text-[#d7d9e6]">{s.settings.overlapPct}%</span>
              </div>
              <Slider value={[s.settings.overlapPct]} min={2} max={50} step={1} onValueChange={([v]) => s.setSettings({ overlapPct: v })} className="py-1 [&_[role=slider]]:border-[#4ade80] [&_[role=slider]]:bg-[#4ade80]" />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[12px] text-[#8f93a8]">
                <span className="flex items-center gap-1"><Info className="size-3" /> Shifts (passes extras)</span>
                <span className="font-mono text-[#d7d9e6]">{s.settings.shifts}</span>
              </div>
              <Slider value={[s.settings.shifts]} min={0} max={3} step={1} onValueChange={([v]) => s.setSettings({ shifts: v })} className="py-1 [&_[role=slider]]:border-[#4ade80] [&_[role=slider]]:bg-[#4ade80]" />
            </div>
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center justify-between text-[12px] text-[#5b5f75]" aria-disabled>
                    <span>Batch Size</span>
                    <span className="font-mono">2 (fixo)</span>
                  </div>
                </TooltipTrigger>
                <TooltipContent side="right" className="max-w-56 text-xs">Reservado para inferência em lote — os segmentos já são processados em sequência otimizada.</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </>
        )}
        {s.settings.engine === 'dsp' && (
          <p className="text-[12px] leading-snug text-[#8f93a8]">
            Extrai a voz (canal central em banda larga) e gera o instrumental por crossover de bandas — baixo, bateria e imagem estéreo ficam intactos. Imediato e sem download.{' '}
            <span className="text-[#fbbf24]">
              Importante: em músicas ao vivo ou mixagens quase mono, o DSP perde a voz — nesses casos use o motor IA (Demucs), que separa de verdade.
            </span>
          </p>
        )}
      </Group>

      {/* SAÍDA */}
      <Group title="Saída">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
          <CheckRow id="onlyv" label="Apenas Vozes" checked={s.settings.onlyVocals} onChange={(v) => s.setSettings({ onlyVocals: v })} />
          <CheckRow id="onlyi" label="Apenas Instrumental" checked={s.settings.onlyInstrumental} onChange={(v) => s.setSettings({ onlyInstrumental: v })} />
          <CheckRow id="four" label="4 Stems completos" checked={s.settings.fourStems} onChange={(v) => s.setSettings({ fourStems: v })} hint="IA: bateria, baixo e outros reais (Demucs) · DSP: extração heurística experimental" />
          <CheckRow id="kar" label="Modo Karaokê" checked={s.settings.karaoke} onChange={(v) => s.setSettings({ karaoke: v })} hint="Mantém a voz principal e remove os backing vocals (conteúdo lateral)" />
        </div>
        {s.settings.karaoke && (
          <div>
            <div className="mb-1 flex items-center justify-between text-[12px] text-[#8f93a8]">
              <span>Intensidade do karaokê</span>
              <span className="font-mono text-[#d7d9e6]">{s.settings.karaokeIntensity}%</span>
            </div>
            <Slider value={[s.settings.karaokeIntensity]} min={0} max={100} step={5} onValueChange={([v]) => s.setSettings({ karaokeIntensity: v })} className="py-1 [&_[role=slider]]:border-[#4ade80] [&_[role=slider]]:bg-[#4ade80]" />
          </div>
        )}
      </Group>

      {/* PÓS-PROCESSAMENTO */}
      <Group title="Pós-processamento">
        <div>
          <div className="mb-1 flex items-center justify-between text-[12px] text-[#8f93a8]">
            <span>Ganho de Saída</span>
            <span className={`font-mono ${s.settings.gainDb === 0 ? 'text-[#d7d9e6]' : s.settings.gainDb > 0 ? 'text-[#4ade80]' : 'text-[#fbbf24]'}`}>
              {s.settings.gainDb > 0 ? '+' : ''}{s.settings.gainDb.toFixed(0)} dB
            </span>
          </div>
          <Slider value={[s.settings.gainDb]} min={-12} max={12} step={1} onValueChange={([v]) => s.setSettings({ gainDb: v })} className="py-1 [&_[role=slider]]:border-[#4ade80] [&_[role=slider]]:bg-[#4ade80]" />
        </div>
        <div className="grid grid-cols-2 gap-x-3">
          <CheckRow id="norm" label="Normalizar pico" checked={s.settings.normalize} onChange={(v) => s.setSettings({ normalize: v })} />
          <CheckRow id="art" label="Filtrar artefatos" checked={s.settings.artifactFilter} onChange={(v) => s.setSettings({ artifactFilter: v })} />
        </div>
      </Group>

      {/* FORMATO */}
      <Group title="Formato de Saída">
        <RadioGroup value={s.settings.format} onValueChange={(v) => s.setSettings({ format: v as 'wav' | 'mp3' })} className="flex gap-4">
          <div className="flex items-center gap-2">
            <RadioGroupItem value="wav" id="fmt-wav" className="border-[#4a4e66] text-[#4ade80]" />
            <Label htmlFor="fmt-wav" className="text-[13px] text-[#d7d9e6]">WAV 16 bits</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="mp3" id="fmt-mp3" className="border-[#4a4e66] text-[#4ade80]" />
            <Label htmlFor="fmt-mp3" className="text-[13px] text-[#d7d9e6]">MP3</Label>
          </div>
          <div className="flex items-center gap-2 opacity-50">
            <RadioGroupItem value="flac" id="fmt-flac" disabled />
            <Label htmlFor="fmt-flac" className="text-[13px]">FLAC (em breve)</Label>
          </div>
        </RadioGroup>
        {s.settings.format === 'mp3' && (
          <Select value={String(s.settings.mp3Kbps)} onValueChange={(v) => s.setSettings({ mp3Kbps: Number(v) as 128 | 192 | 320 })}>
            <SelectTrigger className="h-8 border-[#3d415a] bg-[#1b1d29] text-[13px] text-[#d7d9e6]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-[#3d415a] bg-[#232532] text-[#d7d9e6]">
              <SelectItem value="128">128 kbps</SelectItem>
              <SelectItem value="192">192 kbps</SelectItem>
              <SelectItem value="320">320 kbps</SelectItem>
            </SelectContent>
          </Select>
        )}
      </Group>

      {/* ENSEMBLE */}
      <Collapsible>
        <CollapsibleTrigger className="flex w-full items-center justify-between rounded-lg border border-[#313548] bg-[#232532] px-3 py-2 text-[11px] font-bold uppercase tracking-widest text-[#8f93a8] hover:text-[#d7d9e6]">
          Ensemble (avançado)
          <ChevronDown className="size-4" />
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          <div className="rounded-lg border border-[#313548] bg-[#232532] p-3 transition-colors duration-300 hover:border-[#414664]">
            <CheckRow id="ens" label="Ensemble — 2 passadas e média" checked={s.settings.ensemble} onChange={(v) => s.setSettings({ ensemble: v })} disabled={s.settings.engine !== 'ia'} hint="Roda a separação 2× com janelamentos diferentes e combina por média (mais qualidade, ~2× mais lento)" />
            <p className="mt-2 text-[12px] leading-snug text-[#8f93a8]">O ensemble combina execuções com parâmetros distintos e faz a média dos resultados — mais qualidade de separação, ao custo de cerca de 2× o tempo.</p>
          </div>
        </CollapsibleContent>
      </Collapsible>

      {/* AÇÃO */}
      <div className="space-y-2 rounded-lg border border-[#313548] bg-[#232532] p-3">
        {processing ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px] text-[#8f93a8]">
              <span>Arquivo {s.globalProgress.done + 1} de {s.globalProgress.total}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button size="sm" variant="outline" className="h-9 border-[#3d415a] text-[#d7d9e6] hover:bg-[#262939]" onClick={() => s.pauseProcessing()}>
                <Pause className="size-4" /> Pausar
              </Button>
              <Button size="sm" variant="outline" className="h-9 border-[#7f1d1d]/60 text-[#f87171] hover:bg-[#2a1a1a] hover:text-[#fca5a5]" onClick={() => s.cancelProcessing()}>
                <X className="size-4" /> Cancelar
              </Button>
            </div>
          </div>
        ) : (
          <Button
            className={`h-11 w-full bg-[#4ade80] text-[15px] font-bold uppercase tracking-wide text-[#0d1117] shadow-[0_0_18px_rgba(74,222,128,0.25)] hover:bg-[#5ee894] ${anyQueued && !s.settings.autoProcess ? 'animate-pulse' : ''}`}
            onClick={() => void s.startProcessing()}
            disabled={!anyQueued}
          >
            <Play className="size-4 fill-current" /> Iniciar Processamento
          </Button>
        )}
        {anyQueued && !processing && (
          <p className="text-center text-[11px] text-[#8f93a8]">{s.files.filter((f) => f.status === 'fila' || f.status === 'pausado').length} arquivo(s) na fila</p>
        )}
        {processing && s.files.some((f) => f.status === 'processando') && (
          <Progress value={Math.round((s.files.find((f) => f.status === 'processando')?.progress ?? 0) * 100)} className="h-1.5 bg-[#1b1d29] [&>div]:bg-[#4ade80]" />
        )}
      </div>
    </div>
  );
}
