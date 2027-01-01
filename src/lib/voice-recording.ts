// Fase 3 — Gravar a própria voz sobre o instrumental (Modo Karaokê Criador).
//
// Módulo puro (sem React/DOM além de tipos): ajustes, mensagens de erro do
// microfone, alinhamento do take e renderização da mixagem/voz processada.
// A captura em si (getUserMedia + AudioWorklet) vive no componente
// src/components/uvr/voice-recorder.tsx. Nada aqui envia áudio para servidor:
// gravação, mixagem e exportação acontecem 100% no navegador.

import type { StereoData, VoiceMixPreset, VoiceMixSettings, VoiceTake } from './types';

export const VOICE_GUIDE_MIN = 0;
export const VOICE_GUIDE_MAX = 1;
export const VOICE_VOLUME_MIN_DB = -24;
export const VOICE_VOLUME_MAX_DB = 12;
export const VOICE_LATENCY_MIN_MS = -500;
export const VOICE_LATENCY_MAX_MS = 500;
export const VOICE_PRESETS: VoiceMixPreset[] = ['seco', 'sala', 'palco'];
export const VOICE_PRESET_LABELS: Record<VoiceMixPreset, string> = {
  seco: 'Seco',
  sala: 'Sala',
  palco: 'Palco',
};

export const DEFAULT_VOICE_MIX: VoiceMixSettings = {
  guideVolume: 0.35,
  monitor: false, // desligado por padrão: sem fone, monitorar gera eco/realimentação
  volumeDb: 0,
  preset: 'sala',
  latencyMs: 0,
};

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Normaliza ajustes vindos da UI, do IndexedDB ou de projeto importado. */
export function clampVoiceMix(value: Partial<VoiceMixSettings> | null | undefined): VoiceMixSettings {
  const v = value ?? {};
  return {
    guideVolume: clampNum(v.guideVolume, VOICE_GUIDE_MIN, VOICE_GUIDE_MAX, DEFAULT_VOICE_MIX.guideVolume),
    monitor: v.monitor === true,
    volumeDb: clampNum(v.volumeDb, VOICE_VOLUME_MIN_DB, VOICE_VOLUME_MAX_DB, DEFAULT_VOICE_MIX.volumeDb),
    preset: VOICE_PRESETS.includes(v.preset as VoiceMixPreset)
      ? (v.preset as VoiceMixPreset)
      : DEFAULT_VOICE_MIX.preset,
    latencyMs: Math.round(
      clampNum(v.latencyMs, VOICE_LATENCY_MIN_MS, VOICE_LATENCY_MAX_MS, DEFAULT_VOICE_MIX.latencyMs)
    ),
  };
}

/** Valida ajustes de um projeto importado; retorna null se não houver nada útil. */
export function parseVoiceMix(value: unknown): VoiceMixSettings | null {
  if (!value || typeof value !== 'object') return null;
  return clampVoiceMix(value as Partial<VoiceMixSettings>);
}

/** Nome original do erro do getUserMedia (p/ log de diagnóstico). */
export function micErrorName(err: unknown): string {
  return err && typeof err === 'object' && 'name' in err
    ? String((err as { name?: unknown }).name ?? '')
    : '';
}

/**
 * Constraints do microfone: tudo como preferência (`ideal`), nunca exigência.
 * Booleano puro em ConstrainBoolean equivale a `exact` e derruba dispositivos
 * que não suportam o recurso (interface de áudio, microfone virtual) com
 * OverconstrainedError. O deviceId escolhido também é só preferência: se o
 * microfone antigo sumiu, o navegador entrega outro em vez de falhar.
 */
export function micConstraints(deviceId?: string): MediaStreamConstraints {
  return {
    audio: {
      ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
      echoCancellation: { ideal: true },
      noiseSuppression: { ideal: false },
      autoGainControl: { ideal: false },
    },
  };
}

/**
 * Vale tentar de novo com o pedido mais simples possível ({ audio: true })?
 * Só quando a falha pode ser das constraints/dispositivo escolhido — nunca
 * em permissão negada, que repetiria a mesma negativa.
 */
export function micShouldFallback(err: unknown): boolean {
  const name = micErrorName(err);
  return name === 'OverconstrainedError' || name === 'NotFoundError' || name === 'DevicesNotFoundError';
}

/**
 * Mensagem clara em português para falhas de microfone, distinta por causa.
 * Recebe o erro do getUserMedia e devolve o que fazer — nunca um código cru
 * (o nome original vai para o log do app, via micErrorName).
 */
