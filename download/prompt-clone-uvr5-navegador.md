# PROMPT — Clone do Ultimate Vocal Remover (UVR5) que roda 100% no navegador

> Copie tudo abaixo e cole em qualquer gerador de apps com IA (Lovable, Bolt, v0, Replit, Cursor, Claude Code, etc.).

---

## 1. PAPEL E OBJETIVO

Você é um desenvolvedor web sênior especializado em processamento de áudio no navegador e aplicações de machine learning client-side. Sua tarefa é construir um clone funcional do **Ultimate Vocal Remover v5 (UVR5)** — o famoso app open source de separação de vozes — que rode **inteiramente no navegador**, sem backend, sem servidor de inferência e sem upload de arquivos para a internet.

O nome do app será **"Vocal Remover Web"** (interface 100% em português do Brasil).

Tagline do produto (exibir na tela inicial): *"O melhor removedor de vozes da internet — e roda direto no seu navegador, com total privacidade. Seus arquivos nunca saem do seu computador."*

## 2. FILOSOFIA DE PRODUTO (não negociável)

1. **100% client-side**: todo o processamento de áudio (decodificação, inferência de IA, mixagem, exportação) acontece no dispositivo do usuário. Nenhuma requisição com conteúdo de áudio para servidores próprios. Os únicos downloads externos permitidos são os pesos dos modelos de IA vindos de CDN pública (Hugging Face), com barra de progresso visível.
2. **Gratuito e sem cadastro**: nenhuma tela de login, nenhuma cobrança, nenhuma marca d'água.
3. **Visual fiel ao UVR5**: tema escuro profissional, densidade de controles alta (o app "parece ferramenta de trabalho"), com painel de opções à esquerda e área de arquivos/player à direita.
4. **Progressive enhancement**: o app deve funcionar mesmo em navegadores sem WebGPU — nesse caso usa fallback DSP real (não simulado) e avisa o usuário sobre a diferença de qualidade.

## 3. STACK TÉCNICA OBRIGATÓRIA

- **Framework**: Next.js (App Router) + React + TypeScript.
- **Estilo**: Tailwind CSS (tema escuro), componentes no estilo shadcn/ui quando útil.
- **Inferência de IA**: `onnxruntime-web` com execução **WebGPU** (quando disponível) e fallback **WASM**. Modelo: **HTDemucs (4 stems)** exportado para ONNX, hospedado no Hugging Face (ex.: `timcsy/demucs-web-onnx` → `htdemucs_embedded.onnx`, ~172 MB, CORS liberado). Baixar com progresso de download (porcentagem em MB) e cachear no navegador (Cache Storage) para não baixar duas vezes.
- **Áudio**: Web Audio API (`AudioContext`, `decodeAudioData`, `OfflineAudioContext`) para decodificar, resamplear para 44,1 kHz estéreo, processar e renderizar. `AudioWorklet` ou processamento por chunks para não travar a UI.
- **Visualização**: canvas próprio para waveform e espectrograma (FFT via AnalyserNode ou implementação própria).
- **Exportação**: encoder WAV PCM 16 bits escrito à mão; MP3 via `lamejs`; FLAC opcional (se pesado, deixar só WAV/MP3 e esconder a opção FLAC com tooltip "em breve").
- **Configuração do servidor de dev/preview**: habilitar os headers `Cross-Origin-Opener-Policy: same-origin` e `Cross-Origin-Embedder-Policy: require-corp` (necessários para SharedArrayBuffer/multithread WASM). Explicar isso no README.
- **Sem banco de dados**: nada de Prisma/SQL — o estado é todo em memória + IndexedDB apenas para cache do modelo e das preferências do usuário.

## 4. ESPECIFICAÇÃO FUNCIONAL COMPLETA

### 4.1 Entrada de áudio
- Botões **"Selecionar Entrada"** (seleção múltipla de arquivos) e **"Selecionar Saída"** (escolhe pasta padrão de download via File System Access API quando disponível; senão usa Downloads).
- **Arrastar e soltar** (drag & drop) de arquivos sobre a janela inteira, com overlay visual.
- Formatos aceitos na entrada: MP3, WAV, FLAC, OGG, M4A/AAC (tudo que o `decodeAudioData` decodificar; para os demais, mensagem clara de formato não suportado).
- Lista de arquivos carregados (fila) com: nome, duração, tamanho, canal (estéreo/mono), status ("Na fila", "Processando… 43%", "Concluído", "Erro") e botão de remover.
- **Modo Amostra (30 s)**: checkbox "Sample Mode (30s)" — processa apenas os primeiros 30 segundos do arquivo, para testes rápidos de modelo/configuração (igual ao UVR5).

