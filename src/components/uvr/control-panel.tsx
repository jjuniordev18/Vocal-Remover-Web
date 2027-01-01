'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStudio } from '@/lib/studio-store';
import type { Settings } from '@/lib/types';
import { BUILTIN_PRESETS, loadCustomPresets, persistCustomPresets, makeCustomPreset, type Preset } from '@/lib/presets';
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
import { INPUT_ACCEPT_ATTR } from '@/lib/audio/input-formats';
import { lightModeSuggestion } from '@/lib/light-mode';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Hint } from './hint';
import { FolderInput, FolderOutput, Download, Play, Pause, X, ChevronDown, Sparkles, Zap, Info, BookmarkPlus, Trash2, Cpu, SlidersHorizontal, Wand2, AudioLines } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

const PRESET_HINTS: Record<string, string> = {
  'builtin-karaoke': 'IA · backing vocals reduzidos · saída MP3 320 kbps',
  'builtin-acapella': 'IA · exportação só das vozes · WAV sem perdas',
  'builtin-sample': 'IA · primeiros 30 s · só o instrumental (para samplar)',
};

/**
 * Card de grupo do painel: halo “spotlight” que segue o cursor (efeito da
 * landing) + reveal on scroll + ícone temático no título.
 */
function Group({ title, icon: Icon, children }: { title: string; icon: LucideIcon; children: React.ReactNode }) {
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
      className="spot-card reveal rounded-lg border border-[var(--line-strong)] bg-[var(--bg-surface)] p-3 transition-colors duration-300 hover:border-[var(--line-hover)]"
    >
      <h3 className="mb-2.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-[var(--text-4)]">
        <Icon className="size-3.5 text-[var(--accent)]" /> {title}
      </h3>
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
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} disabled={disabled} className="border-[var(--line-hover)] data-[state=checked]:border-[var(--accent)] data-[state=checked]:bg-[var(--accent)] data-[state=checked]:text-[var(--accent-fg)]" />
      <Label htmlFor={id} className={`text-[13px] leading-tight ${disabled ? 'text-[var(--text-6)]' : 'text-[var(--text-2)]'}`}>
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

