// Modo leve (GPU integrada/celular) — resolução dos parâmetros de execução.
//
// O que o modo leve FAZ de verdade (sem trocar o modelo nem a qualidade do
// HTDemucs em si):
//  - blocos (chunks) externos menores: pico de memória menor por inferência,
//    progresso/ETA atualizados com mais frequência e cancelamento/pausa
//    respondendo mais rápido entre blocos;
//  - overlap limitado: menos áudio reprocessado nas emendas;
//  - shifts (passes extras) e ensemble desligados na execução: são os
//    multiplicadores de tempo (cada shift = +1 passada inteira; ensemble =
//    2ª passada inteira) — desligar é o maior corte real de trabalho;
//  - respiro entre blocos (yieldMs): a interface e o resto do sistema
//    respiram entre inferências em vez de a GPU ficar emendando trabalho;
//  - sessão ONNX com 1 thread intra/inter-op: menos contenção de CPU.
//
// O que ele NÃO faz: não reduz o modelo, não troca a precisão e não promete
// GPU folgada — durante cada bloco a GPU integrada continua no talo. O ganho
// é responsividade, memória e tempo total previsível (ETA na tela), com o
// compromisso de emendas de bloco um pouco mais frequentes e sem o refinamento
// de shifts/ensemble.

export interface LightModeInput {
  lightMode: boolean;
  /** duração do bloco derivada do Segment Size, em segundos */
  chunkSeconds: number;
  /** crossfade entre blocos, fração 0..0.5 */
  overlapFrac: number;
  shifts: number;
  ensemble: boolean;
}

export interface ResolvedRunParams {
  chunkSeconds: number;
  overlapFrac: number;
  shifts: number;
  ensemble: boolean;
  /** pausa entre blocos para a UI/sistema respirar (0 = só um frame) */
  yieldMs: number;
  /** limitar threads da sessão ONNX a 1 */
  singleThread: boolean;
}

/** Teto do bloco no modo leve (~metade do padrão de 9 s do Segment 256). */
export const LIGHT_MAX_CHUNK_SECONDS = 5;
/** Teto do overlap no modo leve (padrão do app: 8%). */
export const LIGHT_MAX_OVERLAP_FRAC = 0.08;
/** Respiro entre blocos no modo leve. */
export const LIGHT_YIELD_MS = 30;

export function resolveRunParams(input: LightModeInput): ResolvedRunParams {
  if (!input.lightMode) {
    return {
      chunkSeconds: input.chunkSeconds,
      overlapFrac: input.overlapFrac,
      shifts: input.shifts,
      ensemble: input.ensemble,
      yieldMs: 0,
      singleThread: false,
    };
  }
  return {
    chunkSeconds: Math.min(input.chunkSeconds, LIGHT_MAX_CHUNK_SECONDS),
    overlapFrac: Math.min(input.overlapFrac, LIGHT_MAX_OVERLAP_FRAC),
    shifts: 0,
    ensemble: false,
    yieldMs: LIGHT_YIELD_MS,
    singleThread: true,
  };
}

/**
 * Sugestão (nunca imposição) de modo leve a partir de sinais do dispositivo.
 * Retorna o motivo em português ou null quando nada indica dispositivo fraco.
 * A preferência salva do usuário sempre vence — isto só alimenta um aviso.
 */
export function lightModeSuggestion(signals: {
  hasWebGpu: boolean;
  deviceMemoryGb?: number;
  hardwareConcurrency?: number;
  isMobile?: boolean;
}): string | null {
  if (!signals.hasWebGpu) {
    return 'Este navegador não tem WebGPU: a IA roda na CPU (WASM). O modo leve deixa a página responsiva e mostra o tempo restante.';
  }
  if (signals.isMobile) {
    return 'Celular detectado: o modo leve usa blocos menores e menos memória durante a separação.';
  }
  if (signals.deviceMemoryGb != null && signals.deviceMemoryGb <= 4) {
    return 'Pouca memória detectada neste dispositivo: o modo leve reduz o pico de memória da separação.';
  }
  if (signals.hardwareConcurrency != null && signals.hardwareConcurrency <= 4) {
    return 'Processador com poucos núcleos detectado: o modo leve evita passes extras e mantém a página responsiva.';
  }
  return null;
}
