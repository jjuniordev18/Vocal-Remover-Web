# Vocal-Remover-Web

Aplicação web para **remover o vocal de músicas** e gerar a versão instrumental, direto pelo navegador.

Aceita arquivos de áudio (MP3, WAV, FLAC, OGG, M4A, AAC) e vídeo **MP4/MOV** — do vídeo, só a faixa de áudio é extraída, no próprio navegador e sem upload (limites: 100 MB e 15 min por arquivo, 10 por vez).

## Tecnologia

- Next.js + TypeScript
- Tailwind CSS e componentes shadcn/ui
- Prisma para persistência de dados

## Como executar

```bash
npm install
npm run dev
```

Abre em http://localhost:3002 (porta deste projeto).

## Licença e créditos

Código sob licença MIT — ver [LICENSE](LICENSE). Componentes de terceiros
(Demucs/HTDemucs, ONNX Runtime Web, Whisper etc.) e o aviso sobre os pesos do
modelo estão em [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

---

**Autor:** Josué Gomes — Telecom & Engenharia de Software
[Site](https://jjuniordev18.github.io/Meu_Site/) · [GitHub](https://github.com/jjuniordev18) · [Blog CodeX // IA](https://jjuniordev18.github.io/codex-blog/)
