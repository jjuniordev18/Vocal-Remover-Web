'use client';

import { useEffect } from 'react';

/**
 * Ativa .is-visible nos elementos .reveal quando entram na viewport.
 *
 * Diferença da versão simples: um MutationObserver re-escaneia o DOM quando
 * novos nós aparecem (abas do player, listas dinâmicas, modais) — assim um
 * elemento .reveal montado DEPOIS do primeiro render também é observado e
 * nunca fica invisível para sempre.
 */
export function useReveal(): void {
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => entries.forEach((en) => en.isIntersecting && en.target.classList.add('is-visible')),
      { threshold: 0.12 },
    );
    const scan = (root: ParentNode) => {
      root.querySelectorAll?.('.reveal:not(.is-visible)').forEach((el) => io.observe(el));
    };
    scan(document);

    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        m.addedNodes.forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          if (n.classList.contains('reveal') && !n.classList.contains('is-visible')) io.observe(n);
          scan(n);
        });
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, []);
}
