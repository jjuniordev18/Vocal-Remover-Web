#!/bin/bash
cd /home/z/my-project
exec > /tmp/ai_test6.log 2>&1

echo "=== [$(date +%H:%M:%S)] standalone server ==="
pkill -f "next-server" 2>/dev/null; pkill -f "next start" 2>/dev/null; pkill -f "next dev" 2>/dev/null; pkill -f "standalone/server.js" 2>/dev/null; sleep 2
# assets estáticos precisam estar dentro do standalone
mkdir -p .next/standalone/.next
rm -rf .next/standalone/.next/static
cp -r .next/static .next/standalone/.next/static
rm -rf .next/standalone/public
cp -r public .next/standalone/public
PORT=3000 setsid nohup node .next/standalone/server.js > /tmp/standalone.log 2>&1 < /dev/null & disown
for i in $(seq 1 40); do
  sleep 2
  B=$(curl -s http://localhost:3000 --max-time 3 2>/dev/null | wc -c)
  [ "$B" -gt 1000 ] && { echo "standalone ok: $B bytes (${i}x2s)"; break; }
done
free -h | awk 'NR==2{print "RAM disponível:", $7}'

echo "=== [$(date +%H:%M:%S)] navegador ==="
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
# amostra
agent-browser eval "(() => { [...document.querySelectorAll('button[role=checkbox]')][0].click(); return 1; })()" >/dev/null
sleep 1
# método IA
agent-browser eval "(() => { [...document.querySelectorAll('button')].find(b=>/Rápido — DSP/.test(b.textContent))?.click(); return 1; })()" >/dev/null
sleep 1
agent-browser eval "(() => { [...document.querySelectorAll('[role=option]')].find(x=>/IA — Demucs/.test(x.textContent))?.click(); return 1; })()" >/dev/null
sleep 2
# GPU off / 4 stems on COM RETRY (re-avalia após cada tentativa)
for t in 1 2 3; do
  ST=$(agent-browser eval "(() => { const cb=[...document.querySelectorAll('button[role=checkbox]')]; if(cb[1]?.getAttribute('aria-checked')==='true') cb[1].click(); if(cb[4]?.getAttribute('aria-checked')==='false') cb[4].click(); return cb.map(c=>c.getAttribute('aria-checked')).join(','); })()" 2>/dev/null)
  echo "tentativa $t estados: $ST"
  echo "$ST" | grep -q "false,false,false,true,false" && break
  sleep 1
done
# segment 32 / overlap 2
agent-browser eval "(() => { [...document.querySelectorAll('[role=slider]')].find(x=>x.getAttribute('aria-valuenow')==='256')?.focus(); return 1; })()" >/dev/null
for i in $(seq 1 56); do agent-browser press ArrowLeft >/dev/null 2>&1; done
agent-browser eval "(() => { [...document.querySelectorAll('[role=slider]')].find(x=>x.getAttribute('aria-valuenow')==='8')?.focus(); return 1; })()" >/dev/null
for i in $(seq 1 6); do agent-browser press ArrowLeft >/dev/null 2>&1; done
agent-browser eval "(() => 'sliders: ' + [...document.querySelectorAll('[role=slider]')].slice(0,3).map(s=>s.getAttribute('aria-valuenow')).join(','))"

echo "=== [$(date +%H:%M:%S)] INICIA IA ==="
agent-browser eval "(() => { [...document.querySelectorAll('button')].find(x=>/Iniciar Processamento/i.test(x.textContent))?.click(); return 1; })()" >/dev/null

for i in $(seq 1 25); do
  sleep 15
  RSS=$(ps aux --sort=-rss | grep -m1 "chrome-156" | awk '{print int($6/1024)}')
  SRV=$(ps aux | grep -m1 "standalone\|server.js" | awk '{print int($6/1024)}')
  ST=$(timeout 20 agent-browser eval "(() => { const t=document.body.innerText; const q=t.match(/maneva-\.mp3\n[^\n]+/); const p=t.match(/Baixando[^\n]{0,60}|\d+ %|segmento [\d\/]+[^\n]{0,40}|Modelo[^\n]{0,60}/i); return ((q?q[0]:'')+' ~~ '+(p?p[0]:'')).replace(/\n+/g,' | '); })()" 2>/dev/null | head -1)
  echo "[$i $(date +%H:%M:%S)] chrome=${RSS}MB srv=${SRV}MB | ${ST:-CLI-ocupado}"
  if echo "$ST" | grep -qi "conclu"; then echo "=== CONCLUÍDO ==="; break; fi
  if echo "$ST" | grep -qi "erro"; then echo "=== ERRO ==="; break; fi
  if ! ps aux | grep -q "[c]hrome-156"; then echo "=== CHROME MORREU ==="; dmesg 2>/dev/null | grep -i "killed process" | tail -1; break; fi
done

echo "=== [$(date +%H:%M:%S)] captura final ==="
agent-browser screenshot /tmp/shot-ia-final6.png 2>/dev/null
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].map(x=>x.textContent.trim()); return JSON.stringify({stems:[...new Set(b.filter(t=>['Original','Vozes','Instrumental','Bateria','Baixo','Outros','Mixer'].includes(t)))], fila: document.body.innerText.match(/maneva-\.mp3\n[^\n]+/)?.[0]}); })()" 2>/dev/null
echo "=== FIM $(date +%H:%M:%S) ==="
