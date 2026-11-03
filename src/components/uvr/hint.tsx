'use client';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * Dica de hover reutilizável: envolve qualquer elemento (botão, ícone, linha)
 * e mostra o que a opção faz. Requer um <TooltipProvider> ancestral (a página
 * provê um global).
 */
export function Hint({
  label,
  children,
  side = 'top',
}: {
  label: string;
  children: React.ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} className="max-w-64 text-xs leading-snug">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
