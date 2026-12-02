import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { tx } from '../i18n';

/*
 * iOS-style wheel picker.
 * - WheelColumn: one scroll-snapping wheel (role="listbox"), keyboard: ↑/↓/Home/End/PageUp/PageDown.
 * - WheelSheet: the popover (desktop) / bottom sheet (phones) that hosts columns with
 *   Cancel / Done, plus an optional sticky header row above the wheels.
 * Native <select> is not used here because its picker cannot be styled consistently.
 */

// Row height comes from CSS (--wheel-item-h: 36px desktop, 40px phones); measured at runtime.
const FALLBACK_ITEM_HEIGHT = 36;
const VISIBLE_ROWS = 5;

export interface WheelItem {
  value: string;
  label: React.ReactNode;
  /** Plain text for screen readers / type-ahead when label is not a string. */
  text?: string;
}

interface WheelColumnProps {
  items: WheelItem[];
  selectedIndex: number;
  onChange: (index: number) => void;
  ariaLabel: string;
  className?: string;
  autoFocus?: boolean;
  /** a row was clicked / tapped (after onChange); lets a picker close on pick */
  onPick?: (index: number) => void;
  /**
   * a plain list instead of a wheel: no blank rows above the first and below the last item,
   * scrolling does not change the value (only a click or the arrow keys do), and the picked
   * row is marked instead of sitting under a centre band (date-of-birth dropdowns)
   */
  list?: boolean;
}

export const WheelColumn: React.FC<WheelColumnProps> = ({
  items,
  selectedIndex,
  onChange,
  ariaLabel,
  className,
  autoFocus = false,
  onPick,
  list = false,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const settleTimer = useRef<number | null>(null);
  // true only while rollTo drives the wheel frame by frame
  const programmatic = useRef(false);
  // the latest value and handler, so a settle timer set during an older render never acts on
  // a stale value
  const selRef = useRef(selectedIndex);
  selRef.current = selectedIndex;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const baseId = useId();
  const itemH = () =>
    (ref.current?.querySelector('.wheel-item') as HTMLElement | null)?.offsetHeight ||
    FALLBACK_ITEM_HEIGHT;

  /* A scroll the code makes is not shut out of handleScroll by a timer any more (2 Dec 2026, bug
     "scroll ไม่ติด"): the old 260 ms window after each snap swallowed the next flick, so the wheel
     stopped on a row the value never followed. A scroll that lands on the current value changes
     nothing anyway. */
  const scrollToIndex = useCallback((index: number, smooth: boolean) => {
    const el = ref.current;
    if (!el) return;
    // list: bring the row to the middle where there is room, never past the first / last row
    const top = list
      ? Math.max(0, Math.min(index * itemH() - (el.clientHeight - itemH()) / 2, el.scrollHeight - el.clientHeight))
      : index * itemH();
    el.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
  }, [list]);

  // Keep the wheel aligned with the selected value (initial open and external changes).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (list) {
      // only when the picked row is out of sight (opening, keyboard moves)
      const row = itemH();
      const rowTop = selectedIndex * row;
      if (rowTop < el.scrollTop || rowTop + row > el.scrollTop + el.clientHeight) scrollToIndex(selectedIndex, false);
      return;
    }
    const current = Math.round(el.scrollTop / itemH());
    if (current !== selectedIndex) scrollToIndex(selectedIndex, false);
  }, [selectedIndex, items.length, scrollToIndex, list]);

  useEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  const handleScroll = () => {
    if (list || programmatic.current) return;
    if (settleTimer.current) window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      const idx = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / itemH())));
      if (idx !== selRef.current) onChangeRef.current(idx);
      // Snap exactly onto the row in browsers without scroll-snap support.
      if (Math.abs(el.scrollTop - idx * itemH()) > 1) scrollToIndex(idx, true);
    }, 110);
  };

  const move = (next: number) => {
    const idx = Math.max(0, Math.min(items.length - 1, next));
    onChange(idx);
    scrollToIndex(idx, true);
  };

  /* a click on a row further away (wheel, not list): the wheel rolls through the rows in between
     and the row is picked when it lands under the band (2 Dec 2026, user request "หากคลิกข้าม
     ตำแหน่งก็ให้ scroll แล้วเลือกตำแหน่งนั้น"). Longer jumps roll a little longer; people who ask
     for less motion get the row at once. */
  const rolling = useRef<number | null>(null);
  const rollTo = (next: number, done: () => void) => {
    const el = ref.current;
    const idx = Math.max(0, Math.min(items.length - 1, next));
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!el || reduce) {
      move(idx);
      done();
      return;
    }
    if (rolling.current) window.cancelAnimationFrame(rolling.current);
    const from = el.scrollTop;
    const to = idx * itemH();
    const steps = Math.abs(to - from) / itemH();
    const duration = Math.min(700, 220 + steps * 40);
    const start = performance.now();
    const ease = (t: number) => 1 - Math.pow(1 - t, 3);
    programmatic.current = true;
    // snapping would fight the frames
    el.style.scrollSnapType = 'none';
    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      el.scrollTop = from + (to - from) * ease(t);
      if (t < 1) {
        rolling.current = window.requestAnimationFrame(frame);
        return;
      }
      rolling.current = null;
      el.style.scrollSnapType = '';
      programmatic.current = false;
      onChangeRef.current(idx);
      done();
    };
    rolling.current = window.requestAnimationFrame(frame);
  };
  useEffect(() => () => {
    if (rolling.current) window.cancelAnimationFrame(rolling.current);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = {
      ArrowUp: selectedIndex - 1,
      ArrowDown: selectedIndex + 1,
      PageUp: selectedIndex - VISIBLE_ROWS,
      PageDown: selectedIndex + VISIBLE_ROWS,
      Home: 0,
      End: items.length - 1,
    };
    if (e.key in keys) {
      e.preventDefault();
      move(keys[e.key]);
    }
  };

  return (
    <div className={`wheel-column ${list ? 'is-list' : ''} ${className ?? ''}`}>
      <div
        ref={ref}
        className="wheel-scroll"
        role="listbox"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-activedescendant={items[selectedIndex] ? `${baseId}-${selectedIndex}` : undefined}
        onScroll={handleScroll}
        onKeyDown={onKeyDown}
      >
        {!list && <div className="wheel-pad" aria-hidden="true" />}
        {items.map((item, i) => (
          <div
            key={item.value}
            id={`${baseId}-${i}`}
            role="option"
            aria-selected={i === selectedIndex}
            className={`wheel-item ${i === selectedIndex ? 'is-selected' : ''}`}
            onClick={() => {
              if (list) {
                move(i);
                onPick?.(i);
                return;
              }
              rollTo(i, () => onPick?.(i));
            }}
          >
            {item.label}
          </div>
        ))}
        {!list && <div className="wheel-pad" aria-hidden="true" />}
      </div>
    </div>
  );
};

