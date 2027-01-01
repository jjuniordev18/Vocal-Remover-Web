# Avisos de terceiros (Third-Party Notices)

O código deste projeto é MIT (ver [LICENSE](LICENSE)). Ele usa os componentes
abaixo, cada um sob a sua própria licença. Os modelos de IA **não** vêm no
repositório: são baixados pelo navegador do usuário, direto da fonte, e ficam
em cache local.

## ⚠️ Atenção: pesos do HTDemucs (uso comercial precisa de avaliação)

O **código** do Demucs/HTDemucs é MIT, mas os **pesos pré-treinados não são
cobertos por essa licença**: segundo o mantenedor do projeto
(facebookresearch/demucs, issue #327), os pesos são *"provided only for
scientific purposes"* (fornecidos apenas para fins científicos). Além disso, o
repositório `timcsy/demucs-web-onnx` no Hugging Face — de onde este app baixa
o modelo ONNX — **não publica licença**.

Na prática: **antes de qualquer uso comercial ou monetizado do motor de IA**
(anúncios, assinatura, venda), é preciso avaliar/obter licença dos pesos ou
trocar o modelo. Não presuma que os pesos são MIT.

## Componentes

| Componente | Uso neste app | Licença |
|---|---|---|
| [Demucs / HTDemucs](https://github.com/facebookresearch/demucs) (Meta Platforms) | Arquitetura e código da separação de fontes | MIT (código); pesos: ver aviso acima |
| `timcsy/demucs-web-onnx` (Hugging Face) | Export ONNX do modelo baixado pelo navegador | Sem licença publicada; pesos: ver aviso acima |
| `demucs-web` (timcsy) | Execução do HTDemucs no navegador | MIT |
| `onnxruntime-web` (Microsoft) | Runtime ONNX (WebGPU/WASM), arquivos WASM via jsDelivr | MIT |
| `@huggingface/transformers` | Pipeline do Whisper no navegador | Apache-2.0 |
| [Whisper](https://github.com/openai/whisper) (OpenAI) | Transcrição de letras (código e pesos) | MIT |
| `onnx-community/whisper-*_timestamped` (Hugging Face) | Exports ONNX do Whisper baixados pelo navegador | Apache-2.0 (model cards) |
| `@breezystack/lamejs` | Codificação MP3 na exportação | LGPL-3.0 |
| [`@soundtouchjs/audio-worklet`](https://github.com/cutterbl/SoundTouchJS) 2.1.1 (Steve 'Cutter' Blades) | Tom (pitch) e tempo no player e na exportação, via AudioWorklet; carregado sob demanda, sem modificações | MPL-2.0 |
| `jszip` | Exportação em lote (.zip) | MIT ou GPL-3.0-or-later (usado sob a opção MIT) |
| Fontes Geist e Geist Mono (Vercel) | Tipografia, via `next/font` (self-hosted no build) | SIL Open Font License 1.1 (OFL-1.1) |

As demais dependências (Next.js, React, Radix UI, Tailwind CSS etc.) são
bibliotecas open source sob licenças permissivas (MIT/Apache-2.0, em geral);
os textos completos acompanham cada pacote em `node_modules/<pacote>/LICENSE`.