### 4.2 Motores de separação (seleção obrigatória no painel)
- **Dropdown "Método de Processamento"** com 3 opções, espelhando o UVR5:
  1. **IA — Demucs (HTDemucs 4 stems)**: separação real por IA em vozes, bateria, baixo e outros. É o motor principal. Usa o modelo ONNX baixado do Hugging Face.
  2. **IA — Vozes (2 stems)**: mesma inferência Demucs, mas só exibindo/exportando vozes + instrumental (soma de bateria+baixo+outros).
  3. **Rápido — DSP (sem download)**: separação estéreo clássica em tempo real, sem IA: extração de canal central (mid/side) com ênfase na faixa vocal (high-pass ~120 Hz, low-pass ~12 kHz no stem de voz), modo karaokê por cancelamento de fase e filtros. Qualidade inferior, mas instantânea e funciona em qualquer navegador. Rotular claramente no app: "qualidade menor, ideal para teste rápido".
- **Parâmetros ajustáveis do motor IA** (sliders + campos numéricos, mesmos nomes do UVR5):
  - **Segment Size**: 32 a 772 (padrão 256) — tamanho do segmento de espectrograma.
  - **Overlap**: 2 a 50 (padrão 8) — sobreposição entre janelas de inferência (overlap-add com janela de Hann).
  - **Shifts**: 0 a 5 (padrão 0) — média de múltiplas inferências com pequenos deslocamentos temporais (mais qualidade, mais lento).
  - **Batch Size**: 1 a 16 (padrão 2) — segmentos processados por vez.
- **Checkbox "GPU Conversion"**: marcado por padrão; quando ligado usa WebGPU, quando desligado força WASM. Se o navegador não tiver WebGPU, o checkbox aparece desmarcado e desabilitado com tooltip "Este navegador não suporta WebGPU — usando WASM".
- **Seletor de modelo**: dropdown com o modelo HTDemucs ONNX (único modelo na v1) + botão **"Central de Downloads"** (modal que mostra o tamanho do modelo, botão "Baixar modelo agora", progresso e indicador "Modelo pronto ✓" quando já está em cache no IndexedDB/Cache Storage). Permitir trocar a URL do modelo em um campo avançado (para quem quiser hospedar outro ONNX).

### 4.3 Modos de saída (checkboxes, igual ao UVR5)
- **"Apenas Voces" (Vocals Only)**: gera só o stem de vozes.
- **"Apenas Instrumental" (Instrumental Only)**: gera só o instrumental.
- (Se nenhum marcado: gera os dois.)
- **"4 Stems completos"**: quando o motor IA está ativo, opção de gerar os quatro stems separados (vozes, bateria, baixo, outros).
- **"Modo Karaokê"**: remove também os backing vocals — instrumental + inversão de fase do canal central somado ao instrumental (implementar como: instrumental + (L−R mono) atenuado na faixa vocal), com slider de intensidade 0–100%.

### 4.4 Pós-processamento (painel "Opções de Saída")
- **Ganho de Saída (Output Gain)**: slider −12 dB a +12 dB (padrão 0 dB), com indicador numérico.
- **Normalizar pico**: checkbox (normaliza o stem para −0,3 dBFS).
- **Filtro de artefatos (Post-Process)**: checkbox "Filtrar artefatos" — remove sopro metálico com corte suave: stem de vozes com high-pass 40 Hz e de-emphasis suave acima de 14 kHz; instrumental com notch discreto na faixa 2–6 kHz proporcional à energia removida (intensidade 0–100%).
- **Crossfade de janelas**: slider 0–50 ms aplicado no overlap-add para eliminar cliques entre segmentos.

### 4.5 Modo Ensemble (combinação de modelos)
- Painel "Ensemble" (avançado, colapsado por padrão): permite rodar a separação 2 ou 3 vezes com configurações diferentes (ex.: Segment 256/Overlap 8 e Segment 512/Overlap 4) e combinar os stems por **Média, Mediana, Máximo ou Mínimo** amostra a amostra. Como só há um modelo ONNX, o ensemble combina execuções com parâmetros distintos (é exatamente a utilidade real do ensemble no UVR5). Mostrar aviso: "Ensemble multiplica o tempo de processamento".

### 4.6 Processamento em lote (fila)
- Todos os arquivos da lista são processados em sequência automaticamente, um por vez (a GPU/AI não processa 2 músicas ao mesmo tempo).
- Botões **"Iniciar Processamento"** (primário, verde), **"Pausar"** e **"Cancelar"**.
- Barra de progresso global (X de N arquivos) + barra por arquivo com percentual real (contagem de segmentos de inferência concluídos) e tempo restante estimado.
- Log de atividades em tempo real (painel inferior colapsável, estilo console): timestamps, fases (decodificando → inferência 12/48 → pós-processando → exportando) e avisos de memória.