export function ControlPanel({
  onOpenDownloads,
  presetId,
  setPresetId,
}: {
  onOpenDownloads: () => void;
  presetId: string;
  setPresetId: (id: string) => void;
}) {
  const s = useStudio();
  const rawSetSettings = s.setSettings;
  const inputRef = useRef<HTMLInputElement>(null);
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  // Sugestão de modo leve por sinais do dispositivo — só aviso, nunca força;
  // a preferência salva do usuário sempre vence.
  const lightSuggestion =
    typeof navigator === 'undefined'
      ? null
      : lightModeSuggestion({
          hasWebGpu,
          deviceMemoryGb: (navigator as { deviceMemory?: number }).deviceMemory,
          hardwareConcurrency: navigator.hardwareConcurrency,
          isMobile: /Android|iPhone|iPad|iPod/i.test(navigator.userAgent),
        });
  const modelBadge =
    s.model.status === 'pronto' ? 'Pronto ✓' : s.model.status === 'baixando' ? `${s.model.pct}%` : `Baixar (~164 MB)`;

  // ---------------- Presets ----------------
  const [customPresets, setCustomPresets] = useState<Preset[]>([]);
  const [savePresetOpen, setSavePresetOpen] = useState(false);
  const [presetName, setPresetName] = useState('');

  useEffect(() => {
    // setTimeout: hidratação sem mismatch SSR (localStorage só existe no client)
    const t = setTimeout(() => setCustomPresets(loadCustomPresets()), 0);
    return () => clearTimeout(t);
  }, []);

  const allPresets = useMemo(() => [...BUILTIN_PRESETS, ...customPresets], [customPresets]);
  const activeCustom = customPresets.find((p) => p.id === presetId) ?? null;

  /** Qualquer ajuste manual devolve o seletor a “Personalizado”. */
  const applySettings = useCallback(
    (patch: Partial<Settings>) => {
      rawSetSettings(patch);
      setPresetId('custom');
    },
    [rawSetSettings]
  );

  const choosePreset = (id: string) => {
    if (id === '__save') {
      setPresetName('');
      setSavePresetOpen(true);
      setPresetId('custom');
      return;
    }
    if (id === 'custom') {
      setPresetId('custom');
      return;
    }
    const p = allPresets.find((x) => x.id === id);
    if (!p) return;
    rawSetSettings(p.settings);
    setPresetId(p.id);
    s.addLog(`Preset aplicado: ${p.name}.`, 'ok');
  };

  const savePreset = () => {
    const name = presetName.trim();
    if (!name) return;
    const p = makeCustomPreset(name, s.settings);
    const next = [...customPresets.filter((x) => x.name !== name), p];
    setCustomPresets(next);
    persistCustomPresets(next);
    setPresetId(p.id);
    setSavePresetOpen(false);
    s.addLog(`Preset “${name}” salvo.`, 'ok');
  };

  const deletePreset = () => {
    if (!activeCustom) return;
    const next = customPresets.filter((x) => x.id !== activeCustom.id);
    setCustomPresets(next);
    persistCustomPresets(next);
    setPresetId('custom');
    s.addLog(`Preset “${activeCustom.name}” excluído.`, 'warn');
  };
  // ------------------------------------------

  const handleFiles = (list: FileList | null) => {
    if (!list) return;
    void s.addFiles(Array.from(list));
  };

  return (
    <div className="space-y-3">
      {/* sr-only em vez de `hidden`: display:none impede o seletor de arquivos
          de abrir no iOS Safari e em WebViews in-app (bug conhecido). */}
      <input
        ref={inputRef}
        type="file"
        accept={INPUT_ACCEPT_ATTR}
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }}
      />

      {/* PRESETS */}
      <Group title="Presets" icon={BookmarkPlus}>
        <div className="flex items-center gap-1.5">
          <Select value={presetId} onValueChange={choosePreset}>
            <SelectTrigger className="h-9 flex-1 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[13px] text-[var(--text-2)]">
              <SelectValue placeholder="Personalizado" />
            </SelectTrigger>
            <SelectContent className="border-[var(--line-accent)] bg-[var(--bg-surface)] text-[var(--text-2)]">
              <SelectItem value="custom">Personalizado (atual)</SelectItem>
              {allPresets.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  <span className="flex items-center gap-2">
                    <BookmarkPlus className={`size-3.5 ${p.builtin ? 'text-[var(--accent)]' : 'text-[var(--warn)]'}`} /> {p.name}
                  </span>
                </SelectItem>
              ))}
              <SelectItem value="__save">
                <span className="flex items-center gap-2 text-[var(--accent)]"><BookmarkPlus className="size-3.5" /> Salvar atual como…</span>
              </SelectItem>
            </SelectContent>
          </Select>
          {activeCustom && (
            <Hint label={`Excluir o preset “${activeCustom.name}”`}>
              <Button size="icon" variant="outline" className="size-9 shrink-0 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[var(--text-4)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]" onClick={deletePreset} aria-label={`Excluir preset ${activeCustom.name}`}>
                <Trash2 className="size-4" />
              </Button>
            </Hint>
          )}
        </div>
        <p className="text-[11.5px] leading-snug text-[var(--text-4)]">
          {PRESET_HINTS[presetId] ?? (activeCustom ? `Seu preset: aplica os ajustes salvos em “${activeCustom.name}”.` : 'Comece por um preset ou ajuste manualmente — qualquer mudança vira “Personalizado”.')}
        </p>
      </Group>

      {/* ENTRADA */}
      <Group title="Entrada" icon={FolderInput}>
        <div className="grid grid-cols-2 gap-2">
          <Hint label="Escolher arquivos MP3, WAV, FLAC, OGG, M4A ou vídeo MP4/MOV (extrai o áudio) — nada é enviado para a internet" side="bottom">
            <Button variant="outline" className="h-9 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[13px] text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]" onClick={() => inputRef.current?.click()}>
              <FolderInput className="size-4" /> Selecionar Entrada
            </Button>
          </Hint>
          <Hint label="Escolher pasta de saída (navegadores com File System Access API) — os downloads vão direto para lá" side="bottom">
            <Button variant="outline" className="h-9 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[13px] text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]" onClick={() => void pickOutDir()}>
              <FolderOutput className="size-4" /> {s.outDirName ? `Saída: ${s.outDirName}` : 'Selecionar Saída'}
            </Button>
          </Hint>
        </div>
        <CheckRow id="sample" label="Modo Amostra — só os primeiros 30 s" checked={s.settings.sampleMode} onChange={(v) => applySettings({ sampleMode: v })} hint="Processa apenas 30 segundos — ideal para testar modelos e configurações antes de rodar a música inteira" />
        <CheckRow
          id="autoproc"
          label="Processar automaticamente"
          checked={s.settings.autoProcess}
          onChange={(v) => applySettings({ autoProcess: v })}
          hint="Separa as vozes assim que o arquivo carrega e refaz a separação quando você muda um ajuste. Desative para montar a fila primeiro."
        />
        <CheckRow
          id="persist"
          label="Manter projetos ao recarregar a página"
          checked={s.settings.persistProjects}
          onChange={(v) => applySettings({ persistProjects: v })}
          hint="Salva a fila e os stems no armazenamento local (IndexedDB) — ao reabrir o app, tudo volta como estava. Gerencie o cache na aba Ferramentas."
        />
        <Hint label="Gera um tom sintético com voz central, backing lateral, baixo e percussão — para testar o app sem um arquivo próprio" side="bottom">
          <button
            type="button"
            onClick={() => void s.addDemo()}
            className="w-full rounded-md border border-dashed border-[var(--line-accent)] px-3 py-1.5 text-center text-[12px] text-[var(--text-4)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            Não tem um arquivo? Gerar tom de demonstração
          </button>
        </Hint>
      </Group>

      {/* MÉTODO */}
      <Group title="Método de Processamento" icon={Cpu}>
        <Select value={s.settings.engine} onValueChange={(v) => applySettings({ engine: v as 'ia' | 'dsp' })}>
          <SelectTrigger className="h-9 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[13px] text-[var(--text-2)]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-[var(--line-accent)] bg-[var(--bg-surface)] text-[var(--text-2)]">
            <SelectItem value="dsp">
              <span className="flex items-center gap-2"><Zap className="size-3.5 text-[var(--accent)]" /> Rápido — DSP (sem download)</span>
            </SelectItem>
            <SelectItem value="ia">
              <span className="flex items-center gap-2"><Sparkles className="size-3.5 text-[var(--warn)]" /> IA — Demucs · HTDemucs (4 stems)</span>
            </SelectItem>
          </SelectContent>
        </Select>

        {s.settings.engine === 'ia' && (
          <>
            <div className="flex items-center gap-2">
              <div className="flex h-9 flex-1 items-center justify-between rounded-md border border-[var(--line-accent)] bg-[var(--bg-elev2)] px-3 text-[12px] text-[var(--text-2)]">
                <span className="truncate">HTDemucs · ONNX</span>
                <span className={`ml-2 text-[11px] ${s.model.status === 'pronto' ? 'text-[var(--accent)]' : 'text-[var(--text-4)]'}`}>{modelBadge}</span>
              </div>
              <Hint label="Baixa o modelo HTDemucs ONNX (~164 MB) do Hugging Face — fica em cache no navegador para as próximas visitas">
                <Button size="sm" variant="outline" className="h-9 border-[var(--line-accent)] bg-[var(--bg-elev2)] px-2.5 text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]" onClick={onOpenDownloads} aria-label="Central de downloads do modelo">
                  <Download className="size-4" />
                </Button>
              </Hint>
            </div>

            <CheckRow id="gpu" label="GPU Conversion (WebGPU)" checked={s.settings.gpu && hasWebGpu} onChange={(v) => applySettings({ gpu: v })} disabled={!hasWebGpu} hint={hasWebGpu ? 'Usa a GPU via WebGPU — muito mais rápido' : 'Este navegador não suporta WebGPU — usando WASM (CPU)'} />

            <CheckRow id="light-mode" label="Modo leve (GPU integrada/celular)" checked={s.settings.lightMode} onChange={(v) => applySettings({ lightMode: v })} hint="Blocos menores, sem passes extras (shifts/ensemble) e com respiro entre blocos: página responsiva, menos memória e tempo restante na tela. A GPU continua trabalhando forte em cada bloco e o refinamento dos passes extras sai — em troca, nada trava." />
            {!s.settings.lightMode && lightSuggestion && (
              <p className="rounded-md border border-[var(--line-accent)] bg-[var(--bg-elev2)] px-3 py-2 text-[12px] leading-snug text-[var(--text-4)]">
                {lightSuggestion}
              </p>
            )}

            <div>
              <div className="mb-1 flex items-center justify-between text-[12px] text-[var(--text-4)]">
                <span className="flex items-center gap-1"><Info className="size-3" /> Segment Size</span>
                <span className="font-mono text-[var(--text-2)]">{s.settings.segmentSize}</span>
              </div>
              <Slider value={[s.settings.segmentSize]} min={32} max={772} step={4} onValueChange={([v]) => applySettings({ segmentSize: v })} className="py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]" />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[12px] text-[var(--text-4)]">
                <span>Overlap</span>
                <span className="font-mono text-[var(--text-2)]">{s.settings.overlapPct}%</span>
              </div>
              <Slider value={[s.settings.overlapPct]} min={2} max={50} step={1} onValueChange={([v]) => applySettings({ overlapPct: v })} className="py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]" />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[12px] text-[var(--text-4)]">
                <span className="flex items-center gap-1"><Info className="size-3" /> Shifts (passes extras)</span>
                <span className="font-mono text-[var(--text-2)]">{s.settings.shifts}</span>
              </div>
              <Slider value={[s.settings.shifts]} min={0} max={3} step={1} onValueChange={([v]) => applySettings({ shifts: v })} className="py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]" />
            </div>
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center justify-between text-[12px] text-[var(--text-6)]" aria-disabled>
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
          <p className="text-[12px] leading-snug text-[var(--text-4)]">
            Extrai a voz (canal central em banda larga) e gera o instrumental por crossover de bandas — baixo, bateria e imagem estéreo ficam intactos. Imediato e sem download.{' '}
            <span className="text-[var(--warn)]">
              Importante: em músicas ao vivo ou mixagens quase mono, o DSP perde a voz — nesses casos use o motor IA (Demucs), que separa de verdade.
            </span>
          </p>
        )}
      </Group>

      {/* SAÍDA */}
      <Group title="Saída" icon={SlidersHorizontal}>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
          <CheckRow id="onlyv" label="Apenas Vozes" checked={s.settings.onlyVocals} onChange={(v) => applySettings({ onlyVocals: v })} hint="Gera só a variante Vozes (desmarca Apenas Instrumental)" />
          <CheckRow id="onlyi" label="Apenas Instrumental" checked={s.settings.onlyInstrumental} onChange={(v) => applySettings({ onlyInstrumental: v })} hint="Gera só a variante Instrumental (desmarca Apenas Vozes)" />
          <CheckRow id="four" label="4 Stems completos" checked={s.settings.fourStems} onChange={(v) => applySettings({ fourStems: v })} hint="IA: bateria, baixo e outros reais (Demucs) · DSP: extração heurística experimental" />
          <CheckRow id="kar" label="Modo Karaokê" checked={s.settings.karaoke} onChange={(v) => applySettings({ karaoke: v })} hint="Mantém a voz principal e remove os backing vocals (conteúdo lateral)" />
        </div>
        {s.settings.karaoke && (
          <div>
            <div className="mb-1 flex items-center justify-between text-[12px] text-[var(--text-4)]">
              <span>Intensidade do karaokê</span>
              <span className="font-mono text-[var(--text-2)]">{s.settings.karaokeIntensity}%</span>
            </div>
            <Slider value={[s.settings.karaokeIntensity]} min={0} max={100} step={5} onValueChange={([v]) => applySettings({ karaokeIntensity: v })} className="py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]" />
          </div>
        )}
      </Group>

      {/* PÓS-PROCESSAMENTO */}
      <Group title="Pós-processamento" icon={Wand2}>
        <div>
          <div className="mb-1 flex items-center justify-between text-[12px] text-[var(--text-4)]">
            <span>Ganho de Saída</span>
            <span className={`font-mono ${s.settings.gainDb === 0 ? 'text-[var(--text-2)]' : s.settings.gainDb > 0 ? 'text-[var(--accent)]' : 'text-[var(--warn)]'}`}>
              {s.settings.gainDb > 0 ? '+' : ''}{s.settings.gainDb.toFixed(0)} dB
            </span>
          </div>
          <Slider value={[s.settings.gainDb]} min={-12} max={12} step={1} onValueChange={([v]) => applySettings({ gainDb: v })} className="py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]" />
        </div>
        <div className="grid grid-cols-2 gap-x-3">
          <CheckRow id="norm" label="Normalizar pico" checked={s.settings.normalize} onChange={(v) => applySettings({ normalize: v })} />
          <CheckRow id="art" label="Filtrar artefatos" checked={s.settings.artifactFilter} onChange={(v) => applySettings({ artifactFilter: v })} />
        </div>
      </Group>

      {/* SALVAR PRESET */}
      <Dialog open={savePresetOpen} onOpenChange={setSavePresetOpen}>
        <DialogContent className="max-w-sm border-[var(--line-accent)] bg-[var(--bg-elev)] text-[var(--text-1)]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[15px]">
              <BookmarkPlus className="size-4 text-[var(--accent)]" /> Salvar preset
            </DialogTitle>
            <DialogDescription className="text-[12.5px] text-[var(--text-4)]">
              Guarda os ajustes atuais do estúdio para reaplicar com um clique.
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && savePreset()}
            placeholder="Nome do preset (ex.: Meu flow)"
            maxLength={32}
            className="h-9 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[13px] text-[var(--text-1)]"
          />
          <DialogFooter className="gap-2">
            <Button variant="outline" className="h-9 border-[var(--line-accent)] bg-transparent text-[12px] text-[var(--text-3)] hover:bg-[var(--bg-hover)]" onClick={() => setSavePresetOpen(false)}>
              Cancelar
            </Button>
            <Button className="h-9 bg-[var(--accent)] text-[12px] font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]" onClick={savePreset} disabled={!presetName.trim()}>
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Formato de saída, ensemble e botão de processar — junto da fila de
 * arquivos (coluna da música), para não precisar rolar até o fim da página.
 * Fluxo: arquivo (fila) → opções → processar.
 */
