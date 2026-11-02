import { describe, expect, test } from 'bun:test';
import { planBoundaries, groupWordsIntoLines } from '../src/lib/whisper';
import { parseLyrics, toLrc } from '../src/lib/lyrics';

// ---------------------------------------------------------------- planBoundaries

describe('planBoundaries', () => {
  test('áudio curto → único segmento', () => {
    const mono = new Float32Array(16000 * 10); // 10 s
    const b = planBoundaries(mono);
    expect(b).toEqual([0, mono.length]);
  });

  test('áudio longo → corta nos vales de energia (silêncio)', () => {
    const fs = 16000;
    const total = fs * 60; // 60 s
    const mono = new Float32Array(total);
    // 3 blocos de 20 s com "fala", separados por 1 s de silêncio em t=20, 40
    for (let i = 0; i < total; i++) {
      const t = i / fs;
      const inSilence = (t > 19.9 && t < 21.1) || (t > 39.9 && t < 41.1);
      mono[i] = inSilence ? 0 : Math.sin(2 * Math.PI * 220 * t) * 0.5;
    }
    const b = planBoundaries(mono, 20);
    expect(b[0]).toBe(0);
    expect(b[b.length - 1]).toBe(total);
    expect(b.length).toBeGreaterThanOrEqual(3); // 0, ~20s, ~40s, 60s
    // os limites internos devem cair dentro do silêncio (t ≈ 20 e 40)
    const mid = b.slice(1, -1).map((x) => x / fs);
    expect(mid.some((t) => t > 19.5 && t < 21.5)).toBe(true);
    expect(mid.some((t) => t > 39.5 && t < 41.5)).toBe(true);
  });

  test('limites são estritamente crescentes', () => {
    const fs = 16000;
    const mono = new Float32Array(fs * 120).map(() => Math.random() * 0.3);
    const b = planBoundaries(mono);
    for (let i = 1; i < b.length; i++) expect(b[i]).toBeGreaterThan(b[i - 1]);
  });
});

// ---------------------------------------------------------- groupWordsIntoLines

describe('groupWordsIntoLines', () => {
  test('agrupa por pausas (>0,75 s) e limita comprimento', () => {
    const words = [
      { text: 'Eu', start: 1.0, end: 1.2 },
      { text: 'sei', start: 1.3, end: 1.5 },
      { text: 'que', start: 1.6, end: 1.8 },
      // pausa grande → novo verso
      { text: 'você', start: 3.0, end: 3.4 },
      { text: 'vai', start: 3.5, end: 3.7 },
    ];
    const lines = groupWordsIntoLines(words);
    expect(lines.length).toBe(2);
    expect(lines[0].text).toBe('Eu sei que');
    expect(lines[0].t).toBe(1.0);
    expect(lines[0].words?.length).toBe(3);
    expect(lines[1].text).toBe('você vai');
    expect(lines[1].t).toBe(3.0);
  });

  test('quebra linha longa mesmo sem pausa', () => {
    const words = Array.from({ length: 20 }, (_, i) => ({
      text: 'palavra',
      start: i * 0.3,
      end: i * 0.3 + 0.25,
    }));
    const lines = groupWordsIntoLines(words, 0.75, 46);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(l.text.length).toBeLessThanOrEqual(60);
  });

  test('lista vazia → nenhum verso', () => {
    expect(groupWordsIntoLines([])).toEqual([]);
  });
});

// --------------------------------------------------------------------- lrc A2

describe('letra com palavras → LRC melhorado', () => {
  test('emite tags <mm:ss.xx> por palavra e relê de volta', () => {
    const doc = {
      title: 'Teste',
      lines: [
        {
          t: 61.25,
          text: 'Eu sei',
          words: [
            { t: 61.25, text: 'Eu' },
            { t: 61.7, text: 'sei' },
          ],
        },
      ],
      offset: 0,
      hasTimes: true,
    };
    const lrc = toLrc(doc);
    expect(lrc).toContain('[01:01.25]<01:01.25>Eu <01:01.70>sei');
    // o parser de LRC ignora tags de palavra e recupera o texto da linha
    const back = parseLyrics(lrc);
    expect(back.lines.length).toBe(1);
    expect(back.lines[0].text).toBe('Eu sei');
    expect(back.lines[0].t).toBeCloseTo(61.25, 2);
  });
});