export function micErrorMessage(err: unknown): string {
  switch (micErrorName(err)) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Permissão do microfone negada. Clique no cadeado/ícone de microfone na barra do navegador, permita o microfone para este site e tente de novo.';
    case 'SecurityError':
      return 'O navegador bloqueou o microfone por segurança (página fora de HTTPS/localhost ou política do site). Abra o app em HTTPS ou localhost e tente de novo.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'Nenhum microfone encontrado. Conecte um microfone ou fone com microfone, confira o dispositivo de entrada padrão do sistema e tente de novo.';
    case 'OverconstrainedError':
      return 'O microfone selecionado não atende ao pedido de gravação. Escolha “Microfone padrão” ou outro microfone e tente de novo.';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'O microfone está ocupado ou indisponível (outro app pode estar usando). Feche o outro app, desconecte e conecte o fone/microfone e tente de novo.';
    default:
      return 'Não foi possível abrir o microfone neste navegador. Use um navegador atual (Chrome, Edge ou Firefox), permita o microfone e tente de novo.';
  }
}

export function dbToGain(db: number): number {
  return Math.pow(10, clampNum(db, VOICE_VOLUME_MIN_DB, VOICE_VOLUME_MAX_DB, 0) / 20);
}

/**
 * Onde o take entra na linha do tempo JÁ ajustada (export/preview com tempo).
 * O take foi cantado ouvindo a base no andamento `take.tempoRate`, então o
 * início musical vira startSec/tempoRate em segundos reais da base ajustada.
 * O ajuste manual de latência desloca a voz: positivo = voz mais tarde
 * (use quando ela soa adiantada), negativo = voz mais cedo.
 */
export function takePlacementSec(take: Pick<VoiceTake, 'startSec' | 'tempoRate'>, latencyMs: number): number {
  const tempo = take.tempoRate > 0 ? take.tempoRate : 1;
  return take.startSec / tempo + clampNum(latencyMs, VOICE_LATENCY_MIN_MS, VOICE_LATENCY_MAX_MS, 0) / 1000;
}

/** Reamostra linear (suficiente p/ voz mono→stereo; sem biblioteca nova). */
export function resampleChannel(src: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (src.length === 0 || fromRate === toRate) return src.slice();
  const outLen = Math.max(1, Math.round((src.length * toRate) / fromRate));
  const out = new Float32Array(outLen);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = src[Math.min(idx, src.length - 1)];
    const b = src[Math.min(idx + 1, src.length - 1)];
    out[i] = a + (b - a) * frac;
  }
  return out;
}

interface PresetParams {
  /** ganho do reverb simples (0 = seco) */
  wet: number;
  /** realimentação dos combs (cauda) */
  feedback: number;
  /** corte de graves da voz (Hz aprox. via one-pole) */
  highpassHz: number;
  /** limiar do compressor leve (0..1) */
  compThreshold: number;
}

const PRESET_PARAMS: Record<VoiceMixPreset, PresetParams> = {
  seco: { wet: 0, feedback: 0, highpassHz: 80, compThreshold: 0.7 },
  sala: { wet: 0.16, feedback: 0.42, highpassHz: 90, compThreshold: 0.62 },
  palco: { wet: 0.3, feedback: 0.58, highpassHz: 100, compThreshold: 0.55 },
};

/**
 * Processa a voz do take na taxa de saída: high-pass leve (tira rumble),
 * compressor suave (soft-knee simples, sem prometer estúdio) e reverb curto
 * por rede de combs (presets sala/palco). Retorna stereo (voz centrada, com
 * cauda de reverb levemente decorrelacionada entre L/R).
 */
