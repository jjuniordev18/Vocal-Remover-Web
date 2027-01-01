'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStudio } from '@/lib/studio-store';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import { fmtBytes, fmtTime } from '@/lib/types';
import { parseProject } from '@/lib/project';
import { pitchLabel, savePendingPitchTempo, tempoLabel } from '@/lib/audio/pitch-tempo';
import { saveLyricsToLocal } from '@/lib/lyrics';
import { savePendingVoiceMix } from '@/lib/voice-recording';
import { toast } from '@/hooks/use-toast';
import { Hint } from './hint';
import {
  Music, Trash2, CheckCircle2, AlertCircle, Loader2, PauseCircle, Clock,
  GripVertical, FolderInput, Play, Wand2,
} from 'lucide-react';

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case 'concluido':
      return <CheckCircle2 className="size-4 shrink-0 text-[var(--accent)]" />;
    case 'processando':
      return <Loader2 className="size-4 shrink-0 animate-spin text-[var(--warn)]" />;
    case 'erro':
      return <AlertCircle className="size-4 shrink-0 text-[var(--danger)]" />;
    case 'pausado':
      return <PauseCircle className="size-4 shrink-0 text-[var(--text-4)]" />;
    default:
      return <Clock className="size-4 shrink-0 text-[var(--text-4)]" />;
  }
}

/** Classificação do resíduo de voz (mesma escala do log do processamento). */
function residualLabel(pct: number): { text: string; cls: string } {
  if (pct < 4) return { text: `Resíduo de voz ${pct.toFixed(1)}% · Excelente`, cls: 'text-[var(--accent)]' };
  if (pct < 10) return { text: `Resíduo de voz ${pct.toFixed(1)}% · Bom`, cls: 'text-[var(--accent)]' };
  if (pct < 20) return { text: `Resíduo de voz ${pct.toFixed(1)}% · Razoável — aumente o Overlap`, cls: 'text-[var(--warn)]' };
  return { text: `Resíduo de voz ${pct.toFixed(1)}% · Alto — use o motor IA`, cls: 'text-[var(--danger)]' };
}

