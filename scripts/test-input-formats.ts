// Teste dos formatos de entrada (áudio + vídeo MP4/MOV).
// Roda com: bun scripts/test-input-formats.ts
import {
  isSupportedInputFile,
  isVideoInputFile,
  decodeErrorMessage,
  fileExtension,
  INPUT_ACCEPT_ATTR,
} from '../src/lib/audio/input-formats';

let passed = 0;
let failed = 0;
function check(label: string, cond: boolean) {
  if (cond) { passed++; } else { failed++; console.error(`FALHOU: ${label}`); }
}

// Vídeo MP4/MOV entra (seletor e arrastar-e-soltar usam a mesma função)
check('mp4 por extensão+MIME', isSupportedInputFile('show-ao-vivo.mp4', 'video/mp4'));
check('MP4 maiúsculo', isSupportedInputFile('SHOW.MP4', ''));
check('mov quicktime', isSupportedInputFile('clip.mov', 'video/quicktime'));
check('mp4 sem MIME (arrastar no Windows)', isSupportedInputFile('video.mp4', ''));
check('sem extensão mas MIME video/mp4', isSupportedInputFile('video', 'video/mp4'));
check('webm vídeo', isSupportedInputFile('clip.webm', 'video/webm'));
check('m4a continua', isSupportedInputFile('musica.m4a', 'audio/mp4'));

// Áudio de antes continua entrando
for (const n of ['a.mp3', 'a.wav', 'a.flac', 'a.ogg', 'a.oga', 'a.aac', 'a.opus', 'a.webm']) {
  check(`áudio ${n}`, isSupportedInputFile(n, ''));
}
check('áudio só pelo MIME', isSupportedInputFile('sem-extensao', 'audio/mpeg'));

// O que não é áudio/vídeo suportado fica fora
for (const [n, t] of [['doc.pdf', 'application/pdf'], ['foto.jpg', 'image/jpeg'],
  ['filme.mkv', 'video/x-matroska'], ['filme.avi', 'video/x-msvideo'],
  ['arquivo.zip', 'application/zip'], ['sem-nada', '']] as const) {
  check(`rejeita ${n}`, !isSupportedInputFile(n, t));
}

// Detecção de vídeo (status "extraindo áudio" + erro específico)
check('mp4 é vídeo', isVideoInputFile('a.mp4', 'video/mp4'));
check('mov é vídeo', isVideoInputFile('a.mov', ''));
check('webm vídeo é vídeo', isVideoInputFile('a.webm', 'video/webm'));
check('webm áudio não é vídeo', !isVideoInputFile('a.webm', 'audio/webm'));
check('mp3 não é vídeo', !isVideoInputFile('a.mp3', 'audio/mpeg'));
check('m4a não é vídeo', !isVideoInputFile('a.m4a', 'audio/mp4'));

// accept do seletor inclui vídeo (senão o Windows esconde os MP4)
check('accept tem video/mp4', INPUT_ACCEPT_ATTR.includes('video/mp4'));
check('accept tem .mp4', INPUT_ACCEPT_ATTR.includes('.mp4'));
check('accept tem .mov', INPUT_ACCEPT_ATTR.includes('.mov'));
check('accept mantém audio/*', INPUT_ACCEPT_ATTR.includes('audio/*'));

// Mensagens de erro em português, acionáveis
const videoErr = decodeErrorMessage('show.mp4', 'video/mp4');
check('erro de vídeo cita AAC', videoErr.includes('AAC'));
check('erro de vídeo diz o que fazer', videoErr.includes('Converta'));
const audioErr = decodeErrorMessage('musica.mp3', 'audio/mpeg');
check('erro de áudio lista formatos', audioErr.includes('MP4'));

// Nome limpo: extensão sai inteira (base dos stems/projeto)
check('extensão mp4', fileExtension('Minha Música (ao vivo).mp4') === 'mp4');
check('sem extensão', fileExtension('musica') === '');

console.log(`input-formats: ${passed} passaram, ${failed} falharam`);
if (failed > 0) process.exit(1);