export function renderVoiceProcessed(
  take: Pick<VoiceTake, 'data'>,
  settings: VoiceMixSettings,
  outSampleRate: number,
  tailSec = 1.2
): StereoData {
  const mix = clampVoiceMix(settings);
  const params = PRESET_PARAMS[mix.preset];
  const mono = resampleChannel(take.data.left, take.data.sampleRate, outSampleRate);
  const tail = params.wet > 0 ? Math.round(tailSec * outSampleRate) : 0;
  const n = mono.length + tail;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const gain = dbToGain(mix.volumeDb);

  // High-pass one-pole + compressor leve, amostra a amostra.
  const rc = 1 / (2 * Math.PI * params.highpassHz);
  const dt = 1 / outSampleRate;
  const alpha = rc / (rc + dt);
  let prevIn = 0;
  let prevOut = 0;
  let env = 0;
  const dry = new Float32Array(n);
  for (let i = 0; i < mono.length; i++) {
    const x = mono[i];
    const hp = alpha * (prevOut + x - prevIn);
    prevIn = x;
    prevOut = hp;
    const level = Math.abs(hp);
    env = level > env ? env + (level - env) * 0.02 : env + (level - env) * 0.0005;
    let comp = 1;
    if (env > params.compThreshold) {
      comp = params.compThreshold + (env - params.compThreshold) * 0.35;
      comp = comp / Math.max(env, 1e-6);
    }
    dry[i] = hp * comp * gain;
  }

  if (params.wet <= 0) {
    left.set(dry);
    right.set(dry);
    return { left, right, sampleRate: outSampleRate };
  }

  // Reverb enxuto: 4 combs paralelos com atrasos primos + realimentação.
  const combDelaysMs = [29.7, 31.1, 37.1, 41.1];
  for (const side of [0, 1] as const) {
    const out = side === 0 ? left : right;
    const combs = combDelaysMs.map((ms) => {
      const len = Math.max(1, Math.round(((ms + side * 0.7) / 1000) * outSampleRate));
      return { buf: new Float32Array(len), idx: 0 };
    });
    for (let i = 0; i < n; i++) {
      let wetSum = 0;
      for (const comb of combs) {
        const delayed = comb.buf[comb.idx];
        wetSum += delayed;
        comb.buf[comb.idx] = dry[i] + delayed * params.feedback;
        comb.idx = (comb.idx + 1) % comb.buf.length;
      }
      out[i] = dry[i] + (wetSum / combs.length) * params.wet;
    }
  }
  return { left, right, sampleRate: outSampleRate };
}

/**
 * Alcance da mixagem: 'excerpt' = só o trecho gravado (padrão da UI — quem
 * canta um refrão quer baixar o refrão); 'full' = música completa com a voz
 * entrando no trecho cantado.
 */
export type VoiceMixRange = 'excerpt' | 'full';

/** Margem de base antes/depois da voz no trecho baixado (declarada na UI). */
export const VOICE_EXCERPT_MARGIN_SEC = 0.25;

export interface VoiceExcerptWindow {
  /** Início do trecho na linha do tempo ajustada (tom/tempo), em segundos. */
  startSec: number;
  /** Fim do trecho na mesma linha do tempo. */
  endSec: number;
  durationSec: number;
  /** Onde a voz entra nessa linha do tempo (já com a sincronia fina). */
  voiceStartSec: number;
}

/**
 * Janela do trecho gravado na linha do tempo JÁ ajustada: começa onde o
 * cantor começou (menos a margem) e termina onde parou (mais a margem),
 * sem passar do início/fim da base. A contagem 3-2-1 nunca entra: o take
 * já nasce cortado no início da base.
 */
export function voiceExcerptWindow(
  take: VoiceTake,
  latencyMs: number,
  baseDurationSec: number
): VoiceExcerptWindow {
  const voiceStartSec = takePlacementSec(take, latencyMs);
  const takeDurSec =
    take.data.sampleRate > 0 && take.data.left.length > 0
      ? take.data.left.length / take.data.sampleRate
      : Math.max(0, take.durationSec);
  const baseDur = Math.max(0, baseDurationSec);
  const startSec = Math.min(baseDur, Math.max(0, voiceStartSec - VOICE_EXCERPT_MARGIN_SEC));
  const endSec = Math.min(baseDur, Math.max(startSec, voiceStartSec + takeDurSec + VOICE_EXCERPT_MARGIN_SEC));
  return { startSec, endSec, durationSec: endSec - startSec, voiceStartSec };
}

/**
 * Mixagem final: base (instrumental/karaokê JÁ no tom/tempo de exportação)
 * + voz processada no ponto certo. Com range 'excerpt', recorta só a janela
 * do trecho gravado (margem declarada nas pontas, fade curto anti-clique).
 * Pico limitado a 0,98 só atenuando quando estoura — sem normalizar a
 * música inteira por causa de um pico.
 */
