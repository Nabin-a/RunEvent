/**
 * "ระยะ ราคา และการรับสมัคร" — approved mockup (24 Nov 2026).
 * One page, five parts in the order an organizer sets up an event:
 * price periods on a timeline, seats per distance (never below what is already taken),
 * who pays the platform fee, the race-kit postal fee, and age rules on an age axis.
 * Editing that has its own tool (fee, total cap, age rules) reuses that tool;
 * nothing here pretends to save something the server does not handle.
 * 2 Dec 2026 (user approved output/menu-data-move-mockup): the postal fee moved here from
 * "เสื้อและของที่ได้รับ" (runners pay it with the entry fee), and the registration-questions box
 * left (it repeated the form editor).
 */
import React, { useId, useMemo, useState } from 'react';
import type { RaceEvent, RegistrationRecord } from '../types';
import { calculateFeeQuote, formatThb } from '../utils/pricing';
import { validateQuotaUpdate } from '../utils/eventConfig';
import { ageBasisDate, resolveAgeBasis } from '../utils/age';
import { getLang, tx, txf } from '../i18n';
import { FaIcon } from './FaIcon';
import '../event-home.css';
import '../event-setup.css';

const DAY = 86_400_000;
const AGE_AXIS_MAX = 80;

const parseDay = (s: string | undefined): number | null => {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

const todayBangkok = (): number => {
  const d = new Date(Date.now() + 7 * 3_600_000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

const shortDate = (ms: number) =>
  new Intl.DateTimeFormat(getLang() === 'en' ? 'en-GB' : 'th-TH', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(ms));

type Jump = { id: string; label: string };

export interface EventPricingViewProps {
  event: RaceEvent;
  /** registrations of this event only */
  registrations: RegistrationRecord[];
  canEdit: boolean;
  onSaveCategoryQuota: (categoryId: string, next: number) => void;
  /** the race-kit postal fee per runner (0–1,000 baht, new registrations only) */
  onSaveShippingFee: (feeSatang: number) => Promise<{ ok: boolean; error?: string }>;
  /** existing tools, reused as they are */
  totalQuotaControl: React.ReactNode;
  feeBearer: React.ReactNode;
  ageRulesEditor: React.ReactNode;
}

export const EventPricingView: React.FC<EventPricingViewProps> = (p) => {
  const uid = useId();
  const ids = {
    price: `${uid}-price`,
    seats: `${uid}-seats`,
    fee: `${uid}-fee`,
    ship: `${uid}-ship`,
    age: `${uid}-age`,
  };
  const jumps: Jump[] = [
    { id: ids.price, label: 'ระยะและราคา' },
    { id: ids.seats, label: 'จำนวนรับ' },
    { id: ids.fee, label: 'ค่าบริการ' },
    { id: ids.ship, label: 'ค่าส่งชุดแข่ง' },
    { id: ids.age, label: 'เกณฑ์อายุ' },
  ];

  return (
    <div className="es-page">
      <header className="es-head">
        <div>
          <h1>{tx('ระยะ ราคา และการรับสมัคร')}</h1>
          <p className="es-sub">{tx('ตั้งว่ามีระยะอะไร ราคาเท่าไร ค่าส่งเท่าไร รับกี่คน และใครสมัครได้')}</p>
        </div>
      </header>

      <nav className="es-jumps" aria-label={tx('ไปยังส่วนของหน้านี้')}>
        {jumps.map((j) => (
          <a key={j.id} href={`#${j.id}`} className="es-jump">
            {tx(j.label)}
          </a>
        ))}
      </nav>

      <PriceTimeline id={ids.price} event={p.event} />
      <SeatsPanel id={ids.seats} {...p} />
      <div id={ids.fee} className="es-anchor">
        {p.feeBearer}
      </div>
      <ShippingPanel id={ids.ship} {...p} />
      <AgePanel id={ids.age} event={p.event} editor={p.ageRulesEditor} canEdit={p.canEdit} />
    </div>
  );
};

/* ---------------- 1. price periods ---------------- */

const PriceTimeline: React.FC<{ id: string; event: RaceEvent }> = ({ id, event }) => {
  const range = useMemo(() => {
    let start = Infinity;
    let end = -Infinity;
    for (const c of event.categories)
      for (const t of c.priceTiers) {
        const a = parseDay(t.startsAt);
        const b = parseDay(t.endsAt);
        if (a !== null) start = Math.min(start, a);
        if (b !== null) end = Math.max(end, b + DAY);
      }
    return Number.isFinite(start) && end > start ? { start, end } : null;
  }, [event.categories]);

  const today = todayBangkok();
  const ticks = useMemo(() => {
    if (!range) return [];
    const set = new Set<number>([range.start]);
    for (const c of event.categories)
      for (const t of c.priceTiers) {
        const a = parseDay(t.startsAt);
        if (a !== null) set.add(a);
      }
    return [...set].sort((a, b) => a - b);
  }, [range, event.categories]);

  const pct = (ms: number) => (range ? ((ms - range.start) / (range.end - range.start)) * 100 : 0);
  const todayIn = range && today >= range.start && today <= range.end;

  return (
    <section id={id} className="es-panel es-anchor" aria-labelledby={`${id}-h`}>
      <div className="es-panel-head">
        <h2 id={`${id}-h`}>{tx('ระยะและช่วงราคา')}</h2>
        {range && (
          <span className="es-sub">
            {txf('เปิดรับ {0} – {1} · ราคาเปลี่ยนเองตามวัน', shortDate(range.start), shortDate(range.end - DAY))}
          </span>
        )}
      </div>

      {event.categories.length === 0 ? (
        <p className="es-empty">{tx('งานนี้ยังไม่มีระยะ')}</p>
      ) : (
        <div className="es-tl">
          {range && (
            <div className="es-tl-axis" aria-hidden="true">
              <span className="es-tl-label-col" />
              <div className="es-tl-scale">
                {ticks.map((t) => (
                  <span key={t} className="es-tl-tick" style={{ left: `${pct(t)}%` }}>
                    {shortDate(t)}
                  </span>
                ))}
                <span className="es-tl-tick is-end" style={{ left: '100%' }}>
                  {txf('ปิด {0}', shortDate(range.end - DAY))}
                </span>
              </div>
            </div>
          )}
          <ul className="es-tl-rows">
            {event.categories.map((cat) => (
              <li key={cat.id} className="es-tl-row">
                <div className="es-tl-label-col">
                  <strong>{tx(cat.name)}</strong>
                  <span className="es-sub">
                    {txf('{0} น. · BIB {1}', tx(cat.startTimeLocal), cat.bibPrefix)}
                  </span>
                </div>
                <div className="es-tl-track">
                  {todayIn && (
                    <span className="es-tl-today" style={{ left: `${pct(today)}%` }} aria-hidden="true">
                      <span>{tx('วันนี้')}</span>
                    </span>
                  )}
                  {cat.priceTiers.map((t) => {
                    const a = parseDay(t.startsAt);
                    const b = parseDay(t.endsAt);
                    const ended = !t.isCurrent && b !== null && b + DAY <= today;
                    const state = t.isCurrent ? 'is-current' : ended ? 'is-ended' : 'is-upcoming';
                    const stateText = t.isCurrent ? 'ใช้อยู่' : ended ? 'จบแล้ว' : 'ยังไม่เริ่ม';
                    const pays = calculateFeeQuote(t.priceSatang, event.feeBearerPolicy).runnerNetPaySatang;
                    const text =
                      `${tx(t.label)} ${formatThb(t.priceSatang)} · ${tx(stateText)}` +
                      (t.isCurrent ? ` · ${txf('นักวิ่งจ่าย {0}', formatThb(pays))}` : '');
                    const style =
                      range && a !== null && b !== null
                        ? { left: `${pct(a)}%`, width: `${Math.max(pct(b + DAY) - pct(a), 4)}%` }
                        : undefined;
                    return (
                      <span key={t.id} className={`es-tl-seg ${state}`} style={style} title={text}>
                        {t.isCurrent && <FaIcon name="circle-check" />}
                        <span className="es-tl-seg-text">{text}</span>
                      </span>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
          <p className="es-legend" aria-hidden="true">
            <span><i className="es-sw is-ended" />{tx('จบแล้ว')}</span>
            <span><i className="es-sw is-current" />{tx('ใช้อยู่')}</span>
            <span><i className="es-sw is-upcoming" />{tx('ยังไม่เริ่ม')}</span>
          </p>
        </div>
      )}
      <p className="es-note">
        {tx('เพิ่มระยะหรือแก้ราคาได้ที่เมนู "ข้อมูลงาน" · ระยะที่มีคนสมัครแล้วลบหรือแก้ระยะทางไม่ได้')}
      </p>
    </section>
  );
};

/* ---------------- 2. seats ---------------- */

const SeatsPanel: React.FC<EventPricingViewProps & { id: string }> = ({
  id,
  event,
  registrations,
  canEdit,
  onSaveCategoryQuota,
  totalQuotaControl,
}) => {
  const counts = useMemo(() => {
    const m: Record<string, { confirmed: number; pending: number }> = {};
    for (const r of registrations) {
      const c = (m[r.categoryId] ??= { confirmed: 0, pending: 0 });
      if (r.registrationStatus === 'confirmed') c.confirmed += 1;
      else if (r.registrationStatus === 'pending_payment') c.pending += 1;
    }
    return m;
  }, [registrations]);

  return (
    <section id={id} className="es-panel es-anchor" aria-labelledby={`${id}-h`}>
      <div className="es-panel-head">
        <h2 id={`${id}-h`}>{tx('จำนวนรับ')}</h2>
        <span className="es-sub">{tx('ลดต่ำกว่าคนที่สมัครแล้วไม่ได้')}</span>
      </div>
      <div className="es-total">{totalQuotaControl}</div>
      <p className="es-legend" aria-hidden="true">
        <span><i className="es-sw is-confirmed" />{tx('ยืนยันแล้ว')}</span>
        <span><i className="es-sw is-pending" />{tx('รอชำระ')}</span>
        <span><i className="es-sw is-min" />{tx('ลดได้ต่ำสุด')}</span>
      </p>
      <ul className="es-seats">
        {event.categories.map((cat) => (
          <SeatRow
            key={cat.id}
            name={cat.name}
            quota={cat.categoryQuota}
            confirmed={counts[cat.id]?.confirmed ?? 0}
            pending={counts[cat.id]?.pending ?? 0}
            canEdit={canEdit}
            onSave={(n) => onSaveCategoryQuota(cat.id, n)}
          />
        ))}
      </ul>
    </section>
  );
};

const SeatRow: React.FC<{
  name: string;
  quota: number;
  confirmed: number;
  pending: number;
  canEdit: boolean;
  onSave: (n: number) => void;
}> = ({ name, quota, confirmed, pending, canEdit, onSave }) => {
  const inputId = useId();
  const [draft, setDraft] = useState(quota);
  const [saved, setSaved] = useState(false);
  React.useEffect(() => {
    setDraft(quota);
  }, [quota]);

  const check = validateQuotaUpdate(draft, confirmed, pending);
  const scale = Math.max(quota, draft || 0, confirmed + pending, 1);
  const w = (n: number) => `${(n / scale) * 100}%`;
  const dirty = draft !== quota;

  return (
    <li className="es-seat">
      <div className="es-seat-name">
        <strong>{tx(name)}</strong>
        <span className="es-sub">{txf('ต่ำสุด {0}', check.minAllowed)}</span>
      </div>
      <div className="es-seat-bar" role="img" aria-label={txf('{0}: ยืนยันแล้ว {1} รอชำระ {2} จากที่รับ {3} คน', tx(name), confirmed, pending, quota)}>
        <span className="es-seat-fill is-confirmed" style={{ width: w(confirmed) }} />
        <span className="es-seat-fill is-pending" style={{ left: w(confirmed), width: w(pending) }} />
        <span className="es-seat-min" style={{ left: w(check.minAllowed) }} />
        <span className="es-seat-cap" style={{ left: `calc(${w(quota)} - 1px)` }} />
      </div>
      {canEdit ? (
        <div className="es-seat-edit">
          <div className="es-stepper">
            <button
              type="button"
              aria-label={txf('ลด {0} ลง 10 ที่', tx(name))}
              disabled={draft - 10 < check.minAllowed}
              onClick={() => {
                setSaved(false);
                setDraft((d) => Math.max(check.minAllowed, d - 10));
              }}
            >
              −
            </button>
            <label htmlFor={inputId} className="es-sr">
              {txf('จำนวนรับของ {0}', tx(name))}
            </label>
            <input
              id={inputId}
              type="number"
              inputMode="numeric"
              className="mono-num"
              min={check.minAllowed}
              value={Number.isFinite(draft) ? draft : ''}
              onChange={(e) => {
                setSaved(false);
                setDraft(Number(e.target.value));
              }}
            />
            <button
              type="button"
              aria-label={txf('เพิ่ม {0} อีก 10 ที่', tx(name))}
              onClick={() => {
                setSaved(false);
                setDraft((d) => (Number.isFinite(d) ? d : 0) + 10);
              }}
            >
              +
            </button>
          </div>
          {dirty && (
            <button
              type="button"
              className="es-btn is-primary es-btn-sm"
              disabled={!check.valid}
              onClick={() => {
                onSave(draft);
                setSaved(true);
              }}
            >
              {tx('บันทึก')}
            </button>
          )}
          {saved && !dirty && <span className="es-ok" role="status">{tx('บันทึกแล้ว')}</span>}
          {!check.valid && (
            <p className="es-error" role="alert">
              {check.message}
            </p>
          )}
        </div>
      ) : (
        <span className="mono-num es-seat-static">
          {txf('{0} / {1} คน', confirmed + pending, quota)}
        </span>
      )}
    </li>
  );
};

/* ---------------- 4. age rules ---------------- */

const AgePanel: React.FC<{ id: string; event: RaceEvent; editor: React.ReactNode; canEdit: boolean }> = ({
  id,
  event,
  editor,
  canEdit,
}) => {
  const [open, setOpen] = useState(false);
  const bases = new Set(event.categories.map((c) => resolveAgeBasis(c)));
  const basisText =
    bases.size === 1 && bases.has('race_day')
      ? txf('นับอายุ ณ วันงาน {0}', shortDate(parseDay(event.eventDate) ?? 0))
      : bases.size === 1
        ? txf('นับอายุ ณ {0}', shortDate(parseDay(ageBasisDate(event.eventDate, 'year_end')) ?? 0))
        : tx('แต่ละระยะนับอายุต่างวันกัน');
  const pos = (age: number) => `${(Math.min(age, AGE_AXIS_MAX) / AGE_AXIS_MAX) * 100}%`;

  return (
    <section id={id} className="es-panel es-anchor" aria-labelledby={`${id}-h`}>
      <div className="es-panel-head">
        <h2 id={`${id}-h`}>{tx('เกณฑ์อายุ')}</h2>
        <span className="es-sub">{txf('{0} · แก้แล้วใบสมัครเดิมคงรุ่นเดิม', basisText)}</span>
        <button
          type="button"
          className="es-link"
          aria-expanded={open}
          aria-controls={`${id}-editor`}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? tx('ปิดตัวแก้') : canEdit ? tx('แก้เกณฑ์อายุ') : tx('ดูรายละเอียด')}
          <FaIcon name={open ? 'chevron-up' : 'chevron-right'} />
        </button>
      </div>

      <div className="es-age">
        <div className="es-age-axis" aria-hidden="true">
          <span className="es-tl-label-col" />
          <div className="es-age-scale">
            {[0, 20, 40, 60, 80].map((a) => (
              <span key={a} style={{ left: pos(a) }}>
                {a === AGE_AXIS_MAX ? tx('80+ ปี') : a}
              </span>
            ))}
          </div>
        </div>
        <ul className="es-age-rows">
          {event.categories.map((cat) => {
            const min = cat.minAge ?? null;
            const max = cat.maxAge ?? null;
            const groups = cat.ageGroups ?? [];
            const open = min === null && max === null;
            const cuts = [...new Set(groups.map((g) => g.minAge).filter((a) => a > (min ?? 0)))];
            const rangeText = open
              ? tx('ไม่จำกัดอายุ')
              : max === null
                ? `${min}+`
                : `${min ?? 0}–${max}`;
            const groupText = groups.length
              ? txf('{0} รุ่น', groups.length)
              : tx('ไม่แบ่งรุ่น');
            return (
              <li key={cat.id} className="es-age-row">
                <strong className="es-tl-label-col">{tx(cat.name)}</strong>
                <div className="es-age-track">
                  <span
                    className={`es-age-band${open ? ' is-open' : ''}`}
                    style={{ left: pos(min ?? 0), width: `calc(${pos(max ?? AGE_AXIS_MAX)} - ${pos(min ?? 0)})` }}
                  >
                    {cuts.map((c) => (
                      <i
                        key={c}
                        className="es-age-cut"
                        style={{
                          left: `${((c - (min ?? 0)) / ((max ?? AGE_AXIS_MAX) - (min ?? 0) || 1)) * 100}%`,
                        }}
                      />
                    ))}
                  </span>
                </div>
                <span className="es-age-text">
                  <strong className="mono-num">{rangeText}</strong> · {groupText}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="es-sub">{tx('ช่องที่คั่นในแถบ = จุดเริ่มของแต่ละรุ่นอายุ')}</p>
      </div>

      <div id={`${id}-editor`} hidden={!open} className="es-age-editor">
        {editor}
      </div>
    </section>
  );
};

/* ---------------- 4. race-kit postal fee (moved from "เสื้อและของที่ได้รับ", 2 Dec 2026) ---------------- */

const ShippingPanel: React.FC<EventPricingViewProps & { id: string }> = ({ id, event, registrations, canEdit, onSaveShippingFee }) => {
  const uid = useId();
  const current = event.kitShippingFeeSatang;
  const [baht, setBaht] = useState(current !== undefined ? String(current / 100) : '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  // runners who picked postal delivery, counted like the kit page counts them
  const postal = registrations.filter(
    (r) =>
      (r.registrationStatus === 'confirmed' || r.registrationStatus === 'pending_payment') &&
      r.kitDeliveryMethod === 'postal_shipping'
  ).length;

  const save = async () => {
    const n = Number(baht);
    if (baht.trim() === '' || !Number.isFinite(n) || n < 0 || n > 1000) {
      setMsg({ ok: false, text: tx('กรอกค่าจัดส่งเป็นตัวเลข 0–1,000 บาท') });
      return;
    }
    setSaving(true);
    const res = await onSaveShippingFee(Math.round(n * 100));
    setSaving(false);
    setMsg(
      res.ok
        ? { ok: true, text: tx('บันทึกแล้ว ใช้กับใบสมัครใหม่ตั้งแต่ตอนนี้') }
        : { ok: false, text: res.error ? tx(res.error) : tx('บันทึกไม่สำเร็จ กรุณาลองอีกครั้ง') }
    );
  };

  return (
    <section id={id} className="es-panel es-anchor" aria-labelledby={`${id}-h`}>
      <div className="es-panel-head">
        <h2 id={`${id}-h`}>{tx('ค่าส่งชุดแข่ง')}</h2>
        <span className="es-sub">{tx('นักวิ่งที่เลือกส่งไปรษณีย์จ่ายพร้อมค่าสมัคร')}</span>
        <span className="es-sub es-push">{txf('เลือกส่งไปรษณีย์ {0} คน', postal)}</span>
      </div>
      <form
        className="kt-calc-inputs"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="kt-field" htmlFor={`${uid}-fee`}>
          {tx('ค่าส่งต่อคน (บาท)')}
          <input
            id={`${uid}-fee`}
            type="number"
            inputMode="decimal"
            min={0}
            max={1000}
            step={1}
            className="mono-num"
            value={baht}
            placeholder="50"
            disabled={!canEdit || saving}
            onChange={(e) => {
              setBaht(e.target.value);
              setMsg(null);
            }}
          />
        </label>
        {canEdit && (
          <button type="submit" className="es-btn es-btn-sm" disabled={saving}>
            {saving ? tx('กำลังบันทึก…') : tx('บันทึก')}
          </button>
        )}
        <p className="es-sub" style={{ flexBasis: '100%', margin: 0 }}>
          {current === undefined
            ? tx('ยังไม่ได้กำหนด หน้าสมัครใช้ค่าเริ่มต้น 50 บาท')
            : txf('ตอนนี้ {0} · จ่ายพร้อมค่าสมัคร · นับเป็นยอดของผู้จัด · มีผลกับใบสมัครใหม่', formatThb(current))}
        </p>
        {msg && (
          <p className={msg.ok ? 'es-ok' : 'es-error'} role={msg.ok ? 'status' : 'alert'} style={{ margin: 0 }}>
            {msg.text}
          </p>
        )}
      </form>
    </section>
  );
};
