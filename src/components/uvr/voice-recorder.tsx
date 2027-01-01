'use client';

// Fase 3 — painel "Gravar minha voz": captura pelo microfone sobre o
// instrumental/karaokê, 100% no navegador (getUserMedia + AudioWorklet).
// Permissão só é pedida ao clicar em gravar; monitor desligado por padrão
// (sem fone, ouvir a própria voz no alto-falante gera eco/realimentação).

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStudio } from '@/lib/studio-store';
import type { FileItem, StereoData, VoiceTake } from '@/lib/types';
import { fmtTime } from '@/lib/types';
import {
  clampVoiceMix,
  DEFAULT_VOICE_MIX,
  micConstraints,
  micErrorMessage,
  micErrorName,
  micShouldFallback,
  renderVoiceProcessed,
  takeLevel,
  voiceExcerptWindow,
  VOICE_EXCERPT_MARGIN_SEC,
  VOICE_LATENCY_MAX_MS,
  VOICE_LATENCY_MIN_MS,
  VOICE_PRESETS,
  VOICE_PRESET_LABELS,
  VOICE_VOLUME_MAX_DB,
  VOICE_VOLUME_MIN_DB,
} from '@/lib/voice-recording';
import type { VoiceMixRange } from '@/lib/voice-recording';
import {
  clampPitchTempo,
  createPitchTempoNode,
  isPitchTempoBypass,
  pitchLabel,
  tempoLabel,
} from '@/lib/audio/pitch-tempo';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Mic, Square, Play, Trash2, Download, Headphones, AlertTriangle } from 'lucide-react';

interface Props {
  file: FileItem;
  done: boolean;
  /** Posição musical atual do player (onde a gravação começa). */
  getPosition: () => number;
  duration: number;
  /** Para a reprodução do player antes de gravar (evita duas bases tocando). */
  onBeforeRecord: () => void;
  getBase: () => StereoData | null;
  getGuide: () => StereoData | null;
  onExportMix: (take: VoiceTake, range: VoiceMixRange) => void;
  onExportVoice: (take: VoiceTake) => void;
  exporting: boolean;
}

type Phase = 'idle' | 'countdown' | 'recording' | 'preview';

interface Chunk {
  t: number;
  samples: Float32Array;
}

const CAPTURE_PROCESSOR = `
class VrwMicCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) {
      this.port.postMessage({ t: currentTime, samples: Float32Array.from(ch) });
    }
    return true;
  }
}
registerProcessor('vrw-mic-capture', VrwMicCapture);
`;

