'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStudio, APP_BUILD } from '@/lib/studio-store';
import type { FileItem, VariantKey, VoiceTake } from '@/lib/types';
import { VARIANT_COLORS, VARIANT_LABELS, fmtTime, fmtBytes } from '@/lib/types';
import { projectsUsage } from '@/lib/project-db';
import { dspKaraoke } from '@/lib/audio/dsp';
import { repairAvailable } from '@/lib/variants';
import { pitchShift, timeStretch, resampleSpeed } from '@/lib/audio/pitch';
import { saveBlob, sanitizeFileName } from '@/lib/save';
import { startExport, ExportCancelledError, type ExportStemInput } from '@/lib/export-client';
import { buildProject } from '@/lib/project';
import {
  PITCH_MAX,
  PITCH_MIN,
  TEMPO_MAX,
  TEMPO_MIN,
  TEMPO_PRESETS,
  adjustedDurationSec,
  clampPitchTempo,
  createPitchTempoNode,
  isPitchTempoBypass,
  pitchLabel,
  pitchTempoSuffix,
  renderPitchTempoOffline,
  tempoLabel,
  type PitchTempo,
  type PitchTempoNode,
} from '@/lib/audio/pitch-tempo';
import type { LyricDoc } from '@/lib/lyrics';
import { activeLineIndex, toLrc } from '@/lib/lyrics';
import { Waveform, usePeaks } from './waveform';
import { ONDA_AZUL } from '@/lib/landing-images';
import { Spectrogram } from './spectrogram';
import { LyricsPanel } from './lyrics-panel';
import { VoiceRecorder } from './voice-recorder';
import { clampVoiceMix, DEFAULT_VOICE_MIX, mixVoiceOverBase, renderVoiceOnly, type VoiceMixRange } from '@/lib/voice-recording';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Play, Pause, Square, Download, FileArchive, Volume1, Volume2, VolumeX, Minus, Plus, Headphones, FlipHorizontal2, Gauge, Save, Waves, Captions, ArrowLeftRight, FolderOutput, Database, Trash2, Sparkles, X, RotateCcw, Music2,
} from 'lucide-react';
import { Hint } from './hint';

// ------------------------------------------------------------------ utils

/** Nome base seguro p/ exportar: tira a extensão e sanitiza (fallback "audio"). */
function baseName(name: string): string {
  // Limita a base para sobrar espaço p/ sufixo do stem + extensão sem truncar.
  return sanitizeFileName(name.replace(/\.[^.]+$/, '')).slice(0, 100).replace(/[\s.-]+$/, '') || 'audio';
}

// ------------------------------------------------------------------ player

interface MixerState {
  gain: Record<string, number>;
  muted: Record<string, boolean>;
  solo: string | null;
}

