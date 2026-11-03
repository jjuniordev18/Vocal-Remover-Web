'use client';

import { useEffect, useRef, useState } from 'react';
import type { StereoData } from '@/lib/types';

/** FFT radix-2 iterativa (in-place, arrays de re/im). */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const uRe = re[i + k], uIm = im[i + k];
        const vRe = re[i + k + len / 2] * curRe - im[i + k + len / 2] * curIm;
        const vIm = re[i + k + len / 2] * curRe + im[i + k + len / 2] * curIm;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

/** Colormap tipo "magma" aproximado (t: 0..1 → rgb). */
function magma(t: number): [number, number, number] {
  const stops: Array<[number, [number, number, number]]> = [
    [0, [8, 6, 25]],
    [0.25, [80, 18, 123]],
    [0.5, [182, 54, 121]],
    [0.75, [251, 136, 97]],
    [1, [252, 253, 191]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const f = (t - t0) / (t1 - t0);
      return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
    }
  }
  return stops[stops.length - 1][1];
}

const FFT_SIZE = 1024;

/** Espectrograma em escala log com render progressivo. */
export function Spectrogram({ data, height = 220 }: { data: StereoData | null; height?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);
  const [w, setW] = useState(800);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data || data.left.length === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0b0c14';
    ctx.fillRect(0, 0, w, height);

    const n = data.left.length;
    const mono = new Float32Array(n);
    for (let i = 0; i < n; i++) mono[i] = (data.left[i] + data.right[i]) / 2;

    const hop = Math.max(FFT_SIZE / 2, Math.floor(n / Math.min(1600, w)));
    const cols = Math.floor((n - FFT_SIZE) / hop);
    const half = FFT_SIZE / 2;
    const win = new Float32Array(FFT_SIZE);
    for (let i = 0; i < FFT_SIZE; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));

    let col = 0;
    let cancelled = false;
    const re = new Float32Array(FFT_SIZE);
    const im = new Float32Array(FFT_SIZE);

    const renderChunk = () => {
      if (cancelled) return;
      const endCol = Math.min(cols, col + 24);
      for (; col < endCol; col++) {
        const off = col * hop;
        for (let i = 0; i < FFT_SIZE; i++) {
          re[i] = (mono[off + i] ?? 0) * win[i];
          im[i] = 0;
        }
        fft(re, im);
        const px = (col / Math.max(1, cols - 1)) * w;
        for (let yBin = 0; yBin < height; yBin++) {
          // escala log: bin 1..half mapeado no canvas
          const t = yBin / height;
          const bin = Math.floor(Math.pow(half - 1, t) + 1);
          // normalização de amplitude: 2·|X|/Σw (janela Hann → Σw = N/2) → senoide em escala cheia = 1.0
          const mag = Math.hypot(re[bin], im[bin]) * (4 / FFT_SIZE);
          const db = 20 * Math.log10(mag + 1e-9);
          const norm = Math.max(0, Math.min(1, (db + 80) / 80));
          const [r, g, b] = magma(norm);
          ctx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
          const y = height - 1 - yBin;
          ctx.fillRect(px, y, Math.ceil(w / cols) + 1, 1);
        }
      }
      setProgress(col / Math.max(1, cols));
      if (col < cols) {
        requestAnimationFrame(renderChunk);
      }
    };
    requestAnimationFrame(renderChunk);

    return () => {
      cancelled = true;
    };
  }, [data, w, height]);

  return (
    <div ref={wrapRef} className="relative w-full overflow-hidden rounded-md border border-[var(--line-strong)] bg-[#0b0c14]" style={{ height }}>
      <canvas ref={canvasRef} className="block h-full w-full" />
      {data && progress < 1 && (
        <div className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-0.5 text-[10px] text-white">
          Renderizando espectrograma… {Math.round(progress * 100)}%
        </div>
      )}
      {!data && (
        <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center">
          <div aria-hidden className="flex items-end gap-1.5">
            {[12, 26, 16, 34, 20, 30, 14].map((h, i) => (
              <span
                key={i}
                className="bar-dance w-1.5 rounded-sm bg-gradient-to-t from-[var(--accent)]/70 to-[#2dd4bf]/70 motion-reduce:animate-none"
                style={{
                  height: h,
                  opacity: 0.85,
                  animationDelay: `${(i * 0.13).toFixed(2)}s`,
                  animationDuration: '1.4s',
                }}
              />
            ))}
          </div>
          <p className="text-[12.5px] font-medium text-[var(--text-4)]">O espectrograma aparece aqui</p>
          <p className="max-w-sm text-[11px] leading-snug text-[var(--text-6)]">
            Carregue uma música na fila — o mapa de frequências (graves embaixo, agudos em cima) é desenhado
            em tempo real a partir do áudio selecionado.
          </p>
        </div>
      )}
      <span className="pointer-events-none absolute right-2 top-1.5 rounded bg-black/50 px-1.5 py-0.5 text-[10px] text-[#c8cad8]">20 Hz → 20 kHz (log)</span>
    </div>
  );
}
