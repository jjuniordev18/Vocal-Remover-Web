'use client';

import { useState } from 'react';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Rocket, Cpu, SlidersHorizontal, Mic2, FileDown, LifeBuoy, Lightbulb, AlertTriangle,
} from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Estrutura do conteúdo do tutorial                                   */
/* ------------------------------------------------------------------ */

type Step = { icon?: React.ComponentType<{ className?: string }>; title: string; text: string; tone?: 'tip' | 'warn' };

const SECTIONS: { id: string; label: string; icon: React.ComponentType<{ className?: string }>; title: string; intro: string; steps: Step[] }[] = [
  {
    id: 'quick',
    label: 'Início rápido',
    icon: Rocket,
    title: 'Sua primeira separação em 4 passos',
    intro: 'Do arquivo ao stem pronto em menos de um minuto (motor DSP) — sem instalar nada.',
    steps: [
      { title: '1 · Adicione a música', text: 'Arraste um MP3, WAV, FLAC, OGG, M4A ou um vídeo MP4/MOV para qualquer área da janela (do vídeo, só o áudio é extraído), ou clique em “Selecionar Entrada”. Você também pode gerar um tom de demonstração se não tiver um arquivo à mão.' },
      { title: '2 · Escolha o método', text: 'O padrão já é “IA — Demucs HTDemucs”, de qualidade máxima (baixa o modelo uma única vez, ~164 MB, e fica em cache no navegador). “Rápido — DSP” separa em segundos, sem download nenhum.' },
      { title: '3 · Processe', text: 'Confira o formato de saída logo abaixo da fila e clique em “Iniciar Processamento”. Se preferir, ative “Processar automaticamente” para a separação começar sozinha ao soltar o arquivo.' },
      { title: '4 · Ouça e baixe', text: 'No player, alterne entre Original, Vozes e Instrumental em tempo real, mixe os stems e exporte em WAV 16 bits ou MP3.' },
      { icon: Lightbulb, title: 'Dica: Modo Amostra', text: 'Ative “Modo Amostra” para processar só os primeiros 30 segundos — perfeito para testar configurações antes de rodar a música inteira.', tone: 'tip' },
    ],
  },
  {
    id: 'engines',
    label: 'Motores de separação',
    icon: Cpu,
    title: 'DSP instantâneo ou IA de qualidade máxima?',
    intro: 'Dois motores complementares. A regra de bolso: teste rápido com DSP, resultado final com IA.',
    steps: [
      { title: 'Rápido — DSP (sem download)', text: 'Cancelamento de fase: a voz, mixada ao centro, é subtraída dos canais estéreo; o instrumental é reconstruído por crossover de bandas. Imediato e leve — roda em qualquer dispositivo.' },
      { icon: AlertTriangle, title: 'Limites do DSP', text: 'É heurístico: em músicas ao vivo, mixagens quase mono ou vozes com muito eco, a voz não é totalmente removida (e resquícios de instrumentos podem ficar na voz). Para esses casos, use a IA.', tone: 'warn' },
      { title: 'IA — Demucs HTDemucs (4 stems)', text: 'Rede neural de verdade, treinada para separar vozes, bateria, baixo e “outros”. Funciona até em mixagens mono ou ao vivo. Baixa o modelo uma única vez; depois ele fica no cache local e o app funciona até offline.' },
      { title: 'WebGPU (aceleração)', text: 'Se o navegador oferecer suporte (Chrome/Edge recentes), ative “GPU Conversion” — pode ser muitas vezes mais rápido. Sem WebGPU, o app usa WASM na CPU: mesmo resultado, só mais lento.' },
      { title: 'Ajustes finos', text: 'Segment Size: janela processada por vez — maior usa mais memória e dá mais contexto. Overlap: sobreposição entre janelas — maior reduz artefatos nas emendas. Shifts: passadas extras com deslocamento médio — mais limpeza, proporcionalmente mais lento.' },
    ],
  },
  {
    id: 'player',
    label: 'Player & Ferramentas',
    icon: SlidersHorizontal,
    title: 'Player, Mixer, Espectrograma e Ferramentas',
    intro: 'Tudo o que aparece depois da separação, na coluna direita do estúdio.',
    steps: [
      { title: 'Aba Player', text: 'Waveform interativa com variantes: Original, Vozes, Instrumental e Karaokê. Troque de variante enquanto toca, sem cortes.' },
      { title: 'Mixer de stems', text: 'Com 4 stems da IA, mixe bateria, baixo, outros e vozes com volume individual — solte um solo de bateria, mude o balanceamento e baixe o mix exatamente como ouviu.' },
      { title: 'Aba Espectrograma', text: 'Visualize o conteúdo de frequências do áudio: útil para conferir se a voz sumiu mesmo do instrumental (a voz mora em ~80 Hz a 12 kHz).' },
      { title: 'Aba Ferramentas', text: 'Time Stretch (velocidade) e Pitch (tom) aplicados sobre qualquer variante — o resultado vira uma nova versão “Personalizada” tocável e baixável. Ótimo para ajustar a música à sua voz ao cantar por cima.' },
      { title: 'Aba Log', text: 'Registro técnico completo do processamento. Se algo der errado, o que aconteceu estará aqui — copie ao relatar um problema.' },
    ],
  },
  {
    id: 'karaoke',
    label: 'Karaokê & Letras',
    icon: Mic2,
    title: 'Karaokê com letra sincronizada',
    intro: 'Combine o Modo Karaokê com a transcrição automática para montar sua sessão de karaokê.',
    steps: [
      { title: 'Modo Karaokê', text: 'Em “Saída”, ative “Modo Karaokê”: mantém a voz principal e reduz os backing vocals. A “Intensidade” controla o quanto do conteúdo lateral é removido — comece em 50% e ajuste de ouvido.' },
      { title: 'Transcrição automática', text: 'Na aba Letras do player, gere a letra da música: o Whisper roda 100% no seu dispositivo e transcreve a voz com marcações de tempo — nada sai do navegador.' },
      { title: 'Edite e exporte', text: 'Revise o texto gerado, corrija trechos se precisar e exporte em LRC ou SRT — formatos aceitos por players de karaokê e editores de vídeo.' },
      { title: 'Fluxo completo de karaokê', text: 'Separe com IA → ative Modo Karaokê → gere a letra na aba Letras → toque o instrumental e cante acompanhando a letra rolando.' },
      { icon: Lightbulb, title: 'Dica', text: 'Quanto mais limpa a voz (motor IA, sem muita reverberação), melhor a precisão da transcrição.', tone: 'tip' },
    ],
  },
  {
    id: 'export',
    label: 'Exportar & Privacidade',
    icon: FileDown,
    title: 'Formatos, pastas de saída e privacidade',
    intro: 'O que você recebe no final — e a garantia de que nada sai do seu dispositivo.',
    steps: [
      { title: 'Formatos', text: 'WAV 16 bits (sem perdas) ou MP3 em 128/192/320 kbps. As opções “Apenas Vozes”, “Apenas Instrumental” e “4 Stems completos” definem o que entra no resultado.' },
      { title: 'Pasta de saída', text: '“Selecionar Saída” salva os arquivos direto numa pasta que você escolher (navegadores com File System Access API, como Chrome e Edge). Nos demais, cada arquivo é entregue pelo download padrão do navegador.' },
      { title: 'Privacidade por design', text: 'Decodificação, inferência da IA, transcrição de letra e exportação acontecem todos dentro do seu navegador. Nenhum áudio é enviado a servidores — você pode até desligar a internet depois que o modelo estiver em cache.' },
      { title: 'Central de Downloads', text: 'Gerencia o modelo IA: baixe com uma clique, veja o progresso e o status do cache. Só é necessário baixar de novo se você limpar os dados do navegador.' },
    ],
  },
  {
    id: 'help',
    label: 'Dicas & Problemas',
    icon: LifeBuoy,
    title: 'Soluções para os percalços mais comuns',
    intro: 'Consulte esta seção se algo não sair como esperado.',
    steps: [
      { icon: AlertTriangle, title: '“Ficou voz no instrumental (ou instrumento na voz)”', text: 'Troque para o motor IA — o DSP é heurístico e tem esse limite. Com IA, aumente o Overlap e, se estiver com pressa, aceite o custo de 1 Shift extra. Em mixagens muito processadas, artefatos leves são normais.', tone: 'warn' },
      { title: '“A IA está lenta”', text: 'Ative WebGPU (GPU Conversion), reduza o Segment Size, teste com Modo Amostra e evite Shifts na primeira rodada. Em CPUs sem WebGPU, uma música de 3–4 min pode levar alguns minutos — é o preço da IA local.' },
      { title: '“O modelo baixou de novo”', text: 'O cache mora no armazenamento do navegador. Evite o modo anônimo/privado (que descarta o cache ao fechar) e não limpe dados do site. A Central de Downloads mostra o status atual.' },
      { title: '“Soltei o arquivo e nada aconteceu”', text: 'Confira a aba Log para ver o erro e o formato do arquivo. Formatos suportados: MP3, WAV, FLAC, OGG, M4A e vídeo MP4/MOV com áudio AAC. Arquivos protegidos por DRM não são suportados.' },
      { title: '“Erro de memória em músicas longas”', text: 'Reduza o Segment Size, feche abas pesadas do navegador e processe um arquivo por vez. Em dispositivos com pouca RAM, prefira o motor DSP.' },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */

export function TutorialModal({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [active, setActive] = useState('quick');
  const section = SECTIONS.find((s) => s.id === active) ?? SECTIONS[0];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl gap-0 overflow-hidden border-[var(--line-accent)] bg-[var(--bg-elev)] p-0 text-[var(--text-1)]">
        <DialogHeader className="border-b border-[var(--line)] bg-[var(--bg-surface)]/60 px-6 py-4">
          <DialogTitle className="flex items-center gap-2 text-[16px]">
            <Rocket className="size-5 text-[var(--accent)]" /> Como usar o Vocal Remover Web
          </DialogTitle>
          <DialogDescription className="text-[12.5px] text-[var(--text-4)]">
            Um guia rápido do estúdio — dos primeiros passos ao karaokê com letra sincronizada.
          </DialogDescription>
        </DialogHeader>

        <div className="grid sm:grid-cols-[200px_1fr]">
          {/* navegação */}
          <nav aria-label="Seções do tutorial" className="border-b border-[var(--line)] p-3 sm:border-b-0 sm:border-r">
            <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-col sm:overflow-visible sm:pb-0">
              {SECTIONS.map((s) => {
                const activeHere = s.id === active;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setActive(s.id)}
                    aria-current={activeHere ? 'page' : undefined}
                    className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-left text-[12.5px] font-medium transition-all sm:w-full ${
                      activeHere
                        ? 'bg-[var(--accent)]/12 text-[var(--accent)] shadow-[inset_0_0_0_1px_rgba(74,222,128,0.35)]'
                        : 'text-[var(--text-4)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-1)]'
                    }`}
                  >
                    <s.icon className="size-4 shrink-0" />
                    {s.label}
                  </button>
                );
              })}
            </div>
          </nav>

          {/* conteúdo */}
          <div className="min-w-0">
            {/* scroll nativo (em vez de ScrollArea): garante que TODOS os cards
                permaneçam acessíveis em qualquer altura de viewport */}
            <div className="max-h-[56vh] overflow-y-auto sm:max-h-[62vh]">
              <div key={section.id} className="reveal is-visible px-5 py-4">
                <h3 className="text-[15px] font-bold text-[var(--text-1)]">{section.title}</h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--text-4)]">{section.intro}</p>

                <div className="mt-4 space-y-2.5">
                  {section.steps.map((st) => {
                    const isTip = st.tone === 'tip';
                    const isWarn = st.tone === 'warn';
                    const Icon = st.icon;
                    return (
                      <div
                        key={st.title}
                        className={`rounded-lg border p-3 transition-colors hover:border-[var(--accent)]/30 ${
                          isTip
                            ? 'border-[var(--accent)]/25 bg-[var(--accent)]/[0.06]'
                            : isWarn
                              ? 'border-[var(--warn)]/25 bg-[var(--warn)]/[0.05]'
                              : 'border-[var(--line-strong)] bg-[var(--bg-surface)]'
                        }`}
                      >
                        <h4 className={`flex items-center gap-1.5 text-[13px] font-bold ${isWarn ? 'text-[var(--warn)]' : 'text-[var(--text-1)]'}`}>
                          {Icon && <Icon className={`size-4 ${isTip ? 'text-[var(--accent)]' : isWarn ? 'text-[var(--warn)]' : 'text-[var(--accent)]'}`} />}
                          {st.title}
                        </h4>
                        <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--text-3)]">{st.text}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