function makeTakeId(): string {
  const c = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') {
    try {
      return c.randomUUID();
    } catch {
      /* fallback abaixo */
    }
  }
  return `take-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function VoiceRecorder(props: Props) {
  const { file, done, duration, exporting } = props;
  const addVoiceTake = useStudio((s) => s.addVoiceTake);
  const removeVoiceTake = useStudio((s) => s.removeVoiceTake);
  const setActiveVoiceTake = useStudio((s) => s.setActiveVoiceTake);
  const setVoiceMix = useStudio((s) => s.setVoiceMix);
  const addLog = useStudio((s) => s.addLog);

  const mix = clampVoiceMix(file.voiceMix ?? DEFAULT_VOICE_MIX);
  const takes = file.voiceTakes ?? [];
  const activeTake = takes.find((t) => t.id === file.activeVoiceTakeId) ?? takes[takes.length - 1] ?? null;
  const pt = clampPitchTempo(file.pitchSemitones ?? 0, file.tempoRate ?? 1);

  const [phase, setPhase] = useState<Phase>('idle');
  const [countdown, setCountdown] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Padrão: só o trecho gravado. Quem canta um refrão e aperta parar quer
  // baixar o refrão, não a música inteira (regressão relatada em 01/01).
  const [mixRange, setMixRange] = useState<VoiceMixRange>('excerpt');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');

  const sessionRef = useRef<{
    ctx: AudioContext;
    stream: MediaStream;
    sources: AudioBufferSourceNode[];
    chunks: Chunk[];
    startCtxTime: number;
    startSec: number;
    raf: number;
    stopTimer: ReturnType<typeof setTimeout> | null;
    cancelled: boolean;
  } | null>(null);
  const previewRef = useRef<{ ctx: AudioContext; sources: AudioBufferSourceNode[] } | null>(null);

  const stopPreview = () => {
    const p = previewRef.current;
    if (!p) return;
    previewRef.current = null;
    for (const s of p.sources) {
      try { s.stop(); } catch { /* já parado */ }
    }
    void p.ctx.close().catch(() => undefined);
    setPhase((ph) => (ph === 'preview' ? 'idle' : ph));
  };

  const teardownSession = () => {
    const s = sessionRef.current;
    if (!s) return;
    sessionRef.current = null;
    cancelAnimationFrame(s.raf);
    if (s.stopTimer) clearTimeout(s.stopTimer);
    for (const src of s.sources) {
      try { src.stop(); } catch { /* já parado */ }
    }
    for (const track of s.stream.getTracks()) track.stop();
    void s.ctx.close().catch(() => undefined);
  };

  // Troca de arquivo / desmonte: nunca deixar microfone aberto.
  useEffect(() => {
    return () => {
      teardownSession();
      stopPreview();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id]);

  const refreshDevices = async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices(list.filter((d) => d.kind === 'audioinput'));
    } catch {
      /* lista de microfones é conveniência */
    }
  };

  const toBuffer = (ctx: AudioContext, data: StereoData): AudioBuffer => {
    const buf = ctx.createBuffer(2, data.left.length, data.sampleRate);
    buf.copyToChannel(Float32Array.from(data.left), 0);
    buf.copyToChannel(Float32Array.from(data.right), 1);
    return buf;
  };

  const startRecording = async () => {
    if (!done || phase === 'recording' || phase === 'countdown') return;
    const base = props.getBase();
    if (!base || base.left.length === 0) {
      setError('Processe a música primeiro: a gravação canta sobre o instrumental separado.');
      return;
    }
    setError(null);
    stopPreview();
    props.onBeforeRecord();

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Este navegador não oferece acesso ao microfone. Use Chrome, Edge ou Firefox atualizados, em HTTPS ou localhost.');
      return;
    }

    let stream: MediaStream;
    try {
      // Preferências (ideal), nunca exigências — ver micConstraints.
      stream = await navigator.mediaDevices.getUserMedia(micConstraints(deviceId));
    } catch (err) {
      // Falha de constraint/dispositivo: tenta o pedido mais simples antes
      // de desistir. Permissão negada não entra aqui (repetiria a negativa).
      if (!micShouldFallback(err)) {
        setError(micErrorMessage(err));
        addLog(`Microfone (${micErrorName(err) || 'erro desconhecido'}): ${micErrorMessage(err)}`, 'warn');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        addLog('Microfone aberto com o pedido simples (o dispositivo não atendeu às preferências).', 'warn');
      } catch (fallbackErr) {
        setError(micErrorMessage(fallbackErr));
        addLog(
          `Microfone (${micErrorName(err) || '?'} → ${micErrorName(fallbackErr) || 'erro desconhecido'}): ${micErrorMessage(fallbackErr)}`,
          'warn'
        );
        return;
      }
    }
    void refreshDevices();

    const ctx = new AudioContext();
    const session = {
      ctx,
      stream,
      sources: [] as AudioBufferSourceNode[],
      chunks: [] as Chunk[],
      startCtxTime: 0,
      startSec: Math.min(Math.max(0, props.getPosition()), Math.max(0, duration - 0.5)),
      raf: 0,
      stopTimer: null as ReturnType<typeof setTimeout> | null,
      cancelled: false,
    };
    sessionRef.current = session;

    try {
      await ctx.resume();
      // Captura PCM via AudioWorklet (amostra a amostra, alinhável ao relógio
      // do contexto — é isso que mantém a voz sincronizada com a base).
      const workletUrl = URL.createObjectURL(new Blob([CAPTURE_PROCESSOR], { type: 'application/javascript' }));
      try {
        await ctx.audioWorklet.addModule(workletUrl);
      } finally {
        URL.revokeObjectURL(workletUrl);
      }
      if (session.cancelled) return;
      const micSource = ctx.createMediaStreamSource(stream);
      const capture = new AudioWorkletNode(ctx, 'vrw-mic-capture');
      capture.port.onmessage = (e: MessageEvent) => {
        const msg = e.data as Chunk;
        session.chunks.push({ t: msg.t, samples: msg.samples });
      };
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      micSource.connect(capture);
      micSource.connect(analyser);
      // O grafo de áudio só é puxado pelo destino: captura e medidor em beco
      // sem saída recebem silêncio (take com duração certa e nenhuma voz, e
      // medidor parado). O ganho zero liga os dois à saída sem tocar nada —
      // sem eco e sem monitor. Regressão de 01/01: "saiu só o instrumental".
      const silentSink = ctx.createGain();
      silentSink.gain.value = 0;
      capture.connect(silentSink);
      analyser.connect(silentSink);
      silentSink.connect(ctx.destination);
      // Monitor: desligado por padrão; ligado, só com fone (aviso na UI).
      if (mix.monitor) {
        const monitorGain = ctx.createGain();
        monitorGain.gain.value = 0.7;
        micSource.connect(monitorGain).connect(ctx.destination);
      }
      const levelData = new Float32Array(analyser.fftSize);
      const tickLevel = () => {
        analyser.getFloatTimeDomainData(levelData);
        let sum = 0;
        for (const v of levelData) sum += v * v;
        setLevel(Math.min(1, Math.sqrt(sum / levelData.length) * 3));
        if (sessionRef.current === session) session.raf = requestAnimationFrame(tickLevel);
      };
      tickLevel();

      // Contagem de entrada 3-2-1 com a captura já aquecida.
      setPhase('countdown');
      for (let n = 3; n >= 1; n--) {
        if (session.cancelled) return;
        setCountdown(n);
        await new Promise((r) => setTimeout(r, 700));
      }
      setCountdown(0);
      if (session.cancelled) return;

      // Base + guia no mesmo relógio, tom/tempo da Fase 1 aplicados à base.
      const master = ctx.createGain();
      master.gain.value = 1;
      master.connect(ctx.destination);
      let effectNode: AudioNode = master;
      if (!isPitchTempoBypass(pt)) {
        try {
          const effect = await createPitchTempoNode(ctx, pt);
          effect.node.connect(master);
          effectNode = effect.node;
        } catch {
          addLog('Motor de tom/tempo indisponível na gravação — base tocando no tom original.', 'warn');
        }
      }
      if (session.cancelled) return;

      const startAt = ctx.currentTime + 0.12;
      session.startCtxTime = startAt;
      const mkSource = (data: StereoData, gainValue: number) => {
        const src = ctx.createBufferSource();
        src.buffer = toBuffer(ctx, data);
        src.playbackRate.value = isPitchTempoBypass(pt) ? 1 : pt.tempoRate;
        const g = ctx.createGain();
        g.gain.value = gainValue;
        src.connect(g).connect(effectNode);
        src.start(startAt, Math.min(session.startSec, Math.max(0, src.buffer.duration - 0.01)));
        session.sources.push(src);
        return src;
      };
      mkSource(base, 1);
      const guide = props.getGuide();
      if (guide && guide.left.length && mix.guideVolume > 0) mkSource(guide, mix.guideVolume);

      setPhase('recording');
      setElapsed(0);
      const startedAt = performance.now();
      const tickElapsed = () => {
        setElapsed((performance.now() - startedAt) / 1000);
        if (sessionRef.current === session) session.raf = requestAnimationFrame(tickElapsed);
      };
      // Um único raf por vez: o de nível já roda; elapsed usa intervalo leve.
      const elapsedTimer = setInterval(() => {
        if (sessionRef.current !== session) {
          clearInterval(elapsedTimer);
          return;
        }
        setElapsed((performance.now() - startedAt) / 1000);
      }, 200);
      void tickElapsed;

      // Para sozinho no fim da música.
      const remainingReal = Math.max(1, (duration - session.startSec) / (isPitchTempoBypass(pt) ? 1 : pt.tempoRate));
      session.stopTimer = setTimeout(() => void finishRecording(false), remainingReal * 1000);
    } catch (err) {
      teardownSession();
      setPhase('idle');
      setLevel(0);
      const msg = err instanceof Error ? err.message : 'Falha ao preparar a gravação.';
      setError(`Não foi possível gravar: ${msg}`);
    }
  };

  const finishRecording = async (discard: boolean) => {
    const session = sessionRef.current;
    if (!session) return;
    const { ctx, chunks, startCtxTime, startSec } = session;
    // Pequena espera p/ os últimos blocos do worklet chegarem.
    await new Promise((r) => setTimeout(r, 120));
    teardownSession();
    setPhase('idle');
    setLevel(0);
    setElapsed(0);
    if (discard) {
      addLog('Gravação descartada.', 'warn');
      return;
    }
    // Monta o take cortando tudo antes do início da base (contagem fora).
    const parts: Float32Array[] = [];
    let total = 0;
    for (const chunk of chunks) {
      const offset = Math.round((startCtxTime - chunk.t) * ctx.sampleRate);
      if (offset >= chunk.samples.length) continue;
      const slice = offset > 0 ? chunk.samples.slice(offset) : chunk.samples;
      parts.push(slice);
      total += slice.length;
    }
    if (total < ctx.sampleRate * 0.3) {
      setError('Gravação curta demais — nenhum take foi salvo. Tente de novo cantando por alguns segundos.');
      return;
    }
    const mono = new Float32Array(total);
    let at = 0;
    for (const part of parts) {
      mono.set(part, at);
      at += part.length;
    }
    // Checagem de nível: take silencioso não finge que gravou. Sem sinal, o
    // problema é microfone errado/mudo ou captura sem áudio — avisa e não
    // salva; voz muito baixa salva, mas com aviso.
    const level = takeLevel({ left: mono });
    if (level.silent) {
      setError(
        'A gravação captou silêncio — nenhum take foi salvo. Confira se o microfone certo está selecionado e sem mudo, fale perto dele vendo o medidor de nível se mexer e grave de novo.'
      );
      addLog(`Take descartado: silêncio capturado (pico ${level.peak.toFixed(4)}).`, 'warn');
      return;
    }
    const take: VoiceTake = {
      id: makeTakeId(),
      createdAt: Date.now(),
      startSec,
      durationSec: total / ctx.sampleRate,
      pitchSemitones: pt.pitchSemitones,
      tempoRate: pt.tempoRate,
      data: { left: mono, right: mono.slice(), sampleRate: ctx.sampleRate },
    };
    addVoiceTake(file.id, take);
    if (level.veryLow) {
      setError(
        'Take salvo, mas a voz ficou muito baixa. Aproxime o microfone, suba o ganho dele ou aumente “Volume da voz” antes de ouvir a mix.'
      );
      addLog(`Take salvo com voz muito baixa (pico ${level.peak.toFixed(3)}).`, 'warn');
    }
  };

  const cancelRecording = () => {
    const session = sessionRef.current;
    if (session) session.cancelled = true;
    teardownSession();
    setPhase('idle');
    setCountdown(0);
    setLevel(0);
    setElapsed(0);
  };

  /**
   * Prévia da mixagem coerente com o alcance escolhido: 'excerpt' ouve só o
   * trecho gravado (começa e para junto com o download); 'full' começa no
   * take — pra ouvir a voz sem esperar a música toda — e segue até o fim.
   */
  const previewMix = async (take: VoiceTake) => {
    stopPreview();
    const base = props.getBase();
    if (!base) return;
    props.onBeforeRecord();
    const ctx = new AudioContext();
    await ctx.resume();
    const master = ctx.createGain();
    master.connect(ctx.destination);
    let effectNode: AudioNode = master;
    if (!isPitchTempoBypass(pt)) {
      try {
        const effect = await createPitchTempoNode(ctx, pt);
        effect.node.connect(master);
        effectNode = effect.node;
      } catch {
        /* prévia sem efeito */
      }
    }
    const startAt = ctx.currentTime + 0.08;
    // Janela do trecho na linha ajustada; a base toca em tempo musical
    // (playbackRate = tempo), então o offset dela é janela × tempo.
    const win =
      mixRange === 'excerpt'
        ? voiceExcerptWindow(take, mix.latencyMs, base.left.length / base.sampleRate / pt.tempoRate)
        : null;
    const baseOffsetSec = win ? win.startSec * pt.tempoRate : take.startSec;
    const baseSrc = ctx.createBufferSource();
    baseSrc.buffer = toBuffer(ctx, base);
    baseSrc.playbackRate.value = isPitchTempoBypass(pt) ? 1 : pt.tempoRate;
    baseSrc.connect(effectNode);
    baseSrc.start(startAt, Math.min(baseOffsetSec, Math.max(0, baseSrc.buffer.duration - 0.01)));

    const voice = renderVoiceProcessed(take, mix, ctx.sampleRate);
    const voiceSrc = ctx.createBufferSource();
    voiceSrc.buffer = toBuffer(ctx, voice);
    voiceSrc.connect(master);
    // Voz entra onde entrou na gravação (+ sincronia fina), relativa ao
    // início do que está tocando: margem do trecho ou o próprio take.
    const voiceAtSec = win ? win.voiceStartSec - win.startSec : mix.latencyMs / 1000;
    voiceSrc.start(startAt + Math.max(0, voiceAtSec), Math.max(0, -voiceAtSec));

    if (win) {
      // Trecho para onde o download para — prévia não vaza p/ música toda.
      const stopAt = startAt + Math.max(0.1, win.durationSec);
      try { baseSrc.stop(stopAt); } catch { /* já parado */ }
      try { voiceSrc.stop(stopAt); } catch { /* já parado */ }
    }

    previewRef.current = { ctx, sources: [baseSrc, voiceSrc] };
    setPhase('preview');
    baseSrc.onended = () => stopPreview();
  };

  // Nível de cada take salvo (p/ selo de silencioso/baixo na lista, sem
  // recalcular a cada render dos sliders).
  const takeLevels = useMemo(() => {
    const map = new Map<string, ReturnType<typeof takeLevel>>();
    for (const t of takes) map.set(t.id, takeLevel(t.data));
    return map;
  }, [takes.map((t) => t.id).join(',')]);

  const recording = phase === 'recording' || phase === 'countdown';
  const takeMismatch =
    activeTake &&
    (activeTake.pitchSemitones !== pt.pitchSemitones || Math.abs(activeTake.tempoRate - pt.tempoRate) > 0.001);

  return (
    <div className="space-y-3 rounded-md border border-[var(--line-strong)] bg-[var(--bg-elev2)] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-4)]">
          <Mic className="size-3.5" /> Gravar minha voz
        </span>
        <span className="flex items-center gap-1 text-[11px] text-[var(--text-5)]">
          <Headphones className="size-3.5" /> use fone — sem fone, a base vaza pro microfone e gera eco
        </span>
        <div className="min-w-2 flex-1" />
        {phase === 'countdown' && (
          <span className="font-mono text-[16px] font-black text-[var(--accent)]" aria-live="assertive">
            {countdown}…
          </span>
        )}
        {phase === 'recording' && (
          <span className="flex items-center gap-1.5 font-mono text-[12px] tabular-nums text-[var(--danger)]" aria-live="polite">
            <span className="size-2 animate-pulse rounded-full bg-[var(--danger)]" /> {fmtTime(elapsed)}
          </span>
        )}
      </div>

      <p className="text-[11.5px] leading-snug text-[var(--text-5)]">
        Cante sobre o instrumental a partir da posição atual do player ({fmtTime(props.getPosition())}), já no tom/tempo
        ajustados ({pitchLabel(pt.pitchSemitones)}, {tempoLabel(pt.tempoRate)}). A permissão do microfone só é pedida ao
        gravar e a voz nunca sai deste dispositivo.
      </p>

      {error && (
        <p className="flex items-start gap-1.5 text-[11.5px] leading-snug text-[var(--warn)]" role="alert">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {!recording ? (
          <Button
            size="sm"
            className="h-8 bg-[var(--danger)] px-3 text-[12px] font-bold text-white hover:opacity-90"
            onClick={() => void startRecording()}
            disabled={!done}
            aria-label="Gravar minha voz sobre o instrumental"
          >
            <Mic className="size-3.5" /> Gravar
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              className="h-8 bg-[var(--accent)] px-3 text-[12px] font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              onClick={() => void finishRecording(false)}
              disabled={phase === 'countdown'}
              aria-label="Parar e salvar o take"
            >
              <Square className="size-3.5" /> Parar e salvar
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 border-[var(--line-accent)] px-3 text-[12px] text-[var(--text-3)] hover:bg-[var(--bg-hover)]"
              onClick={cancelRecording}
              aria-label="Cancelar a gravação sem salvar"
            >
              Cancelar
            </Button>
          </>
        )}
        {devices.length > 1 && (
          <select
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
            disabled={recording}
            aria-label="Microfone"
            className="h-8 max-w-56 rounded-md border border-[var(--line-accent)] bg-[var(--bg-elev2)] px-2 text-[12px] text-[var(--text-2)]"
          >
            <option value="">Microfone padrão</option>
            {devices.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Microfone ${i + 1}`}
              </option>
            ))}
          </select>
        )}
        {/* medidor de nível do microfone */}
        <div className="flex min-w-28 flex-1 items-center gap-2" aria-hidden={!recording}>
          <span className="text-[11px] text-[var(--text-5)]">Nível</span>
          <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--bg-surface)]">
            <div
              className={`h-full rounded-full transition-[width] duration-75 ${level > 0.85 ? 'bg-[var(--danger)]' : 'bg-[var(--accent)]'}`}
              style={{ width: `${Math.round(level * 100)}%` }}
            />
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex items-center gap-2">
          <span className="w-28 shrink-0 text-[12px] text-[var(--text-4)]" id="voice-guide-label">
            Guia vocal
          </span>
          <Slider
            value={[Math.round(mix.guideVolume * 100)]}
            min={0}
            max={100}
            step={5}
            onValueChange={([v]) => setVoiceMix(file.id, { guideVolume: v / 100 })}
            aria-label="Volume da voz original de referência ao gravar"
            aria-labelledby="voice-guide-label"
            className="min-w-0 flex-1 py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]"
          />
          <span className="w-12 shrink-0 text-right font-mono text-[12px] tabular-nums text-[var(--text-2)]">
            {Math.round(mix.guideVolume * 100)}%
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-28 shrink-0 text-[12px] text-[var(--text-4)]" id="voice-volume-label">
            Volume da voz
          </span>
          <Slider
            value={[mix.volumeDb]}
            min={VOICE_VOLUME_MIN_DB}
            max={VOICE_VOLUME_MAX_DB}
            step={1}
            onValueChange={([v]) => setVoiceMix(file.id, { volumeDb: v })}
            aria-label="Volume da voz gravada na mixagem, em decibéis"
            aria-labelledby="voice-volume-label"
            className="min-w-0 flex-1 py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]"
          />
          <span className="w-12 shrink-0 text-right font-mono text-[12px] tabular-nums text-[var(--text-2)]">
            {mix.volumeDb > 0 ? `+${mix.volumeDb}` : mix.volumeDb} dB
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-28 shrink-0 text-[12px] text-[var(--text-4)]" id="voice-latency-label">
            Sincronia fina
          </span>
          <Slider
            value={[mix.latencyMs]}
            min={VOICE_LATENCY_MIN_MS}
            max={VOICE_LATENCY_MAX_MS}
            step={5}
            onValueChange={([v]) => setVoiceMix(file.id, { latencyMs: v })}
            aria-label="Ajuste fino de sincronia da voz, em milissegundos"
            aria-labelledby="voice-latency-label"
            className="min-w-0 flex-1 py-1 [&_[role=slider]]:border-[var(--accent)] [&_[role=slider]]:bg-[var(--accent)]"
          />
          <span className="w-12 shrink-0 text-right font-mono text-[12px] tabular-nums text-[var(--text-2)]">
            {mix.latencyMs > 0 ? `+${mix.latencyMs}` : mix.latencyMs} ms
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="w-28 shrink-0 text-[12px] text-[var(--text-4)]">Efeito da voz</span>
          {VOICE_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setVoiceMix(file.id, { preset })}
              aria-pressed={mix.preset === preset}
              className={`rounded-md border px-2 py-0.5 text-[11px] transition ${mix.preset === preset ? 'border-transparent bg-[var(--accent)] font-bold text-[var(--accent-fg)]' : 'border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[var(--text-3)] hover:bg-[var(--bg-hover)]'}`}
            >
              {VOICE_PRESET_LABELS[preset]}
            </button>
          ))}
        </div>
      </div>

      <label className="flex cursor-pointer items-start gap-2 text-[11.5px] leading-snug text-[var(--text-4)]">
        <input
          type="checkbox"
          checked={mix.monitor}
          onChange={(e) => setVoiceMix(file.id, { monitor: e.target.checked })}
          className="mt-0.5 size-3.5 shrink-0 accent-[var(--accent)]"
        />
        <span>
          Ouvir minha voz no fone enquanto gravo (monitor). <strong className="text-[var(--warn)]">Só com fone</strong> —
          no alto-falante gera eco e realimentação. Bluetooth adiciona atraso; fone com fio sincroniza melhor.
        </span>
      </label>
      <p className="text-[11px] leading-snug text-[var(--text-5)]">
        Sincronia: se a voz soar atrasada na mixagem, diminua a sincronia fina (valor negativo); se soar adiantada,
        aumente. Cada microfone/Bluetooth tem um atraso próprio — o ajuste fica salvo no projeto.
      </p>

      {takes.length > 0 && (
        <div className="space-y-1.5 border-t border-[var(--line)] pt-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-4)]">
            Takes salvos no projeto ({takes.length})
          </p>
          {takes.map((take, i) => {
            const active = activeTake?.id === take.id;
            return (
              <div
                key={take.id}
                className={`flex flex-wrap items-center gap-2 rounded-md border px-2 py-1.5 ${active ? 'border-[var(--accent)]/50 bg-[var(--accent)]/5' : 'border-[var(--line)]'}`}
              >
                <button
                  type="button"
                  onClick={() => setActiveVoiceTake(file.id, take.id)}
                  aria-pressed={active}
                  className="text-left text-[12px] text-[var(--text-2)]"
                >
                  <strong>Take {i + 1}</strong>{' '}
                  <span className="text-[var(--text-5)]">
                    · {fmtTime(take.durationSec)} · de {fmtTime(take.startSec)} a{' '}
                    {fmtTime(take.startSec + take.durationSec * take.tempoRate)} da música ·{' '}
                    {new Date(take.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  {takeLevels.get(take.id)?.silent && (
                    <span className="font-bold text-[var(--warn)]"> · silencioso (sem voz capturada — grave de novo)</span>
                  )}
                  {takeLevels.get(take.id)?.veryLow && (
                    <span className="font-bold text-[var(--warn)]"> · voz muito baixa</span>
                  )}
                </button>
                <div className="min-w-2 flex-1" />
                {phase === 'preview' && active ? (
                  <Button size="sm" variant="outline" className="h-7 border-[var(--line-accent)] px-2.5 text-[11px] text-[var(--text-2)]" onClick={stopPreview} aria-label="Parar a prévia da mixagem">
                    <Square className="size-3" /> Parar
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 border-[var(--line-accent)] px-2.5 text-[11px] text-[var(--text-2)] hover:bg-[var(--bg-hover)]"
                    onClick={() => { setActiveVoiceTake(file.id, take.id); void previewMix(take); }}
                    disabled={recording}
                    aria-label={`Ouvir a mixagem do take ${i + 1}`}
                  >
                    <Play className="size-3" /> Ouvir mix
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="size-7 text-[var(--text-5)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]"
                  onClick={() => removeVoiceTake(file.id, take.id)}
                  disabled={recording}
                  aria-label={`Apagar o take ${i + 1}`}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            );
          })}
          {takeMismatch && (
            <p className="text-[11.5px] leading-snug text-[var(--warn)]" role="alert">
              O take ativo foi cantado em {pitchLabel(activeTake.pitchSemitones)}, {tempoLabel(activeTake.tempoRate)} e o
              tom/tempo atual mudou — a voz não é reajustada sozinha. Volte ao tom/tempo do take ou grave de novo.
            </p>
          )}
          {activeTake && (
            <div className="space-y-1.5 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] text-[var(--text-4)]">Ao ouvir e baixar a mixagem:</span>
                <button
                  type="button"
                  onClick={() => setMixRange('excerpt')}
                  aria-pressed={mixRange === 'excerpt'}
                  className={`rounded-md border px-2 py-0.5 text-[11px] transition ${mixRange === 'excerpt' ? 'border-transparent bg-[var(--accent)] font-bold text-[var(--accent-fg)]' : 'border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[var(--text-3)] hover:bg-[var(--bg-hover)]'}`}
                >
                  Só o trecho gravado
                </button>
                <button
                  type="button"
                  onClick={() => setMixRange('full')}
                  aria-pressed={mixRange === 'full'}
                  className={`rounded-md border px-2 py-0.5 text-[11px] transition ${mixRange === 'full' ? 'border-transparent bg-[var(--accent)] font-bold text-[var(--accent-fg)]' : 'border-[var(--line-accent)] bg-[var(--bg-elev2)] text-[var(--text-3)] hover:bg-[var(--bg-hover)]'}`}
                >
                  Música completa com minha voz
                </button>
              </div>
              <p className="text-[11px] leading-snug text-[var(--text-5)]">
                {mixRange === 'excerpt'
                  ? `Só de ${fmtTime(activeTake.startSec)} a ${fmtTime(activeTake.startSec + activeTake.durationSec * activeTake.tempoRate)} da música, onde você cantou — com ${String(VOICE_EXCERPT_MARGIN_SEC).replace('.', ',')}s de margem nas pontas. Nada antes de começar nem depois de parar.`
                  : 'A música inteira, com sua voz entrando no trecho cantado. A prévia começa no take pra você ouvir a voz sem esperar a música toda.'}
                {takes.length > 1 &&
                  ' Vale só para o take ativo: takes gravados em outras posições não entram juntos — escolha o take na lista acima.'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  className="h-8 bg-[var(--accent)] px-3 text-[12px] font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  onClick={() => props.onExportMix(activeTake, mixRange)}
                  disabled={exporting || recording}
                  aria-label={
                    mixRange === 'excerpt'
                      ? 'Baixar só o trecho gravado: instrumental mais minha voz'
                      : 'Baixar a música completa com minha voz no trecho cantado'
                  }
                >
                  <Download className="size-3.5" />{' '}
                  {mixRange === 'excerpt' ? 'Baixar só o trecho gravado' : 'Baixar música completa com minha voz'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 border-[var(--line-accent)] px-3 text-[12px] text-[var(--text-2)] hover:bg-[var(--bg-hover)]"
                  onClick={() => props.onExportVoice(activeTake)}
                  disabled={exporting || recording}
                  aria-label="Baixar só a minha voz do trecho gravado"
                >
                  <Download className="size-3.5" /> Só minha voz (trecho gravado)
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
