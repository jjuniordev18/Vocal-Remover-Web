// ============================================================================
// Tom e tempo (Fase 1 — Modo Karaokê Criador)
//
// Motor: SoundTouchJS (@soundtouchjs/audio-worklet 2.1.1, MPL-2.0 — ver
// THIRD-PARTY-NOTICES.md), carregado SOB DEMANDA (dynamic import) só quando
// tom ou tempo saem do padrão. Em 0 semitom + 1,00× o player nem instancia o
// efeito (bypass total: o caminho de áudio atual fica intacto).
//
// Padrão "mirror" da biblioteca: o tempo é dirigido pelo playbackRate da
// fonte e o mesmo valor é espelhado no node, que compensa o tom; o tom
// musical vai em pitchSemitones. Um ÚNICO node compartilhado por todos os
// stems audíveis = sincronia entre stems garantida por construção.
//
// Exportação: processOffline() da mesma biblioteca, com os mesmos
// parâmetros do preview — o arquivo baixado soa como o que se ouve.
// Tudo roda no navegador; nenhum áudio sai do dispositivo.
// ============================================================================

import type { StereoData } from '@/lib/types';

export const PITCH_MIN = -6;
export const PITCH_MAX = 6;
export const TEMPO_MIN = 0.75;
export const TEMPO_MAX = 1.25;
export const TEMPO_PRESETS = [0.75, 0.9, 1, 1.1, 1.25] as const;

export interface PitchTempo {
  /** Semitons inteiros, −6..+6 (0 = tom original). */
  pitchSemitones: number;
  /** Andamento relativo, 0,75..1,25 (1 = tempo original, sem mudar o tom). */
  tempoRate: number;
}

export const PITCH_TEMPO_DEFAULT: PitchTempo = { pitchSemitones: 0, tempoRate: 1 };

/** Normaliza qualquer entrada (UI, projeto importado, cache antigo) para a faixa válida. */
export function clampPitchTempo(pitchSemitones: unknown, tempoRate: unknown): PitchTempo {
  const pitch =
    typeof pitchSemitones === 'number' && Number.isFinite(pitchSemitones)
      ? Math.min(PITCH_MAX, Math.max(PITCH_MIN, Math.round(pitchSemitones)))
      : 0;
  const tempo =
    typeof tempoRate === 'number' && Number.isFinite(tempoRate)
      ? Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, Math.round(tempoRate * 100) / 100))
      : 1;
  return { pitchSemitones: pitch, tempoRate: tempo };
}

/** Valida um valor desconhecido (ex.: campo de projeto .json importado). */
export function parsePitchTempo(value: unknown): PitchTempo | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.pitchSemitones !== 'number' || typeof v.tempoRate !== 'number') return null;
  if (!Number.isFinite(v.pitchSemitones) || !Number.isFinite(v.tempoRate)) return null;
  return clampPitchTempo(v.pitchSemitones, v.tempoRate);
}

/** Bypass total: sem efeito, sem instanciar o worklet, sem degradar o áudio. */
export function isPitchTempoBypass(pt: PitchTempo): boolean {
  return pt.pitchSemitones === 0 && pt.tempoRate === 1;
}

export function pitchLabel(pitchSemitones: number): string {
  if (pitchSemitones === 0) return 'Tom original';
  const sign = pitchSemitones > 0 ? '+' : '−';
  const n = Math.abs(pitchSemitones);
  return `${sign}${n} ${n === 1 ? 'semitom' : 'semitons'}`;
}

export function tempoLabel(tempoRate: number): string {
  return `${tempoRate.toFixed(2).replace('.', ',')}×`;
}

/** Duração audível (segundos reais) de um trecho musical no andamento dado. */
export function adjustedDurationSec(musicalSec: number, tempoRate: number): number {
  return tempoRate > 0 ? musicalSec / tempoRate : musicalSec;
}

/**
 * Sufixo de nome de arquivo quando há ajuste (ex.: "-tom-2-090x",
 * "-tom+3", "-110x"). Vazio no bypass — nome atual não muda.
 */
export function pitchTempoSuffix(pt: PitchTempo): string {
  if (isPitchTempoBypass(pt)) return '';
  const parts: string[] = [];
  if (pt.pitchSemitones !== 0) {
    parts.push(`tom${pt.pitchSemitones > 0 ? '+' : ''}${pt.pitchSemitones}`);
  }
  if (pt.tempoRate !== 1) {
    parts.push(`${String(Math.round(pt.tempoRate * 100)).padStart(3, '0')}x`);
  }
  return parts.length ? `-${parts.join('-')}` : '';
}

// ---------------------------------------------------------------------------
// Pendência por nome de arquivo (projeto importado antes de carregar o áudio)
// — mesmo padrão da letra: ao adicionar o arquivo de mesmo nome, reaplica.
// ---------------------------------------------------------------------------

const pendingKey = (fileName: string) => `vrw-pitch-tempo:${fileName.toLowerCase()}`;

export function savePendingPitchTempo(fileName: string, pt: PitchTempo | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (pt && !isPitchTempoBypass(pt)) localStorage.setItem(pendingKey(fileName), JSON.stringify(pt));
    else localStorage.removeItem(pendingKey(fileName));
  } catch {
    /* armazenamento cheio/bloqueado — pendência é conveniência, não quebra o app */
  }
}

