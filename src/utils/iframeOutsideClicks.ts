/**
 * A press inside an editor's preview (an iframe) counts as a press outside every open menu
 * (3 Dec 2026, user report "profile menu dropdown ไม่ปิดให้ตอน click ที่บริเวณ preview edit").
 *
 * The page's menus close on a `pointerdown` / `mousedown` anywhere in this document, but a press
 * inside an iframe happens in the iframe's own document and never reaches them. What this
 * document does see is the window losing focus to the iframe; at that moment the press is
 * repeated on the iframe element itself, so the same outside-press handlers run (the profile
 * menu, the dropdowns, the Dev / Demo tools, the editor's own pop-ups). Switching to another tab
 * or app also blurs the window, but then focus is not on an iframe and nothing is sent.
 */
export function installIframeOutsideClicks() {
  if (typeof window === 'undefined') return;
  window.addEventListener('blur', () => {
    // the iframe is the focused element once its document has taken focus
    window.setTimeout(() => {
      const el = document.activeElement;
      if (!(el instanceof HTMLIFrameElement)) return;
      const init = { bubbles: true, cancelable: true, composed: true, view: window };
      el.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'mouse', isPrimary: true }));
      el.dispatchEvent(new MouseEvent('mousedown', init));
    }, 0);
  });
}
