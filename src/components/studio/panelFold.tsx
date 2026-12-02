/**
 * The editor's right panel folds to a strip of tab icons, like the organizer menu on the left
 * (1 Dec 2026, user request "ทำให้ sidebar ด้ายขวา สามารถขยาย หรือ ย่อได้แบบ sidebar ด้านซ้าย").
 * EventStudio owns the state (kept in the browser like the left menu); the page and form editors
 * draw the fold button at the top of their panel and open the panel again when a tab is picked.
 *
 * Open, the panel can be dragged wider by its left edge (2 Dec 2026, user request "ทำให้สามารถ
 * ขยาย scale tab ได้แต่ห้ามกว้างเกินจนเบียด preview จนมองไม่เห็น"): never narrower than its own
 * width (so no text is squeezed), never so wide that the preview gets too narrow to read.
 */
import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { tx } from '../../i18n';
import { FaIcon } from '../FaIcon';

export const PANEL_MINI_KEY = 'kratai_studio_panel_mini';
export const PANEL_WIDTH_KEY = 'kratai_studio_panel_w';

/** the panel's own width: the narrowest it goes */
export const PANEL_MIN_W = 340;
/** the widest it goes */
const PANEL_MAX_W = 620;
/** what the preview keeps beside it (the CSS holds the same floor when the window shrinks) */
const PREVIEW_MIN_W = 560;

export const PanelFoldContext = createContext<{
  mini: boolean;
  setMini: (mini: boolean) => void;
  /** a width the person dragged to; null = the panel's own width */
  width?: number | null;
  setWidth?: (width: number | null) => void;
}>({
  mini: false,
  setMini: () => undefined,
});

export const usePanelFold = () => useContext(PanelFoldContext);

/** the style for the editor's `.st-form` grid: the dragged width as a CSS variable */
export const panelWidthStyle = (width: number | null | undefined) =>
  width ? ({ '--st-panel-w': `${Math.round(width)}px` } as React.CSSProperties) : undefined;

/** "ย่อแผง" / the arrow that opens it again, the twin of the left menu's fold button */
export function PanelFoldButton() {
  const { mini, setMini } = usePanelFold();
  const label = mini ? 'ขยายแผงด้านขวา' : 'ย่อแผงด้านขวา';
  return (
    <button
      type="button"
      className="st-panel-fold"
      aria-pressed={mini}
      aria-label={tx(label)}
      title={tx(label)}
      onClick={() => setMini(!mini)}
    >
      <FaIcon name={mini ? 'angles-left' : 'angles-right'} />
      {!mini && <span>{tx('ย่อแผง')}</span>}
    </button>
  );
}

/** the drag edge on the panel's left side; put it in `.st-form` right after the panel. Arrow
 *  keys move it too, a double click puts the panel back to its own width */
export function PanelResizeHandle() {
  const { mini, width, setWidth } = usePanelFold();
  const ref = useRef<HTMLDivElement>(null);
  const [right, setRight] = useState<number | null>(null);
  const [range, setRange] = useState({ min: PANEL_MIN_W, max: PANEL_MAX_W, now: PANEL_MIN_W });

  const parts = () => {
    const form = ref.current?.parentElement ?? null;
    const panel = form?.querySelector<HTMLElement>(':scope > .st-panel') ?? null;
    return { form, panel };
  };
  const maxFor = (form: HTMLElement) => Math.max(PANEL_MIN_W, Math.min(PANEL_MAX_W, form.clientWidth - PREVIEW_MIN_W));

  // follow the panel's edge as it or the editor changes size: the panel is the grid's last
  // column, so its edge sits one panel width plus half the gap from the grid's right side
  useLayoutEffect(() => {
    const { form, panel } = parts();
    if (!form || !panel || mini) return;
    const place = () => {
      const gap = parseFloat(getComputedStyle(form).columnGap) || 0;
      setRight(panel.offsetWidth + gap / 2 - 5);
      setRange({ min: PANEL_MIN_W, max: maxFor(form), now: panel.offsetWidth });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(form);
    ro.observe(panel);
    return () => ro.disconnect();
  }, [mini]);

  if (mini || !setWidth) return null;

  const apply = (w: number) => {
    const { form } = parts();
    if (!form) return;
    setWidth(Math.max(PANEL_MIN_W, Math.min(maxFor(form), w)));
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const { panel } = parts();
    if (!panel || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = panel.offsetWidth;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    document.body.classList.add('is-st-resizing');
    const move = (ev: PointerEvent) => apply(startW + (startX - ev.clientX));
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      document.body.classList.remove('is-st-resizing');
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === 'ArrowLeft') apply(range.now + step);
    else if (e.key === 'ArrowRight') apply(range.now - step);
    else if (e.key === 'Home') setWidth(null);
    else if (e.key === 'End') apply(range.max);
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={ref}
      className="st-panel-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={tx('ปรับความกว้างแผงด้านขวา')}
      aria-valuemin={range.min}
      aria-valuemax={range.max}
      aria-valuenow={Math.round(range.now)}
      title={tx('ลากเพื่อขยายแผง ดับเบิลคลิกเพื่อกลับขนาดเดิม')}
      tabIndex={0}
      style={right === null ? undefined : { right: `${right}px` }}
      onPointerDown={onPointerDown}
      onDoubleClick={() => setWidth(null)}
      onKeyDown={onKeyDown}
      data-dragged={width ? '' : undefined}
    />
  );
}
