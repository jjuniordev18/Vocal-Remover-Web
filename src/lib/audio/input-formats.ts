/**
 * Formatos de entrada aceitos (seletor de arquivos E arrastar-e-soltar).
 *
 * Áudio: MP3, WAV, FLAC, OGG/OGA, M4A, AAC, OPUS, WEBM.
 * Vídeo: MP4 e MOV — o app extrai só a faixa de áudio no próprio navegador
 * (decodeAudioData do Web Audio API, que lê MP4/MOV com áudio AAC nos
 * navegadores principais). Nada é enviado para servidor e não entra nenhuma
 * dependência pesada (sem ffmpeg.wasm): se o codec de áudio do vídeo não for
 * decodificável pelo navegador (ex.: AC3/DTS), o erro é explicado ao usuário
 * em português em vez de falhar em silêncio.
 *
 * Módulo puro (sem window/DOM) para poder ser testado fora do navegador.
 */

/** Extensões de áudio aceitas. */
export const AUDIO_EXTENSIONS = [
  'mp3', 'wav', 'flac', 'ogg', 'oga', 'm4a', 'aac', 'opus', 'webm',
] as const;

/** Extensões de vídeo aceitas (extrai a faixa de áudio). */
export const VIDEO_EXTENSIONS = ['mp4', 'mov'] as const;

/** Rótulo curto dos formatos, para mensagens e textos da UI. */
export const SUPPORTED_FORMATS_LABEL = 'MP3, WAV, FLAC, OGG, M4A, AAC ou vídeo MP4/MOV';

/**
 * Valor do atributo `accept` do input de arquivos. Inclui os MIME de vídeo
 * para o seletor do Windows/Android não esconder os MP4/MOV.
 */
export const INPUT_ACCEPT_ATTR = [
  'audio/*',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  ...AUDIO_EXTENSIONS.map((e) => `.${e}`),
  ...VIDEO_EXTENSIONS.map((e) => `.${e}`),
].join(',');

/** MIME types de vídeo aceitos mesmo sem extensão reconhecida no nome. */
const VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm', 'audio/mp4']);

/** Extensão (minúscula, sem ponto) do nome do arquivo, ou '' se não houver. */
export function fileExtension(name: string): string {
  const m = /\.([^.]+)$/.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
}

/** true se o arquivo é um vídeo do qual extraímos a faixa de áudio. */
export function isVideoInputFile(name: string, type = ''): boolean {
  const ext = fileExtension(name);
  if ((VIDEO_EXTENSIONS as readonly string[]).includes(ext)) return true;
  // .webm pode ser áudio ou vídeo — pelo MIME dá para saber; o caminho de
  // decodificação é o mesmo nos dois casos.
  return type === 'video/webm' || type === 'video/mp4' || type === 'video/quicktime';
}

/**
 * true se o arquivo pode entrar na fila. Vale para o seletor e para o
 * arrastar-e-soltar (que não respeita o `accept` do input): extensão
 * conhecida OU MIME de áudio/vídeo suportado.
 */
export function isSupportedInputFile(name: string, type = ''): boolean {
  const ext = fileExtension(name);
  if ((AUDIO_EXTENSIONS as readonly string[]).includes(ext)) return true;
  if ((VIDEO_EXTENSIONS as readonly string[]).includes(ext)) return true;
  if (type.startsWith('audio/')) return true;
  return VIDEO_MIME_TYPES.has(type);
}

/**
 * Mensagem de erro clara (português) quando a decodificação falha.
 * Para vídeo, o motivo mais comum é codec de áudio que o navegador não
 * decodifica — a mensagem diz o que fazer em vez de só "formato inválido".
 */
export function decodeErrorMessage(name: string, type = ''): string {
  if (isVideoInputFile(name, type)) {
    return (
      `"${name}" é um vídeo, mas o navegador não conseguiu extrair o áudio dele — ` +
      'provavelmente o codec de áudio não é suportado (o comum que funciona é AAC). ' +
      'Converta o vídeo para MP3 ou M4A, ou gere um MP4 com áudio AAC, e tente de novo. ' +
      'Vídeo sem faixa de áudio também cai aqui.'
    );
  }
  return `"${name}" não pôde ser decodificado — formato não suportado ou arquivo corrompido. Formatos aceitos: ${SUPPORTED_FORMATS_LABEL}.`;
}
