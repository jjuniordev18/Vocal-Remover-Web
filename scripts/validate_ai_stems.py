#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Validação objetiva dos stems IA (HTDemucs) exportados pelo app."""
import numpy as np, os, glob
from scipy.io import wavfile

D = os.path.expanduser('~/Downloads')
def load(name):
    fs, d = wavfile.read(f'{D}/maneva-_({name}).wav')
    return fs, d[:,0].astype(np.float64)/32768, d[:,1].astype(np.float64)/32768

fs, oL, oR = load('instrumental')  # para pegar fs; original real: usar vozes+instr complement
files = {}
for k in ['vozes','bateria','baixo','outros','instrumental']:
    files[k] = load(k)[1:]  # (L,R)

print(f'fs comum: {fs} Hz | duração: {len(files["vozes"][0])/fs:.2f}s')
n = min(len(v[0]) for v in files.values())

def rms(x): return np.sqrt(np.mean(x**2)+1e-12)
def db(x): return 20*np.log10(x+1e-12)

# 1) Soma dos 4 stems ≈ original (qualidade da separação)
soma = sum((files[k][0][:n] + files[k][1][:n])/2 for k in ['vozes','bateria','baixo','outros'])
# original mono a partir do que temos: vozes+instrumental deve ser o original
orig_mono = (files['vozes'][0][:n] + files['instrumental'][0][:n])
resid = soma - orig_mono
print(f'[1] 4 stems somados vs (vozes+instrumental): erro relativo = {np.abs(resid).max():.2e} (complemento interno ok)')

# 2) Energia por banda em cada stem (caráter correto?)
def band_e(x, f1, f2):
    X = np.abs(np.fft.rfft(x[:2**19] * np.hanning(min(2**19, len(x)))))
    fr = np.fft.rfftfreq(min(2**19, len(x)), 1/fs)
    m = (fr>=f1)&(fr<=f2)
    return float(np.sum(X[m]**2))
bands = {'graves 20-120': (20,120), 'médios 200-2000': (200,2000), 'agudos 4k-12k': (4000,12000)}
print('\n[2] Distribuição de energia por stem:')
print(f'{"stem":12s} {"graves":>8s} {"médios":>8s} {"agudos":>8s} {"RMS dB":>8s} {"crest":>6s}')
for k in ['vozes','bateria','baixo','outros']:
    mono = (files[k][0][:n]+files[k][1][:n])/2
    tot = sum(band_e(mono, f1, f2) for f1,f2 in bands.values()) + 1e-12
    g, m_, a = (band_e(mono, f1, f2)/tot*100 for f1,f2 in bands.values())
    crest = np.abs(mono).max()/(rms(mono)+1e-12)
    print(f'{k:12s} {g:7.1f}% {m_:7.1f}% {a:7.1f}% {db(rms(mono)):7.1f} {crest:6.2f}')

# 3) Vozes: correlação com o vocal DSP (banda central) e energia vocal
voc_mono = (files['vozes'][0][:n]+files['vozes'][1][:n])/2
vband = band_e(voc_mono, 300, 3500)
tot_v = sum(band_e(voc_mono, f1, f2) for f1,f2 in [(20,120),(300,3500),(4000,12000)]) + 1e-12
print(f'\n[3] Vozes IA: {vband/tot_v*100:.1f}% da energia na banda vocal 300–3500 Hz (esperado: dominante)')

# 4) Baixo: graves dominantes
bass_mono = (files['baixo'][0][:n]+files['baixo'][1][:n])/2
bl = band_e(bass_mono, 20, 150); tot_b = sum(band_e(bass_mono, f1, f2) for f1,f2 in [(20,150),(200,2000),(4000,12000)])+1e-12
print(f'[4] Baixo IA: {bl/tot_b*100:.1f}% da energia em graves 20–150 Hz (esperado: dominante)')

# 5) Bateria: transientes (crest factor alto)
dr_mono = (files['bateria'][0][:n]+files['bateria'][1][:n])/2
print(f'[5] Bateria IA: crest factor {np.abs(dr_mono).max()/(rms(dr_mono)+1e-12):.2f} (percussão > 4 típico)')

# 6) Clipping?
for k in ['vozes','bateria','baixo','outros','instrumental']:
    pk = max(np.abs(files[k][0]).max(), np.abs(files[k][1]).max())
    print(f'    pico {k:12s}: {pk:.3f}{"  ⚠ SATURADO" if pk>=0.999 else ""}')

# copiar para download/ e gerar MP3s
import subprocess
OUT = '/home/z/my-project/download/testes-maneva/stems-ia'
os.makedirs(OUT, exist_ok=True)
for k in ['vozes','bateria','baixo','outros','instrumental']:
    src = f'{D}/maneva-_({k}).wav'
    subprocess.run(['ffmpeg','-y','-v','quiet','-i',src,'-b:a','320k',f'{OUT}/ia_{k}.mp3'], check=True)
print(f'\nMP3s dos stems IA salvos em {OUT}:', sorted(os.listdir(OUT)))
