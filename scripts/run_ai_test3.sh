#!/bin/bash
cd /home/z/my-project
exec > /tmp/ai_test3.log 2>&1

echo "=== [$(date +%H:%M:%S)] rebuild produção ==="
pkill -f "next start" 2>/dev/null; sleep 1
npx next build > /tmp/build.log 2>&1 && echo "BUILD_OK" || { echo "BUILD_FALHOU"; tail -15 /tmp/build.log; exit 1; }

setsid nohup npx next start -p 3000 > /tmp/nextstart.log 2>&1 < /dev/null &
for i in $(seq 1 40); do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 http://localhost:3000 2>/dev/null)
  [ "$CODE" = "200" ] && break; sleep 2
done
echo "servidor: $CODE | RAM: $(free -h | awk 'NR==2{print $7}')"

echo "=== [$(date +%H:%M:%S)] navegador ==="
agent-browser close >/dev/null 2>&1; sleep 2
agent-browser open http://localhost:3000 >/dev/null
sleep 8
agent-browser eval "(() => { const i=document.querySelector('input[type=file]'); i.style.display='block'; i.style.position='fixed'; i.style.bottom='0'; i.style.left='0'; i.style.zIndex='99999'; return 'ok'; })()"
agent-browser upload "input[type=file]" /home/z/my-project/upload/maneva-.mp3 >/dev/null
sleep 3
# amostra + método IA + gpu off + 4 stems (por posição dos radix checkboxes)
agent-browser eval "(() => { const cb=[...document.querySelectorAll('button[role=checkbox]')]; cb[0].click(); return 'amostra ok'; })()"
sleep 1
agent-browser eval "(() => { const t=[...document.querySelectorAll('button')].find(b=>/Rápido — DSP/.test(b.textContent)); t?.click(); return 'combo'; })()"
sleep 1
agent-browser eval "(() => { const o=[...document.querySelectorAll('[role=option]')].find(x=>/IA — Demucs/.test(x.textContent)); o?.click(); return 'IA ok'; })()"
sleep 2
agent-browser eval "(() => { const cb=[...document.querySelectorAll('button[role=checkbox]')]; if(cb[1]?.getAttribute('aria-checked')==='true') cb[1].click(); if(cb[4]?.getAttribute('aria-checked')==='false') cb[4].click(); return 'estados: '+cb.map(c=>c.getAttribute('aria-checked')).join(','); })()"
sleep 1
# segment 32 (56× ←) e overlap 2 (6× ←)
agent-browser eval "(() => { const s=[...document.querySelectorAll('[role=slider]')].find(x=>x.getAttribute('aria-valuenow')==='256'); s?.focus(); return !!s; })()" >/dev/null
for i in $(seq 1 56); do agent-browser press ArrowLeft >/dev/null 2>&1; done
agent-browser eval "(() => { const s=[...document.querySelectorAll('[role=slider]')].find(x=>x.getAttribute('aria-valuenow')==='8'); s?.focus(); return !!s; })()" >/dev/null
for i in $(seq 1 6); do agent-browser press ArrowLeft >/dev/null 2>&1; done
agent-browser eval "(() => 'sliders: ' + [...document.querySelectorAll('[role=slider]')].slice(0,3).map(s=>s.getAttribute('aria-valuenow')).join(','))"

echo "=== [$(date +%H:%M:%S)] INICIA ==="
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].find(x=>/Iniciar Processamento/i.test(x.textContent)); b?.click(); return 'iniciado: '+!!b; })()"

for i in $(seq 1 25); do
  sleep 20
  RSS=$(ps aux --sort=-rss | grep -m1 "chrome-156" | awk '{print int($6/1024)}')
  ST=$(timeout 25 agent-browser eval "(() => { const t=document.body.innerText; const q=t.match(/maneva-\.mp3\n[^\n]+/); const p=t.match(/Baixando[^|\n]*|\d+ %|segmento [\d\/]+[^\n]{0,30}|Modelo[^\n]{0,40}/i); return ((q?q[0]:'')+' ~~ '+(p?p[0]:'')).replace(/\n+/g,' | '); })()" 2>/dev/null | head -1)
  echo "[$i $(date +%H:%M:%S)] chromeRSS=${RSS}MB | ${ST:-CLI-ocupado}"
  if echo "$ST" | grep -qi "conclu\|erro"; then break; fi
  if ! ps aux | grep -q "[c]hrome-156"; then echo "=== CHROME MORREU ==="; dmesg 2>/dev/null | grep -i "killed process" | tail -1; break; fi
done

echo "=== [$(date +%H:%M:%S)] captura ==="
agent-browser screenshot /tmp/shot-ia-final3.png 2>/dev/null
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].map(x=>x.textContent.trim()); return JSON.stringify({stems:[...new Set(b.filter(t=>['Original','Vozes','Instrumental','Bateria','Baixo','Outros','Mixer'].includes(t)))], fila: document.body.innerText.match(/maneva-\.mp3\n[^\n]+/)?.[0]}); })()" 2>/dev/null
echo "=== FIM $(date +%H:%M:%S) ==="
