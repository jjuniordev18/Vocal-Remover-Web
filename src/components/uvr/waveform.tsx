'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Peaks, VariantKey } from '@/lib/types';
import { VARIANT_COLORS, fmtTime } from '@/lib/types';
import { computePeaks, peaksExtent } from '@/lib/audio/peaks';

interface Props {
  peaks: Peaks | null;
  originalPeaks: Peaks | null;
  variant: VariantKey;
  duration: number;
  position: number; // segundos
  onSeek: (sec: number) => void;
  height?: number;
}

/** Desenha waveform em canvas com fundo do original (apagado) e playhead. */
export function Waveform({ peaks, originalPeaks, variant, duration, position, onSeek, height = 110 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);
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
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, height);

    const mid = height / 2;

    // fundo: original bem apagado
    if (originalPeaks) {
      const ext = peaksExtent(originalPeaks);
      ctx.fillStyle = 'rgba(139,143,163,0.28)';
      const per = originalPeaks.min.length / w;
      for (let x = 0; x < w; x++) {
        const p = Math.floor(x * per);
        const mn = originalPeaks.min[p] / ext;
        const mx = originalPeaks.max[p] / ext;
        ctx.fillRect(x, mid - mx * (height / 2 - 6), 1, Math.max(1, (mx - mn) * (height / 2 - 6)));
      }
    }

    // variante ativa
    if (peaks) {
      const ext = peaksExtent(peaks);
      ctx.fillStyle = VARIANT_COLORS[variant];
      const per = peaks.min.length / w;
      for (let x = 0; x < w; x++) {
        const p = Math.floor(x * per);
        const mn = peaks.min[p] / ext;
        const mx = peaks.max[p] / ext;
        const h = Math.max(1, (mx - mn) * (height / 2 - 6));
        ctx.fillRect(x, mid - mx * (height / 2 - 6), 1, h);
      }
    } else {
      ctx.fillStyle = 'var(--text-6)';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Sem waveform para esta variante', w / 2, mid);
    }

    // playhead
    if (duration > 0) {
      const px = (position / duration) * w;
      ctx.fillStyle = 'var(--text-1)';
      ctx.fillRect(px - 0.5, 0, 1.5, height);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(0, 0, px, height);
    }

    // hover
    if (hoverX != null) {
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fillRect(hoverX, 0, 1, height);
    }
  }, [peaks, originalPeaks, variant, duration, position, hoverX, w, height]);

  const seekFromEvent = (clientX: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || duration <= 0) return;
    onSeek(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * duration);
  };

  return (
    <div
      ref={wrapRef}
      className="relative w-full cursor-crosshair overflow-hidden rounded-md border border-[var(--line-strong)] bg-[var(--bg-inset)]"
      style={{ height }}
      onClick={(e) => seekFromEvent(e.clientX)}
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        setHoverX(e.clientX - rect.left);
      }}
      onMouseLeave={() => setHoverX(null)}
      role="slider"
      aria-label="Linha do tempo do áudio"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(position)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') onSeek(Math.min(duration, position + 5));
        if (e.key === 'ArrowLeft') onSeek(Math.max(0, position - 5));
      }}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      <span className="pointer-events-none absolute right-2 top-1.5 font-mono text-[10px] text-[var(--text-5)]">
        {fmtTime(position)} / {fmtTime(duration)}
      </span>
    </div>
  );
}

/** Helper: memoiza picos por variante (cálculo puro durante o render). */
export function usePeaks(
  data: { left: Float32Array; right: Float32Array; sampleRate: number } | null,
  key: string
): Peaks | null {
  return useMemo(() => {
    if (!data || data.left.length === 0) return null;
    return computePeaks(data);
  }, [data, key]);
}