### 4.7 Player e comparador de stems
- Player embutido por arquivo processado: **waveform colorida por stem** (vozes = âmbar, instrumental = verde-água, bateria = roxo, baixo = azul, outros = rosa) desenhada em canvas, com cabeçote de reprodução, zoom (scroll) e clique para buscar.
- **Botões A/B para alternar stems ao vivo durante a reprodução** (troca instantânea sem reiniciar o tempo): "Original", "Vozes", "Instrumental", "Bateria", "Baixo", "Outros" e "Karaokê".
- Mixer simples: sliders de volume e botões mute/solo por stem, com soma ao vivo (AudioContext + GainNodes).
- Aba **"Espectrograma"**: visualização em escala de log do stem selecionado (colormap tipo "magma"), com opção "mostrar diferença" (resíduo original − stem, para inspecionar vazamentos).

### 4.8 Exportação
- Por stem: botão de download individual (nome do arquivo: `artista - música_(vozes).wav` etc.).
- **Formato de saída** (radios no painel): **WAV** (16 bits, padrão), **MP3** (bitrate 128/192/320 kbps), **FLAC** (se implementado).
- **"Baixar tudo"** (zip via JSZip) com todos os stems do arquivo atual ou de todos os processados.
- Exportação renderizada em `OfflineAudioContext` (não captura em tempo real — exporta rápido).

### 4.9 Ferramentas extras (menu "Ferramentas", igual ao UVR5)
- **Alterar Tom (Pitch Shift)**: −12 a +12 semitons (implementar via phase-vocoder ou granular em JS sobre os stems; qualidade aceitável para karaokê).
- **Alongar/Encurtar (Time Stretch)**: 50% a 150% de velocidade sem alterar o tom (phase-vocoder) e opção "mudar velocidade e tom juntos" (simples replay rate).
- Essas ferramentas são aplicadas ao stem selecionado e geram um novo stem no player.

### 4.10 Página inicial (landing estilo o site do UVR)
- Hero escuro com título grande **"VOCAL REMOVER WEB"**, a tagline da seção 2, selo "100% no seu navegador · Sem upload · Sem cadastro", botão verde **"Abrir o App"** que rola/leva ao app, e um cartão ilustrativo simulando a interface.
- Seção "Como funciona" em 3 passos (1. Escolha a música → 2. A IA separa no seu dispositivo → 3. Baixe os stems) e uma seção pequena "Sobre o projeto original" com link para https://ultimatevocalremover.com/ e crédito ao UVR5 (Anjok07 e contribuidores, MIT) — o clone é um tributo open source.

## 5. LAYOUT DA INTERFACE (fiel ao UVR5)

- **Tema**: fundo `#171821`/`#1e1f2b`, painéis `#252734`, texto `#e8e9f0`, acento primário **verde neon `#4ade80`** (botão Iniciar Processamento) e acento secundário ciano. Sem cantos muito arredondados (raio 6–8 px), visual denso e técnico.
- **Header fixo**: logotipo "VOCAL REMOVER WEB" + versão fictícia "v1.0" + link "Sobre" (modal com créditos ao UVR5).
- **Grid principal de 2 colunas** (coluna esquerda ~360 px fixa, direita flexível):
  - **Esquerda (painel de controles, grupos com títulos em caixa alta pequenos)**:
    1. ENTRADA — botões Selecionar Entrada / Selecionar Saída, Modo Amostra 30 s (checkbox);
    2. MÉTODO — dropdown de motor, modelo + Central de Downloads, Segment Size, Overlap, Shifts, Batch Size, GPU Conversion (checkbox);
    3. SAÍDA — Apenas Vozes / Apenas Instrumental / 4 Stems / Modo Karaokê + intensidade (checkboxes e slider);
    4. PÓS-PROCESSAMENTO — Ganho de Saída, Normalizar, Filtrar artefatos, Crossfade;
    5. FORMATO — radios WAV/MP3(bitrate)/FLAC;
    6. Ensemble (colapsado);
    7. Botão grande **"INICIAR PROCESSAMENTO"** + Pausar + Cancelar.
  - **Direita**: fila de arquivos em cima (tabela/lista), e embaixo o player com waveform + abas Vozes/Instrumental/Stems/Espectrograma + botões de download por stem + mixer + log.
- **Responsivo**: abaixo de 1024 px a coluna de controles vira painel superior empilhado (accordions); o app deve ser usável no celular (processamento 4-stem pesado mostra aviso recomendando desktop).
- **Estados de carregamento**: primeira visita mostra onboarding de 1 tela explicando que o modelo de IA (~172 MB) será baixado 1× e fica em cache ("pode fechar e voltar depois").
- **Acessibilidade**: todos os controles com `aria-label`, foco visível, contraste AA.

## 6. PIPELINE TÉCNICO DE SEPARAÇÃO (implementar exatamente assim)

