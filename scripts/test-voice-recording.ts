// Teste da Fase 3 (gravar a própria voz): ajustes, erros de microfone,
// alinhamento do take e mixagem. Roda com: bun scripts/test-voice-recording.ts
import {
  clampVoiceMix,
  DEFAULT_VOICE_MIX,
  micErrorMessage,
  mixVoiceOverBase,
  parseVoiceMix,
  renderVoiceOnly,
  takePlacementSec,
} from '../src/lib/voice-recording';
import type { StereoData, VoiceTake } from '../src/lib/types';

let passed = 0;
let failed = 0;
function check(label: string, cond: boolean) {
  if (cond) { passed++; } else { failed++; console.error(`FALHOU: ${label}`); }
}
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

// --- ajustes: padrão seguro e clamp
check('monitor desligado por padrão (eco sem fone)', DEFAULT_VOICE_MIX.monitor === false);
check('guia padrão audível sem dominar', DEFAULT_VOICE_MIX.guideVolume > 0 && DEFAULT_VOICE_MIX.guideVolume < 1);
const clamped = clampVoiceMix({ guideVolume: 5, volumeDb: 99, latencyMs: -9999, preset: 'palco', monitor: true });
check('clamp guia/volume/latência', clamped.guideVolume === 1 && clamped.volumeDb === 12 && clamped.latencyMs === -500);
check('preset válido preservado', clamped.preset === 'palco');
check('preset inválido volta ao padrão', clampVoiceMix({ preset: 'estudio' as never }).preset === DEFAULT_VOICE_MIX.preset);
check('parseVoiceMix rejeita lixo', parseVoiceMix('x') === null && parseVoiceMix(null) === null);
check('parseVoiceMix normaliza objeto parcial', parseVoiceMix({ volumeDb: 3 })?.volumeDb === 3);

// --- erros de microfone em português acionável
check('permissão negada explica como liberar', micErrorMessage({ name: 'NotAllowedError' }).includes('Permissão do microfone negada'));
check('sem dispositivo explica conectar', micErrorMessage({ name: 'NotFoundError' }).includes('Nenhum microfone encontrado'));
check('microfone ocupado explica fechar outro app', micErrorMessage({ name: 'NotReadableError' }).includes('ocupado'));
check('erro desconhecido não vaza código cru', !micErrorMessage(new Error('boom')).includes('boom'));

// --- alinhamento: início musical no andamento do take + latência manual
check('placement tempo 1 sem latência', near(takePlacementSec({ startSec: 10, tempoRate: 1 }, 0), 10));
check('placement tempo 0,90x alonga', near(takePlacementSec({ startSec: 9, tempoRate: 0.9 }, 0), 10));
check('latência positiva atrasa a voz', near(takePlacementSec({ startSec: 10, tempoRate: 1 }, 120), 10.12));
check('latência negativa adianta a voz', near(takePlacementSec({ startSec: 10, tempoRate: 1 }, -80), 9.92));

// --- mixagem: voz entra no ponto certo, base intacta fora do take
const sr = 44100;
const base: StereoData = {
  left: new Float32Array(sr * 4).fill(0.1),
  right: new Float32Array(sr * 4).fill(0.1),
  sampleRate: sr,
};
const voiceSamples = Float32Array.from({ length: sr }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 220 * i) / sr));
const take: VoiceTake = {
  id: 't1',
  createdAt: 0,
  startSec: 1,
  durationSec: 1,
  pitchSemitones: 0,
  tempoRate: 1,
  data: { left: voiceSamples, right: voiceSamples.slice(), sampleRate: sr },
};
const seco = { ...DEFAULT_VOICE_MIX, preset: 'seco' as const, volumeDb: 0, latencyMs: 0 };
const mixed = mixVoiceOverBase(base, take, seco);
check('mix mantém duração da base', mixed.left.length === base.left.length);
check('antes do take só a base', near(mixed.left[Math.round(sr * 0.5)], 0.1, 1e-6));
check('durante o take voz soma à base', Math.max(...mixed.left.slice(sr, sr * 2)) > 0.35);
check('depois do take volta à base', near(mixed.left[Math.round(sr * 3)], 0.1, 1e-6));

// latência desloca de verdade
const mixedLate = mixVoiceOverBase(base, take, { ...seco, latencyMs: 500 });
check('latência +500ms segura a voz', near(mixedLate.left[Math.round(sr * 1.2)], 0.1, 1e-6));
check('latência +500ms voz entra depois', Math.max(...mixedLate.left.slice(Math.round(sr*1.5), sr*2)) > 0.35);

// volume da voz respeitado
const quiet = mixVoiceOverBase(base, take, { ...seco, volumeDb: -24 });
const loud = mixVoiceOverBase(base, take, { ...seco, volumeDb: 12 });
check('volume -24dB quase some', Math.max(...quiet.left.slice(sr, sr*2)) < 0.16);
check('volume +12dB sobe sem clipar', Math.max(...loud.left.slice(sr, sr*2)) > 0.45 && Math.max(...loud.left) <= 0.981);

// presets: sala/palco têm cauda, seco não
const onlySeco = renderVoiceOnly(take, seco);
const onlySala = renderVoiceOnly(take, { ...seco, preset: 'sala' });
check('seco sem cauda', onlySeco.left.length === sr);
check('sala com cauda de reverb', onlySala.left.length > sr);
let tailEnergy = 0;
for (let i = sr; i < onlySala.left.length; i++) tailEnergy += Math.abs(onlySala.left[i]);
check('cauda do reverb audível', tailEnergy > 0);

// take em outra taxa (microfone 48k) reamostra p/ base 44,1k
const take48: VoiceTake = {
  ...take,
  data: { left: Float32Array.from({ length: 48000 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 220 * i) / 48000)), right: Float32Array.from({ length: 48000 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 220 * i) / 48000)), sampleRate: 48000 },
};
const mixed48 = mixVoiceOverBase(base, take48, seco);
check('take 48k mixa na base 44,1k', Math.max(...mixed48.left.slice(sr, sr*2)) > 0.35 && mixed48.sampleRate === sr);

console.log(`test-voice-recording: ${passed} passaram, ${failed} falharam`);
if (failed) process.exit(1);