export function ProcessPanel({ setPresetId }: { setPresetId: (id: string) => void }) {
  const s = useStudio();
  const rawSetSettings = s.setSettings;
  const applySettings = useCallback(
    (patch: Partial<Settings>) => {
      rawSetSettings(patch);
      setPresetId('custom');
    },
    [rawSetSettings, setPresetId]
  );
  const processing = s.isProcessing;
  const anyQueued = s.files.some((f) => f.status === 'fila' || f.status === 'pausado');

  return (
    <div className="space-y-3">
      <div className="grid items-start gap-3 sm:grid-cols-2">
      {/* FORMATO */}
      <Group title="Formato de Saída" icon={AudioLines}>
        <RadioGroup value={s.settings.format} onValueChange={(v) => applySettings({ format: v as 'wav' | 'mp3' })} className="flex gap-4">
          <div className="flex items-center gap-2">
            <RadioGroupItem value="wav" id="fmt-wav" className="border-[var(--line-hover)] text-[var(--accent)]" />
            <Label htmlFor="fmt-wav" className="text-[13px] text-[var(--text-2)]">WAV 16 bits</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="mp3" id="fmt-mp3" className="border-[var(--line-hover)] text-[var(--accent)]" />
            <Label htmlFor="fmt-mp3" className="text-[13px] text-[var(--text-2)]">MP3</Label>
          </div>
          <div className="flex items-center gap-2 opacity-50">
            <RadioGroupItem value="flac" id="fmt-flac" disabled />
            <Label htmlFor="fmt-flac" className="text-[13px]">FLAC (em breve)</Label>
          </div>
        </RadioGroup>
        {s.settings.format === 'mp3' && (
          <Select value={String(s.settings.mp3Kbps)} onValueChange={(v) => applySettings({ mp3Kbps: Number(v) as 128 | 192 | 320 })}>
            <SelectTrigger className="h-8 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[13px] text-[var(--text-2)]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-[var(--line-accent)] bg-[var(--bg-surface)] text-[var(--text-2)]">
              <SelectItem value="128">128 kbps</SelectItem>
              <SelectItem value="192">192 kbps</SelectItem>
              <SelectItem value="320">320 kbps</SelectItem>
            </SelectContent>
          </Select>
        )}
      </Group>

      {/* ENSEMBLE */}
      <Collapsible>
        <CollapsibleTrigger className="flex w-full items-center justify-between rounded-lg border border-[var(--line-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[11px] font-bold uppercase tracking-widest text-[var(--text-4)] hover:text-[var(--text-2)]">
          Ensemble (avançado)
          <ChevronDown className="size-4" />
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          <div className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-surface)] p-3 transition-colors duration-300 hover:border-[var(--line-hover)]">
            <CheckRow id="ens" label="Ensemble — 2 passadas e média" checked={s.settings.ensemble} onChange={(v) => applySettings({ ensemble: v })} disabled={s.settings.engine !== 'ia'} hint="Roda a separação 2× com janelamentos diferentes e combina por média (mais qualidade, ~2× mais lento)" />
            <p className="mt-2 text-[12px] leading-snug text-[var(--text-4)]">O ensemble combina execuções com parâmetros distintos e faz a média dos resultados — mais qualidade de separação, ao custo de cerca de 2× o tempo.</p>
          </div>
        </CollapsibleContent>
      </Collapsible>
      </div>

      {/* AÇÃO */}
      <div className="space-y-2 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-surface)] p-3">
        {processing ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px] text-[var(--text-4)]">
              <span>Arquivo {s.globalProgress.done + 1} de {s.globalProgress.total}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button size="sm" variant="outline" className="h-9 border-[var(--line-accent)] text-[var(--text-2)] hover:bg-[var(--bg-hover)]" onClick={() => s.pauseProcessing()}>
                <Pause className="size-4" /> Pausar
              </Button>
              <Button size="sm" variant="outline" className="h-9 border-[var(--danger-border)]/60 text-[var(--danger)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger-soft)]" onClick={() => s.cancelProcessing()}>
                <X className="size-4" /> Cancelar
              </Button>
            </div>
          </div>
        ) : (
          <Button
            className={`h-11 w-full bg-[var(--accent)] text-[15px] font-bold uppercase tracking-wide text-[var(--accent-fg)] shadow-[0_0_18px_rgba(74,222,128,0.25)] hover:bg-[var(--accent-hover)] ${anyQueued && !s.settings.autoProcess ? 'pulse-glow' : ''}`}
            onClick={() => void s.startProcessing()}
            disabled={!anyQueued}
          >
            <Play className="size-4 fill-current" /> Iniciar Processamento
          </Button>
        )}
        {anyQueued && !processing && (
          <p className="text-center text-[11px] text-[var(--text-4)]">{s.files.filter((f) => f.status === 'fila' || f.status === 'pausado').length} arquivo(s) na fila</p>
        )}
        {processing && s.files.some((f) => f.status === 'processando') && (
          <Progress value={Math.round((s.files.find((f) => f.status === 'processando')?.progress ?? 0) * 100)} className="h-1.5 bg-[var(--bg-elev2)] [&>div]:bg-[var(--accent)]" />
        )}
      </div>
    </div>
  );
}