1. **Decodificação**: `decodeAudioData` → AudioBuffer; resample para **44.100 Hz estéreo** com `OfflineAudioContext` (o modelo Demucs exige 44,1 kHz).
2. **Pré-processamento**: converter para Float32 L/R; se Modo Amostra: cortar em 30 s; normalizar por pico global (guardar ganho para reaplicar depois).
3. **Janelamento**: dividir o waveform em segmentos com bordas de contexto (o HTDemucs usa ~7,8 s por segmento com crossfade; usar a estratégia do modelo: 2×256 frames de espectrograma) — seguir o esquema do `demucs-web`/`htdemucs-web-onnx`: alimentar `mix [1,2,N]` e o espectrograma STFT quando o modelo exigir, executar as peças do modelo em ordem.
4. **Inferência**: `onnxruntime-web` `InferenceSession` com `executionProviders: ['webgpu','wasm']`; se GPU Conversion desligado, só `'wasm'`. Executar por segmento, atualizando progresso por segmento concluído (total = número de segmentos × (1 + shifts)).
5. **Overlap-add**: reconstruir os 4 stems com janela de Hann e crossfade configurável; reaplicar ganho de normalização e Output Gain; aplicar filtros de pós-processamento (filtros biquad em OfflineAudioContext).
6. **Saída**: stems em Float32 L/R → AudioBuffers para o player/mixer + codificação WAV/lamejs sob demanda no clique de download.
7. **Fallback DSP** (motor "Rápido"): sem IA — mid = (L+R)/2, side = (L−R)/2; vozes = mid filtrado na banda vocal com atenuação de side; instrumental = L+R com cancelamento de fase do centro (L + R invertido) mesclado proporcionalmente; karaokê = instrumental + side atenuado. Tudo com BiquadFilterNodes em OfflineAudioContext.
8. **Memória**: processar um arquivo por vez; liberar tensores (`tensor.dispose()`); se o arquivo for longo (>6 min) e WASM sem SAB, avisar sobre tempo maior.

## 7. REQUISITOS NÃO FUNCIONAIS

- Nenhum áudio trafega pela rede (registrar isso no console/log para auditoria); apenas o download do modelo.
- Processar sem travar a UI: inferência em loop com `await` entre segmentos (permite render de 30–60 fps) e pesos pesados em worker quando possível.
- Cache do modelo e das preferências (IndexedDB + Cache Storage) — segunda visita não baixa nada.
- Tratamento de erros amigável em PT-BR (ex.: "Memória insuficiente — tente Segment Size menor ou o motor Rápido").
- Código em TypeScript, componentes pequenos, sem `any` implícito, lint limpo.

## 8. ESTRUTURA SUGERIDA DE ARQUIVOS

```
src/
  app/            (layout, landing, página do app)
  components/     (PainelControles, FilaArquivos, Player, Waveform, Espectrograma, Mixer, CentralDownloads, LogConsole, LandingHero)
  lib/audio/      (decode.ts, dsp.ts, wav-encoder.ts, mp3-encoder.ts, pitch-shift.ts, time-stretch.ts)
  lib/inference/  (demucs-onnx.ts, janelamento.ts, overlap-add.ts, ensemble.ts, modelo-cache.ts)
  lib/store/      (zustand ou context: fila, configurações, estado de processamento)
  workers/        (inference.worker.ts se aplicável)
```

## 9. CRITÉRIOS DE ACEITAÇÃO (teste antes de entregar)

1. Carregar um MP3 estéreo de 3 min arrastando para a janela — aparece na fila com duração correta.
2. Com o motor Rápido (DSP): "Iniciar Processamento" conclui em segundos e o player toca "Original", "Vozes" e "Instrumental" alternando ao vivo sem reiniciar o tempo.
3. Com o motor IA: o modal da Central de Downloads baixa o modelo com progresso, o modelo fica em cache (recarregar a página não baixa de novo), e a separação 4-stem roda com barra de progresso real por segmento.
4. O stem de vozes exportado em WAV abre em qualquer player e tem a duração exata do original (±0,1 s).
5. Modo Amostra 30 s processa só 30 s. Ganho de Saída +6 dB é audível no export.
6. Nenhum erro no console em Chrome/Edge desktop; fallback WASM funciona simulando navegador sem WebGPU.
7. Interface 100% em PT-BR, tema escuro fiel ao UVR5, usável em tela de 1280 px e no celular.

## 10. COMO COMEÇAR

Entregue o app completo e funcional. Ordem de construção sugerida: (1) landing + layout do app com o painel de controles fiel à seção 5; (2) pipeline de áudio com o motor Rápido (DSP) funcionando de ponta a ponta (processar → player A/B → export WAV); (3) integração ONNX/WebGPU com download e cache do modelo; (4) ensemble, ferramentas extras e export MP3; (5) refinamento visual e responsividade. Explique ao final: como rodar localmente e por que os headers COOP/COEP são necessários.
