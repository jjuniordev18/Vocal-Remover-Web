#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Compara saída do biquad TS real (Node) com scipy.signal.lfilter."""
import json
import math
import numpy as np
from scipy.signal import lfilter

with open("/tmp/biquad_ts_output.json") as f:
    ts_out = json.load(f)

fs = 48000

def coeffs(kind, f0, q=0.707):
    w0 = 2 * math.pi * min(f0, fs / 2 - 100) / fs
    cosw0 = math.cos(w0)
    alpha = math.sin(w0) / (2 * q)
    if kind == "lowpass":
        b0, b1, b2 = (1 - cosw0) / 2, 1 - cosw0, (1 - cosw0) / 2
    elif kind == "highpass":
        b0, b1, b2 = (1 + cosw0) / 2, -(1 + cosw0), (1 + cosw0) / 2
    else:
        b0, b1, b2 = alpha, 0.0, -alpha
    a0, a1, a2 = 1 + alpha, -2 * cosw0, 1 - alpha
    return b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0

N = 20000
x = (np.sin(2 * np.pi * 220 * np.arange(N) / fs) * 0.5
     + np.sin(2 * np.pi * 3000 * np.arange(N) / fs) * 0.3
     + np.sin(np.arange(N) * 0.0007) * 0.2).astype(np.float32)

params = {
    "bandpass_240_q050": ("bandpass", 240, 0.5),
    "highpass_100_q060": ("highpass", 100, 0.6),
    "lowpass_12000_q060": ("lowpass", 12000, 0.6),
    "lowpass_150_q060": ("lowpass", 150, 0.6),
}

all_ok = True
for name, (kind, f0, q) in params.items():
    b0, b1, b2, a1, a2 = coeffs(kind, f0, q)
    y_py = lfilter([b0, b1, b2], [1.0, a1, a2], x).astype(np.float32)
    y_ts = np.array(ts_out[name], dtype=np.float32)
    diff = float(np.max(np.abs(y_py - y_ts)))
    ok = diff < 1e-6
    all_ok &= ok
    print(f"{name:22s} diff máx TS vs Python = {diff:.3e}  {'PASS ✔' if ok else 'FAIL ✘'}")

print("\nEQUIVALÊNCIA MATEMÁTICA TOTAL:" , "PASS ✔ — réplica Python = código do app" if all_ok else "FAIL")
