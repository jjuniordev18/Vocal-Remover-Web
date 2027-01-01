// Teste da Fase 3 (gravar a própria voz): ajustes, erros de microfone,
// alinhamento do take e mixagem. Roda com: bun scripts/test-voice-recording.ts
import {
  clampVoiceMix,
  DEFAULT_VOICE_MIX,
  micConstraints,
  micErrorMessage,
  micErrorName,
  micShouldFallback,
  mixVoiceOverBase,
  parseVoiceMix,
  renderVoiceOnly,
  takeLevel,
  takePlacementSec,
  voiceExcerptWindow,
  VOICE_EXCERPT_MARGIN_SEC,
} from '../src/lib/voice-recording';
import type { StereoData, VoiceTake } from '../src/lib/types';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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
check('constraint não atendida tem mensagem própria', micErrorMessage({ name: 'OverconstrainedError' }).includes('não atende'));
check('bloqueio de segurança tem mensagem própria', micErrorMessage({ name: 'SecurityError' }).includes('segurança'));
check('nome original do erro p/ log', micErrorName({ name: 'NotAllowedError' }) === 'NotAllowedError' && micErrorName(null) === '');

// --- constraints tolerantes: ideal, nunca exact (booleano puro = exact)
const cons = micConstraints('mic-antigo').audio as Record<string, unknown>;
check('deviceId salvo é preferência, não exigência', JSON.stringify(cons.deviceId) === JSON.stringify({ ideal: 'mic-antigo' }));
check('echoCancellation é preferência', JSON.stringify(cons.echoCancellation) === JSON.stringify({ ideal: true }));
check('noiseSuppression/autoGainControl são preferência',
  JSON.stringify(cons.noiseSuppression) === JSON.stringify({ ideal: false }) &&
  JSON.stringify(cons.autoGainControl) === JSON.stringify({ ideal: false }));
check('sem deviceId, sem constraint de dispositivo', !('deviceId' in (micConstraints().audio as Record<string, unknown>)));
check('fallback só p/ constraint/dispositivo',
  micShouldFallback({ name: 'OverconstrainedError' }) && micShouldFallback({ name: 'NotFoundError' }) &&
  !micShouldFallback({ name: 'NotAllowedError' }) && !micShouldFallback({ name: 'NotReadableError' }));

// --- regressão 01/01: Permissions-Policy microphone=() bloqueava a própria
// página sem o navegador pedir permissão (NotAllowedError em todo navegador).
const nextConfig = readFileSync(join(import.meta.dir, '..', 'next.config.ts'), 'utf8');
check('Permissions-Policy libera microfone p/ o próprio site', nextConfig.includes('microphone=(self)'));
check('Permissions-Policy não bloqueia o microfone', !nextConfig.includes('microphone=()'));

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

// --- nível do take: silencioso não finge que gravou (regressão 01/01:
// prévia e download só com instrumental — voz se perdia antes da bifurcação)
const silentTake = takeLevel({ left: new Float32Array(sr) });
check('take zerado é silencioso', silentTake.silent && silentTake.peak === 0 && !silentTake.veryLow);
const noiseTake = takeLevel({ left: Float32Array.from({ length: sr }, () => 0.0005) });
check('ruído de fundo quase zero é silencioso', noiseTake.silent);
const lowTake = takeLevel({ left: Float32Array.from({ length: sr }, (_, i) => 0.01 * Math.sin(i / 10)) });
check('voz muito baixa é detectada sem ser silêncio', lowTake.veryLow && !lowTake.silent);
const normalTake = takeLevel(take.data);
check('voz normal não é silenciosa nem baixa', !normalTake.silent && !normalTake.veryLow && normalTake.peak > 0.35);
check('take vazio é silencioso', takeLevel({ left: new Float32Array(0) }).silent);

// mixagem com take silencioso = só a base (o sintoma relatado); com voz, soma
const silentVoiceTake: VoiceTake = { ...take, data: { left: new Float32Array(sr), right: new Float32Array(sr), sampleRate: sr } };
const mixedSilent = mixVoiceOverBase(base, silentVoiceTake, seco);
check('take silencioso mixa só o instrumental', near(Math.max(...mixedSilent.left.slice(sr, sr * 2)), 0.1, 1e-6));

