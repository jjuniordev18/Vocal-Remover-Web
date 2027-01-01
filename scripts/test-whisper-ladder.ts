// Regressão: transcrição falhava em TODOS os segmentos na GPU integrada/
// Brave porque o fallback device/dtype só existia na criação do pipeline,
// nunca na inferência. Escada WebGPU → WASM q8 → WASM fp32, áudio saneado
// e erro de carga distinto de erro de inferência.
// Roda com: bun scripts/test-whisper-ladder.ts
import {
  buildWhisperLadder,
  sanitizeAudioForWhisper,
  friendlyTranscribeError,
  WHISPER_LOAD_FAILED,
  WHISPER_INFER_FAILED,
} from '../src/lib/whisper-core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let passed = 0;
let failed = 0;
function check(label: string, cond: boolean) {
  if (cond) { passed++; } else { failed++; console.error(`FALHOU: ${label}`); }
}

// --- escada
const comGpu = buildWhisperLadder(true);
check('com WebGPU: 3 degraus', comGpu.length === 3);
check('1º degrau WebGPU fp32+q4',
  comGpu[0].device === 'webgpu' &&
  typeof comGpu[0].dtype === 'object' &&
  comGpu[0].dtype.encoder_model === 'fp32' &&
  comGpu[0].dtype.decoder_model_merged === 'q4');
check('2º degrau WASM q8', comGpu[1].device === 'wasm' && comGpu[1].dtype === 'q8');
check('3º degrau WASM fp32', comGpu[2].device === 'wasm' && comGpu[2].dtype === 'fp32');
const semGpu = buildWhisperLadder(false);
check('sem WebGPU: só WASM q8→fp32', semGpu.length === 2 && semGpu.every((r) => r.device === 'wasm'));
const forcadoWasm = buildWhisperLadder(true, 'wasm');
check('preferência wasm pula WebGPU', forcadoWasm.length === 2 && forcadoWasm[0].dtype === 'q8');
check('rótulos distintos p/ diagnóstico', new Set(comGpu.map((r) => r.label)).size === 3);

// --- saneamento do áudio
const sujo = new Float32Array([0.5, NaN, Infinity, -Infinity, 2, -3, 0]);
const limpo = sanitizeAudioForWhisper(sujo);
check('NaN/Infinity viram 0', limpo.audio[1] === 0 && limpo.audio[2] === 0 && limpo.audio[3] === 0);
check('clamp [-1,1]', limpo.audio[4] === 1 && limpo.audio[5] === -1);
check('conta correções', limpo.fixed === 5);
check('pico após saneamento', limpo.peak === 1);
check('original intacto', Number.isNaN(sujo[1]));
const silencio = sanitizeAudioForWhisper(new Float32Array(16000));
check('silêncio: pico 0 (denuncia stem vazio)', silencio.peak === 0 && silencio.rms === 0);

// --- carga x inferência: mensagens distintas, em português, acionáveis
const msgCarga = friendlyTranscribeError(new Error(WHISPER_LOAD_FAILED));
const msgInfer = friendlyTranscribeError(new Error(WHISPER_INFER_FAILED));
check('carga: diz que modelo não carregou', /não carregou/.test(msgCarga));
check('inferência: diz que carregou mas falhou nos devices', /carregou, mas/.test(msgInfer));
check('inferência: pede diagnóstico copiável', /diagnóstico/.test(msgInfer));
check('mensagens distintas', msgCarga !== msgInfer);

// --- worker: fallback também na inferência + purga de cache + diagnóstico
const worker = readFileSync(join(import.meta.dir, '../src/lib/whisper.worker.ts'), 'utf8');
check('worker usa a escada', worker.includes('buildWhisperLadder'));
check('worker descarta pipe quebrado na inferência', worker.includes('disposePipe') && worker.includes('refazendo o segmento'));
check('worker purga cache do modelo corrompido', worker.includes('purgeModelCache') && worker.includes('transformers'));
check('worker registra erro original por tentativa', worker.includes('erro original:'));
check('worker distingue carga de inferência', worker.includes('WHISPER_LOAD_FAILED') && worker.includes('WHISPER_INFER_FAILED'));
check('worker saneia áudio e registra pico', worker.includes('sanitizeAudioForWhisper'));

const painel = readFileSync(join(import.meta.dir, '../src/components/uvr/lyrics-panel.tsx'), 'utf8');
check('painel tem botão Copiar diagnóstico', painel.includes('Copiar diagnóstico') && painel.includes('copyDiagnostics'));

console.log(`test-whisper-ladder: ${passed} passaram, ${failed} falharam`);
if (failed) process.exit(1);
