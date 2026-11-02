'use client';

import { useStudio } from '@/lib/studio-store';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { fmtBytes, fmtTime } from '@/lib/types';
import { Music, Trash2, CheckCircle2, AlertCircle, Loader2, PauseCircle, Clock } from 'lucide-react';

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case 'concluido':
      return <CheckCircle2 className="size-4 shrink-0 text-[#4ade80]" />;
    case 'processando':
      return <Loader2 className="size-4 shrink-0 animate-spin text-[#fbbf24]" />;
    case 'erro':
      return <AlertCircle className="size-4 shrink-0 text-[#f87171]" />;
    case 'pausado':
      return <PauseCircle className="size-4 shrink-0 text-[#8f93a8]" />;
    default:
      return <Clock className="size-4 shrink-0 text-[#8f93a8]" />;
  }
}

export function FileQueue() {
  const files = useStudio((s) => s.files);
  const selectedId = useStudio((s) => s.selectedFileId);
  const selectFile = useStudio((s) => s.selectFile);
  const removeFile = useStudio((s) => s.removeFile);
  const clearFinished = useStudio((s) => s.clearFinished);

  const hasFinished = files.some((f) => f.status === 'concluido');

  return (
    <div className="rounded-lg border border-[#313548] bg-[#232532]">
      <div className="flex items-center justify-between border-b border-[#313548] px-4 py-2.5">
        <h3 className="text-[11px] font-bold uppercase tracking-widest text-[#8f93a8]">
          Fila de arquivos ({files.length})
        </h3>
        {hasFinished && (
          <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] text-[#8f93a8] hover:text-[#d7d9e6]" onClick={clearFinished}>
            <Trash2 className="size-3.5" /> Limpar concluídos
          </Button>
        )}
      </div>
      <ScrollArea className="max-h-56">
        {files.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-[#5b5f75]">
            Nenhum arquivo. Arraste músicas para a janela ou clique em “Selecionar Entrada” — a separação começa automaticamente.
          </p>
        ) : (
          <ul className="divide-y divide-[#2b2e40]">
            {files.map((f) => (
              <li
                key={f.id}
                role="button"
                tabIndex={0}
                onClick={() => selectFile(f.id)}
                onKeyDown={(e) => e.key === 'Enter' && selectFile(f.id)}
                className={`flex cursor-pointer items-center gap-3 px-4 py-2.5 transition ${selectedId === f.id ? 'bg-[#2b2e42]' : 'hover:bg-[#282b3c]'}`}
              >
                <Music className="size-4 shrink-0 text-[#6c7089]" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <StatusIcon status={f.status} />
                    <p className="truncate text-[13px] text-[#e2e4ef]" title={f.name}>{f.name}</p>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#8f93a8]">
                    {f.status === 'processando' ? (
                      <>
                        {f.statusText} {f.progress > 0 && f.progress < 1 ? `— ${Math.round(f.progress * 100)}%` : ''}
                        {f.etaSec != null && f.progress > 0.02 ? ` · restam ~${fmtTime(f.etaSec)}` : ''}
                      </>
                    ) : f.status === 'erro' ? (
                      <span className="text-[#f87171]">{f.error}</span>
                    ) : (
                      <>
                        {fmtTime(f.durationSec)} · {fmtBytes(f.sizeBytes)} · {f.statusText}
                      </>
                    )}
                  </p>
                  {f.status === 'processando' && (
                    <div className="mt-1 h-1 overflow-hidden rounded bg-[#1b1d29]">
                      <div className="h-full rounded bg-[#fbbf24] transition-all" style={{ width: `${Math.round(f.progress * 100)}%` }} />
                    </div>
                  )}
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7 shrink-0 text-[#6c7089] hover:bg-[#333749] hover:text-[#f87171]"
                  onClick={(e) => { e.stopPropagation(); removeFile(f.id); }}
                  aria-label={`Remover ${f.name}`}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>
    </div>
  );
}
