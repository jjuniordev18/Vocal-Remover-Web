#!/usr/bin/env python3
"""Codemod: substitui cores hex hardcoded por variáveis CSS de tema.
Roda sobre os componentes de UI do Vocal Remover Web."""
import glob
import re

REPL = {
    # fundos
    '#171821': 'var(--bg-base)',
    '#14151f': 'var(--bg-deep)',
    '#1e1f2b': 'var(--bg-elev)',
    '#1b1d29': 'var(--bg-elev2)',
    '#161722': 'var(--bg-inset)',
    '#232532': 'var(--bg-surface)',
    '#262939': 'var(--bg-hover)',
    '#282b3c': 'var(--bg-hover2)',
    '#2f3247': 'var(--bg-active)',
    '#2b2e42': 'var(--bg-active2)',
    # linhas / bordas
    '#2b2e40': 'var(--line)',
    '#313548': 'var(--line-strong)',
    '#33364a': 'var(--line-strong)',
    '#3d415a': 'var(--line-accent)',
    '#414664': 'var(--line-hover)',
    '#454a68': 'var(--line-hover)',
    '#4a4e66': 'var(--line-hover)',
    # textos
    '#e2e4ef': 'var(--text-1)',
    '#d7d9e6': 'var(--text-2)',
    '#c3c6d6': 'var(--text-2)',
    '#a5a9bd': 'var(--text-3)',
    '#8f93a8': 'var(--text-4)',
    '#6c7089': 'var(--text-5)',
    '#5b5f75': 'var(--text-6)',
    '#4b4f66': 'var(--text-6)',
    '#63667c': 'var(--karaoke-rest)',
    # acento verde
    '#4ade80': 'var(--accent)',
    '#5ee894': 'var(--accent-hover)',
    '#86efac': 'var(--accent-hover)',
    '#0d1117': 'var(--accent-fg)',
    '#101218': 'var(--accent-fg)',
    # overlay
    '#0d0e15': 'var(--overlay)',
    # status
    '#fbbf24': 'var(--warn)',
    '#f87171': 'var(--danger)',
    '#fca5a5': 'var(--danger-soft)',
    '#7f1d1d': 'var(--danger-border)',
    '#2a1a1a': 'var(--danger-bg)',
    # karaokê (texto cantado)
    '#ffffff': 'var(--text-1)',
}

FILES = (
    glob.glob('/home/z/my-project/src/components/uvr/*.tsx')
    + ['/home/z/my-project/src/app/page.tsx', '/home/z/my-project/src/app/layout.tsx']
)

total = 0
for path in FILES:
    with open(path, encoding='utf-8') as fh:
        src = fh.read()
    out = src
    n = 0
    for hexc, var in REPL.items():
        # hex aparece dentro de classes tailwind [#xxx] ou strings JS ('#xxx')
        if hexc in out:
            n += out.count(hexc)
            out = out.replace(hexc, var)
    if n:
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write(out)
        print(f'{path.split("/")[-1]:24s} {n:4d} substituições')
        total += n

print(f'TOTAL: {total}')
# sanity: cores restantes que NÃO deviam existir
for path in FILES:
    with open(path, encoding='utf-8') as fh:
        rest = re.findall(r'#[0-9a-fA-F]{6}\b', fh.read())
    if rest:
        from collections import Counter
        print('restantes', path.split('/')[-1], dict(Counter(rest)))
