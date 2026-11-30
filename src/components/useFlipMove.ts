import { useLayoutEffect, useRef } from 'react';

/**
 * Items of a list that change places with a button (move up / down) slide to their new place
 * instead of jumping (30 Nov 2026, user request "ทำด้วย": the question cards and the standard-set
 * cards, like the choices of a question). Call `arm()` right before the change: the items' places
 * in the list are noted, and after the next render each item that moved plays the way from its old
 * place. Places are measured from the list's own top, so the panel scrolling or something above
 * the list changing size does not count as a move. The button that was focused keeps the focus
 * (moving an element in the page drops it otherwise). Items are found by `selector` inside `ref`
 * and told apart by the `keyAttr` attribute. Nothing slides for people who ask for less motion.
 */
export function useFlipMove<T extends HTMLElement>(selector: string, keyAttr: string) {
  const ref = useRef<T | null>(null);
  const before = useRef<{ tops: Map<string, number>; focused: HTMLElement | null } | null>(null);
  const tops = () => {
    const out = new Map<string, number>();
    const base = ref.current?.getBoundingClientRect().top ?? 0;
    ref.current?.querySelectorAll<HTMLElement>(selector).forEach((el) => {
      const key = el.getAttribute(keyAttr);
      if (key) out.set(key, el.getBoundingClientRect().top - base);
    });
    return out;
  };
  const arm = () => {
    const active = document.activeElement as HTMLElement | null;
    before.current = { tops: tops(), focused: active && ref.current?.contains(active) ? active : null };
  };
  useLayoutEffect(() => {
    const was = before.current;
    if (!was) return;
    before.current = null;
    if (was.focused && was.focused.isConnected && document.activeElement !== was.focused) was.focused.focus({ preventScroll: true });
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const now = tops();
    ref.current?.querySelectorAll<HTMLElement>(selector).forEach((el) => {
      const key = el.getAttribute(keyAttr);
      const from = key ? was.tops.get(key) : undefined;
      const to = key ? now.get(key) : undefined;
      if (from === undefined || to === undefined) return;
      const dy = from - to;
      if (Math.abs(dy) < 1) return;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], {
        duration: 220,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      });
    });
  });
  return { ref, arm };
}