// regressão do grafo de captura: captura e medidor precisam de caminho até
// a saída (ganho zero), senão o navegador não puxa as amostras do microfone
// e o take nasce silencioso com a duração certa.
const recorderSrc = readFileSync(join(import.meta.dir, '..', 'src/components/uvr/voice-recorder.tsx'), 'utf8');
check('captura ligada à saída por ganho zero', recorderSrc.includes('capture.connect(silentSink)') && recorderSrc.includes('silentSink.gain.value = 0') && recorderSrc.includes('silentSink.connect(ctx.destination)'));
check('medidor de nível ligado à saída por ganho zero', recorderSrc.includes('analyser.connect(silentSink)'));
check('take silencioso avisa e não salva', recorderSrc.includes('level.silent') && recorderSrc.includes('captou silêncio'));

// --- trecho gravado x música completa (regressão 01/01: gravou um trecho,
// clicou em parar e o download veio com a música completa). Take de 1s a
// partir de 1s numa base de 4s: o trecho tem 1s + 2× margem, nem mais.
const win = voiceExcerptWindow(take, 0, 4);
check('janela do trecho começa margem antes da voz', near(win.startSec, 1 - VOICE_EXCERPT_MARGIN_SEC));
check('janela do trecho termina margem depois de parar', near(win.endSec, 2 + VOICE_EXCERPT_MARGIN_SEC));
check('duração do trecho = take + margens', near(win.durationSec, 1 + 2 * VOICE_EXCERPT_MARGIN_SEC));
const excerpt = mixVoiceOverBase(base, take, seco, 'excerpt');
check('trecho baixado não é a música completa',
  near(excerpt.left.length / sr, 1 + 2 * VOICE_EXCERPT_MARGIN_SEC, 2 / sr) && excerpt.left.length < base.left.length);
check('trecho tem a voz somada à base', Math.max(...excerpt.left) > 0.35);
check('margem inicial do trecho é só a base',
  near(excerpt.left[Math.round(sr * VOICE_EXCERPT_MARGIN_SEC * 0.5)], 0.1, 0.01));
check('pontas do trecho com fade anti-clique', Math.abs(excerpt.left[0]) < 0.01 && Math.abs(excerpt.left[excerpt.left.length - 1]) < 0.01);
const full = mixVoiceOverBase(base, take, seco, 'full');
check('completa mantém a música inteira', full.left.length === base.left.length);
check('padrão sem range segue completa (compatibilidade)', mixVoiceOverBase(base, take, seco).left.length === base.left.length);

// trecho colado no início/fim da música não inventa margem fora da base
const winStart = voiceExcerptWindow({ ...take, startSec: 0 }, 0, 4);
check('trecho no início não passa de 0', winStart.startSec === 0 && near(winStart.endSec, 1 + VOICE_EXCERPT_MARGIN_SEC));
const winEnd = voiceExcerptWindow({ ...take, startSec: 3 }, 0, 4);
check('trecho no fim não passa da base', winEnd.endSec === 4 && near(winEnd.startSec, 3 - VOICE_EXCERPT_MARGIN_SEC));

// sincronia fina desloca a janela junto com a voz
const winLate = voiceExcerptWindow(take, 500, 4);
check('latência +500ms desloca a janela do trecho', near(winLate.startSec, 1.5 - VOICE_EXCERPT_MARGIN_SEC));

// tom/tempo: take cantado a 0,90x a partir de 0,9s musicais entra em 1s real
const winTempo = voiceExcerptWindow({ ...take, startSec: 0.9, tempoRate: 0.9 }, 0, 4 / 0.9);
check('janela respeita o andamento do take', near(winTempo.voiceStartSec, 1));

// só a voz já é o trecho gravado (sem base, sem música completa)
check('só minha voz = duração do trecho', onlySeco.left.length === sr);

// UI: padrão é o trecho, as duas opções estão claras e a prévia para junto
check('UI oferece só o trecho gravado', recorderSrc.includes('Só o trecho gravado'));
check('UI oferece música completa com minha voz', recorderSrc.includes('Música completa com minha voz'));
check('padrão da UI é o trecho', recorderSrc.includes("useState<VoiceMixRange>('excerpt')"));
check('prévia do trecho para onde o download para', recorderSrc.includes('win.durationSec'));
const playerSrc = readFileSync(join(import.meta.dir, '..', 'src/components/uvr/player-panel.tsx'), 'utf8');
check('export repassa o alcance escolhido', playerSrc.includes('downloadVoiceMix(file, take, range)'));
check('arquivo do trecho tem nome próprio', playerSrc.includes('_trecho-minha-voz'));

console.log(`test-voice-recording: ${passed} passaram, ${failed} falharam`);
if (failed) process.exit(1);