export function PlayerPanel() {
  const file = useStudio((s) => s.files.find((f) => f.id === s.selectedFileId) ?? null);
  const settings = useStudio((s) => s.settings);
  const ensureVariant = useStudio((s) => s.ensureVariant);
  const setCustomVariant = useStudio((s) => s.setCustomVariant);
  const setPitchTempo = useStudio((s) => s.setPitchTempo);
  const setSettings = useStudio((s) => s.setSettings);
  const addLog = useStudio((s) => s.addLog);
  const addDemo = useStudio((s) => s.addDemo);
  const lyricsMap = useStudio((s) => s.lyrics);
  const lyricDoc: LyricDoc | undefined = file ? lyricsMap[file.id] : undefined;

  const [mode, setMode] = useState<VariantKey | 'mixer'>('original');
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [mixer, setMixer] = useState<MixerState>({ gain: {}, muted: {}, solo: null });
  const [specVariant, setSpecVariant] = useState<VariantKey>('original');
  const [pitch, setPitch] = useState(0);
  const [speed, setSpeed] = useState(100);
  const [speedPreserve, setSpeedPreserve] = useState(true);
  // Exportação em segundo plano (Web Worker): progresso real + cancelamento.
  const [exporting, setExporting] = useState<{ label: string; pct: number } | null>(null);
  const exportCancelRef = useRef<(() => void) | null>(null);
  const renderCancelRef = useRef(false);
  // Falha ao carregar o motor de tom/tempo (navegador sem AudioWorklet etc.):
  // o player continua tocando sem o efeito e o aviso fica visível nos controles.
  const [effectFailed, setEffectFailed] = useState<string | null>(null);

  // Comparação A/B real: um clique alterna entre a variante escolhida (A) e o
  // Original (B) no mesmo ponto da música — posição e estado de reprodução
  // preservados. Atalho: tecla B.
  const [abSide, setAbSide] = useState<'a' | 'b'>('a');
  const abPrevRef = useRef<VariantKey | 'mixer' | null>(null);

  const toggleAb = () => {
    if (!file || file.status !== 'concluido') return;
    if (abSide === 'a') {
      if (mode === 'original') return;
      abPrevRef.current = mode;
      setAbSide('b');
      setMode('original');
      if (playing) void startPlayback(currentPosition(), undefined, 'original');
    } else {
      const back = abPrevRef.current;
      abPrevRef.current = null;
      setAbSide('a');
      if (back && back !== 'original') {
        setMode(back);
        if (playing) void startPlayback(currentPosition(), undefined, back);
      }
    }
  };

  // Atalho de teclado: "B" alterna o A/B (ignora campos de texto)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'b' && e.key !== 'B') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      toggleAb();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const ctxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const bufCacheRef = useRef(new Map<string, AudioBuffer>());
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const rafRef = useRef(0);
  // Tom/tempo: UM node compartilhado por todos os stems (sincronia por
  // construção) e posição sempre em tempo MUSICAL (linha do tempo original):
  // pos = startPos + (ctx.currentTime - startCtx) * tempo da âncora.
  const effectRef = useRef<PitchTempoNode | null>(null);
  const startCtxRef = useRef(0);
  const startPosRef = useRef(0);
  const anchorTempoRef = useRef(1);
  const playbackTokenRef = useRef(0);
  const positionRef = useRef(0);
  positionRef.current = position;
  const playingRef = useRef(false);
  playingRef.current = playing;

  const fileId = file?.id ?? null;

  // dados da variante ativa (declarado cedo: `duration` é usado nos callbacks abaixo)
  const activeData = useMemo(() => {
    if (!file || mode === 'mixer') return null;
    if (mode === 'original') return file.original;
    // Karaokê é puro e determinístico: deriva SEM setState durante o render
    // (chamar ensureVariant aqui dispara warning do React).
    if (
      mode === 'karaoke' &&
      file.variants.vocals &&
      (!file.variants.karaoke || file.karaokeCachedAt !== settings.karaokeIntensity)
    ) {
      const n = file.variants.vocals.left.length;
      const orig =
        file.original.left.length === n
          ? file.original
          : {
              left: file.original.left.slice(0, n),
              right: file.original.right.slice(0, n),
              sampleRate: file.original.sampleRate,
            };
      return dspKaraoke(orig, file.variants.vocals, settings.karaokeIntensity);
    }
    return ensureVariant(file.id, mode, settings.karaokeIntensity) ?? file.variants[mode] ?? null;
  }, [file, mode, settings.karaokeIntensity, ensureVariant]);

  // duração da variante ativa (variantes com pitch/tempo têm duração própria)
  const duration = mode !== 'mixer' && activeData ? activeData.left.length / activeData.sampleRate : (file?.durationSec ?? 0);

  // Tom/tempo atuais do arquivo (persistidos no projeto; 0/1,00x = bypass)
  const pitchTempo: PitchTempo = clampPitchTempo(file?.pitchSemitones ?? 0, file?.tempoRate ?? 1);
  const pitchTempoBypass = isPitchTempoBypass(pitchTempo);

  // trocou de arquivo → para tudo e volta ao original
  useEffect(() => {
    stopSources();
    setPlaying(false);
    setPosition(0);
    setMode('original');
    setSpecVariant('original');
    setEffectFailed(null);
    bufCacheRef.current.clear();
     
  }, [fileId]);

  const stopSources = () => {
    for (const s of sourcesRef.current) {
      try { s.onended = null; s.stop(); } catch { /* já parado */ }
    }
    sourcesRef.current = [];
  };

  const getAudioBuffer = useCallback(
    (f: FileItem, v: VariantKey): AudioBuffer | null => {
      const key = `${f.id}:${v}:v${f.processedVersion ?? 0}:${v === 'karaoke' ? settings.karaokeIntensity : (f.karaokeCachedAt ?? '')}`;
      const cached = bufCacheRef.current.get(key);
      if (cached) return cached;
      const data =
        v === 'original' ? f.original : ensureVariant(f.id, v, settings.karaokeIntensity) ?? f.variants[v] ?? null;
      if (!data || data.left.length === 0) return null;
      const ctx = ctxRef.current;
      if (!ctx) return null;
      const buf = ctx.createBuffer(2, data.left.length, data.sampleRate);
      buf.copyToChannel(Float32Array.from(data.left), 0);
      buf.copyToChannel(Float32Array.from(data.right), 1);
      if (bufCacheRef.current.size > 5) bufCacheRef.current.clear();
      bufCacheRef.current.set(key, buf);
      return buf;
    },
    [ensureVariant, settings.karaokeIntensity]
  );

  const stemsForMode = useCallback(
    (f: FileItem, modeOverride?: VariantKey | 'mixer'): VariantKey[] => {
      const mode = modeOverride ?? modeRef.current;
      if (mode === 'mixer') {
        const stems: VariantKey[] = [];
        if (f.variants.vocals || (f.engineUsed === 'ia' && f.variants.drums && f.variants.bass && f.variants.other)) stems.push('vocals');
        // A partição Vozes/Bateria/Baixo/Outros só é real no motor IA (Demucs);
        // no DSP os stems extras se sobrepõem — mixer fica com Vozes ⇄ Instrumental.
        if (f.variants.drums && f.engineUsed === 'ia') stems.push('drums');
        if (f.variants.bass && f.engineUsed === 'ia') stems.push('bass');
        if (f.variants.other && f.engineUsed === 'ia') stems.push('other');
        // Sem a partição real (motor DSP, ou IA sem "4 Stems"), o instrumental entra
        // no mixer para permitir mudo/solo real entre Vozes ⇄ Instrumental.
        if (f.variants.instrumental && !(f.variants.drums && f.engineUsed === 'ia')) stems.push('instrumental');
        return stems;
      }
      return [mode];
    },
    []
  );

  /** Posição musical atual (segundos da linha do tempo original). */
  const currentPosition = useCallback((): number => {
    if (playingRef.current && ctxRef.current) {
      const pos =
        startPosRef.current + (ctxRef.current.currentTime - startCtxRef.current) * anchorTempoRef.current;
      return Math.max(0, pos);
    }
    return positionRef.current;
  }, []);

  const startPlayback = useCallback(
    async (
      offset: number,
      mixerOverride?: MixerState,
      modeOverride?: VariantKey | 'mixer',
      pitchTempoOverride?: PitchTempo
    ) => {
      const mode = modeOverride ?? modeRef.current;
      if (!file) return;
      const token = ++playbackTokenRef.current;
      if (!ctxRef.current) {
        ctxRef.current = new AudioContext();
        // Ganho mestre (volume geral) entre os stems e a saída
        const st = useStudio.getState().settings;
        masterGainRef.current = ctxRef.current.createGain();
        masterGainRef.current.gain.value = st.volumeMuted ? 0 : st.volume;
        masterGainRef.current.connect(ctxRef.current.destination);
      }
      const ctx = ctxRef.current;
      const pt = clampPitchTempo(
        pitchTempoOverride?.pitchSemitones ?? file.pitchSemitones ?? 0,
        pitchTempoOverride?.tempoRate ?? file.tempoRate ?? 1
      );

      // Bypass total em 0 semitom + 1,00x: nem instancia o worklet.
      // Fora do bypass, um único node compartilhado processa todos os stems.
      let effect: PitchTempoNode | null = null;
      let effectiveTempo = pt.tempoRate;
      if (!isPitchTempoBypass(pt)) {
        setPlaying(true); // feedback imediato enquanto o motor carrega
        try {
          if (!effectRef.current) {
            effectRef.current = await createPitchTempoNode(ctx, pt);
          } else {
            effectRef.current.setParams(pt);
          }
          if (token !== playbackTokenRef.current) return; // pausou/trocou no meio
          effect = effectRef.current;
          setEffectFailed(null);
        } catch (err) {
          if (token !== playbackTokenRef.current) return;
          const msg = err instanceof Error ? err.message : 'Motor de tom/tempo indisponível.';
          effect = null;
          effectiveTempo = 1; // sem o efeito, tempo via playbackRate mudaria o tom
          setEffectFailed(msg);
          addLog(`${msg} Tocando sem o efeito de tom/tempo.`, 'warn');
        }
      }

      void ctx.resume();
      stopSources();

      const mx = mixerOverride ?? mixer;
      const variants = stemsForMode(file, mode);
      const nodes: AudioBufferSourceNode[] = [];
      for (const v of variants) {
        const buf = getAudioBuffer(file, v);
        if (!buf) continue;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        // Tempo dirigido pela fonte; o node espelha e compensa o tom.
        src.playbackRate.value = effectiveTempo;
        const g = ctx.createGain();
        let gainVal = 1;
        if (mode === 'mixer') {
          const m = mx.muted[v];
          const solo = mx.solo;
          gainVal = m || (solo && solo !== v) ? 0 : (mx.gain[v] ?? 1);
        }
        g.gain.value = gainVal;
        if (effect) {
          src.connect(g).connect(effect.node);
        } else {
          src.connect(g).connect(masterGainRef.current ?? ctx.destination);
        }
        src.start(0, Math.min(offset, Math.max(0, buf.duration - 0.01)));
        nodes.push(src);
      }
      if (!nodes.length) {
        setPlaying(false);
        return;
      }
      if (effect) effect.node.connect(masterGainRef.current ?? ctx.destination);
      sourcesRef.current = nodes;
      startPosRef.current = offset;
      startCtxRef.current = ctx.currentTime;
      anchorTempoRef.current = effectiveTempo;
      setPlaying(true);

      const bufDuration = Math.max(...nodes.map((n) => n.buffer?.duration ?? 0));
      const primary = nodes[0];
      primary.onended = () => {
        const pos =
          startPosRef.current + (ctx.currentTime - startCtxRef.current) * anchorTempoRef.current;
        if (pos >= bufDuration - 0.05) {
          setPlaying(false);
          setPosition(0);
        }
      };

      const tick = () => {
        if (!ctxRef.current) return;
        const pos =
          startPosRef.current +
          (ctxRef.current.currentTime - startCtxRef.current) * anchorTempoRef.current;
        if (pos <= bufDuration) setPosition(Math.max(0, pos));
        rafRef.current = requestAnimationFrame(tick);
      };
      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(tick);
    },
    [file, getAudioBuffer, stemsForMode, mixer, addLog]
  );

  const togglePlay = () => {
    if (!file || file.status !== 'concluido') return;
    if (playing) {
      playbackTokenRef.current++; // cancela um start ainda carregando o efeito
      // Congela a posição musical exata do pause (o raf pode estar 1 frame atrás)
      setPosition(Math.min(currentPosition(), duration));
      stopSources();
      setPlaying(false);
      cancelAnimationFrame(rafRef.current);
    } else {
      void startPlayback(position);
    }
  };

  /** Pausa mantendo a posição (a gravação da Fase 3 começa daqui). */
  const pausePreserving = () => {
    if (!playing) return;
    playbackTokenRef.current++;
    setPosition(Math.min(currentPosition(), duration));
    stopSources();
    setPlaying(false);
    cancelAnimationFrame(rafRef.current);
  };

  const stopAll = () => {
    playbackTokenRef.current++;
    stopSources();
    setPlaying(false);
    setPosition(0);
    cancelAnimationFrame(rafRef.current);
  };

  const seek = (sec: number) => {
    setPosition(sec);
    if (playing) void startPlayback(sec);
  };

  const switchMode = (v: VariantKey | 'mixer') => {
    setMode(v);
    abPrevRef.current = null;
    setAbSide('a');
    // modeOverride: sem ele, o startPlayback lia o `mode` antigo do closure
    // e reiniciava a variante anterior. Posição musical preservada.
    if (playing) void startPlayback(currentPosition(), undefined, v);
  };

  /**
   * Aplica tom/tempo (controles do player): persiste no projeto e, se estiver
   * tocando, atualiza ao vivo sem reiniciar — exceto ao entrar/sair do bypass,
   * quando o grafo muda e a reprodução recomeça no mesmo ponto musical.
   */
  const applyPitchTempo = (nextPitch: number, nextTempo: number) => {
    if (!file) return;
    const next = clampPitchTempo(nextPitch, nextTempo);
    const prev = clampPitchTempo(file.pitchSemitones ?? 0, file.tempoRate ?? 1);
    setPitchTempo(file.id, next.pitchSemitones, next.tempoRate);
    if (!playing) return;
    const pos = Math.min(currentPosition(), duration);
    const wasBypass = isPitchTempoBypass(prev);
    const nowBypass = isPitchTempoBypass(next);
    if (!wasBypass && !nowBypass && effectRef.current && sourcesRef.current.length && ctxRef.current) {
      startPosRef.current = pos;
      startCtxRef.current = ctxRef.current.currentTime;
      anchorTempoRef.current = next.tempoRate;
      for (const s of sourcesRef.current) s.playbackRate.value = next.tempoRate;
      effectRef.current.setParams(next);
      setPosition(pos);
    } else {
      void startPlayback(pos, undefined, undefined, next);
    }
  };

  // Volume mestre ao vivo — aplica no GainNode sem recriar as fontes
  useEffect(() => {
    const g = masterGainRef.current;
    const ctx = ctxRef.current;
    if (!g || !ctx) return;
    g.gain.setTargetAtTime(settings.volumeMuted ? 0 : settings.volume, ctx.currentTime, 0.02);
  }, [settings.volume, settings.volumeMuted]);

  // ---------------------------------------------------------------- download

  const getVariantData = (f: FileItem, v: VariantKey) => {
    if (v === 'original') return f.original;
    return ensureVariant(f.id, v, settings.karaokeIntensity) ?? f.variants[v] ?? null;
  };

  /**
   * Roda uma exportação no Web Worker (MP3/WAV/ZIP sem congelar a UI), salva o
   * resultado e loga o nome final. Erros e cancelamento viram log em português.
   */
  const runExport = async (
    kind: 'single' | 'zip',
    stems: ExportStemInput[],
    extraFiles: Array<{ entryName: string; text: string }>,
    saveName: string
  ) => {
    if (exporting) return; // já exportando — botões também ficam desabilitados
    const job = startExport({
      kind,
      format: settings.format,
      mp3Kbps: settings.mp3Kbps,
      stems,
      extraFiles,
      onProgress: (pct, label) => setExporting({ pct, label }),
    });
    exportCancelRef.current = job.cancel;
    setExporting({ pct: 0, label: 'Preparando a exportação…' });
    try {
      const blob = await job.promise;
      const savedName = await saveBlob(blob, saveName);
      addLog(`"${savedName}" salvo.`, 'ok');
    } catch (err) {
      if (err instanceof ExportCancelledError) {
        addLog('Exportação cancelada — nenhum arquivo foi salvo.', 'warn');
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        addLog(`Falha ao exportar "${saveName}": ${msg}`, 'error');
      }
    } finally {
      exportCancelRef.current = null;
      setExporting(null);
    }
  };

  /**
   * Aplica tom/tempo aos stems que vão para a exportação (renderização
   * offline com os mesmos parâmetros do preview). Bypass devolve os stems
   * intactos. Retorna null se cancelado/falhou — nada é salvo nesse caso.
   * O cancelamento é checado entre stems (um stem só não interrompe no meio).
   */
  const prepareExportStems = async (
    f: FileItem,
    stems: ExportStemInput[]
  ): Promise<ExportStemInput[] | null> => {
    const pt = clampPitchTempo(f.pitchSemitones ?? 0, f.tempoRate ?? 1);
    if (isPitchTempoBypass(pt)) return stems;
    renderCancelRef.current = false;
    exportCancelRef.current = () => {
      renderCancelRef.current = true;
    };
    setExporting({ pct: 0, label: 'Aplicando tom/tempo…' });
    try {
      const out: ExportStemInput[] = [];
      for (let i = 0; i < stems.length; i++) {
        if (renderCancelRef.current) {
          addLog('Exportação cancelada — nenhum arquivo foi salvo.', 'warn');
          return null;
        }
        setExporting({
          pct: Math.round((i / stems.length) * 50),
          label: `Aplicando tom/tempo (${pitchLabel(pt.pitchSemitones)}, ${tempoLabel(pt.tempoRate)}) ${i + 1}/${stems.length}…`,
        });
        const rendered = await renderPitchTempoOffline(
          { left: stems[i].left, right: stems[i].right, sampleRate: stems[i].sampleRate },
          pt
        );
        out.push({ ...stems[i], left: rendered.left, right: rendered.right });
      }
      return out;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addLog(`Falha ao aplicar tom/tempo na exportação: ${msg}`, 'error');
      return null;
    }
  };

  const downloadVariant = async (f: FileItem, v: VariantKey) => {
    const data = getVariantData(f, v);
    if (!data) {
      addLog(`A variante "${VARIANT_LABELS[v]}" ainda não está disponível para baixar.`, 'warn');
      return;
    }
    const suffix = v === 'original' ? '' : `(${VARIANT_LABELS[v].toLowerCase()})`;
    const ptSuffix = pitchTempoSuffix(clampPitchTempo(f.pitchSemitones ?? 0, f.tempoRate ?? 1));
    const name = `${baseName(f.name)}${suffix ? `_${suffix}` : ''}${ptSuffix}.${settings.format}`;
    addLog(`Exportando "${name}" em segundo plano…`);
    const prepared = await prepareExportStems(f, [
      { entryName: name, left: data.left, right: data.right, sampleRate: data.sampleRate },
    ]);
    if (!prepared) {
      setExporting(null);
      exportCancelRef.current = null;
      return;
    }
    await runExport('single', prepared, [], name);
  };

  const downloadZip = async (f: FileItem) => {
    const pt = clampPitchTempo(f.pitchSemitones ?? 0, f.tempoRate ?? 1);
    const ptSuffix = pitchTempoSuffix(pt);
    const stems: ExportStemInput[] = [];
    for (const v of repairAvailable(f.available, f.variants, f.engineUsed)) {
      const data = getVariantData(f, v);
      if (!data) continue;
      const suffix = v === 'original' ? 'original' : VARIANT_LABELS[v].toLowerCase();
      stems.push({
        entryName: `${baseName(f.name)}_${suffix}${ptSuffix}.${settings.format}`,
        left: data.left,
        right: data.right,
        sampleRate: data.sampleRate,
      });
    }
    if (!stems.length) {
      addLog('Nenhum stem disponível para montar o ZIP.', 'warn');
      return;
    }
    // Legenda sincronizada acompanha o pacote, se existir. Com o andamento
    // alterado, os tempos da letra são reescalados para continuar sincronizados
    // com o audio exportado.
    const doc = lyricsMap[f.id];
    const scaledDoc =
      doc && pt.tempoRate !== 1
        ? {
            ...doc,
            offset: doc.offset / pt.tempoRate,
            lines: doc.lines.map((l) => ({
              ...l,
              t: l.t >= 0 ? l.t / pt.tempoRate : l.t,
              words: l.words?.map((w) => ({ ...w, t: w.t / pt.tempoRate })),
            })),
          }
        : doc;
    const extraFiles =
      scaledDoc && scaledDoc.lines.length
        ? [{ entryName: `${baseName(f.name)}${ptSuffix}.lrc`, text: toLrc(scaledDoc) }]
        : [];
    addLog(`Gerando ZIP com ${stems.length} stem(s) em segundo plano…`);
    const prepared = await prepareExportStems(f, stems);
    if (!prepared) {
      setExporting(null);
      exportCancelRef.current = null;
      return;
    }
    await runExport('zip', prepared, extraFiles, `${baseName(f.name)}_stems${ptSuffix}.zip`);
  };

  /** Exporta o "projeto" (.json): ajustes + letra sincronizada + metadados. */
  const downloadProject = async (f: FileItem) => {
    try {
      const proj = buildProject({ version: APP_BUILD, file: f, settings, lyrics: lyricsMap[f.id] });
      const blob = new Blob([JSON.stringify(proj, null, 2)], { type: 'application/json' });
      const savedName = await saveBlob(blob, `${baseName(f.name)}.vrwproj.json`);
      addLog(`Projeto exportado: "${savedName}" (ajustes${proj.lyrics ? ' + letra' : ''}). Reimporte na fila para reaplicar.`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addLog(`Falha ao exportar o projeto: ${msg}`, 'error');
    }
  };

  /**
   * Fase 3 — baixa a mixagem (instrumental no tom/tempo atuais + voz do take
   * processada) pelo mesmo caminho de exportação em segundo plano. A voz NÃO
   * passa pelo pitch/tempo: ela foi cantada ouvindo a base já ajustada.
   * range 'excerpt' (padrão da UI) recorta só o trecho gravado; 'full' é a
   * música completa com a voz no trecho cantado.
   */
  const downloadVoiceMix = async (f: FileItem, take: VoiceTake, range: VoiceMixRange) => {
    const base = getVariantData(f, 'instrumental');
    if (!base) {
      addLog('Instrumental indisponível para montar a mixagem — processe a música primeiro.', 'warn');
      return;
    }
    const ptSuffix = pitchTempoSuffix(clampPitchTempo(f.pitchSemitones ?? 0, f.tempoRate ?? 1));
    const name =
      range === 'excerpt'
        ? `${baseName(f.name)}_trecho-minha-voz${ptSuffix}.${settings.format}`
        : `${baseName(f.name)}_mixagem-minha-voz${ptSuffix}.${settings.format}`;
    addLog(
      range === 'excerpt'
        ? 'Exportando só o trecho gravado com sua voz em segundo plano…'
        : 'Exportando a música completa com sua voz em segundo plano…'
    );
    const prepared = await prepareExportStems(f, [
      { entryName: name, left: base.left, right: base.right, sampleRate: base.sampleRate },
    ]);
    if (!prepared) {
      setExporting(null);
      exportCancelRef.current = null;
      return;
    }
    const adjustedBase = prepared[0];
    const mixed = mixVoiceOverBase(
      { left: adjustedBase.left, right: adjustedBase.right, sampleRate: adjustedBase.sampleRate },
      take,
      clampVoiceMix(f.voiceMix ?? DEFAULT_VOICE_MIX),
      range
    );
    await runExport(
      'single',
      [{ entryName: name, left: mixed.left, right: mixed.right, sampleRate: mixed.sampleRate }],
      [],
      name
    );
  };

  /** Fase 3 — baixa só a voz gravada, com o preset/volume escolhidos. */
  const downloadVoiceOnly = async (f: FileItem, take: VoiceTake) => {
    const name = `${baseName(f.name)}_minha-voz.${settings.format}`;
    const voice = renderVoiceOnly(take, clampVoiceMix(f.voiceMix ?? DEFAULT_VOICE_MIX));
    addLog(`Exportando só sua voz em segundo plano…`);
    await runExport(
      'single',
      [{ entryName: name, left: voice.left, right: voice.right, sampleRate: voice.sampleRate }],
      [],
      name
    );
  };

  // ---------------------------------------------------------------- render helpers

  const peaks = usePeaks(activeData, `${fileId}:${mode}:${file?.karaokeCachedAt ?? ''}`);
  const originalPeaks = usePeaks(file?.original ?? null, `${fileId}:original`);

  // Lista reparada: arquivo processado/salvo no estado quebrado (sem voz nem
  // instrumental, só a partição do IA) volta a oferecer as variantes
  // principais, derivadas sob demanda — sem reprocessar.
  const availableVariants = useMemo(
    () => (file ? repairAvailable(file.available, file.variants, file.engineUsed) : ['original' as VariantKey]),
    [file]
  );

  const abButtons: Array<VariantKey | 'mixer'> = useMemo(() => {
    const list: Array<VariantKey | 'mixer'> = [...availableVariants];
    if (availableVariants.filter((v) => v !== 'original' && v !== 'custom').length > 1) list.push('mixer');
    return list;
  }, [availableVariants]);

  const mixerStems = useMemo(() => {
    if (!file) return [];
    const stems: VariantKey[] = [];
    if (file.variants.vocals || (file.engineUsed === 'ia' && file.variants.drums && file.variants.bass && file.variants.other)) stems.push('vocals');
    // Partição real só no motor IA (ver comentário em stemsForMode).
    if (file.variants.drums && file.engineUsed === 'ia') stems.push('drums');
    if (file.variants.bass && file.engineUsed === 'ia') stems.push('bass');
    if (file.variants.other && file.engineUsed === 'ia') stems.push('other');
    // Sem a partição real (motor DSP, ou IA sem "4 Stems"), o instrumental entra
    // no mixer para permitir mudo/solo real entre Vozes ⇄ Instrumental.
    if (file.variants.instrumental && !(file.variants.drums && file.engineUsed === 'ia')) stems.push('instrumental');
    return stems;
  }, [file]);

  const applyTools = () => {
    if (!file) return;
    const src = getVariantData(file, mode === 'mixer' ? 'original' : mode);
    if (!src) return;
    let out = src;
    const parts: string[] = [];
    if (pitch !== 0) {
      out = pitchShift(out, pitch);
      parts.push(`tom ${pitch > 0 ? '+' : ''}${pitch} st`);
    }
    if (speed !== 100) {
      const f = speed / 100;
      out = speedPreserve ? timeStretch(out, f) : resampleSpeed(out, f);
      parts.push(`velocidade ${speed}%${speedPreserve ? ' (tom preservado)' : ''}`);
    }
    if (!parts.length) return;
    // normaliza pico (o ganho fixo do pitch granular pode saturar quando aplicado em cadeia)
    let peak = 0;
    for (let i = 0; i < out.left.length; i++) {
      const a = Math.abs(out.left[i]);
      const b = Math.abs(out.right[i]);
      if (a > peak) peak = a;
      if (b > peak) peak = b;
    }
    if (peak > 0.98) {
      const g = 0.98 / peak;
      out = {
        left: out.left.map((v) => v * g),
        right: out.right.map((v) => v * g),
        sampleRate: out.sampleRate,
      };
    }
    setCustomVariant(file.id, out, `${VARIANT_LABELS[mode === 'mixer' ? 'original' : mode]} · ${parts.join(', ')}`);
  };

  if (!file) {
    // Estado vazio útil: guia de 3 passos + atalho para o tom demo.
    // (sem h-full — não estica para igualar a coluna de controles)
    const emptySteps = [
      { n: '1', text: 'Arraste uma música para a janela ou selecione a entrada.' },
      { n: '2', text: 'A separação roda no seu dispositivo — DSP instantâneo ou IA.' },
      { n: '3', text: 'Ouça os stems, mixe e baixe em WAV ou MP3.' },
    ];
    return (
      <div
        className="relative overflow-hidden rounded-lg border border-[var(--line-strong)] bg-cover bg-center p-6"
        style={{
          // Acento ONDA_AZUL integrado ao card, com véu do tema por cima
          // para o texto continuar legível nos temas claro e escuro.
          backgroundImage: `var(--studio-veil), url(${ONDA_AZUL})`,
        }}
      >
        <div className="relative flex flex-col items-center text-center">
          <Waves className="mb-2 size-9 text-[var(--line-accent)]" />
          <p className="text-[14px] font-semibold text-[var(--text-2)]">Player vazio — selecione um arquivo na fila</p>
          <p className="mt-0.5 text-[12px] text-[var(--text-5)]">Depois de processar, troque entre Original / Vozes / Instrumental ao vivo.</p>
          <Button
            size="sm"
            className="mt-3 h-8 bg-[var(--accent)] px-3 text-[12px] font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
            onClick={() => void addDemo()}
          >
            <Sparkles className="size-3.5" /> Gerar tom de demonstração
          </Button>
        </div>
        <div className="relative mt-4 grid gap-2 border-t border-[var(--line)] pt-3 sm:grid-cols-3">
          {emptySteps.map((s) => (
            <div key={s.n} className="flex items-start gap-2">
              <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[var(--accent)]/15 text-[10px] font-black text-[var(--accent)]">
                {s.n}
              </span>
              <span className="text-[11.5px] leading-snug text-[var(--text-4)]">{s.text}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const done = file.status === 'concluido';

  return (
    <div className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-surface)]">
      <Tabs defaultValue="player" className="gap-0">
        <div className="flex items-center justify-between border-b border-[var(--line-strong)] px-3 pt-2">
          <TabsList className="h-8 bg-transparent p-0">
            <TabsTrigger value="player" className="h-8 data-[state=active]:bg-[var(--bg-active)] data-[state=active]:text-[var(--text-1)] text-[var(--text-4)] text-[12px]">Player</TabsTrigger>
            <TabsTrigger value="lyrics" className="h-8 data-[state=active]:bg-[var(--bg-active)] data-[state=active]:text-[var(--text-1)] text-[var(--text-4)] text-[12px]">
              <Captions className="mr-1 inline size-3.5" /> Legendas{lyricDoc ? ' ●' : ''}
            </TabsTrigger>
            <TabsTrigger value="spec" className="h-8 data-[state=active]:bg-[var(--bg-active)] data-[state=active]:text-[var(--text-1)] text-[var(--text-4)] text-[12px]">Espectrograma</TabsTrigger>
            <TabsTrigger value="tools" className="h-8 data-[state=active]:bg-[var(--bg-active)] data-[state=active]:text-[var(--text-1)] text-[var(--text-4)] text-[12px]">Ferramentas</TabsTrigger>
            <TabsTrigger value="log" className="h-8 data-[state=active]:bg-[var(--bg-active)] data-[state=active]:text-[var(--text-1)] text-[var(--text-4)] text-[12px]">Log</TabsTrigger>
          </TabsList>
          <span className="hidden truncate pb-2 text-[12px] text-[var(--text-5)] sm:block" title={file.name}>{file.name}</span>
        </div>

        {/* ------------------------------------------------ PLAYER */}
        <TabsContent value="player" className="mt-0 space-y-3 p-3">
          {/* A/B */}
          <div className="flex flex-wrap gap-1.5">
            {abButtons.map((v) => {
              const active = mode === v;
              const color = v === 'mixer' ? 'var(--accent)' : VARIANT_COLORS[v as VariantKey];
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => switchMode(v)}
                  disabled={!done && v !== 'original'}
                  className={`rounded-md border px-2.5 py-1 text-[12px] font-medium transition disabled:opacity-40 ${active ? 'border-transparent text-[var(--accent-fg)]' : 'border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[var(--text-2)] hover:bg-[var(--bg-hover)]'}`}
                  style={active ? { backgroundColor: color } : undefined}
                >
                  {v === 'mixer' ? 'Mixer' : VARIANT_LABELS[v as VariantKey]}
                </button>
              );
            })}
          </div>

          {/* legenda karaokê ao vivo (só quando existe letra carregada) */}
          {lyricDoc && lyricDoc.lines.length > 0 && (
            <KaraokeOverlay doc={lyricDoc} position={position} />
          )}

          <Waveform
            peaks={peaks}
            originalPeaks={originalPeaks}
            variant={mode === 'mixer' ? 'vocals' : (mode as VariantKey)}
            duration={duration}
            position={position}
            onSeek={seek}
          />

          {/* transporte */}
          <div className="flex flex-wrap items-center gap-2">
            <Hint label={playing ? 'Pausar — mantém a posição atual' : 'Tocar a variante selecionada'}>
              <Button size="icon" className="size-10 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]" onClick={togglePlay} disabled={!done} aria-label={playing ? 'Pausar' : 'Tocar'}>
                {playing ? <Pause className="size-4 fill-current" /> : <Play className="size-4 fill-current" />}
              </Button>
            </Hint>
            <Hint label="Parar e voltar ao início">
              <Button size="icon" variant="outline" className="size-9 rounded-full border-[var(--line-accent)] text-[var(--text-2)] hover:bg-[var(--bg-hover)]" onClick={stopAll} disabled={!done} aria-label="Parar">
                <Square className="size-3.5 fill-current" />
              </Button>
            </Hint>
            {/* A/B real: clique alterna entre a variante e o Original no mesmo ponto */}
            {done && (
              <Hint label="A/B real: clique para alternar entre a faixa selecionada (A) e o Original (B) no mesmo ponto da música — posição e reprodução preservados. Atalho: tecla B">
                <Button
                  size="sm"
                  variant="outline"
                  className={`h-9 select-none border px-3 text-[12px] font-bold ${abSide === 'b' ? 'border-[var(--warn)] bg-[var(--warn)]/15 text-[var(--warn)]' : 'border-[var(--line-accent)] bg-transparent text-[var(--text-3)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]'} ${mode === 'original' && abSide === 'a' ? 'opacity-40' : ''}`}
                  onClick={toggleAb}
                  disabled={mode === 'original' && abSide === 'a'}
                  aria-label="Comparação A/B: alterna entre a variante selecionada e o Original mantendo a posição"
                >
                  <ArrowLeftRight className={`size-3.5 ${abSide === 'b' ? 'animate-pulse' : ''}`} /> A/B
                  {abSide === 'b' && <span className="ml-1 hidden sm:inline">· Original</span>}
                </Button>
              </Hint>
            )}
            <span className="ml-1 hidden min-[440px]:inline font-mono text-[13px] text-[var(--text-2)]">{fmtTime(position)} <span className="text-[var(--text-5)]">/ {fmtTime(duration)}</span></span>
            <div className="min-w-2 flex-1" />
            {/* volume mestre */}
            <Hint label={settings.volumeMuted ? 'Som silenciado — clique para voltar' : 'Silenciar'}>
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0 text-[var(--text-4)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]"
                onClick={() => setSettings({ volumeMuted: !settings.volumeMuted })}
                aria-label={settings.volumeMuted ? 'Ativar som' : 'Silenciar'}
              >
                {settings.volumeMuted || settings.volume === 0 ? (
                  <VolumeX className="size-4" />
                ) : settings.volume < 0.5 ? (
                  <Volume1 className="size-4" />
                ) : (
                  <Volume2 className="size-4" />
                )}
              </Button>
            </Hint>
            {/* −/+ em degraus de 5% — funciona também no mobile (o slider só aparece em sm+) */}
            <Hint label="Diminuir volume (−5%)">
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0 text-[var(--text-4)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]"
                onClick={() => {
                  const next = Math.max(0, Number((settings.volume - 0.05).toFixed(2)));
                  setSettings({ volume: next, volumeMuted: false });
                }}
                disabled={settings.volume <= 0}
                aria-label="Diminuir volume"
              >
                <Minus className="size-4" />
              </Button>
            </Hint>
            <Slider
              value={[settings.volumeMuted ? 0 : settings.volume]}
              min={0}
              max={1.5}
              step={0.05}
              onValueChange={([v]) => setSettings({ volume: v, volumeMuted: v === 0 })}
              aria-label="Volume geral"
              className="hidden w-24 shrink-0 py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)] sm:block"
            />
            <Hint label="Aumentar volume (+5%) — vai até 150% para realçar detalhes">
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0 text-[var(--text-4)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]"
                onClick={() => {
                  const next = Math.min(1.5, Number((settings.volume + 0.05).toFixed(2)));
                  setSettings({ volume: next, volumeMuted: false });
                }}
                disabled={settings.volume >= 1.5}
                aria-label="Aumentar volume"
              >
                <Plus className="size-4" />
              </Button>
            </Hint>
            <span className="hidden w-10 shrink-0 text-right font-mono text-[10.5px] tabular-nums text-[var(--text-5)] sm:inline">
              {Math.round((settings.volumeMuted ? 0 : settings.volume) * 100)}%
            </span>
            {mode === 'mixer' && (
              <span className="flex items-center gap-1 text-[11px] text-[var(--text-4)]"><Headphones className="size-3.5" /> mixer ao vivo</span>
            )}
          </div>

          {/* tom e tempo (Fase 1) — vale para tocar e para baixar */}
          <div className="space-y-3 rounded-md border border-[var(--line-strong)] bg-[var(--bg-elev2)] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-4)]">
                <Music2 className="size-3.5" /> Tom e tempo
              </span>
              {!pitchTempoBypass && (
                <span className="text-[11px] text-[var(--text-5)]">
                  duração no andamento: {fmtTime(adjustedDurationSec(duration, pitchTempo.tempoRate))}
                </span>
              )}
              <div className="min-w-2 flex-1" />
              <Hint label="Voltar ao tom e ao andamento originais">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 border-[var(--line-accent)] px-2.5 text-[11px] text-[var(--text-3)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]"
                  onClick={() => applyPitchTempo(0, 1)}
                  disabled={pitchTempoBypass}
                  aria-label="Restaurar tom e tempo originais"
                >
                  <RotateCcw className="size-3" /> Original
                </Button>
              </Hint>
            </div>

            <div className="flex items-center gap-2">
              <span className="w-14 shrink-0 text-[12px] text-[var(--text-4)]" id="pitch-label">Tom</span>
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0 text-[var(--text-4)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]"
                onClick={() => applyPitchTempo(pitchTempo.pitchSemitones - 1, pitchTempo.tempoRate)}
                disabled={pitchTempo.pitchSemitones <= PITCH_MIN}
                aria-label="Baixar o tom em um semitom"
              >
                <Minus className="size-4" />
              </Button>
              <Slider
                value={[pitchTempo.pitchSemitones]}
                min={PITCH_MIN}
                max={PITCH_MAX}
                step={1}
                onValueChange={([v]) => applyPitchTempo(v, pitchTempo.tempoRate)}
                aria-label="Tom em semitons"
                aria-labelledby="pitch-label"
                className="min-w-0 flex-1 py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]"
              />
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0 text-[var(--text-4)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]"
                onClick={() => applyPitchTempo(pitchTempo.pitchSemitones + 1, pitchTempo.tempoRate)}
                disabled={pitchTempo.pitchSemitones >= PITCH_MAX}
                aria-label="Subir o tom em um semitom"
              >
                <Plus className="size-4" />
              </Button>
              <span className="w-24 shrink-0 text-right font-mono text-[12px] tabular-nums text-[var(--text-2)]" aria-live="polite">
                {pitchLabel(pitchTempo.pitchSemitones)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="w-14 shrink-0 text-[12px] text-[var(--text-4)]" id="tempo-label">Tempo</span>
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0 text-[var(--text-4)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]"
                onClick={() => applyPitchTempo(pitchTempo.pitchSemitones, pitchTempo.tempoRate - 0.01)}
                disabled={pitchTempo.tempoRate <= TEMPO_MIN}
                aria-label="Diminuir o andamento"
              >
                <Minus className="size-4" />
              </Button>
              <Slider
                value={[pitchTempo.tempoRate]}
                min={TEMPO_MIN}
                max={TEMPO_MAX}
                step={0.01}
                onValueChange={([v]) => applyPitchTempo(pitchTempo.pitchSemitones, v)}
                aria-label="Andamento (tempo) sem mudar o tom"
                aria-labelledby="tempo-label"
                className="min-w-0 flex-1 py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]"
              />
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0 text-[var(--text-4)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]"
                onClick={() => applyPitchTempo(pitchTempo.pitchSemitones, pitchTempo.tempoRate + 0.01)}
                disabled={pitchTempo.tempoRate >= TEMPO_MAX}
                aria-label="Aumentar o andamento"
              >
                <Plus className="size-4" />
              </Button>
              <span className="w-24 shrink-0 text-right font-mono text-[12px] tabular-nums text-[var(--text-2)]" aria-live="polite">
                {tempoLabel(pitchTempo.tempoRate)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {TEMPO_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyPitchTempo(pitchTempo.pitchSemitones, preset)}
                  aria-pressed={pitchTempo.tempoRate === preset}
                  className={`rounded-md border px-2 py-0.5 font-mono text-[11px] transition ${pitchTempo.tempoRate === preset ? 'border-transparent bg-[var(--accent)] font-bold text-[var(--accent-fg)]' : 'border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[var(--text-3)] hover:bg-[var(--bg-hover)]'}`}
                >
                  {tempoLabel(preset)}
                </button>
              ))}
              <span className="ml-1 text-[11px] leading-snug text-[var(--text-5)]">
                Vale ao tocar e ao baixar. Nos extremos (±6, 0,75×) podem aparecer artefatos.
              </span>
            </div>
            {effectFailed && (
              <p className="text-[11.5px] leading-snug text-[var(--warn)]" role="alert">
                {effectFailed} O player está tocando sem o efeito; a exportação com tom/tempo também pode falhar neste navegador.
              </p>
            )}
          </div>

          {/* mixer */}
          {mode === 'mixer' && mixerStems.length > 0 && (
            <div className="grid grid-cols-2 gap-2 rounded-md border border-[var(--line-strong)] bg-[var(--bg-elev2)] p-3 sm:grid-cols-4">
              {mixerStems.map((v) => {
                const isMuted = mixer.muted[v] || (mixer.solo !== null && mixer.solo !== v);
                return (
                  <div key={v} className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium" style={{ color: VARIANT_COLORS[v] }}>{VARIANT_LABELS[v]}</span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const next: MixerState = { ...mixer, muted: { ...mixer.muted, [v]: !mixer.muted[v] } };
                            setMixer(next);
                            if (playing) void startPlayback(currentPosition(), next); // aplica na hora
                          }}
                          className={`rounded p-0.5 ${mixer.muted[v] ? 'text-[var(--danger)]' : 'text-[var(--text-5)] hover:text-[var(--text-2)]'}`}
                          aria-label={`Mudo ${VARIANT_LABELS[v]}`}
                        >
                          {mixer.muted[v] ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next: MixerState = { ...mixer, solo: mixer.solo === v ? null : v };
                            setMixer(next);
                            if (playing) void startPlayback(currentPosition(), next); // aplica na hora
                          }}
                          className={`rounded px-1 text-[10px] font-bold ${mixer.solo === v ? 'bg-[var(--warn)] text-[var(--accent-fg)]' : 'text-[var(--text-5)] hover:text-[var(--text-2)]'}`}
                          aria-label={`Solo ${VARIANT_LABELS[v]}`}
                        >
                          S
                        </button>
                      </div>
                    </div>
                    <Slider
                      value={[mixer.gain[v] ?? 1]}
                      min={0}
                      max={1.5}
                      step={0.05}
                      disabled={isMuted}
                      onValueChange={([val]) => setMixer((m) => ({ ...m, gain: { ...m.gain, [v]: val } }))}
                      onValueCommit={() => { if (playing) void startPlayback(currentPosition()); }}
                      className="[&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]"
                    />
                  </div>
                );
              })}
              <p className="col-span-2 text-[11px] leading-snug text-[var(--text-5)] sm:col-span-4">Mudo, solo e volume aplicam na hora enquanto toca.</p>
            </div>
          )}

          {/* gravar minha voz (Fase 3) */}
          {done && (
            <VoiceRecorder
              file={file}
              done={done}
              getPosition={currentPosition}
              duration={duration}
              onBeforeRecord={pausePreserving}
              getBase={() => getVariantData(file, 'instrumental')}
              getGuide={() => getVariantData(file, 'vocals')}
              onExportMix={(take, range) => void downloadVoiceMix(file, take, range)}
              onExportVoice={(take) => void downloadVoiceOnly(file, take)}
              exporting={exporting !== null}
            />
          )}

          {/* downloads */}
          {done && (
            <div className="border-t border-[var(--line)] pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 flex items-center text-[11px] font-bold uppercase tracking-wider text-[var(--text-4)]">
                  <Save className="mr-1 size-3.5" /> Baixar ({settings.format.toUpperCase()})
                  {!pitchTempoBypass && (
                    <span className="ml-1 normal-case tracking-normal text-[var(--accent)]">
                      · {pitchLabel(pitchTempo.pitchSemitones)}, {tempoLabel(pitchTempo.tempoRate)}
                    </span>
                  )}
                </span>
                {availableVariants.map((v) => (
                  <Hint key={v} label={`Baixar ${VARIANT_LABELS[v]} em ${settings.format.toUpperCase()}${settings.format === 'mp3' ? ` ${settings.mp3Kbps} kbps` : ' 16 bits'} — gera em segundo plano, sem travar a tela`}>
                    <Button size="sm" variant="outline" className="h-7 border-[var(--line-accent)] bg-[var(--bg-elev2)] px-2.5 text-[11px] text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]" onClick={() => void downloadVariant(file, v)} disabled={exporting !== null}>
                      <Download className="size-3" /> {VARIANT_LABELS[v]}
                    </Button>
                  </Hint>
                ))}
                <Hint label="Gera um ZIP com todos os stems disponíveis (e a legenda .lrc, se houver letra) em segundo plano, sem travar a tela">
                  <Button size="sm" variant="outline" className="ml-auto h-7 border-[var(--accent)]/40 px-2.5 text-[11px] text-[var(--accent)] hover:bg-[var(--accent)]/10" onClick={() => void downloadZip(file)} disabled={exporting !== null}>
                    <FileArchive className="size-3" /> Baixar tudo (ZIP)
                  </Button>
                </Hint>
                <Hint label="Exporta os ajustes + letra sincronizada como projeto (.json) para reaproveitar depois">
                  <Button size="sm" variant="outline" className="h-7 border-[var(--line-accent)] px-2.5 text-[11px] text-[var(--text-3)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]" onClick={() => void downloadProject(file)} disabled={exporting !== null}>
                    <FolderOutput className="size-3" /> Projeto (.json)
                  </Button>
                </Hint>
              </div>
              {/* progresso da exportação em segundo plano + cancelar */}
              {exporting && (
                <div className="mt-2 flex items-center gap-2">
                  <div
                    role="progressbar"
                    aria-label="Progresso da exportação"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={exporting.pct}
                    aria-valuetext={`${exporting.label} ${exporting.pct}%`}
                    className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--bg-elev2)]"
                  >
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-150"
                      style={{ width: `${exporting.pct}%` }}
                    />
                  </div>
                  <span className="min-w-0 truncate text-[11px] text-[var(--text-4)]" aria-live="polite">
                    {exporting.label}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-3)]">{exporting.pct}%</span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 shrink-0 border-[var(--line-accent)] px-2.5 text-[11px] text-[var(--text-3)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]"
                    onClick={() => exportCancelRef.current?.()}
                    aria-label="Cancelar a exportação em andamento"
                  >
                    <X className="size-3" /> Cancelar
                  </Button>
                </div>
              )}
            </div>
          )}
        </TabsContent>

        {/* ------------------------------------------------ LEGENDAS */}
        <TabsContent value="lyrics" className="mt-0 p-3">
          {file && <LyricsPanel fileId={file.id} />}
        </TabsContent>

        {/* ------------------------------------------------ ESPECTROGRAMA */}
        <TabsContent value="spec" className="mt-0 space-y-3 p-3">
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-[var(--text-4)]">Variante:</span>
            <Select value={specVariant} onValueChange={(v) => setSpecVariant(v as VariantKey)}>
              <SelectTrigger className="h-8 w-44 border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[12px] text-[var(--text-2)]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="border-[var(--line-accent)] bg-[var(--bg-surface)] text-[var(--text-2)]">
                {availableVariants.map((v) => (
                  <SelectItem key={v} value={v}>{VARIANT_LABELS[v]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <SpecData data={getVariantData(file, specVariant) ?? null} />
          {!done && (
            <p className="text-[11px] leading-snug text-[var(--text-5)]">
              Mostrando o <strong className="font-semibold text-[var(--text-3)]">Original</strong> — após a separação, escolha uma variante acima para comparar o espectrograma de cada stem.
            </p>
          )}
        </TabsContent>

        {/* ------------------------------------------------ FERRAMENTAS */}
        <TabsContent value="tools" className="mt-0 space-y-4 p-3">
          <p className="text-[12px] leading-snug text-[var(--text-4)]">
            Ferramentas aplicadas sobre <strong className="text-[var(--text-2)]">{mode === 'mixer' ? 'Original' : VARIANT_LABELS[mode as VariantKey]}</strong> — o resultado vira uma nova variante “Personalizada” tocável e baixável. Para cantar em outro tom/andamento sem criar variante, use <strong className="text-[var(--text-2)]">Tom e tempo</strong> na aba Player.
          </p>
          <div>
            <div className="mb-1 flex items-center justify-between text-[12px] text-[var(--text-4)]">
              <span className="flex items-center gap-1"><FlipHorizontal2 className="size-3.5" /> Alterar Tom (Pitch Shift)</span>
              <span className="font-mono text-[var(--text-2)]">{pitch > 0 ? '+' : ''}{pitch} semitons</span>
            </div>
            <Slider value={[pitch]} min={-12} max={12} step={1} onValueChange={([v]) => setPitch(v)} className="py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]" />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between text-[12px] text-[var(--text-4)]">
              <span className="flex items-center gap-1"><Gauge className="size-3.5" /> Velocidade (Time Stretch)</span>
              <span className="font-mono text-[var(--text-2)]">{speed}%</span>
            </div>
            <Slider value={[speed]} min={50} max={150} step={5} onValueChange={([v]) => setSpeed(v)} className="py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]" />
            <label className="mt-2 flex w-fit items-center gap-2 text-[12px] text-[var(--text-2)]">
              <input type="checkbox" checked={speedPreserve} onChange={(e) => setSpeedPreserve(e.target.checked)} className="accent-[var(--accent)]" />
              preservar o tom (phase-vocoder aproximado)
            </label>
          </div>
          <Button className="h-9 bg-[var(--accent)] font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]" onClick={applyTools} disabled={!done || (pitch === 0 && speed === 100)}>
            Aplicar ferramentas
          </Button>
          <ProjectCacheCard />
        </TabsContent>

        {/* ------------------------------------------------ LOG */}
        <TabsContent value="log" className="mt-0 p-3">
          <LogView />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function SpecData({ data }: { data: Parameters<typeof Spectrogram>[0]['data'] }) {
  return <Spectrogram data={data} />;
}

/**
 * Cache local de projetos (IndexedDB): mostra quanto está salvo e permite
 * limpar. É o que faz a fila sobreviver ao refresh da página.
 */
function ProjectCacheCard() {
  const clearProjectCache = useStudio((s) => s.clearProjectCache);
  const [usage, setUsage] = useState<{ bytes: number; count: number } | null>(null);
  const [confirming, setConfirming] = useState(false);

  const refresh = useCallback(() => {
    void projectsUsage().then(setUsage);
  }, []);
  useEffect(refresh, [refresh]);

  return (
    <div className="rounded-md border border-[var(--line-strong)] bg-[var(--bg-elev2)] p-3">
      <div className="flex items-center gap-2">
        <Database className="size-4 shrink-0 text-[var(--accent)]" />
        <span className="text-[12.5px] font-semibold text-[var(--text-2)]">Projetos salvos neste dispositivo</span>
      </div>
      <p className="mt-1 text-[11.5px] leading-snug text-[var(--text-4)]">
        {usage
          ? `${usage.count} projeto(s) · ${fmtBytes(usage.bytes)} em cache local (IndexedDB, limite ~400 MB). Ao recarregar a página, a fila e os stems voltam automaticamente.`
          : 'Verificando o armazenamento local…'}
      </p>
      {confirming ? (
        <div className="mt-2 flex items-center gap-2">
          <Button
            size="sm"
            className="h-7 bg-[var(--danger)] px-2.5 text-[11px] font-bold text-[var(--bg-base)] hover:opacity-90"
            onClick={() => {
              void clearProjectCache().then(refresh);
              setConfirming(false);
            }}
          >
            Apagar tudo
          </Button>
          <Button size="sm" variant="outline" className="h-7 border-[var(--line-accent)] px-2.5 text-[11px] text-[var(--text-3)] hover:bg-[var(--bg-hover)]" onClick={() => setConfirming(false)}>
            Cancelar
          </Button>
        </div>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="mt-2 h-7 border-[var(--line-accent)] px-2.5 text-[11px] text-[var(--text-3)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]"
          disabled={!usage || usage.count === 0}
          onClick={() => setConfirming(true)}
        >
          <Trash2 className="size-3" /> Limpar cache de projetos
        </Button>
      )}
    </div>
  );
}

/**
 * Legenda karaokê ao vivo: linha atual com preenchimento progressivo (estilo
 * karaokê) + próxima linha apagada. `position` vem do transporte do player;
 * `doc.offset` desloca a sincronia global.
 *
 * Com palavras cronometradas (transcrição Whisper), o preenchimento é
 * palavra a palavra — como no karaokê tradicional.
 */
function KaraokeOverlay({ doc, position }: { doc: LyricDoc; position: number }) {
  const tEff = position + doc.offset;
  const idx = activeLineIndex(doc.lines, tEff);
  const cur = idx >= 0 ? doc.lines[idx] : null;
  const next = idx + 1 < doc.lines.length ? doc.lines[idx + 1] : null;

  const container =
    'flex min-h-14 flex-col items-center justify-center rounded-md border border-[var(--line-strong)] bg-[var(--bg-deep)] px-3 py-2 text-center';

  // ---- karaokê palavra a palavra
  const words = cur?.words;
  if (cur && words && words.length) {
    return (
      <div className={container} aria-live="polite" aria-label="Legenda karaokê">
        <p className="min-h-6 text-[15px] font-semibold leading-snug">
          {words.map((w, i) => {
            const wStart = w.t;
            const nextWordT = i + 1 < words.length ? words[i + 1].t : (next?.t ?? wStart + 0.5);
            const wEnd = Math.max(wStart + 0.12, Math.min(nextWordT, wStart + 1.5));
            const pct = Math.max(0, Math.min(1, (tEff - wStart) / (wEnd - wStart)));
            const fill =
              pct >= 1
                ? { color: 'var(--text-1)' }
                : {
                    backgroundImage: `linear-gradient(90deg, var(--text-1) ${pct * 100}%, var(--karaoke-rest) ${pct * 100}%)`,
                    WebkitBackgroundClip: 'text',
                    backgroundClip: 'text',
                    color: 'transparent',
                  };
            return (
              <span key={i} style={fill}>
                {w.text}
                {i + 1 < words.length ? ' ' : ''}
              </span>
            );
          })}
        </p>
        <p className="mt-0.5 min-h-4 text-[12px] text-[var(--text-6)]">{next?.text ?? ''}</p>
      </div>
    );
  }

  // ---- preenchimento por linha (letras importadas/marcadas manualmente)
  let pct = 1;
  if (cur && next && next.t > cur.t) {
    pct = Math.max(0, Math.min(1, (tEff - cur.t) / (next.t - cur.t)));
  }

  const fillStyle: React.CSSProperties | undefined = cur
    ? {
        backgroundImage: `linear-gradient(90deg, var(--text-1) ${pct * 100}%, var(--karaoke-rest) ${pct * 100}%)`,
        WebkitBackgroundClip: 'text',
        backgroundClip: 'text',
        color: 'transparent',
      }
    : undefined;

  return (
    <div className={container} aria-live="polite" aria-label="Legenda karaokê">
      <p className="min-h-6 text-[15px] font-semibold leading-snug" style={cur ? fillStyle : { color: 'var(--karaoke-rest)' }}>
        {cur?.text ?? next?.text ?? '♪'}
      </p>
      <p className="mt-0.5 min-h-4 text-[12px] text-[var(--text-6)]">{cur && next ? next.text : ''}</p>
    </div>
  );
}

export function LogView() {
  const logs = useStudio((s) => s.logs);
  return (
    <ScrollArea className="h-48 rounded-md border border-[var(--line-strong)] bg-[var(--bg-deep)] p-2 font-mono text-[11px] leading-relaxed">
      {logs.map((l, i) => (
        <p key={i} className={l.level === 'error' ? 'text-[var(--danger)]' : l.level === 'warn' ? 'text-[var(--warn)]' : l.level === 'ok' ? 'text-[var(--accent)]' : 'text-[var(--text-4)]'}>
          <span className="text-[var(--text-6)]">[{l.t}]</span> {l.msg}
        </p>
      ))}
    </ScrollArea>
  );
}
