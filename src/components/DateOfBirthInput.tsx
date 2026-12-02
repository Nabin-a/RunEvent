import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getLang, tx } from '../i18n';
import { WheelColumn, WheelSheet, useDraft, type WheelItem } from './WheelPicker';

interface DateOfBirthInputProps {
  /** id of the day trigger so an outer <label htmlFor> still points at the field. */
  id: string;
  /** Stored value: ISO yyyy-mm-dd in the Gregorian calendar (ค.ศ.), or '' when not set. */
  valueIso: string;
  onChangeIso: (nextIso: string) => void;
  required?: boolean;
  /** marks day, month and year red (a date that fails the event's age rule) */
  invalid?: boolean;
  /** id of a hint element read with the triggers (for example the computed age). */
  ariaDescribedBy?: string;
  /* the same field for other dates (2 Dec 2026, the create-event form's race day "เหมือนกับของ
     Profile field dob"): the years offered, the date the wheels start on when empty, and the names */
  /** years offered, in wheel order; default: this year back 100 years */
  years?: number[];
  /** ISO date the wheels start on when nothing is chosen; default: 25 years ago, 1 January */
  fallbackIso?: string;
  /** the group's name for screen readers; default "วันเกิด" */
  groupLabel?: string;
  /** the year wheel's name; default "ปีเกิด" */
  yearLabel?: string;
}

const BE_OFFSET = 543;
const MAX_AGE_YEARS = 100;
const DEFAULT_AGE = 25;

const pad2 = (n: number) => String(n).padStart(2, '0');
const daysInMonth = (year: number, month: number) => new Date(year, month, 0).getDate();

type Parts = { d: number | null; m: number | null; y: number | null };
const EMPTY: Parts = { d: null, m: null, y: null };

const parseIso = (iso: string): Parts | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
};

const currentYearBangkok = (): number =>
  Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric' }).format(
      new Date()
    )
  );

const isPhone = () =>
  typeof window !== 'undefined' && window.matchMedia('(max-width: 40rem)').matches;

/**
 * One select-style field you can type into or pick from a wheel.
 * - typing: the value follows what you type once it is valid (the wheel follows too)
 * - click / ↓ / Alt+↓ opens the wheel; ↑ / ↓ step the value while the wheel is open
 * - a tap on a wheel row picks it and closes; Enter or a tap outside closes;
 *   Escape puts back the value the field had when the wheel opened.
 * No Cancel / Done buttons.
 */
