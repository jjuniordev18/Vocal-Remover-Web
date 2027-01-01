'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStudio } from '@/lib/studio-store';
import type { LyricDoc } from '@/lib/lyrics';
import {
  alignPastedLyrics,
  editLineText,
  formatTimeInput,
  insertLineAfter,
  lineEndSec,
  parseLyrics,
  parseTimeInput,
  removeLine,
  scaleLyricsTempo,
  setLineTimes,
  toLrc,
  toSrt,
  toTxt,
} from '@/lib/lyrics';
import { clampPitchTempo, pitchTempoSuffix } from '@/lib/audio/pitch-tempo';
import { fmtTime } from '@/lib/types';
import { saveBlob } from '@/lib/save';
import { toast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Captions, Check, Download, FileUp, Mic2, Pause, Pencil, Play, Plus, RotateCcw, Sparkles, Stamp, Trash2, Type, Undo2, X, Loader2,
} from 'lucide-react';
import type { WhisperModelKey } from '@/lib/whisper';
import { WHISPER_MODELS } from '@/lib/whisper';

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

export function LyricsPanel({ fileId }: { fileId: string }) {
  const file = useStudio((s) => s.files.find((f) => f.id === fileId) ?? null);
  const doc = useStudio((s) => s.lyrics[fileId] ?? null);
  const setLyricsDoc = useStudio((s) => s.setLyricsDoc);
  const ensureVariant = useStudio((s) => s.ensureVariant);
  const karaokeIntensity = useStudio((s) => s.settings.karaokeIntensity);
  const addLog = useStudio((s) => s.addLog);
  const transcribe = useStudio((s) => s.transcribe);
  const logs = useStudio((s) => s.logs);
  const transcribeLyrics = useStudio((s) => s.transcribeLyrics);
  const cancelTranscription = useStudio((s) => s.cancelTranscription);

  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [editing, setEditing] = useState(false);
  const [alignOpen, setAlignOpen] = useState(false);
  const [alignText, setAlignText] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [txOpen, setTxOpen] = useState(false);
  const [txModel, setTxModel] = useState<WhisperModelKey>('base');
  const [txLang, setTxLang] = useState('pt');

  const inputRef = useRef<HTMLInputElement | null>(null);
  const transcribing = transcribe.active && transcribe.fileId === fileId;
  const startTranscribe = () => {
    void transcribeLyrics(fileId, { model: txModel, language: txLang || undefined });
  };

  // Diagnóstico copiável: últimas linhas do registro (com o erro original
  // de cada tentativa/device) + ambiente, para colar no suporte/chat.
  const copyDiagnostics = async () => {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const header = [
      'Diagnóstico Vocal Remover Web — transcrição Whisper',
      `Navegador: ${nav?.userAgent ?? '?'}`,
      `WebGPU: ${nav && 'gpu' in nav ? 'presente' : 'ausente'}`,
      `Modelo escolhido: ${txModel} · idioma: ${txLang || 'auto'} · arquivo: ${file?.name ?? '?'}`,
      '--- registro (últimas 80 linhas) ---',
    ];
    const body = logs.slice(-80).map((l) => `[${l.t}] (${l.level}) ${l.msg}`);
    try {
      await navigator.clipboard.writeText([...header, ...body].join('\n'));
      toast({ title: 'Diagnóstico copiado', description: 'Cole no chat para analisarmos o erro original de cada tentativa.' });
    } catch {
      toast({ title: 'Não consegui copiar', description: 'Abra a aba Log do player e copie as últimas linhas do registro.', variant: 'destructive' });
    }
  };

  const saveDoc = useCallback(
    (d: LyricDoc | null, okMsg?: string) => {
      setLyricsDoc(fileId, d);
      if (d && okMsg) addLog(`Legendas "${file?.name ?? ''}": ${okMsg}`, 'ok');
    },
    [setLyricsDoc, fileId, file?.name, addLog]
  );

  const importFile = async (f: File) => {
    const raw = await f.text();
    const parsed = parseLyrics(raw);
    if (!parsed.lines.length) {
      toast({ title: 'Arquivo vazio', description: `"${f.name}" não contém linhas de letra.`, variant: 'destructive' });
      return;
    }
    saveDoc(parsed, `importado de ${f.name} — ${parsed.lines.length} linhas${parsed.hasTimes ? ' sincronizadas' : ' (sem tempos — use o modo Sincronizar)'}`);
    if (!parsed.hasTimes) {
      setSyncing(true);
      toast({ title: 'Letra sem tempos', description: 'Abra o modo Sincronizar e aperte Espaço no início de cada verso.' });
    } else {
      toast({ title: 'Legendas carregadas', description: `${parsed.lines.length} linhas sincronizadas. Toque no Karaokê e veja a letra rolar no Player.` });
    }
  };

  const usePasted = () => {
    const parsed = parseLyrics(pasteText);
    if (!parsed.lines.length) {
      toast({ title: 'Nada para usar', description: 'Cole ao menos uma linha de letra.', variant: 'destructive' });
      return;
    }
    saveDoc(parsed, `${parsed.lines.length} linhas coladas${parsed.hasTimes ? '' : ' (sem tempos)'}`);
    setPasteOpen(false);
    setPasteText('');
    if (!parsed.hasTimes) setSyncing(true);
  };

  /** Letra editada à mão não some sem aviso (Fase 4). */
  const confirmOverwriteEdited = (action: string): boolean => {
    if (!doc?.edited) return true;
    return window.confirm(
      `Você corrigiu esta letra à mão. ${action} vai substituir as correções. Continuar?`
    );
  };

  const useAligned = () => {
    if (!doc || !file) return;
    if (!confirmOverwriteEdited('Alinhar a letra colada')) return;
    const result = alignPastedLyrics(doc, alignText, file.durationSec);
    if (!result) {
      toast({
        title: 'Não deu para alinhar',
        description: 'Cole ao menos um verso e garanta que a letra atual já tem tempos (transcreva ou sincronize antes).',
        variant: 'destructive',
      });
      return;
    }
    saveDoc(
      result.doc,
      `letra própria alinhada (${result.pastedCount} versos sobre ${result.timedCount} tempos, ${result.mode})`
    );
    setAlignOpen(false);
    setAlignText('');
    toast({
      title: result.mode === 'exato' ? 'Letra alinhada aos tempos' : 'Letra alinhada (aproximação)',
      description:
        result.mode === 'exato'
          ? 'Mesmo número de versos: só o texto trocou, os tempos ficaram.'
          : 'Número de versos diferente: os tempos foram interpolados. Confira no player e ajuste linha a linha em Editar letra.',
    });
  };

  const exportLyrics = (kind: 'lrc' | 'srt' | 'txt') => {
    if (!doc || !file) return;
    // Respeita o andamento ajustado, igual ao .lrc que acompanha o ZIP.
    const pt = clampPitchTempo(file.pitchSemitones ?? 0, file.tempoRate ?? 1);
    const scaled = scaleLyricsTempo(doc, pt.tempoRate);
    const text =
      kind === 'lrc' ? toLrc(scaled) : kind === 'srt' ? toSrt(scaled, file.durationSec / pt.tempoRate) : toTxt(scaled);
    if (!text) {
      toast({ title: 'Nada para exportar', description: 'A letra não tem linhas utilizáveis neste formato.', variant: 'destructive' });
      return;
    }
    const name = `${baseName(file.name)}${pitchTempoSuffix(pt)}.${kind}`;
    void saveBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), name);
    addLog(`"${name}" salvo${pt.tempoRate !== 1 ? ' (tempos reescalados para o andamento ajustado)' : ''}.`, 'ok');
  };

  // ------------------------------------------------------------------ sincronização manual

  const [syncIdx, setSyncIdx] = useState(0);
  const [syncPos, setSyncPos] = useState(0);
  const [syncPlaying, setSyncPlaying] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  const startRef = useRef(0); // ctx.currentTime - syncPos
  const rafRef = useRef(0);

  const stopSyncPlayback = useCallback(() => {
    if (srcRef.current) {
      try { srcRef.current.onended = null; srcRef.current.stop(); } catch { /* já parado */ }
      srcRef.current = null;
    }
    cancelAnimationFrame(rafRef.current);
    setSyncPlaying(false);
  }, []);

  useEffect(() => () => stopSyncPlayback(), [stopSyncPlayback]);

  const syncVariant = useMemo<'instrumental' | 'karaoke' | 'original'>(() => {
    if (!file) return 'original';
    if (file.variants.instrumental) return 'instrumental';
    if (file.variants.vocals) return 'karaoke';
    return 'original';
  }, [file]);

  const startSyncPlayback = useCallback(
    (from: number) => {
      if (!file) return;
      if (!ctxRef.current) ctxRef.current = new AudioContext();
      const ctx = ctxRef.current;
      void ctx.resume();
      if (srcRef.current) {
        try { srcRef.current.onended = null; srcRef.current.stop(); } catch { /* já parado */ }
        srcRef.current = null;
      }
      const data = ensureVariant(file.id, syncVariant, karaokeIntensity) ?? file.original;
      if (!data.left.length) return;
      const buf = ctx.createBuffer(2, data.left.length, data.sampleRate);
      buf.copyToChannel(Float32Array.from(data.left), 0);
      buf.copyToChannel(Float32Array.from(data.right), 1);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0, Math.min(from, Math.max(0, buf.duration - 0.01)));
      srcRef.current = src;
      startRef.current = ctx.currentTime - from;
      setSyncPlaying(true);

      const tick = () => {
        if (!ctxRef.current) return;
        const pos = ctxRef.current.currentTime - startRef.current;
        setSyncPos(Math.max(0, pos));
        rafRef.current = requestAnimationFrame(tick);
      };
      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(tick);
    },
    [file, ensureVariant, syncVariant, karaokeIntensity]
  );

  const lines = doc?.lines ?? [];

  const stamp = useCallback(() => {
    setSyncIdx((idx) => {
      if (idx >= lines.length) return idx;
      const nextLines = lines.map((l, i) => (i === idx ? { ...l, t: syncPos } : l));
      saveDoc({ ...(doc as LyricDoc), lines: nextLines, hasTimes: true });
      return idx + 1;
    });
  }, [lines, syncPos, doc, saveDoc]);

  const undoStamp = () => {
    setSyncIdx((idx) => {
      const target = idx - 1;
      if (target < 0) return idx;
      const nextLines = lines.map((l, i) => (i === target ? { ...l, t: -1 } : l));
      saveDoc({ ...(doc as LyricDoc), lines: nextLines, hasTimes: nextLines.some((l) => l.t >= 0) });
      return target;
    });
  };

  const finishSync = useCallback(() => {
    stopSyncPlayback();
    setSyncing(false);
    const timed = lines.filter((l) => l.t >= 0).length;
    toast({
      title: timed >= lines.length ? 'Letra sincronizada!' : 'Sincronização parcial salva',
      description: `${timed}/${lines.length} linhas com tempo. Toque no Karaokê e veja a letra rolar no Player.`,
    });
  }, [lines, stopSyncPlayback]);

  // Espaço marca a linha durante a sincronização
  useEffect(() => {
    if (!syncing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA')) return;
      e.preventDefault();
      if (syncIdx >= lines.length) {
        finishSync();
        return;
      }
      stamp();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [syncing, stamp, syncIdx, lines.length, finishSync]);

  // Chegou na última linha → encerra automaticamente
  // (setTimeout: o setState não pode rodar de forma síncrona no corpo do efeito)
  useEffect(() => {
    if (syncing && lines.length > 0 && syncIdx >= lines.length) {
      const t = setTimeout(finishSync, 0);
      return () => clearTimeout(t);
    }
  }, [syncing, syncIdx, lines.length, finishSync]);

  const enterSync = () => {
    if (!doc) return;
    setSyncIdx(doc.lines.findIndex((l) => l.t < 0) === -1 ? 0 : Math.max(0, doc.lines.findIndex((l) => l.t < 0)));
    setSyncPos(0);
    setSyncing(true);
  };

  // ------------------------------------------------------------------ render

  /** Bloco de transcrição automática (Whisper) — usado nos dois estados. */
  const transcribeBlock = transcribing ? (
    <div className="space-y-2 rounded-md border border-[var(--warn)]/40 bg-[var(--warn)]/5 p-3">
      <div className="flex items-center gap-2">
        <Loader2 className="size-4 shrink-0 animate-spin text-[var(--warn)]" />
        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-2)]">{transcribe.statusText || 'Transcrevendo…'}</span>
        <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-[11px] text-[var(--text-4)] hover:text-[var(--danger)]" onClick={cancelTranscription}>
          Cancelar
        </Button>
      </div>
      <div className="h-1.5 overflow-hidden rounded bg-[var(--bg-surface)]">
        <div className="h-full bg-[var(--warn)] transition-[width] duration-300" style={{ width: `${Math.round(transcribe.pct * 100)}%` }} />
      </div>
      <p className="text-[11px] leading-snug text-[var(--text-4)]">
        {transcribe.stage === 'download'
          ? '1/2 · Baixando o modelo (uma única vez — fica em cache para as próximas)'
          : '2/2 · Reconhecimento de voz rodando no seu navegador'}
      </p>
    </div>
  ) : (
    <div className="space-y-2 rounded-md border border-[var(--line-strong)] bg-[var(--bg-deep)] p-3">
      <div className="flex items-start gap-2">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-[var(--warn)]" />
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold text-[var(--text-2)]">Transcrição automática (reconhecimento de voz)</p>
          <p className="mt-0.5 text-[11px] leading-snug text-[var(--text-4)]">
            O Whisper roda 100% no seu navegador, ouve a música e gera a letra já sincronizada — com destaque
            palavra a palavra. Usa o stem de <strong className="text-[var(--text-2)]">Vozes</strong> quando disponível.
            {!file?.variants.vocals && file?.status !== 'concluido' && (
              <> <span className="text-[var(--warn)]">Dica: processe o arquivo primeiro — transcrever as vozes separadas é muito mais preciso.</span></>
            )}
          </p>
          <p className="mt-1 text-[11px] leading-snug text-[var(--text-4)]">
            Escolha o <strong className="text-[var(--text-2)]">idioma da música</strong> antes de iniciar — melhora muito a acurácia.
          </p>
        </div>
      </div>
      {txOpen && (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <p className="mb-1 text-[11px] uppercase tracking-wider text-[var(--text-5)]">Modelo</p>
            <Select value={txModel} onValueChange={(v) => setTxModel(v as WhisperModelKey)}>
              <SelectTrigger className="h-8 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[12px] text-[var(--text-2)]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="border-[var(--line-accent)] bg-[var(--bg-surface)] text-[var(--text-2)]">
                {(Object.keys(WHISPER_MODELS) as WhisperModelKey[]).map((k) => (
                  <SelectItem key={k} value={k} className="text-[12px]">
                    {WHISPER_MODELS[k].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <p className="mb-1 text-[11px] uppercase tracking-wider text-[var(--text-5)]">Idioma</p>
            <Select value={txLang} onValueChange={setTxLang}>
              <SelectTrigger className="h-8 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[12px] text-[var(--text-2)]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="border-[var(--line-accent)] bg-[var(--bg-surface)] text-[var(--text-2)]">
                <SelectItem value="pt" className="text-[12px]">Português</SelectItem>
                <SelectItem value="en" className="text-[12px]">Inglês</SelectItem>
                <SelectItem value="es" className="text-[12px]">Espanhol</SelectItem>
                <SelectItem value="it" className="text-[12px]">Italiano</SelectItem>
                <SelectItem value="fr" className="text-[12px]">Francês</SelectItem>
                <SelectItem value="de" className="text-[12px]">Alemão</SelectItem>
                <SelectItem value="ja" className="text-[12px]">Japonês</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
      <div className="flex gap-2">
        <Button
          size="sm"
          className="h-8 bg-[var(--warn)] font-bold text-[var(--accent-fg)] hover:bg-[#fcd34d]"
          onClick={() => (txOpen ? startTranscribe() : setTxOpen(true))}
        >
          <Sparkles className="size-3.5" /> {txOpen ? 'Iniciar transcrição' : 'Transcrever letra com IA'}
        </Button>
        {txOpen && (
          <Button size="sm" variant="ghost" className="h-8 text-[12px] text-[var(--text-4)] hover:text-[var(--text-1)]" onClick={() => setTxOpen(false)}>
            Cancelar
          </Button>
        )}
        {txOpen && (
          <Button size="sm" variant="ghost" className="h-8 text-[12px] text-[var(--text-4)] hover:text-[var(--text-1)]" onClick={() => void copyDiagnostics()}>
            Copiar diagnóstico
          </Button>
        )}
      </div>
    </div>
  );

  if (syncing && doc) {
    const done = Math.min(syncIdx, lines.length);
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-md border border-[var(--warn)]/40 bg-[var(--warn)]/5 px-3 py-2">
          <Mic2 className="size-4 shrink-0 text-[var(--warn)]" />
          <p className="text-[12px] leading-snug text-[var(--text-2)]">
            Ouça o <strong className="text-[var(--warn)]">{syncVariant === 'original' ? 'áudio original' : syncVariant === 'karaoke' ? 'karaokê' : 'instrumental'}</strong> e aperte <kbd className="rounded border border-[var(--line-accent)] bg-[var(--bg-elev2)] px-1 font-mono text-[10px]">Espaço</kbd> (ou o botão) no <strong>início de cada verso</strong>.
          </p>
        </div>

        <div className="rounded-md border border-[var(--line-strong)] bg-[var(--bg-deep)] px-3 py-4 text-center">
          <p className="text-[11px] uppercase tracking-wider text-[var(--text-5)]">Linha {Math.min(syncIdx + 1, lines.length)} de {lines.length}</p>
          <p className="mt-1 min-h-6 text-[16px] font-semibold text-[var(--text-1)]">
            {syncIdx < lines.length ? lines[syncIdx].text : '✓ todas as linhas marcadas'}
          </p>
          <p className="mt-1 font-mono text-[12px] text-[var(--text-5)]">tempo do toque: {fmtTime(syncPos)}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" className="h-8 bg-[var(--accent)] font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]" onClick={() => (syncPlaying ? stopSyncPlayback() : startSyncPlayback(syncPos))} disabled={syncIdx >= lines.length}>
            {syncPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5 fill-current" />}
            {syncPlaying ? 'Pausar' : 'Tocar'}
          </Button>
          <Button size="sm" variant="outline" className="h-8 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[12px] text-[var(--text-2)] hover:bg-[var(--bg-hover)]" onClick={() => { const p = Math.max(0, syncPos - 2); setSyncPos(p); if (syncPlaying) startSyncPlayback(p); }}>
            <RotateCcw className="size-3.5" /> −2 s
          </Button>
          <Button size="sm" className="h-8 bg-[var(--warn)] font-bold text-[var(--accent-fg)] hover:bg-[#fcd34d]" onClick={stamp} disabled={syncIdx >= lines.length}>
            <Stamp className="size-3.5" /> Marcar linha (Espaço)
          </Button>
          <Button size="sm" variant="outline" className="h-8 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[12px] text-[var(--text-2)] hover:bg-[var(--bg-hover)]" onClick={undoStamp} disabled={syncIdx === 0}>
            <Undo2 className="size-3.5" /> Desfazer
          </Button>
          <Button size="sm" variant="outline" className="ml-auto h-8 border-[var(--accent)]/40 text-[12px] text-[var(--accent)] hover:bg-[var(--accent)]/10" onClick={finishSync}>
            Concluir ({done}/{lines.length})
          </Button>
          <Button size="sm" variant="ghost" className="h-8 text-[12px] text-[var(--text-4)] hover:text-[var(--text-1)]" onClick={() => { stopSyncPlayback(); setSyncing(false); }}>
            <X className="size-3.5" /> Cancelar
          </Button>
        </div>

        <ScrollArea className="h-40 rounded-md border border-[var(--line-strong)] bg-[var(--bg-deep)]">
          <div className="p-2 font-mono text-[11px] leading-relaxed">
            {lines.map((l, i) => (
              <button
                key={i}
                type="button"
                onClick={() => { setSyncIdx(i); const p = l.t >= 0 ? l.t : syncPos; setSyncPos(p); if (syncPlaying) startSyncPlayback(p); }}
                className={`flex w-full items-baseline gap-2 rounded px-1.5 py-0.5 text-left hover:bg-[var(--bg-hover)] ${i === syncIdx ? 'bg-[var(--bg-active)]' : ''}`}
              >
                <span className={`w-12 shrink-0 ${l.t >= 0 ? 'text-[var(--accent)]' : 'text-[var(--text-5)]'}`}>{l.t >= 0 ? fmtTime(l.t) : '—'}</span>
                <span className={i === syncIdx ? 'text-[var(--text-1)] font-bold' : 'text-[var(--text-2)]'}>{l.text}</span>
              </button>
            ))}
          </div>
        </ScrollArea>
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="space-y-3">
        <p className="text-[12px] leading-snug text-[var(--text-4)]">
          Legendas karaokê: a letra rola sincronizada no Player enquanto só o áudio toca (ideal com a variante
          Instrumental ou Karaokê). Importe um arquivo <strong className="text-[var(--text-2)]">.lrc</strong> / <strong className="text-[var(--text-2)]">.srt</strong> já com
          tempos, cole a letra e marque os tempos manualmente, ou deixe sem tempos e sincronize depois.
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".lrc,.srt,.txt,text/plain"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importFile(f);
          }}
        />
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-9 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[13px] text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]" onClick={() => inputRef.current?.click()}>
            <FileUp className="size-4" /> Importar .lrc / .srt
          </Button>
          <Button variant="outline" className="h-9 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[13px] text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]" onClick={() => setPasteOpen((v) => !v)}>
            <Type className="size-4" /> Colar letra
          </Button>
        </div>
        {pasteOpen && (
          <div className="space-y-2">
            <Textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={'Cole a letra aqui — um verso por linha.\nDica: se você colar um .lrc com tempos [00:12.34], ele já vem sincronizado.'}
              className="min-h-40 border-[var(--line-accent)] bg-[var(--bg-deep)] font-mono text-[12px] text-[var(--text-2)] placeholder:text-[var(--text-6)]"
            />
            <div className="flex gap-2">
              <Button size="sm" className="h-8 bg-[var(--accent)] font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]" onClick={usePasted}>
                Usar esta letra
              </Button>
              <Button size="sm" variant="ghost" className="h-8 text-[12px] text-[var(--text-4)] hover:text-[var(--text-1)]" onClick={() => setPasteOpen(false)}>
                Cancelar
              </Button>
            </div>
          </div>
        )}
        {transcribeBlock}
      </div>
    );
  }

  // Documento existente
  const timed = lines.filter((l) => l.t >= 0).length;
  const durationSec = file?.durationSec;
  const hasWordTimes = lines.some((l) => l.words && l.words.length);
  const commitText = (i: number, value: string) => {
    if (value.trim() === lines[i].text) return;
    saveDoc(editLineText(doc, i, value, durationSec));
  };
  const commitTimes = (i: number, startRaw: string, endRaw: string) => {
    const start = parseTimeInput(startRaw);
    const end = parseTimeInput(endRaw);
    if (start === null || end === null) {
      toast({ title: 'Tempo não entendido', description: 'Use o formato 1:23.4 (minutos:segundos.décimos).', variant: 'destructive' });
      return;
    }
    saveDoc(setLineTimes(doc, i, start, end, durationSec));
  };
  const timeInputCls =
    'h-8 w-[4.6rem] shrink-0 rounded border border-[var(--line-accent)] bg-[var(--bg-elev2)] px-1.5 font-mono text-[11px] text-[var(--text-2)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Captions className="size-4 text-[#a3e635]" />
        <span className="text-[13px] font-semibold text-[var(--text-2)]">
          {doc.title || 'Letra'} · {lines.length} linhas · {timed === lines.length ? 'sincronizada' : timed > 0 ? `${timed} com tempo` : 'sem tempos'}
        </span>
        {doc.edited && (
          <span className="rounded bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
            editada à mão
          </span>
        )}
      </div>
      <p className="text-[11px] leading-snug text-[var(--text-4)]">
        {doc.source === 'whisper'
          ? 'Transcrição automática erra nome próprio, gíria e canto sobreposto — corrigir é parte do fluxo. '
          : ''}
        {hasWordTimes
          ? 'Destaque palavra a palavra com os tempos reais da transcrição.'
          : 'Sem tempos de palavra: o destaque no player é uma estimativa proporcional dentro de cada linha.'}{' '}
        As correções ficam salvas no projeto.
      </p>

      <div>
        <div className="mb-1 flex items-center justify-between text-[12px] text-[var(--text-4)]">
          <span>Ajuste fino da sincronia (adiantar/atrasar tudo)</span>
          <span className="flex items-center gap-1">
            <Button size="sm" variant="ghost" className="h-6 px-1.5 font-mono text-[11px] text-[var(--text-4)]" aria-label="Atrasar a letra em 100 milissegundos" onClick={() => saveDoc({ ...doc, offset: Math.round((doc.offset - 0.1) * 10) / 10 })}>
              −100 ms
            </Button>
            <span className="font-mono text-[var(--text-2)]">{doc.offset > 0 ? '+' : ''}{doc.offset.toFixed(1)} s</span>
            <Button size="sm" variant="ghost" className="h-6 px-1.5 font-mono text-[11px] text-[var(--text-4)]" aria-label="Adiantar a letra em 100 milissegundos" onClick={() => saveDoc({ ...doc, offset: Math.round((doc.offset + 0.1) * 10) / 10 })}>
              +100 ms
            </Button>
          </span>
        </div>
        <Slider
          value={[doc.offset]}
          min={-5}
          max={5}
          step={0.1}
          onValueChange={([v]) => saveDoc({ ...doc, offset: Math.round(v * 10) / 10 })}
          className="py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]"
        />
      </div>

      {editing ? (
        <div className="space-y-2">
          <p className="text-[11px] leading-snug text-[var(--text-4)]">
            Corrija o texto e os tempos (início/fim, formato <span className="font-mono">1:23.4</span>).
            Linha vazia marca trecho sem letra. Tudo salva sozinho no projeto.
          </p>
          <ScrollArea className="h-64 rounded-md border border-[var(--line-strong)] bg-[var(--bg-deep)]">
            <div className="space-y-1 p-2">
              {lines.map((l, i) => {
                const end = lineEndSec(lines, i, durationSec);
                return (
                  <div key={`${i}-${l.t}-${l.text}`} className="flex flex-wrap items-center gap-1.5">
                    <input
                      aria-label={`Início da linha ${i + 1}`}
                      className={timeInputCls}
                      defaultValue={l.t >= 0 ? formatTimeInput(l.t) : ''}
                      placeholder="0:00.0"
                      inputMode="decimal"
                      onBlur={(e) => {
                        const endEl = e.currentTarget.parentElement?.querySelector<HTMLInputElement>('[data-end]');
                        commitTimes(i, e.currentTarget.value, endEl?.value ?? '');
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                    />
                    <input
                      data-end
                      aria-label={`Fim da linha ${i + 1}`}
                      className={timeInputCls}
                      defaultValue={end !== null ? formatTimeInput(end) : ''}
                      placeholder="0:00.0"
                      inputMode="decimal"
                      onBlur={(e) => {
                        const startEl = e.currentTarget.parentElement?.querySelector<HTMLInputElement>('input');
                        commitTimes(i, startEl?.value ?? '', e.currentTarget.value);
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                    />
                    <input
                      aria-label={`Texto da linha ${i + 1}`}
                      className="h-8 min-w-40 flex-1 rounded border border-[var(--line-accent)] bg-[var(--bg-elev2)] px-2 text-[12px] text-[var(--text-2)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                      defaultValue={l.text}
                      placeholder="(trecho sem letra)"
                      onBlur={(e) => commitText(i, e.currentTarget.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                    />
                    <Button size="sm" variant="ghost" className="h-8 w-8 shrink-0 p-0 text-[var(--text-4)] hover:text-[var(--text-1)]" aria-label={`Inserir linha depois da ${i + 1}`} onClick={() => saveDoc(insertLineAfter(doc, i, durationSec))}>
                      <Plus className="size-3.5" />
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8 w-8 shrink-0 p-0 text-[var(--text-4)] hover:text-[var(--danger)]" aria-label={`Apagar linha ${i + 1}`} onClick={() => saveDoc(removeLine(doc, i))}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        </div>
      ) : (
        <ScrollArea className="h-44 rounded-md border border-[var(--line-strong)] bg-[var(--bg-deep)]">
          <div className="p-2 font-mono text-[11px] leading-relaxed">
            {lines.map((l, i) => (
              <p key={i} className="flex items-baseline gap-2 px-1.5 py-0.5">
                <span className={`w-12 shrink-0 ${l.t >= 0 ? 'text-[var(--accent)]' : 'text-[var(--text-5)]'}`}>{l.t >= 0 ? fmtTime(l.t + doc.offset) : '—'}</span>
                <span className="text-[var(--text-2)]">{l.text || <em className="text-[var(--text-5)]">(trecho sem letra)</em>}</span>
              </p>
            ))}
          </div>
        </ScrollArea>
      )}

      {alignOpen && (
        <div className="space-y-2 rounded-md border border-[var(--line-strong)] bg-[var(--bg-deep)] p-3">
          <p className="text-[12px] leading-snug text-[var(--text-4)]">
            Cole a letra certa, <strong className="text-[var(--text-2)]">um verso por linha</strong>. Ela entra sobre os
            tempos que já existem: mesmo número de versos, troca só o texto; número diferente, os tempos são
            interpolados — aproximação para conferir no player e ajustar em Editar letra.
          </p>
          <Textarea
            value={alignText}
            onChange={(e) => setAlignText(e.target.value)}
            placeholder={'Primeiro verso\nSegundo verso\nRefrão…'}
            className="min-h-32 border-[var(--line-accent)] bg-[var(--bg-deep)] font-mono text-[12px] text-[var(--text-2)] placeholder:text-[var(--text-6)]"
          />
          <div className="flex gap-2">
            <Button size="sm" className="h-8 bg-[var(--accent)] font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]" onClick={useAligned}>
              Alinhar aos tempos atuais
            </Button>
            <Button size="sm" variant="ghost" className="h-8 text-[12px] text-[var(--text-4)] hover:text-[var(--text-1)]" onClick={() => setAlignOpen(false)}>
              Cancelar
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          className="h-8 bg-[var(--accent)] font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          onClick={() => setEditing((v) => !v)}
        >
          {editing ? <Check className="size-3.5" /> : <Pencil className="size-3.5" />}
          {editing ? 'Pronto' : 'Editar letra'}
        </Button>
        <Button size="sm" variant="outline" className="h-8 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[12px] text-[var(--text-2)] hover:bg-[var(--bg-hover)]" onClick={() => setAlignOpen((v) => !v)}>
          <Type className="size-3.5" /> Colar letra própria
        </Button>
        <Button size="sm" className="h-8 bg-[var(--warn)] font-bold text-[var(--accent-fg)] hover:bg-[#fcd34d]" onClick={enterSync}>
          <Mic2 className="size-3.5" /> Sincronizar / Re-marcar tempos
        </Button>
        <Button size="sm" variant="outline" className="h-8 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[12px] text-[var(--text-2)] hover:bg-[var(--bg-hover)]" onClick={() => exportLyrics('lrc')}>
          <Download className="size-3.5" /> .lrc
        </Button>
        <Button size="sm" variant="outline" className="h-8 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[12px] text-[var(--text-2)] hover:bg-[var(--bg-hover)]" onClick={() => exportLyrics('srt')}>
          <Download className="size-3.5" /> .srt
        </Button>
        <Button size="sm" variant="outline" className="h-8 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[12px] text-[var(--text-2)] hover:bg-[var(--bg-hover)]" onClick={() => exportLyrics('txt')}>
          <Download className="size-3.5" /> .txt
        </Button>
        {!transcribing && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 border-[var(--warn)]/40 text-[12px] text-[var(--warn)] hover:bg-[var(--warn)]/10"
            onClick={() => {
              if (!confirmOverwriteEdited('Transcrever novamente')) return;
              void transcribeLyrics(fileId, { model: txModel, language: txLang || undefined });
            }}
          >
            <Sparkles className="size-3.5" /> Transcrever novamente
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto h-8 text-[12px] text-[var(--text-4)] hover:text-[var(--danger)]"
          onClick={() => {
            if (!confirmOverwriteEdited('Remover a letra')) return;
            setEditing(false);
            saveDoc(null);
          }}
        >
          <Trash2 className="size-3.5" /> Remover
        </Button>
      </div>

      {transcribing && transcribeBlock}
    </div>
  );
}