export function mixVoiceOverBase(
  base: StereoData,
  take: VoiceTake,
  settings: VoiceMixSettings,
  range: VoiceMixRange = 'full'
): StereoData {
  const mix = clampVoiceMix(settings);
  const voice = renderVoiceProcessed(take, mix, base.sampleRate);
  const startSample = Math.round(takePlacementSec(take, mix.latencyMs) * base.sampleRate);
  const total = Math.max(base.left.length, startSample + voice.left.length);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  left.set(base.left);
  right.set(base.right);
  for (let i = 0; i < voice.left.length; i++) {
    const at = startSample + i;
    if (at < 0 || at >= total) continue;
    left[at] += voice.left[i];
    right[at] += voice.right[i];
  }
  // Recorte do trecho: só a janela gravada (+ margem), nada da música
  // antes de começar a cantar nem depois de parar.
  let outLeft = left;
  let outRight = right;
  if (range === 'excerpt') {
    const win = voiceExcerptWindow(take, mix.latencyMs, base.left.length / base.sampleRate);
    const from = Math.max(0, Math.min(total, Math.round(win.startSec * base.sampleRate)));
    const to = Math.max(from, Math.min(total, Math.round(win.endSec * base.sampleRate)));
    outLeft = left.slice(from, to);
    outRight = right.slice(from, to);
    // Fade curto nas pontas: o corte no meio da base/cauda do reverb não
    // pode virar clique no arquivo baixado.
    const fade = Math.min(Math.round(0.025 * base.sampleRate), Math.floor(outLeft.length / 2));
    for (let i = 0; i < fade; i++) {
      const g = fade > 1 ? i / (fade - 1) : 1;
      outLeft[i] *= g;
      outRight[i] *= g;
      const j = outLeft.length - 1 - i;
      outLeft[j] *= g;
      outRight[j] *= g;
    }
  }

  let peak = 0;
  for (let i = 0; i < outLeft.length; i++) {
    const a = Math.abs(outLeft[i]);
    const b = Math.abs(outRight[i]);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
  }
  if (peak > 0.98) {
    const g = 0.98 / peak;
    for (let i = 0; i < outLeft.length; i++) {
      outLeft[i] *= g;
      outRight[i] *= g;
    }
  }
  return { left: outLeft, right: outRight, sampleRate: base.sampleRate };
}

/** Só a voz processada (export avulso), com a cauda do preset. */
export function renderVoiceOnly(take: VoiceTake, settings: VoiceMixSettings): StereoData {
  return renderVoiceProcessed(take, settings, take.data.sampleRate);
}

/** Pico abaixo disso (−54 dB) é silêncio na prática: nada foi capturado. */
export const VOICE_SILENT_PEAK = 0.002;
/** Pico abaixo disso (−34 dB) é voz muito baixa: audível, mas pede aviso. */
export const VOICE_LOW_PEAK = 0.02;

export interface TakeLevel {
  peak: number;
  rms: number;
  /** Silencioso/quase: microfone errado, mudo ou captura sem sinal. */
  silent: boolean;
  /** Audível, mas muito baixo — vale avisar antes de o usuário estranhar. */
  veryLow: boolean;
}

/**
 * Nível real do take gravado. Sem isso, um take silencioso (microfone errado
 * ou captura sem sinal) parecia gravado e a prévia tocava só o instrumental,
 * sem nenhuma explicação na tela.
 */
export function takeLevel(data: Pick<StereoData, 'left'>): TakeLevel {
  let peak = 0;
  let sumSq = 0;
  const samples = data.left;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
    sumSq += samples[i] * samples[i];
  }
  const rms = samples.length ? Math.sqrt(sumSq / samples.length) : 0;
  return {
    peak,
    rms,
    silent: peak < VOICE_SILENT_PEAK,
    veryLow: peak >= VOICE_SILENT_PEAK && peak < VOICE_LOW_PEAK,
  };
}

/** Tamanho aproximado do take salvo (PCM 16 bits stereo, como no IndexedDB). */
export function voiceTakeBytes(take: Pick<VoiceTake, 'data'>): number {
  return (take.data.left.length + take.data.right.length) * 2;
}

// ---------------------------------------------------------------------------
// Pendência por nome de arquivo (projeto importado antes de carregar o áudio)
// — mesmo padrão do tom/tempo: ao adicionar o arquivo de mesmo nome, reaplica.
// ---------------------------------------------------------------------------

const pendingVoiceKey = (fileName: string) => `vrw-voice-mix:${fileName.toLowerCase()}`;

export function savePendingVoiceMix(fileName: string, mix: VoiceMixSettings | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (mix) localStorage.setItem(pendingVoiceKey(fileName), JSON.stringify(clampVoiceMix(mix)));
    else localStorage.removeItem(pendingVoiceKey(fileName));
  } catch {
    /* armazenamento cheio/bloqueado — pendência é conveniência, não quebra o app */
  }
}

export function loadPendingVoiceMix(fileName: string): VoiceMixSettings | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(pendingVoiceKey(fileName));
    if (!raw) return null;
    return parseVoiceMix(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}