const PartPicker: React.FC<{
  id: string;
  name: string;
  placeholder: string;
  display: string;
  items: WheelItem[];
  selected: number | null;
  /** index the wheel starts on when nothing is chosen yet */
  fallbackIndex: number;
  onPick: (index: number | null) => void;
  /** typed text to an item index; null = cleared, undefined = not a value (yet) */
  parse: (text: string) => number | null | undefined;
  /** typed text that is already complete, so focus can move to the next field */
  isComplete?: (text: string) => boolean;
  nextId?: string;
  inputMode: 'numeric' | 'text';
  maxLength: number;
  header?: React.ReactNode;
  describedBy?: string;
  alignEnd?: boolean;
  wheelClass?: string;
  required?: boolean;
  invalid?: boolean;
}> = ({
  id,
  name,
  placeholder,
  display,
  items,
  selected,
  fallbackIndex,
  onPick,
  parse,
  isComplete,
  nextId,
  inputMode,
  maxLength,
  header,
  describedBy,
  alignEnd,
  wheelClass,
  required,
  invalid,
}) => {
  const sheet = useDraft<number>(selected ?? fallbackIndex);
  // text while the user is typing; null = show the committed value
  const [typed, setTyped] = useState<string | null>(null);
  // value when the wheel opened, for Escape
  const atOpen = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fieldRef = useRef<HTMLDivElement | null>(null);
  const close = () => sheet.setOpen(false);
  const closeToField = () => {
    close();
    setTyped(null);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };
  const open = () => {
    if (sheet.open) return;
    atOpen.current = selected;
    sheet.openWith(selected ?? fallbackIndex);
  };
  const pick = (i: number) => {
    sheet.setDraft(i);
    onPick(i);
  };

  const onType = (text: string) => {
    setTyped(text);
    const idx = parse(text.trim());
    if (idx === undefined) return;
    if (idx === null) {
      onPick(null);
      return;
    }
    pick(idx);
    if (nextId && isComplete?.(text.trim())) {
      setTyped(null);
      close();
      document.getElementById(nextId)?.focus();
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Escape closes the wheel only, not a dialog the field sits in (2 Dec 2026: it closed the
    // "สร้างงานใหม่" window)
    if (e.key === 'Escape' && sheet.open) {
      e.preventDefault();
      e.stopPropagation();
      onPick(atOpen.current);
      closeToField();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!sheet.open || e.altKey) {
        open();
        return;
      }
      const base = selected ?? sheet.draft;
      const next = Math.max(0, Math.min(items.length - 1, base + (e.key === 'ArrowDown' ? 1 : -1)));
      setTyped(null);
      pick(next);
    }
  };

  return (
    <div className="wheel-field">
      <div
        ref={fieldRef}
        className={`wheel-trigger dob-part ${selected === null && !typed ? 'is-empty' : ''}`}
        onClick={(e) => {
          const onChevron = (e.target as HTMLElement).closest('.dob-part-chevron');
          // phones: a tap on the text brings up the keyboard only; the chevron opens the wheel
          if (isPhone() && !onChevron) return;
          if (isPhone()) inputRef.current?.blur();
          else inputRef.current?.focus();
          open();
        }}
      >
        <input
          ref={inputRef}
          id={id}
          className="dob-part-input"
          type="text"
          inputMode={inputMode}
          autoComplete="off"
          maxLength={maxLength}
          placeholder={placeholder}
          aria-label={name}
          aria-haspopup="dialog"
          aria-expanded={sheet.open}
          aria-describedby={describedBy}
          required={required}
          aria-invalid={invalid || undefined}
          value={typed ?? display}
          onChange={(e) => onType(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={(e) => e.target.select()}
          onBlur={() => setTyped(null)}
        />
        <span className="dob-part-chevron" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </div>
      <WheelSheet
        open={sheet.open}
        title={name}
        header={header}
        className={`wheel-sheet-single ${alignEnd ? 'is-end' : ''}`}
        actions={false}
        onCancel={close}
        onDone={() => {
          // Enter: take the row under the highlight even if the wheel never moved
          onPick(sheet.draft);
          closeToField();
        }}
        onEscape={() => {
          onPick(atOpen.current);
          closeToField();
        }}
        ignoreRef={fieldRef}
      >
        <div className="wheel-grid-one">
          <WheelColumn
            items={items}
            selectedIndex={Math.min(Math.max(0, sheet.draft), items.length - 1)}
            onChange={(i) => {
              setTyped(null);
              pick(i);
            }}
            onPick={closeToField}
            ariaLabel={name}
            className={wheelClass}
            list
          />
        </div>
      </WheelSheet>
    </div>
  );
};

/**
 * Date of birth as three select-style fields: day, month, year. Each opens its own
 * iOS-style wheel; the year wheel shows Buddhist and Gregorian years side by side.
 * The emitted value is ISO (Gregorian) once all three are chosen, '' until then.
 */
export const DateOfBirthInput: React.FC<DateOfBirthInputProps> = ({
  id,
  valueIso,
  onChangeIso,
  required,
  invalid,
  ariaDescribedBy,
  years: yearsProp,
  fallbackIso,
  groupLabel,
  yearLabel,
}) => {
  const lang = getLang();
  const thisYear = currentYearBangkok();
  const start = fallbackIso ? parseIso(fallbackIso) : null;
  const [parts, setParts] = useState<Parts>(() => parseIso(valueIso) ?? EMPTY);
  // the last value this field emitted; an outside change (profile autofill) differs from it
  const lastEmitted = useRef(valueIso);

  useEffect(() => {
    if (valueIso === lastEmitted.current) return;
    lastEmitted.current = valueIso;
    setParts(parseIso(valueIso) ?? EMPTY);
  }, [valueIso]);

  const monthNames = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'th-TH', {
      month: 'long',
      timeZone: 'UTC',
    });
    return Array.from({ length: 12 }, (_, i) => fmt.format(new Date(Date.UTC(2000, i, 1))));
  }, [lang]);

  const monthAliases = useMemo(() => {
    const names = (locale: string, month: 'long' | 'short') => {
      const fmt = new Intl.DateTimeFormat(locale, { month, timeZone: 'UTC' });
      return Array.from({ length: 12 }, (_, i) =>
        fmt.format(new Date(Date.UTC(2000, i, 1))).toLowerCase().replace(/\s+/g, '')
      );
    };
    const lists = [names('th-TH', 'long'), names('th-TH', 'short'), names('en-GB', 'long'), names('en-GB', 'short')];
    return Array.from({ length: 12 }, (_, i) => lists.map((l) => l[i]));
  }, []);

  const yearsKey = yearsProp?.join(',') ?? '';
  const years = useMemo(
    () => yearsProp ?? Array.from({ length: MAX_AGE_YEARS + 1 }, (_, i) => thisYear - i),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [thisYear, yearsKey]
  );

  const update = (next: Partial<Parts>) => {
    const merged = { ...parts, ...next };
    // 31 Apr or 29 Feb in a non-leap year: move the day to the month's last day
    if (merged.d !== null && merged.m !== null) {
      const limit = daysInMonth(merged.y ?? 2000, merged.m);
      if (merged.d > limit) merged.d = limit;
    }
    setParts(merged);
    const iso =
      merged.d !== null && merged.m !== null && merged.y !== null
        ? `${merged.y}-${pad2(merged.m)}-${pad2(merged.d)}`
        : '';
    if (iso !== lastEmitted.current) {
      lastEmitted.current = iso;
      onChangeIso(iso);
    }
  };

  // days offered follow the chosen month / year (leap-year safe); 31 until a month is set
  const maxDay = parts.m !== null ? daysInMonth(parts.y ?? 2000, parts.m) : 31;
  const dayItems: WheelItem[] = Array.from({ length: maxDay }, (_, i) => ({
    value: String(i + 1),
    label: i + 1,
  }));
  const monthItems: WheelItem[] = monthNames.map((name, i) => ({ value: String(i + 1), label: name }));
  const yearItems: WheelItem[] = years.map((y) => ({
    value: String(y),
    text: `${y + BE_OFFSET}/${y}`,
    label: (
      <span className="wheel-year-pair">
        <span>{y + BE_OFFSET}</span>
        <span>{y}</span>
      </span>
    ),
  }));

  const yearText = (y: number) => String(lang === 'en' ? y : y + BE_OFFSET);

  // ---- typing ----
  const digits = (t: string) => (/^\d+$/.test(t) ? Number(t) : NaN);
  const parseDay = (t: string) => {
    if (t === '') return null;
    const n = digits(t);
    return n >= 1 && n <= maxDay ? n - 1 : undefined;
  };
  // month by number (1–12) or by name, Thai or English, full or short (ม.ค., jan)
  const parseMonth = (t: string) => {
    if (t === '') return null;
    const n = digits(t);
    if (!Number.isNaN(n)) return n >= 1 && n <= 12 ? n - 1 : undefined;
    const q = t.toLowerCase().replace(/\s+/g, '');
    const hits = monthAliases
      .map((names, i) => (names.some((name) => name.startsWith(q)) ? i : -1))
      .filter((i) => i >= 0);
    return hits.length === 1 ? hits[0] : undefined;
  };
  // year in พ.ศ. (2400+) or ค.ศ., 4 digits
  const parseYear = (t: string) => {
    if (t === '') return null;
    if (!/^\d{4}$/.test(t)) return undefined;
    const n = Number(t);
    const idx = years.indexOf(n > 2400 ? n - BE_OFFSET : n);
    return idx >= 0 ? idx : undefined;
  };

  return (
    // data-flash-group: the profile checklist highlights day, month and year together
    <div className="dob-split" role="group" aria-label={tx(groupLabel ?? 'วันเกิด')} data-flash-group="">
      <PartPicker
        id={id}
        name={tx('วัน')}
        placeholder={tx('วัน')}
        display={parts.d !== null ? String(parts.d) : ''}
        items={dayItems}
        selected={parts.d !== null ? parts.d - 1 : null}
        fallbackIndex={start?.d ? start.d - 1 : 0}
        onPick={(i) => update({ d: i === null ? null : i + 1 })}
        parse={parseDay}
        isComplete={(t) => t.length === 2 || Number(t) > 3}
        nextId={`${id}-month`}
        inputMode="numeric"
        maxLength={2}
        describedBy={ariaDescribedBy}
        required={required}
        invalid={invalid}
      />
      <PartPicker
        id={`${id}-month`}
        name={tx('เดือน')}
        placeholder={tx('เดือน')}
        display={parts.m !== null ? monthNames[parts.m - 1] : ''}
        items={monthItems}
        selected={parts.m !== null ? parts.m - 1 : null}
        fallbackIndex={start?.m ? start.m - 1 : 0}
        onPick={(i) => update({ m: i === null ? null : i + 1 })}
        parse={parseMonth}
        isComplete={(t) => /^\d+$/.test(t) && (t.length === 2 || Number(t) > 1)}
        nextId={`${id}-year`}
        inputMode="text"
        maxLength={12}
        describedBy={ariaDescribedBy}
        required={required}
        invalid={invalid}
      />
      <PartPicker
        id={`${id}-year`}
        name={tx(yearLabel ?? 'ปีเกิด')}
        placeholder={lang === 'en' ? tx('ปี') : tx('ปี พ.ศ.')}
        display={parts.y !== null ? yearText(parts.y) : ''}
        items={yearItems}
        selected={parts.y !== null ? Math.max(0, years.indexOf(parts.y)) : null}
        fallbackIndex={start?.y && years.includes(start.y) ? years.indexOf(start.y) : Math.min(DEFAULT_AGE, years.length - 1)}
        onPick={(i) => update({ y: i === null ? null : years[i] })}
        parse={parseYear}
        inputMode="numeric"
        maxLength={4}
        header={
          <span className="wheel-year-pair">
            <span>{tx('พ.ศ.')}</span>
            <span>{tx('ค.ศ.')}</span>
          </span>
        }
        describedBy={ariaDescribedBy}
        required={required}
        invalid={invalid}
        alignEnd
        wheelClass="wheel-col-year"
      />
    </div>
  );
};