export function FileQueue() {
  const files = useStudio((s) => s.files);
  const selectedId = useStudio((s) => s.selectedFileId);
  const selectFile = useStudio((s) => s.selectFile);
  const removeFile = useStudio((s) => s.removeFile);
  const clearFinished = useStudio((s) => s.clearFinished);
  const moveFile = useStudio((s) => s.moveFile);
  const startProcessing = useStudio((s) => s.startProcessing);
  const setSettings = useStudio((s) => s.setSettings);
  const setLyricsDoc = useStudio((s) => s.setLyricsDoc);
  const setPitchTempo = useStudio((s) => s.setPitchTempo);
  const setVoiceMix = useStudio((s) => s.setVoiceMix);
  const addLog = useStudio((s) => s.addLog);

  // seleção para "processar selecionados" (estado local da fila; ids mortos são
  // filtrados na derivação abaixo — sem effect de limpeza)
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const selectedIds = useMemo(
    () => [...checked].filter((id) => files.some((f) => f.id === id)),
    [checked, files]
  );
  // drag & drop de reordenação
  const dragIdRef = useRef<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const hasFinished = files.some((f) => f.status === 'concluido');

  const toggleCheck = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const processSelected = () => {
    if (!selectedIds.length) return;
    void startProcessing(selectedIds);
    addLog(`Processando ${selectedIds.length} arquivo(s) selecionado(s).`);
  };

  const importProject = async (list: FileList | null) => {
    if (!list?.length) return;
    const f = list[0];
    try {
      const p = parseProject(await f.text());
      setSettings(p.settings);
      const target = files.find((x) => x.name === p.file.name);
      // Tom/tempo do projeto: aplica já se o arquivo estiver na fila; senão
      // fica pendente por nome e entra sozinho ao carregar o áudio.
      if (p.pitchTempo) {
        if (target) {
          setPitchTempo(target.id, p.pitchTempo.pitchSemitones, p.pitchTempo.tempoRate);
          addLog(
            `Tom/tempo do projeto aplicados a "${target.name}": ${pitchLabel(p.pitchTempo.pitchSemitones)}, ${tempoLabel(p.pitchTempo.tempoRate)}.`,
            'ok'
          );
        } else {
          savePendingPitchTempo(p.file.name, p.pitchTempo);
          addLog(
            `Tom/tempo do projeto (${pitchLabel(p.pitchTempo.pitchSemitones)}, ${tempoLabel(p.pitchTempo.tempoRate)}) entram automaticamente quando você carregar "${p.file.name}".`,
            'ok'
          );
        }
      }
      if (p.voiceMix) {
        if (target) {
          setVoiceMix(target.id, p.voiceMix);
          addLog(`Ajustes de voz do projeto aplicados a "${target.name}".`, 'ok');
        } else {
          savePendingVoiceMix(p.file.name, p.voiceMix);
          addLog(`Ajustes de voz do projeto entram automaticamente quando você carregar "${p.file.name}".`, 'ok');
        }
      }
      if (p.lyrics && p.lyrics.lines.length) {
        const doc = { ...p.lyrics, offset: p.lyrics.offset ?? 0 };
        if (target) {
          setLyricsDoc(target.id, doc);
          addLog(`Projeto importado: ajustes aplicados e letra reanexada a "${target.name}".`, 'ok');
        } else {
          saveLyricsToLocal(p.file.name, doc);
          addLog(`Projeto importado: ajustes aplicados. A letra de "${p.file.name}" entra automaticamente quando você carregar o arquivo.`, 'ok');
        }
      } else {
        addLog(`Projeto importado: ajustes de "${p.file.name}" aplicados.`, 'ok');
      }
      toast({
        title: 'Projeto importado',
        description: `Ajustes de "${p.file.name}" aplicados ao estúdio${p.lyrics?.lines.length ? ' + letra sincronizada' : ''}.`,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Falha ao importar o projeto.';
      toast({ title: 'Não foi possível importar', description: msg, variant: 'destructive' });
      addLog(`Erro ao importar projeto: ${msg}`, 'error');
    }
  };

  return (
    <div className="reveal rounded-lg border border-[var(--line-strong)] bg-[var(--bg-surface)]">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-1.5 border-b border-[var(--line-strong)] px-4 py-2">
        <h3 className="text-[11px] font-bold uppercase tracking-widest text-[var(--text-4)]">
          Fila de arquivos ({files.length})
        </h3>
        <div className="flex items-center gap-1">
          {selectedIds.length > 0 && (
            <Hint label={`Processa apenas os ${selectedIds.length} arquivo(s) marcados, na ordem da fila`}>
              <Button
                size="sm"
                className="h-7 bg-[var(--accent)] px-2 text-[11px] font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                onClick={processSelected}
              >
                <Play className="size-3 fill-current" /> Processar selecionados ({selectedIds.length})
              </Button>
            </Hint>
          )}
          {selectedIds.length > 0 && (
            <Hint label="Desmarca todos os arquivos selecionados">
              <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] text-[var(--text-4)] hover:text-[var(--text-2)]" onClick={() => setChecked(new Set())}>
                Limpar seleção
              </Button>
            </Hint>
          )}
          {files.length > 1 && selectedIds.length === 0 && (
            <Hint label="Marca todos os arquivos da fila para processar em lote">
              <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] text-[var(--text-4)] hover:text-[var(--text-2)]" onClick={() => setChecked(new Set(files.map((f) => f.id)))}>
                <Wand2 className="size-3" /> Selecionar
              </Button>
            </Hint>
          )}
          <Hint label="Importa um projeto (.json) exportado antes — reaplica ajustes e anexa a letra ao arquivo de mesmo nome">
            <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] text-[var(--text-4)] hover:text-[var(--text-2)]" onClick={() => importRef.current?.click()}>
              <FolderInput className="size-3.5" /> Importar projeto
            </Button>
          </Hint>
          {hasFinished && (
            <Hint label="Remove da fila os arquivos já separados (o cache local também é apagado)">
              <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] text-[var(--text-4)] hover:text-[var(--text-2)]" onClick={clearFinished}>
                <Trash2 className="size-3.5" /> Limpar concluídos
              </Button>
            </Hint>
          )}
        </div>
      </div>
      <ScrollArea className="max-h-56">
        {files.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-[var(--text-6)]">
            Nenhum arquivo. Arraste músicas para a janela ou clique em “Selecionar Entrada” e depois em “Iniciar Processamento”, logo abaixo da fila.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--line)]">
            {files.map((f) => (
              <li
                key={f.id}
                role="button"
                tabIndex={0}
                onClick={() => selectFile(f.id)}
                onKeyDown={(e) => e.key === 'Enter' && selectFile(f.id)}
                draggable
                onDragStart={(e) => {
                  dragIdRef.current = f.id;
                  e.dataTransfer.effectAllowed = 'move';
                  try { e.dataTransfer.setData('text/plain', f.id); } catch { /* IE */ }
                }}
                onDragOver={(e) => {
                  if (!dragIdRef.current || dragIdRef.current === f.id) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  setDragOverId(f.id);
                }}
                onDragLeave={() => setDragOverId((cur) => (cur === f.id ? null : cur))}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (dragIdRef.current && dragIdRef.current !== f.id) moveFile(dragIdRef.current, f.id);
                  dragIdRef.current = null;
                  setDragOverId(null);
                }}
                onDragEnd={() => {
                  dragIdRef.current = null;
                  setDragOverId(null);
                }}
                className={`flex cursor-pointer items-center gap-2 px-2.5 py-2.5 transition ${selectedId === f.id ? 'bg-[var(--bg-active2)]' : 'hover:bg-[var(--bg-hover2)]'} ${dragOverId === f.id ? 'border-t-2 border-t-[var(--accent)]' : ''}`}
              >
                <span
                  aria-hidden
                  draggable={false}
                  className="hidden cursor-grab shrink-0 text-[var(--text-6)] active:cursor-grabbing sm:block"
                  title="Arraste para reordenar a fila"
                >
                  <GripVertical className="size-4" />
                </span>
                <Checkbox
                  checked={checked.has(f.id)}
                  onCheckedChange={() => toggleCheck(f.id)}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={`Selecionar ${f.name} para processar`}
                  className="shrink-0 border-[var(--line-hover)] data-[state=checked]:border-[var(--accent)] data-[state=checked]:bg-[var(--accent)] data-[state=checked]:text-[var(--accent-fg)]"
                />
                <Music className="size-4 shrink-0 text-[var(--text-5)]" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <StatusIcon status={f.status} />
                    <p className="truncate text-[13px] text-[var(--text-1)]" title={f.name}>{f.name}</p>
                  </div>
                  <p className="mt-0.5 break-words text-[11px] text-[var(--text-4)] sm:truncate">
                    {f.status === 'processando' ? (
                      <>
                        {f.statusText} {f.progress > 0 && f.progress < 1 ? `— ${Math.round(f.progress * 100)}%` : ''}
                        {f.etaSec != null && f.progress > 0 ? ` · restam ~${fmtTime(f.etaSec)}` : ''}
                      </>
                    ) : f.status === 'erro' ? (
                      <span className="text-[var(--danger)]">{f.error}</span>
                    ) : (
                      <>
                        {fmtTime(f.durationSec)} · {fmtBytes(f.sizeBytes)} · {f.statusText}
                        {f.status === 'concluido' && f.vocalResidualPct != null && (
                          <>
                            {' · '}
                            <span className={residualLabel(f.vocalResidualPct).cls}>{residualLabel(f.vocalResidualPct).text}</span>
                          </>
                        )}
                      </>
                    )}
                  </p>
                  {f.status === 'processando' && (
                    <div className="mt-1 h-1 overflow-hidden rounded bg-[var(--bg-elev2)]">
                      <div className="h-full rounded bg-[var(--warn)] transition-all" style={{ width: `${Math.round(f.progress * 100)}%` }} />
                    </div>
                  )}
                </div>
                <Hint label={`Remove "${f.name}" da fila e apaga o cache local dele`}>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 shrink-0 text-[var(--text-5)] hover:bg-[var(--bg-hover2)] hover:text-[var(--danger)]"
                    onClick={(e) => { e.stopPropagation(); removeFile(f.id); }}
                    aria-label={`Remover ${f.name}`}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </Hint>
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>
      <input
        ref={importRef}
        type="file"
        accept=".json,application/json"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(e) => { void importProject(e.target.files); e.target.value = ''; }}
      />
    </div>
  );
}
