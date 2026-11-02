// Validação de equivalência: executa o biquad EXATO de src/lib/audio/biquad.ts
// sobre um sinal de teste e salva o resultado para comparação com scipy.lfilter.
const fs = require('fs');

// ===== cópia exata de src/lib/audio/biquad.ts =====
function coeffs(type, fs, f0, q = 0.707) {
  const w0 = (2 * Math.PI * Math.min(f0, fs / 2 - 100)) / fs;
  const cosw0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lowpass': { b0 = (1 - cosw0) / 2; b1 = 1 - cosw0; b2 = (1 - cosw0) / 2; break; }
    case 'highpass': { b0 = (1 + cosw0) / 2; b1 = -(1 + cosw0); b2 = (1 + cosw0) / 2; break; }
    case 'bandpass': { b0 = alpha; b1 = 0; b2 = -alpha; break; }
  }
  a0 = 1 + alpha; a1 = -2 * cosw0; a2 = 1 - alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}
function biquadInPlace(x, type, fs, f0, q = 0.707) {
  const c = coeffs(type, fs, f0, q);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xn = x[i];
    const yn = c.b0 * xn + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = xn; y2 = y1; y1 = yn;
    x[i] = yn;
  }
  return x;
}
// ===== fim da cópia =====

// sinal de teste determinístico (mesmo do Python)
const N = 20000;
const fsRate = 48000;
const x = new Float32Array(N);
for (let i = 0; i < N; i++) {
  x[i] = Math.sin(2 * Math.PI * 220 * i / fsRate) * 0.5
       + Math.sin(2 * Math.PI * 3000 * i / fsRate) * 0.3
       + Math.sin(i * 0.0007) * 0.2;
}

const results = {};
for (const [name, type, f0, q] of [
  ['bandpass_240_q050', 'bandpass', 240, 0.5],
  ['highpass_100_q060', 'highpass', 100, 0.6],
  ['lowpass_12000_q060', 'lowpass', 12000, 0.6],
  ['lowpass_150_q060', 'lowpass', 150, 0.6],
]) {
  const y = biquadInPlace(Float32Array.from(x), type, fsRate, f0, q);
  results[name] = Array.from(y);
}
fs.writeFileSync('/tmp/biquad_ts_output.json', JSON.stringify(results));
console.log('OK: saídas do biquad TS gravadas em /tmp/biquad_ts_output.json');
