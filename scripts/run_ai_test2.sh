#!/bin/bash
cd /home/z/my-project
exec > /tmp/ai_test2.log 2>&1

echo "=== [$(date +%H:%M:%S)] configuração fina ==="
# desativa GPU (índice 1) e ativa 4 stems (índice 4) pelos checkboxes Radix em ordem de DOM
agent-browser eval "(() => { const cb=[...document.querySelectorAll('button[role=checkbox]')]; const gpu=cb[1]; const st=cb[4]; let r=[]; if(gpu && gpu.getAttribute('aria-checked')==='true'){gpu.click(); r.push('gpu→off');} if(st && st.getAttribute('aria-checked')==='false'){st.click(); r.push('4stems→on');} return r.join(', ') + ' | estados: ' + cb.map(c=>c.getAttribute('aria-checked')).join(','); })()"
sleep 1
agent-browser eval "(() => { const cb=[...document.querySelectorAll('button[role=checkbox]')]; return 'estados finais: ' + cb.map(c=>c.getAttribute('aria-checked')).join(','); })()"

echo "=== [$(date +%H:%M:%S)] INICIA IA ==="
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].find(x=>/Iniciar Processamento/i.test(x.textContent)); b?.click(); return 'iniciado: ' + !!b; })()"

for i in $(seq 1 24); do
  sleep 20
  RSS=$(ps aux --sort=-rss | grep -m1 "chrome-156" | awk '{print int($6/1024)}')
  SRV=$(ps aux | grep -m1 "next-server" | awk '{print int($6/1024)}')
  ST=$(timeout 20 agent-browser eval "(() => { const t=document.body.innerText; const q=t.match(/maneva-\.mp3\n[^\n]+/); const p=t.match(/\d+ %|Baixando[^%]*%|chunk [\d\/]+|segmento [\d\/]+/i); return ((q?q[0]:'')+' ~~ '+(p?p[0]:'')).replace(/\n+/g,' | '); })()" 2>/dev/null | head -1)
  echo "[$i $(date +%H:%M:%S)] chromeRSS=${RSS}MB srvRSS=${SRV}MB | ${ST:-CLI-ocupado}"
  if echo "$ST" | grep -qi "conclu\|erro"; then echo "=== FIM DETECTADO ==="; break; fi
  if ! ps aux | grep -q "[c]hrome-156"; then echo "=== CHROME MORREU ==="; dmesg 2>/dev/null | grep -i oom | tail -2; break; fi
done

echo "=== [$(date +%H:%M:%S)] captura final ==="
agent-browser screenshot /tmp/shot-ia-final2.png 2>/dev/null
agent-browser eval "(() => { const b=[...document.querySelectorAll('button')].map(x=>x.textContent.trim()).filter(t=>['Original','Vozes','Instrumental','Bateria','Baixo','Outros','Mixer','Personalizada'].includes(t)); return JSON.stringify({variantes:[...new Set(b)], texto: document.body.innerText.match(/maneva-\.mp3\n[^\n]+/)?.[0]}); })()" 2>/dev/null
echo "--- log do app:"
agent-browser eval "(() => { const tb=[...document.querySelectorAll('[role=tab]')].find(t=>t.textContent==='Log'); tb?.click(); return 'aba log ok'; })()" 2>/dev/null
sleep 2
agent-browser eval "(() => { const t=document.body.innerText; const i=t.search(/CONSOLE|log de processamento/i); return i>=0? t.slice(i,i+2000): t.slice(-1500); })()" 2>/dev/null | head -50
echo "=== FIM $(date +%H:%M:%S) ==="
