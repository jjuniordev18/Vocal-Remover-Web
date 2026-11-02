#!/bin/bash
cd /home/z/my-project
exec > /tmp/ai_test5.log 2>&1

pkill -f "next-server" 2>/dev/null; pkill -f "next start" 2>/dev/null; pkill -f "next dev" 2>/dev/null; sleep 2
setsid nohup npx next dev -p 3000 > /tmp/nextdev5.log 2>&1 < /dev/null & disown

for i in $(seq 1 45); do
  sleep 2
  B=$(curl -s http://localhost:3000 --max-time 3 2>/dev/null | wc -c)
  [ "$B" -gt 1000 ] && { echo "server ok: $B bytes"; break; }
done

agent-browser close >/dev/null 2>&1; sleep 2
CB=$(date +%s)
agent-browser open "http://localhost:3000/?cb=$CB" >/dev/null 2>&1
for i in $(seq 1 40); do
  sleep 3
  H=$(agent-browser eval "!!document.querySelector('input[type=file]')" 2>/dev/null | tr -d '"')
  [ "$H" = "true" ] && { echo "hidratado (${i}x3s)"; break; }
done

agent-browser eval "(() => { const i=document.querySelector('input[type=file]'); i.style.display='block'; i.style.position='fixed'; i.style.bottom='0'; i.style.left='0'; i.style.zIndex='99999'; return 'ok'; })()" >/dev/null
agent-browser upload "input[type=file]" /home/z/my-project/upload/maneva-.mp3 >/dev/null
sleep 3
agent-browser eval "(() => { [...document.querySelectorAll('button[role=checkbox]')][0].click(); return 1; })()" >/dev/null
sleep 1
agent-browser eval "(() => { [...document.querySelectorAll('button')].find(b=>/Rápido — DSP/.test(b.textContent))?.click(); return 1; })()" >/dev/null
sleep 1
agent-browser eval "(() => { [...document.querySelectorAll('[role=option]')].find(x=>/IA — Demucs/.test(x.textContent))?.click(); return 1; })()" >/dev/null
sleep 2
agent-browser eval "(() => { const cb=[...document.querySelectorAll('button[role=checkbox]')]; if(cb[1]?.getAttribute('aria-checked')==='true') cb[1].click(); if(cb[4]?.getAttribute('aria-checked')==='false') cb[4].click(); return cb.map(c=>c.getAttribute('aria-checked')).join(','); })()"
sleep 1
agent-browser eval "(() => { [...document.querySelectorAll('[role=slider]')].find(x=>x.getAttribute('aria-valuenow')==='256')?.focus(); return 1; })()" >/dev/null
for i in $(seq 1 56); do agent-browser press ArrowLeft >/dev/null 2>&1; done
agent-browser eval "(() => { [...document.querySelectorAll('[role=slider]')].find(x=>x.getAttribute('aria-valuenow')==='8')?.focus(); return 1; })()" >/dev/null
for i in $(seq 1 6); do agent-browser press ArrowLeft >/dev/null 2>&1; done
agent-browser eval "(() => 'sliders: ' + [...document.querySelectorAll('[role=slider]')].slice(0,3).map(s=>s.getAttribute('aria-valuenow')).join(','))"

echo "=== [$(date +%H:%M:%S)] INICIA IA ==="
agent-browser eval "(() => { [...document.querySelectorAll('button')].find(x=>/Iniciar Processamento/i.test(x.textContent))?.click(); return 1; })()" >/dev/null

for i in $(seq 1 24); do
  sleep 20
  RSS=$(ps aux --sort=-rss | grep -m1 "chrome-156" | awk '{print int($6/1024)}')
  SRV=$(ps aux | grep -m1 "next-server" | awk '{print int($6/1024)}')
  ST=$(timeout 25 agent-browser eval "(() => { const t=document.body.innerText; const q=t.match(/maneva-\.mp3\n[^\n]+/); const p=t.match(/Baixando[^\n]{0,50}|\d+ %|segmento [\d\/]+[^\n]{0,40}|Modelo[^\n]{0,50}/i); return ((q?q[0]:'')+' ~~ '+(p?p[0]:'')).replace(/\n+/g,' | '); })()" 2>/dev/null | head -1)
  echo "[$i $(date +%H:%M:%S)] chromeRSS=${RSS}MB srv=${SRV}MB | ${ST:-CLI-ocupado}"
  if echo "$ST" | grep -qi "conclu"; then echo "=== CONCLUÍDO ==="; break; fi
  if echo "$ST" | grep -qi "erro"; then echo "=== ERRO ==="; break; fi
  if ! ps aux | grep -q "[c]hrome-156"; then echo "=== CHROME MORREU ==="; dmesg 2>/dev/null | grep -i "killed process" | tail -1; break; fi
done

echo "=== [$(date +%H:%M:%S)] captura final ==="
agent-browser screenshot /tmp/shot-ia-final5.png 2>/dev/null
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].map(x=>x.textContent.trim()); return JSON.stringify({stems:[...new Set(b.filter(t=>['Original','Vozes','Instrumental','Bateria','Baixo','Outros','Mixer'].includes(t)))], fila: document.body.innerText.match(/maneva-\.mp3\n[^\n]+/)?.[0]}); })()" 2>/dev/null
echo "=== FIM $(date +%H:%M:%S) ==="