interface WheelSheetProps {
  open: boolean;
  title: string;
  /** Sticky labels shown above the wheels (e.g. วัน | เดือน | พ.ศ. ค.ศ.). */
  header?: React.ReactNode;
  children: React.ReactNode;
  onCancel: () => void;
  onDone: () => void;
  onClear?: () => void;
  /** extra class on the sheet (e.g. a narrow single-wheel popover) */
  className?: string;
  /** false: no Cancel / Done buttons (the picker commits as the wheel moves) */
  actions?: boolean;
  /** Escape key; defaults to onCancel */
  onEscape?: () => void;
  /** a press on this element is not "outside" (e.g. the field's own text input) */
  ignoreRef?: React.RefObject<HTMLElement | null>;
  /** a button under the wheels that calls onDone (when there are no Cancel / Done buttons) */
  confirmLabel?: string;
}

export const WheelSheet: React.FC<WheelSheetProps> = ({
  open,
  title,
  header,
  children,
  onCancel,
  onDone,
  onClear,
  className,
  actions = true,
  onEscape,
  ignoreRef,
  confirmLabel,
}) => {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  // Desktop popover opens upward when there is no room below (like a native select).
  const [above, setAbove] = useState(false);

  useLayoutEffect(() => {
    if (!open) {
      setAbove(false);
      return;
    }
    if (isPhone()) return;
    const sheetEl = sheetRef.current;
    const field = sheetEl?.parentElement;
    if (!sheetEl || !field) return;
    const fieldBox = field.getBoundingClientRect();
    const sheetH = sheetEl.offsetHeight;
    const gap = 8;
    // the room is that of the box the field scrolls in (a dialog's body, 2 Dec 2026: the race-day
    // year wheel in "สร้างงานใหม่" was cut by the dialog), not just the window
    let clip: DOMRect | null = null;
    for (let p = field.parentElement; p && p !== document.body; p = p.parentElement) {
      if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowY)) {
        clip = p.getBoundingClientRect();
        break;
      }
    }
    const bottom = Math.min(window.innerHeight, clip?.bottom ?? Infinity);
    const top = Math.max(0, clip?.top ?? 0);
    const spaceBelow = bottom - fieldBox.bottom - gap;
    const spaceAbove = fieldBox.top - top - gap;
    setAbove(sheetH > spaceBelow && spaceAbove > spaceBelow);
    // neither side has the room: scroll that box so the whole wheel shows
    const raf = window.requestAnimationFrame(() => sheetRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        (onEscape ?? onCancel)();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        onDone();
      }
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (ignoreRef?.current?.contains(target)) return;
      if (sheetRef.current && !sheetRef.current.contains(target)) onCancel();
    };
    window.addEventListener('keydown', onKey);
    // Defer so the click that opened the sheet does not immediately close it.
    const t = window.setTimeout(() => window.addEventListener('pointerdown', onPointer), 0);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
      window.clearTimeout(t);
    };
  }, [open, onCancel, onDone, onEscape]);

  if (!open) return null;

  const sheet = (
    <>
      <div className="wheel-backdrop" aria-hidden="true" />
      <div
        ref={sheetRef}
        className={`wheel-sheet ${above ? 'is-above' : ''} ${className ?? ''}`}
        role="dialog"
        aria-label={title}
        // Escape inside the wheel closes the wheel, not a dialog around it (2 Dec 2026)
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          (onEscape ?? onCancel)();
        }}
      >
        <div className={`wheel-toolbar ${actions ? '' : 'is-title-only'}`}>
          {actions && (
            <button type="button" className="wheel-tool-btn" onClick={onCancel}>
              {tx('ยกเลิก')}
            </button>
          )}
          <strong className="wheel-title">{title}</strong>
          {actions && (
            <button type="button" className="wheel-tool-btn is-done" onClick={onDone}>
              {tx('เสร็จ')}
            </button>
          )}
        </div>
        {header && <div className="wheel-header">{header}</div>}
        <div className="wheel-body">
          <div className="wheel-highlight" aria-hidden="true" />
          {children}
        </div>
        {confirmLabel && !actions && (
          <div className="wheel-footer wheel-confirm">
            <button type="button" className="wheel-confirm-btn" onClick={onDone}>
              {confirmLabel}
            </button>
          </div>
        )}
        {onClear && (
          <div className="wheel-footer">
            <button type="button" className="wheel-clear-btn" onClick={onClear}>
              {tx('ล้างค่า')}
            </button>
          </div>
        )}
      </div>
    </>
  );

  // Phones: portal to <body> so position: fixed is not trapped by a transformed ancestor
  // (.customer-container keeps a transform from its entrance animation). Desktop keeps the
  // popover anchored under the field.
  return isPhone() ? createPortal(sheet, document.body) : sheet;
};

