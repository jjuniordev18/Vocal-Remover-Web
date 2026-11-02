#!/bin/bash
# Teste IA (HTDemucs) de ponta a ponta em call único — build de produção para economizar RAM.
cd /home/z/my-project
exec > /tmp/ai_test.log 2>&1

echo "=== [$(date +%H:%M:%S)] build de produção ==="
pkill -f "next dev" 2>/dev/null; pkill -f "next start" 2>/dev/null; sleep 2
npx next build > /tmp/build.log 2>&1 && echo "BUILD_OK" || { echo "BUILD_FALHOU"; tail -20 /tmp/build.log; exit 1; }

echo "=== [$(date +%H:%M:%S)] start produção ==="
setsid nohup npx next start -p 3000 > /tmp/nextstart.log 2>&1 < /dev/null &
for i in $(seq 1 40); do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 http://localhost:3000 2>/dev/null)
  [ "$CODE" = "200" ] && break
  sleep 2
done
echo "servidor: $CODE"
free -h | awk 'NR==2{print "RAM disponível:", $7}'

echo "=== [$(date +%H:%M:%S)] navegador: abre e configura ==="
agent-browser close >/dev/null 2>&1
sleep 2
agent-browser open http://localhost:3000
sleep 8

# expõe input e faz upload
agent-browser eval "(() => { const i=document.querySelector('input[type=file]'); if(!i) return 'sem input'; i.style.display='block'; i.style.position='fixed'; i.style.bottom='0'; i.style.left='0'; i.style.zIndex='99999'; return 'ok'; })()"
agent-browser upload "input[type=file]" /home/z/my-project/upload/maneva-.mp3
sleep 3

# Modo Amostra
agent-browser eval "(() => { const cb=[...document.querySelectorAll('button[role=checkbox]')]; const s=cb.find(x=>(x.getAttribute('aria-label')||'').includes('Amostra')) || document.querySelector('[role=checkbox]'); s?.click(); return 'amostra: ' + (s?.getAttribute('aria-checked') ?? '?'); })()"
sleep 1

# Método IA via select nativo? (shadcn Select) — abre combobox e escolhe opção
agent-browser eval "(() => { const t=[...document.querySelectorAll('button')].find(b=>/Rápido — DSP/.test(b.textContent)); t?.click(); return 'combo aberto'; })()"
sleep 1
agent-browser eval "(() => { const o=[...document.querySelectorAll('[role=option]')].find(x=>/IA — Demucs/.test(x.textContent)); o?.click(); return 'opção IA: ' + (o ? 'ok' : 'não achou'); })()"
sleep 2

# desativa WebGPU
agent-browser eval "(() => { const cb=[...document.querySelectorAll('button[role=checkbox]')]; const g=cb.find(x=>(x.getAttribute('aria-label')||'').includes('GPU') || /GPU/i.test(x.textContent||'')); if (g && g.getAttribute('aria-checked')==='true') g.click(); return 'gpu: ' + (g?.getAttribute('aria-checked')); })()"
sleep 1

# 4 stems
agent-browser eval "(() => { const cb=[...document.querySelectorAll('button[role=checkbox]')]; const f=cb.find(x=>(x.getAttribute('aria-label')||'').includes('4 Stems')); if (f && f.getAttribute('aria-checked')==='false') f.click(); return '4stems: ' + (f?.getAttribute('aria-checked')); })()"
sleep 1

# segment 256→32 (56× ArrowLeft) e overlap 8→2 (6× ArrowLeft) via sliders Radix
agent-browser eval "(() => { const sliders=[...document.querySelectorAll('[role=slider]')]; const seg=sliders.find(s=>s.getAttribute('aria-valuenow')==='256'); if(seg){seg.focus(); return 'slider segment focado';} return 'slider não achado: '+sliders.length; })()"
for i in $(seq 1 56); do agent-browser press ArrowLeft >/dev/null 2>&1; done
agent-browser eval "(() => { const sliders=[...document.querySelectorAll('[role=slider]')]; const ov=sliders.find(s=>s.getAttribute('aria-valuenow')==='8'); if(ov){ov.focus(); return 'overlap focado';} return 'overlap não achado'; })()"
for i in $(seq 1 6); do agent-browser press ArrowLeft >/dev/null 2>&1; done
agent-browser eval "(() => { const v=[...document.querySelectorAll('[role=slider]')].map(s=>s.getAttribute('aria-valuenow')); return 'sliders agora: ' + v.join(','); })()"

echo "=== [$(date +%H:%M:%S)] INICIA IA ==="
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('INICIAR PROCESSAMENTO')); b?.click(); return 'iniciado: ' + !!b; })()"

# monitora: progresso na página + RSS do chrome
for i in $(seq 1 26); do
  sleep 20
  RSS=$(ps aux --sort=-rss | grep -m1 "chrome-156" | awk '{print int($6/1024)}')
  SRV=$(ps aux | grep -m1 "next-server\|next start" | awk '{print int($6/1024)}')
  ST=$(timeout 15 agent-browser eval "(() => { const t=document.body.innerText; const m=t.match(/(Arquivo 1 de 1[\s\S]{0,90})/); const q=t.match(/maneva[^\n]*\n[^\n]*/); return (m?m[1]:'') .replace(/\n+/g,' | ') + ' ~~ ' + (q?q[0].replace(/\n+/g,' | '):''); })()" 2>/dev/null | head -1)
  echo "[$i $(date +%H:%M:%S)] chromeRSS=${RSS}MB srvRSS=${SRV}MB status=${ST:-CLI-busy}"
  if echo "$ST" | grep -q "Concluído\|Erro\|erro"; then echo "=== FIM DETECTADO ==="; break; fi
  # navegador morreu?
  if ! ps aux | grep -q "[c]hrome-156"; then echo "=== CHROME MORREU (OOM?) ==="; dmesg 2>/dev/null | tail -2; break; fi
done

echo "=== [$(date +%H:%M:%S)] estado final ==="
agent-browser screenshot /tmp/shot-ia-final.png 2>/dev/null
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].map(x=>x.textContent.trim()).filter(t=>['Original','Vozes','Instrumental','Bateria','Baixo','Outros','Mixer','Personalizada'].includes(t)); return JSON.stringify({variantes: [...new Set(b)], concluido: document.body.innerText.includes('Concluído')}); })()" 2>/dev/null
agent-browser console 2>/dev/null | grep -iE "error|fail" | head -5
echo "=== logs do app (aba Log) ==="
agent-browser eval "(() => { const t=document.body.innerText; const i=t.indexOf('CONSOLE DO PROCESSAMENTO'); return i>=0 ? t.slice(i, i+1500) : '(aba log não visível)'; })()" 2>/dev/null | head -40
echo "=== FIM $(date +%H:%M:%S) ==="
