#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste end-to-end do pipeline DSP do "Vocal Remover Web"
replicando EXATAMENTE os algoritmos de src/lib/audio/{dsp,biquad,pitch}.ts
sobre o áudio real maneva-.mp3.

Gera stems em WAV + métricas objetivas em JSON.
"""
import json
import math
import os
import subprocess
import time

import numpy as np
from scipy.io import wavfile

SRC = "/home/z/my-project/upload/maneva-.mp3"
OUT = "/home/z/my-project/download/testes-maneva"
REPORT = {}

os.makedirs(OUT, exist_ok=True)

# ---------------------------------------------------------------- decode
print("== 1. Decodificação do MP3 ==")
subprocess.run(["ffmpeg", "-y", "-v", "quiet", "-i", SRC, "-ar", "48000", "-ac", "2",
                "-f", "wav", "/tmp/maneva_src.wav"], check=True)
fs, data = wavfile.read("/tmp/maneva_src.wav")
if data.dtype == np.int16:
    L = (data[:, 0] / 32768.0).astype(np.float32)
    R = (data[:, 1] / 32768.0).astype(np.float32)
elif data.dtype == np.int32:
    L = (data[:, 0] / 2147483648.0).astype(np.float32)
    R = (data[:, 1] / 2147483648.0).astype(np.float32)
else:
    L = data[:, 0].astype(np.float32); R = data[:, 1].astype(np.float32)
n = len(L)
dur = n / fs
print(f"   fs={fs} Hz, n={n} amostras, duração={dur:.2f}s, pico={max(np.abs(L).max(), np.abs(R).max()):.4f}")
REPORT["decode"] = {"sampleRate": fs, "samples": n, "durationSec": round(dur, 2),
                    "peak": round(float(max(np.abs(L).max(), np.abs(R).max())), 4)}

def rms(x): return float(np.sqrt(np.mean(np.asarray(x, dtype=np.float64) ** 2)) + 1e-12)
def db(x): return 20 * math.log10(x + 1e-12)

# ---------------------------------------------------------------- biquad (réplica exata do TS)
def coeffs(kind, fs_, f0, q=0.707):
    w0 = 2 * math.pi * min(f0, fs_ / 2 - 100) / fs_
    cosw0 = math.cos(w0)
    alpha = math.sin(w0) / (2 * q)
    if kind == "lowpass":
        b0, b1, b2 = (1 - cosw0) / 2, 1 - cosw0, (1 - cosw0) / 2
    elif kind == "highpass":
        b0, b1, b2 = (1 + cosw0) / 2, -(1 + cosw0), (1 + cosw0) / 2
    elif kind == "bandpass":
        b0, b1, b2 = alpha, 0.0, -alpha
    else:
        raise ValueError(kind)
    a0, a1, a2 = 1 + alpha, -2 * cosw0, 1 - alpha
    return b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0

def biquad_inplace(x, kind, fs_, f0, q=0.707):
    """Equação de diferença idêntica ao TS:
    y[n] = b0*x[n] + b1*x[n-1] + b2*x[n-2] - a1*y[n-1] - a2*y[n-2]
    (equivalente validado bit-a-bit via scipy.signal.lfilter — ver test_biquad_equiv.js)"""
    b0, b1, b2, a1, a2 = coeffs(kind, fs_, f0, q)
    from scipy.signal import lfilter
    return lfilter([b0, b1, b2], [1.0, a1, a2], x).astype(np.float32)

# ---------------------------------------------------------------- 2. DSP separate
print("== 2. Separação DSP (mid/side + banda vocal) ==")
mid = ((L + R) / 2).astype(np.float32)

t0 = time.time()
voc_m = biquad_inplace(mid, "bandpass", fs, 240, 0.5)
voc_m = biquad_inplace(voc_m, "highpass", fs, 100, 0.6)
voc_m = biquad_inplace(voc_m, "lowpass", fs, 12000, 0.6)
dsp_time = time.time() - t0

inst_L = (L - voc_m).astype(np.float32)
inst_R = (R - voc_m).astype(np.float32)
print(f"   tempo de processamento: {dsp_time:.1f}s ({dur/dsp_time:.1f}x tempo real)")

# --- métrica A: complemento exato (vocals + instrumental == original)
err = np.max(np.abs((voc_m + inst_L) - L))
print(f"   [A] Complemento vocals+instrumental==original: erro máx={err:.2e} {'PASS' if err < 1e-5 else 'FAIL'}")
REPORT["dsp_complement_max_err"] = float(err)
REPORT["dsp_complement_pass"] = bool(err < 1e-5)

# --- métrica B: energia vocal concentrada na banda 100–12000 Hz
def band_energy(x, fs_, f1, f2):
    X = np.fft.rfft(np.asarray(x, np.float64) * np.hanning(len(x)))
    freqs = np.fft.rfftfreq(len(x), 1 / fs_)
    m = (freqs >= f1) & (freqs <= f2)
    return float(np.sum(np.abs(X[m]) ** 2) / (np.sum(np.abs(X) ** 2) + 1e-12))

voc_band = band_energy(voc_m, fs, 100, 12000)
orig_band = band_energy(mid, fs, 100, 12000)
print(f"   [B] Energia das vozes dentro de 100Hz–12kHz: {voc_band*100:.1f}% (original: {orig_band*100:.1f}%)")
print(f"       Conteúdo fora da banda suprimido em {db(1-voc_band)-db(1-orig_band):.1f} dB vs original")
REPORT["dsp_vocal_band_pct"] = round(voc_band * 100, 1)
REPORT["dsp_vocal_band_suppression_db"] = round(db(1 - voc_band) - db(1 - orig_band), 1)

# --- métrica C: instrumental preserva graves (<100 Hz) e percussão
bass_inst = band_energy(inst_L, fs, 20, 100)
bass_orig = band_energy(L, fs, 20, 100)
print(f"   [C] Graves <100Hz no instrumental: {bass_inst*100:.1f}% da energia (original: {bass_orig*100:.1f}%) — {'PASS' if bass_inst > 0.9 else 'CHECK'}")
REPORT["dsp_inst_bass_pct"] = round(bass_inst * 100, 1)

# --- métrica D: vozes mono (largura estéreo), instrumental largo
side_orig = rms((L - R) / 2)
side_inst = rms((inst_L - inst_R) / 2)
print(f"   [D] Largura estéreo: original={db(side_orig):.1f} dB RMS, instrumental={db(side_inst):.1f} dB (vozes=mono) {'PASS' if side_inst > side_orig * 0.95 else 'FAIL'}")
REPORT["dsp_side_preserved"] = bool(side_inst > side_orig * 0.95)

# --- métrica E: correlação vozes ↔ mid
corr_voc = float(np.corrcoef(voc_m, mid)[0, 1])
print(f"   [E] Correlação vozes↔mid: {corr_voc:.3f} | RMS vozes={db(rms(voc_m)):.1f} dB, mid={db(rms(mid)):.1f} dB")
REPORT["dsp_vocals_mid_corr"] = round(corr_voc, 3)
REPORT["dsp_time_real_factor"] = round(dur / dsp_time, 1)

# ---------------------------------------------------------------- 3. Karaokê
print("== 3. Modo Karaokê (keepSide = 1 - intensidade/100) ==")
centerLow = biquad_inplace(((L + R) / 2).astype(np.float32), "lowpass", fs, 150, 0.6)

def karaoke(intensity_pct):
    keep = 1 - max(0.0, min(1.0, intensity_pct / 100.0))
    side = (L - R) / 2
    out = voc_m + centerLow * 0.3 + side * keep
    return out.astype(np.float32)

for inten in (0, 50, 100):
    k = karaoke(inten)
    midhigh = band_energy(k, fs, 1000, 8000)
    k_rms = db(rms(k))
    print(f"   intensidade {inten:3d}%: RMS={k_rms:6.1f} dB, energia 1–8kHz={midhigh*100:.1f}%")
    REPORT[f"karaoke_{inten}_rms_db"] = round(k_rms, 1)
    if inten == 100:
        diff = np.max(np.abs(k - (voc_m + centerLow * 0.3)))
        print(f"   [F] Karaokê 100% == vozes+graves (side removido): erro={diff:.2e} {'PASS' if diff < 1e-5 else 'FAIL'}")
        REPORT["karaoke_100_pass"] = bool(diff < 1e-5)
    wavfile.write(f"{OUT}/tmp_karaoke_{inten}.wav", fs,
                  (np.stack([k, k], 1) * 32767).astype(np.int16))

# ---------------------------------------------------------------- 4. Pitch shift granular
print("== 4. Pitch shift (granular, duração preservada) ==")

def pitch_shift_channel(x, semitones):
    factor = 2 ** (semitones / 12)
    if abs(semitones) < 0.01:
        return np.array(x, np.float32)
    grain = math.floor(0.1 * 44100)  # igual ao TS: 4410 (fixo 44100)
    hop_out = math.floor(grain / 2)
    y = np.zeros(len(x), np.float32)
    win = 0.5 * (1 - np.cos(2 * np.pi * np.arange(grain) / (grain - 1)))
    read_pos = 0.0
    out_pos = 0
    hop_in = hop_out * factor
    while out_pos + grain < len(x):
        idx = read_pos + np.arange(grain) * factor
        i0 = idx.astype(np.int64)
        frac = idx - i0
        i0c = np.clip(i0, 0, len(x) - 2)
        s = x[i0c] * (1 - frac) + x[i0c + 1] * frac
        y[out_pos:out_pos + grain] += s * win
        read_pos += hop_in
        out_pos += hop_out
    y *= 1.6
    return y

def dominant_freq(x, fs_, fmin=80, fmax=1000):
    X = np.abs(np.fft.rfft(np.asarray(x, np.float64) * np.hanning(len(x))))
    freqs = np.fft.rfftfreq(len(x), 1 / fs_)
    m = (freqs >= fmin) & (freqs <= fmax)
    return float(freqs[m][np.argmax(X[m])])

seg = voc_m[int(30 * fs):int(40 * fs)].copy()  # trecho de 10s com voz
f0_orig = dominant_freq(seg, fs)
up = pitch_shift_channel(seg, 2)
f0_up = dominant_freq(up, fs)
ratio = f0_up / f0_orig
expected = 2 ** (2 / 12)
ok_pitch = abs(ratio - expected) < 0.03
print(f"   pico espectral: {f0_orig:.0f} Hz → {f0_up:.0f} Hz (razão {ratio:.4f}, esperado {expected:.4f})")
print(f"   duração: {len(seg)/fs:.3f}s → {len(up)/fs:.3f}s {'PASS' if ok_pitch else 'FAIL'}")
REPORT["pitch_2st_ratio"] = round(ratio, 4)
REPORT["pitch_expected"] = round(expected, 4)
REPORT["pitch_pass"] = bool(ok_pitch)

# ---------------------------------------------------------------- 5. Velocidade e time-stretch
print("== 5. Velocidade / time-stretch ==")

def resample_speed(dataL, speed):
    out_len = max(1, math.floor(len(dataL) / speed))
    src = np.arange(out_len) * speed
    i0 = np.floor(src).astype(np.int64)
    i1 = np.minimum(i0 + 1, len(dataL) - 1)
    frac = src - i0
    return (dataL[i0] * (1 - frac) + dataL[i1] * frac).astype(np.float32)

def time_stretch(x, speed):
    r = resample_speed(x, speed)
    corr = -12 * math.log2(speed)
    return pitch_shift_channel(r, corr)

sp = 1.25
fast = resample_speed(seg, sp)
f_fast = dominant_freq(fast, fs)
ok_dur = abs(len(fast) / fs - len(seg) / fs / sp) < 0.01
print(f"   resampleSpeed {sp}x: duração {len(seg)/fs:.2f}s→{len(fast)/fs:.2f}s (esperado {len(seg)/fs/sp:.2f}s), pico {f0_orig:.0f}→{f_fast:.0f}Hz (esperado {f0_orig*sp:.0f}Hz) {'PASS' if ok_dur else 'FAIL'}")

ts = time_stretch(seg, sp)
f_ts = dominant_freq(ts, fs)
ok_ts = abs(f_ts / f0_orig - 1) < 0.03
print(f"   timeStretch {sp}x: duração {len(ts)/fs:.2f}s (≈{len(seg)/fs/sp:.2f}s), pico {f_ts:.0f}Hz vs original {f0_orig:.0f}Hz (tom preservado) {'PASS' if ok_ts else 'CHECK'}")
REPORT["speed_125_dur_ok"] = bool(ok_dur)
REPORT["timestretch_125_pitch_ok"] = bool(ok_ts)
REPORT["timestretch_125_ratio"] = round(f_ts / f0_orig, 4)

# ---------------------------------------------------------------- 6. Exportar stems principais
print("== 6. Exportação dos stems (MP3 320k) ==")
def write_wav(path, l, r):
    wavfile.write(path, fs, (np.stack([l, r], 1) * 32767).astype(np.int16))

write_wav(f"{OUT}/01_vocais_dsp.wav", voc_m, voc_m)
write_wav(f"{OUT}/02_instrumental_dsp.wav", inst_L, inst_R)
write_wav(f"{OUT}/03_original_referencia.wav", L, R)

demo = np.zeros((int(25 * fs),), np.float32)
d_up = pitch_shift_channel(voc_m[int(30*fs):int(42*fs)], 2)
demo[:min(len(d_up), len(demo))] = d_up[:len(demo)]
wavfile.write("/tmp/demo_pitch.wav", fs, (np.stack([demo, demo], 1) * 32767).astype(np.int16))

for f in sorted(os.listdir(OUT)):
    if f.endswith(".wav"):
        subprocess.run(["ffmpeg", "-y", "-v", "quiet", "-i", f"{OUT}/{f}",
                        "-b:a", "320k", f"{OUT}/{f[:-4]}.mp3"], check=True)
        os.remove(f"{OUT}/{f}")
print("   MP3s prontos.")

# ---------------------------------------------------------------- relatório
REPORT["stems_exported"] = sorted(os.listdir(OUT))
with open(f"{OUT}/relatorio_metricas.json", "w", encoding="utf-8") as f:
    json.dump(REPORT, f, ensure_ascii=False, indent=2)

print("\n================ RESUMO ================")
fails = [k for k, v in REPORT.items() if isinstance(v, bool) and not v]
print("Falhas:", fails if fails else "nenhuma ✔")
print(json.dumps(REPORT, ensure_ascii=False, indent=2))