const isPhone = () =>
  typeof window !== 'undefined' && window.matchMedia('(max-width: 40rem)').matches;

/** Button that looks like a field and opens a WheelSheet. */
export const WheelTrigger: React.FC<{
  id: string;
  label: React.ReactNode;
  placeholder: string;
  hasValue: boolean;
  expanded: boolean;
  onOpen: () => void;
  describedBy?: string;
  /** accessible name when the visible value alone is not enough (e.g. "วัน 12") */
  ariaLabel?: string;
}> = ({ id, label, placeholder, hasValue, expanded, onOpen, describedBy, ariaLabel }) => (
  <button
    id={id}
    type="button"
    className={`wheel-trigger ${hasValue ? '' : 'is-empty'}`}
    aria-label={ariaLabel}
    aria-haspopup="dialog"
    aria-expanded={expanded}
    aria-describedby={describedBy}
    onClick={onOpen}
  >
    <span className="wheel-trigger-value">{hasValue ? label : placeholder}</span>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m7 9 5-5 5 5" />
      <path d="m7 15 5 5 5-5" />
    </svg>
  </button>
);

/** Small helper hook for "edit a draft, commit on Done" pickers. */
export function useDraft<T>(value: T) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<T>(value);
  const openWith = (initial: T) => {
    setDraft(initial);
    setOpen(true);
  };
  return { open, setOpen, draft, setDraft, openWith };
}
