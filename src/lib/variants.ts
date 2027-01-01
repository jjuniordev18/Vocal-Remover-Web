// Regras das variantes do player (Original/Vozes/Instrumental/Karaokê/stems).
//
// Bug corrigido em 2027-01-01: "Apenas Vozes" e "Apenas Instrumental" são
// checkboxes independentes e podiam ficar marcados JUNTOS (inclusive via
// preferência salva). No processamento, wantVocals/wantInst viravam ambos
// falsos e a música concluía só com Bateria/Baixo/Outros — Vozes e
// Instrumental, as variantes principais, sumiam do player.
//
// Defesas em camadas:
// 1) sanitizeOnlyFlags — os dois "apenas" são mutuamente exclusivos;
//    estado salvo contraditório (ambos true) volta a "nenhum apenas".
// 2) wantedMainVariants — mesmo se ambos chegarem true ao processamento,
//    as duas variantes principais são geradas.
// 3) repairAvailable — projeto já salvo no estado quebrado (sem voz nem
//    instrumental, mas com a partição bateria/baixo/outros do motor IA)
//    volta a oferecer Vozes/Instrumental/Karaokê, derivados sob demanda
//    em ensureVariant (instrumental = soma da partição; voz = original −
//    instrumental), sem precisar reprocessar.

import type { Settings, VariantKey } from './types';

export const VARIANT_ORDER: VariantKey[] = [
  'original',
  'vocals',
  'instrumental',
  'karaoke',
  'drums',
  'bass',
  'other',
  'custom',
];

type OnlyFlags = Pick<Settings, 'onlyVocals' | 'onlyInstrumental'>;

/**
 * "Apenas Vozes" e "Apenas Instrumental" não coexistem: marcar um desmarca
 * o outro. Se os dois chegarem marcados (preferência salva antiga, preset
 * editado à mão), o estado contraditório é anulado — nenhum "apenas" vale
 * e as duas variantes principais são geradas.
 */
export function sanitizeOnlyFlags(
  next: OnlyFlags,
  patch?: Partial<Settings>
): OnlyFlags {
  if (patch?.onlyVocals === true && patch?.onlyInstrumental !== true) {
    return { onlyVocals: true, onlyInstrumental: false };
  }
  if (patch?.onlyInstrumental === true && patch?.onlyVocals !== true) {
    return { onlyVocals: false, onlyInstrumental: true };
  }
  if (next.onlyVocals && next.onlyInstrumental) {
    return { onlyVocals: false, onlyInstrumental: false };
  }
  return { onlyVocals: next.onlyVocals, onlyInstrumental: next.onlyInstrumental };
}

/** Quais variantes principais o processamento deve materializar. */
export function wantedMainVariants(
  s: Pick<Settings, 'onlyVocals' | 'onlyInstrumental' | 'karaoke'>
): { vocals: boolean; instrumental: boolean } {
  const contradictory = s.onlyVocals && s.onlyInstrumental;
  return {
    vocals: contradictory || !s.onlyInstrumental || s.karaoke,
    instrumental: contradictory || !s.onlyVocals || s.karaoke,
  };
}

/**
 * Lista de variantes oferecidas ao usuário, na ordem do player, a partir do
 * que existe de fato (materializado ou derivável):
 * - Karaokê é derivado sob demanda da voz, então entra sempre que há voz.
 * - Estado quebrado do bug dos dois "apenas" (sem voz nem instrumental, mas
 *   com bateria/baixo/outros do motor IA): voz e instrumental voltam como
 *   deriváveis da partição. No DSP a partição HPSS soma a mix inteira, então
 *   essa derivação NÃO vale — engineUsed 'dsp' fica de fora.
 * - Chaves salvas sem dados nem derivação são descartadas (botão morto).
 */
export function repairAvailable(
  saved: VariantKey[] | undefined,
  variants: Partial<Record<VariantKey, unknown>>,
  engineUsed?: 'ia' | 'dsp'
): VariantKey[] {
  const has = (k: VariantKey) => Boolean(variants[k]);
  const partition = has('drums') && has('bass') && has('other');
  const brokenMain =
    !has('vocals') && !has('instrumental') && partition && engineUsed !== 'dsp';
  const canVocals = has('vocals') || brokenMain;
  const canInstrumental = has('instrumental') || brokenMain;

  const include = new Set<VariantKey>(['original']);
  if (canVocals) include.add('vocals');
  if (canInstrumental) include.add('instrumental');
  if (has('karaoke') || canVocals) include.add('karaoke');
  for (const k of ['drums', 'bass', 'other', 'custom'] as VariantKey[]) {
    if (has(k)) include.add(k);
  }
  // Respeita o que já estava salvo quando continua existindo/derivável.
  for (const k of saved ?? []) {
    if (k === 'original' || has(k) || (brokenMain && (k === 'vocals' || k === 'instrumental' || k === 'karaoke'))) {
      include.add(k);
    }
  }
  return VARIANT_ORDER.filter((k) => include.has(k));
}

/** Variantes disponíveis logo após processar, a partir do materializado. */
export function availableFromVariants(
  variants: Partial<Record<VariantKey, unknown>>,
  engineUsed?: 'ia' | 'dsp'
): VariantKey[] {
  return repairAvailable([], variants, engineUsed);
}
