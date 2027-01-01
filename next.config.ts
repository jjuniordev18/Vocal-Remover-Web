import type { NextConfig } from "next";

// ---------------------------------------------------------------------------
// Headers de segurança (todas as rotas)
//
// CSP calibrada para o que o app realmente faz:
// - script 'unsafe-inline': o Next injeta script inline (runtime/tema) sem
//   nonce neste setup; 'wasm-unsafe-eval': compilar o WASM do ONNX Runtime.
// - script/connect para cdn.jsdelivr.net: os .mjs/.wasm do onnxruntime-web
//   são carregados dinamicamente de um diretório no jsDelivr
//   (ort.env.wasm.wasmPaths em src/lib/inference/demucs.ts). Como são
//   arquivos buscados em runtime a partir de um diretório — não tags
//   <script> com URL fixa no HTML — SRI (integrity) não se aplica aqui.
// - connect para huggingface.co / *.hf.co: download do modelo HTDemucs e,
//   se o usuário usar letras, do Whisper (transformers.js); o HF redireciona
//   os arquivos grandes para hosts *.hf.co. São, com o jsDelivr, os únicos
//   hosts externos do app — o áudio nunca sai do dispositivo.
// - worker blob: o ONNX Runtime/transformers.js criam workers a partir de
//   blob:; img/media blob: data: são as prévias e o player locais.
// - Sem COEP require-corp de propósito: quebraria os downloads externos
//   acima (HF/jsDelivr não mandam CORP). O app já roda single-thread
//   (numThreads = 1), então não precisa de crossOriginIsolation.
// - Em dev, 'unsafe-eval' entra só para o HMR/React Refresh do Next.
const isDev = process.env.NODE_ENV === "development";

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net blob:${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self' https://huggingface.co https://*.hf.co https://cdn.jsdelivr.net",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  // Câmera, geolocalização, pagamento e USB desligados. O microfone é
  // liberado SÓ para o próprio site (Fase 3, gravar a voz): a lista vazia
  // anterior bloqueava até a própria página, sem pedir permissão.
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(self), geolocation=(), payment=(), usb=()",
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // Permite acesso via domínio de preview sem aviso de cross-origin no dev
  allowedDevOrigins: ["preview-chat-3eafe37a-5c5f-4ad9-bd96-84b8433c0e67.space-z.ai"],
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  async redirects() {
    return [{ source: "/studio", destination: "/app", permanent: true }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