export function loadPendingPitchTempo(fileName: string): PitchTempo | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(pendingKey(fileName));
    if (!raw) return null;
    return parsePitchTempo(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// SoundTouchJS (dynamic import — fora do bundle inicial e do caminho bypass)
// ---------------------------------------------------------------------------

type SoundTouchModule = typeof import('@soundtouchjs/audio-worklet');

/**
 * URL do processor pré-bundlado da biblioteca. O padrão `new URL` com
 * import.meta.url faz o bundler (webpack/Turbopack) emitir o arquivo como
 * asset próprio, servido da mesma origem — sem CDN e sem custo de servidor.
 */
function processorUrl(): string {
  return new URL('@soundtouchjs/audio-worklet/processor', import.meta.url).href;
}

let modulePromise: Promise<SoundTouchModule> | null = null;
function loadSoundTouch(): Promise<SoundTouchModule> {
  if (!modulePromise) {
    modulePromise = import('@soundtouchjs/audio-worklet').catch((err: unknown) => {
      modulePromise = null; // permite tentar de novo (ex.: rede voltou)
      throw err;
    });
  }
  return modulePromise;
}

/** Registro do worklet por contexto (addModule uma vez por AudioContext). */
const registeredContexts = new WeakMap<BaseAudioContext, Promise<void>>();

async function ensureRegistered(ctx: BaseAudioContext): Promise<SoundTouchModule> {
  const mod = await loadSoundTouch();
  let pending = registeredContexts.get(ctx);
  if (!pending) {
    pending = mod.SoundTouchNode.register(ctx, processorUrl()).catch((err: unknown) => {
      registeredContexts.delete(ctx);
      throw err;
    });
    registeredContexts.set(ctx, pending);
  }
  await pending;
  return mod;
}

export interface PitchTempoNode {
  /** Nó para ligar no grafo: fontes → (ganhos) → node → ganho mestre. */
  node: AudioNode;
  /** Atualiza tom/tempo ao vivo, sem reiniciar as fontes. */
  setParams: (pt: PitchTempo) => void;
  disconnect: () => void;
}

/**
 * Cria o node de tom/tempo para o player. Lança Error com mensagem em
 * português se o navegador não suportar AudioWorklet ou o registro falhar —
 * o chamador mantém o player comum funcionando sem o efeito.
 */
export async function createPitchTempoNode(
  ctx: AudioContext,
  pt: PitchTempo
): Promise<PitchTempoNode> {
  if (!ctx.audioWorklet) {
    throw new Error('Este navegador não suporta AudioWorklet — tom/tempo indisponível aqui.');
  }
  let mod: SoundTouchModule;
  try {
    mod = await ensureRegistered(ctx);
  } catch {
    throw new Error('Não foi possível carregar o motor de tom/tempo (SoundTouchJS).');
  }
  const node = new mod.SoundTouchNode({ context: ctx });
  const apply = (next: PitchTempo) => {
    const clamped = clampPitchTempo(next.pitchSemitones, next.tempoRate);
    node.pitch.value = 1;
    node.pitchSemitones.value = clamped.pitchSemitones;
    node.playbackRate.value = clamped.tempoRate;
  };
  apply(pt);
  return {
    node,
    setParams: apply,
    disconnect: () => {
      try {
        node.disconnect();
      } catch {
        /* já desconectado */
      }
    },
  };
}

/**
 * Renderiza um stem já com tom/tempo aplicados (exportação), com os mesmos
 * parâmetros do preview. Bypass devolve o próprio dado, sem processar.
 * A renderização roda no OfflineAudioContext (fora da thread principal);
 * não há progresso fracionado nem cancelamento no meio de um stem — o
 * chamador checa o cancelamento entre stems.
 */
export async function renderPitchTempoOffline(
  data: StereoData,
  pt: PitchTempo
): Promise<StereoData> {
  const clamped = clampPitchTempo(pt.pitchSemitones, pt.tempoRate);
  if (isPitchTempoBypass(clamped)) return data;
  if (data.left.length === 0) return data;

  const mod = await loadSoundTouch().catch(() => {
    throw new Error('Não foi possível carregar o motor de tom/tempo (SoundTouchJS) para exportar.');
  });

  const input = new OfflineAudioContext(2, data.left.length, data.sampleRate).createBuffer(
    2,
    data.left.length,
    data.sampleRate
  );
  input.copyToChannel(Float32Array.from(data.left), 0);
  input.copyToChannel(Float32Array.from(data.right), 1);

  const processed = await mod.processOffline({
    input,
    processorUrl: processorUrl(),
    pitchSemitones: clamped.pitchSemitones,
    playbackRate: clamped.tempoRate,
  });

  const left = Float32Array.from(processed.getChannelData(0));
  const right = Float32Array.from(processed.getChannelData(1));

  // O deslocamento pode empurrar picos acima de 0 dBFS; segura o teto para o
  // arquivo exportado não clipar (só atenua quando realmente estoura).
  let peak = 0;
  for (let i = 0; i < left.length; i++) {
    const a = Math.abs(left[i]);
    const b = Math.abs(right[i]);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
  }
  if (peak > 0.99) {
    const gain = 0.99 / peak;
    for (let i = 0; i < left.length; i++) {
      left[i] *= gain;
      right[i] *= gain;
    }
  }

  return { left, right, sampleRate: data.sampleRate };
}