/**
 * A time of day, set like an alarm clock (2 Dec 2026, user picked option A of
 * output/time-picker-mockup: "ทำให้ custom ได้ อิสระเหมือนตั้งเวลาปลุก"). One field in the date-of-
 * birth style shows "05:30 น."; it opens two wheels side by side, hours 00–23 and minutes 00–59,
 * so any minute can be set. Typing works too: 5:30, 05.30, 0530, 1830. Moving a wheel changes the
 * value at once; Enter or a tap outside closes, Escape puts back the time the wheels opened with.
 * On phones the wheels come up as a sheet from the bottom with Cancel / Done. The value is
 * "HH:MM", or '' when empty.
 */
export const TimeOfDayInput: React.FC<{
  /** id of the field, for an outer <label htmlFor> */
  id: string;
  value: string;
  onChange: (next: string) => void;
  required?: boolean;
  invalid?: boolean;
  ariaDescribedBy?: string;
  /** the field's name, also the wheels' title */
  groupLabel: string;
  /** where the wheels start when empty, "HH:MM" */
  fallback?: string;
}> = ({ id, value, onChange, required, invalid, ariaDescribedBy, groupLabel, fallback = '06:00' }) => {
  const lang = getLang();
  const split = (v: string) => {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v);
    return m ? { h: Number(m[1]), m: Number(m[2]) } : null;
  };
  const now = split(value);
  const show = (t: { h: number; m: number }) => `${pad2(t.h)}:${pad2(t.m)}${lang === 'en' ? '' : ' น.'}`;
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const atOpen = useRef<string>('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fieldRef = useRef<HTMLDivElement | null>(null);
  const minuteCol = useRef<HTMLDivElement | null>(null);
  const hourCol = useRef<HTMLDivElement | null>(null);
  const draft = now ?? split(fallback) ?? { h: 6, m: 0 };
  /* the time as last emitted, ahead of the next render (2 Dec 2026, bug "scroll ไม่ติด"): when the
     hour and the minute wheel settled in the same moment, the second one wrote back the other's
     old value from its render, and the hour jumped back */
  const latest = useRef(draft);
  latest.current = draft;
  const emit = (t: { h: number; m: number }) => {
    latest.current = t;
    onChange(`${pad2(t.h)}:${pad2(t.m)}`);
  };

  const openWheels = () => {
    if (open) return;
    atOpen.current = value;
    // the wheels start on the field's time, or the fallback, and that becomes the value
    if (!now) emit(draft);
    setOpen(true);
  };
  const close = (focusField = true) => {
    setOpen(false);
    setTyped(null);
    if (focusField) window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  // 5:30, 05:30, 5.30, 0530, 530; a bare hour (5) means 05:00
  const toTime = (raw: string) => {
    const t = raw.replace(/\s|น\.?$/g, '');
    let mm = /^(\d{1,2})[:.](\d{2})$/.exec(t) ?? /^(\d{1,2})(\d{2})$/.exec(t);
    let h: number;
    let m: number;
    if (mm) {
      h = Number(mm[1]);
      m = Number(mm[2]);
    } else if ((mm = /^(\d{1,2})$/.exec(t))) {
      h = Number(mm[1]);
      m = 0;
    } else return null;
    return h <= 23 && m <= 59 ? { h, m } : null;
  };
  const onType = (text: string) => {
    setTyped(text);
    if (text.trim() === '') {
      onChange('');
      return;
    }
    const t = toTime(text);
    if (t) emit(t);
  };

  const hourItems: WheelItem[] = Array.from({ length: 24 }, (_, i) => ({ value: String(i), label: pad2(i) }));
  const minuteItems: WheelItem[] = Array.from({ length: 60 }, (_, i) => ({ value: String(i), label: pad2(i) }));
  /* motion when a time is picked (2 Dec 2026, user request "อยากให้มี animation ตอนที่เลือกเวลา"):
     the wheels turn like a drum as they move (rows tilt and fade away from the centre band); a
     click on a row further away rolls the wheel there before it is picked (WheelColumn). No
     flashing highlights (user: "ไม่เอา highlight กระพริบแบบนี้"). Turned off for people who ask
     for less motion. */
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  useEffect(() => {
    if (!open) return;
    const cols = [hourCol.current, minuteCol.current]
      .map((c) => c?.querySelector('.wheel-scroll') as HTMLElement | null)
      .filter((c): c is HTMLElement => !!c);
    const frames = new Map<HTMLElement, number>();
    const paint = (el: HTMLElement) => {
      const box = el.getBoundingClientRect();
      const mid = box.top + box.height / 2;
      el.querySelectorAll<HTMLElement>('.wheel-item').forEach((row) => {
        // the row's centre stays put under its own tilt; its untransformed height is the step
        const r = row.getBoundingClientRect();
        const d = (r.top + r.height / 2 - mid) / (row.offsetHeight || 1);
        const a = Math.min(Math.abs(d), 3);
        row.style.opacity = String(1 - a * 0.24);
        row.style.transform = reduceMotion ? '' : `perspective(340px) rotateX(${(-d * 18).toFixed(1)}deg) scale(${(1 - a * 0.05).toFixed(3)})`;
      });
    };
    const onScroll = (e: Event) => {
      const el = e.currentTarget as HTMLElement;
      if (frames.has(el)) return;
      frames.set(el, window.requestAnimationFrame(() => {
        frames.delete(el);
        paint(el);
      }));
    };
    cols.forEach((el) => {
      el.addEventListener('scroll', onScroll, { passive: true });
    });
    // after the wheels have scrolled to the time they open on
    const first = window.requestAnimationFrame(() => cols.forEach(paint));
    const later = window.setTimeout(() => cols.forEach(paint), 280);
    return () => {
      cols.forEach((el) => {
        el.removeEventListener('scroll', onScroll);
      });
      frames.forEach((id) => window.cancelAnimationFrame(id));
      window.cancelAnimationFrame(first);
      window.clearTimeout(later);
    };
  }, [open, reduceMotion]);
  const focusCol = (ref: React.RefObject<HTMLDivElement | null>) =>
    (ref.current?.querySelector('.wheel-scroll') as HTMLElement | null)?.focus({ preventScroll: true });

  return (
    <div className="dob-split is-time" role="group" aria-label={groupLabel}>
      <div className="wheel-field">
        <div
          ref={fieldRef}
          className={`wheel-trigger dob-part ${!now && !typed ? 'is-empty' : ''}`}
          onClick={(e) => {
            const onChevron = (e.target as HTMLElement).closest('.dob-part-chevron');
            // phones: a tap on the text brings up the keyboard only; the chevron opens the wheels
            if (isPhone() && !onChevron) return;
            if (isPhone()) inputRef.current?.blur();
            else inputRef.current?.focus();
            openWheels();
          }}
        >
          <input
            ref={inputRef}
            id={id}
            className="dob-part-input"
            type="text"
            inputMode="text"
            autoComplete="off"
            maxLength={8}
            placeholder={tx('เลือกเวลา')}
            aria-label={groupLabel}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-describedby={ariaDescribedBy}
            required={required}
            aria-invalid={invalid || undefined}
            value={typed ?? (now ? show(now) : '')}
            onChange={(e) => onType(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && open) {
                // the wheels only, not a dialog the field sits in
                e.preventDefault();
                e.stopPropagation();
                onChange(atOpen.current);
                close();
                return;
              }
              if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !open) {
                e.preventDefault();
                openWheels();
                return;
              }
              if (e.key === 'ArrowDown' && open) {
                e.preventDefault();
                focusCol(hourCol);
              }
            }}
            onFocus={(e) => e.target.select()}
            onBlur={() => setTyped(null)}
          />
          <span className="dob-part-chevron" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
        </div>
        <WheelSheet
          open={open}
          title={groupLabel}
          className="wheel-sheet-time"
          actions={isPhone()}
          // desktop: a button to confirm the time and close (2 Dec 2026, user request)
          confirmLabel={tx('ยืนยันเวลา')}
          header={
            <div className="wheel-grid-time wheel-header-grid">
              <span>{tx('ชั่วโมง')}</span>
              <span aria-hidden="true" />
              <span>{tx('นาที')}</span>
            </div>
          }
          onCancel={() => {
            // phones: Cancel puts back the time the wheels opened with; desktop: a tap outside keeps it
            if (isPhone()) onChange(atOpen.current);
            close(!isPhone());
          }}
          onDone={() => close(!isPhone())}
          onEscape={() => {
            onChange(atOpen.current);
            close();
          }}
          ignoreRef={fieldRef}
        >
          <div
            className="wheel-grid-time"
            onKeyDown={(e) => {
              // ← → move between the hour and minute wheels
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                focusCol(minuteCol);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                focusCol(hourCol);
              }
            }}
          >
            <div ref={hourCol} className="wheel-time-col">
              <WheelColumn
                items={hourItems}
                selectedIndex={draft.h}
                onChange={(i) => emit({ h: i, m: latest.current.m })}
                ariaLabel={tx('ชั่วโมง')}
                autoFocus={!isPhone()}
              />
            </div>
            <span className="wheel-time-colon" aria-hidden="true">:</span>
            <div ref={minuteCol} className="wheel-time-col">
              <WheelColumn
                items={minuteItems}
                selectedIndex={draft.m}
                onChange={(i) => emit({ h: latest.current.h, m: i })}
                ariaLabel={tx('นาที')}
              />
            </div>
          </div>
        </WheelSheet>
      </div>
    </div>
  );
};
