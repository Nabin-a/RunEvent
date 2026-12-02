/**
 * The event's core facts — create a new event, or "ข้อมูลงาน" for one that exists
 * (28 Nov 2026, approved mockup `output/create-event-mockup`; the user asked that organizers type
 * each distance themselves, no ready-made distance buttons).
 *
 * Create: start blank or from an earlier event of the organization → name, race type, race day,
 * first start, province, venue → distances (name, length, price, seats) → ask for a merch quote.
 * Edit: the same fields; once people have signed up a distance they hold cannot be removed or change
 * length, and moving the race day / start / place asks for a confirmation first. The server checks
 * everything again (`PUT /api/events/:id/setup`).
 */
import { DateOfBirthInput, TimeOfDayInput } from './DateOfBirthInput';
import { RequiredFieldText } from './RequiredFieldText';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RaceEvent, RegistrationRecord } from '../types';
import { tx, txf } from '../i18n';
import { FaIcon } from './FaIcon';
import { SelectMenu } from './SelectMenu';
import { confirmDiscardClose, useEscapeToClose } from './modalShared';
import { TypeaheadField } from './ThaiPostalAddressSelector';
import { ALL_THAI_PROVINCES } from '../data/thaiPostalAddresses';
import { todayIsoInTimeZone } from '../utils/age';
import {
  RACE_TYPE_OPTIONS,
  editablePriceTier,
  firstStartTime,
  hasSetupErrors,
  parseBaht,
  parseCount,
  parseKm,
  validateEventSetup,
  type EventSetupInput,
  type RaceType,
  type SetupErrors,
} from '../utils/eventSetup';
import '../event-form.css';

export interface EventSetupPayload extends EventSetupInput {
  copyFromEventId?: string;
  requestProductionHelp?: boolean;
}

type SaveResult = { ok: boolean; error?: string };

interface Row {
  key: string;
  /** the distance being edited, or the one it was copied from */
  id?: string;
  name: string;
  km: string;
  price: string;
  quota: string;
}

interface Props {
  mode: 'create' | 'edit';
  /** edit: the event; create: not used */
  event?: RaceEvent;
  /** edit: this event's registrations (seats held per distance) */
  registrations?: RegistrationRecord[];
  /** create: this organization's events to start from */
  sourceEvents?: RaceEvent[];
  canEdit?: boolean;
  /** 'modal': a dialog over the page (create, 30 Nov 2026); 'page': in the page with a side panel (edit) */
  layout?: 'page' | 'modal';
  onSave: (payload: EventSetupPayload) => Promise<SaveResult>;
  onCancel?: () => void;
}

let rowSeq = 0;
/** the form is drawn again with the saved event after a save; this carries the "saved" note across */
const savedNote = new Map<string, string>();
// unique across mounts and hot reloads (a reused key made two rows edit together)
const newKey = () => `r${Date.now().toString(36)}${++rowSeq}`;
const blankRow = (): Row => ({ key: newKey(), name: '', km: '', price: '', quota: '' });
const bahtText = (satang: number | undefined) => (satang === undefined ? '' : String(Math.round(satang / 100)));

function rowsOf(ev: RaceEvent, today: string): Row[] {
  return ev.categories.map((c) => ({
    key: newKey(),
    id: c.id,
    name: c.name,
    km: String(c.distanceKm),
    price: bahtText(editablePriceTier(c, today)?.priceSatang),
    quota: String(c.categoryQuota),
  }));
}

const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const thaiDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return y && m && d ? `${d} ${THAI_MONTHS[m - 1]} ${y + 543}` : iso;
};

export const EventSetupForm: React.FC<Props> = ({
  mode,
  event,
  registrations = [],
  sourceEvents = [],
  canEdit = true,
  layout = 'page',
  onSave,
  onCancel,
}) => {
  const today = todayIsoInTimeZone('Asia/Bangkok');
  const isEdit = mode === 'edit' && !!event;

  const [startFrom, setStartFrom] = useState<'blank' | 'copy'>('blank');
  const [sourceId, setSourceId] = useState('');
  const [titleTh, setTitleTh] = useState(isEdit ? event!.titleTh : '');
  const [raceType, setRaceType] = useState<RaceType | ''>(isEdit ? event!.raceType : '');
  const [eventDate, setEventDate] = useState(isEdit ? event!.eventDate : '');
  const [startTime, setStartTime] = useState(isEdit ? firstStartTime(event!) : '');
  const [province, setProvince] = useState(isEdit ? event!.province : '');
  const [venue, setVenue] = useState(isEdit ? event!.venue : '');
  const [rows, setRows] = useState<Row[]>(() => (isEdit ? rowsOf(event!, today) : [blankRow()]));
  const [wantQuote, setWantQuote] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState('');
  const [savedAt, setSavedAt] = useState(() => {
    const note = isEdit ? savedNote.get(event!.id) ?? '' : '';
    if (isEdit) savedNote.delete(event!.id);
    return note;
  });
  const [confirming, setConfirming] = useState(false);

  /* seats held per distance (edit) */
  const held = useMemo(() => {
    const m = new Map<string, { held: number; any: number }>();
    registrations.forEach((r) => {
      const v = m.get(r.categoryId) ?? { held: 0, any: 0 };
      v.any += 1;
      if (r.registrationStatus === 'confirmed' || r.registrationStatus === 'pending_payment') v.held += 1;
      m.set(r.categoryId, v);
    });
    return m;
  }, [registrations]);
  const heldTotal = [...held.values()].reduce((s, v) => s + v.held, 0);

  const input: EventSetupInput = {
    titleTh: titleTh.trim(),
    raceType: raceType as RaceType,
    eventDate,
    startTime,
    province: province.trim(),
    venue: venue.trim(),
    categories: rows.map((r) => ({
      id: r.id,
      name: r.name.trim(),
      distanceKm: parseKm(r.km),
      priceBaht: parseBaht(r.price),
      quota: parseCount(r.quota),
    })),
  };
  const errors: SetupErrors = validateEventSetup(input, {
    today,
    provinces: ALL_THAI_PROVINCES,
    allowPastDate: isEdit && eventDate === event!.eventDate,
  });
  const show = tried ? errors : {};
  const rowErr = (i: number) => show.rows?.[i] ?? {};

  const pickSource = (id: string) => {
    setSourceId(id);
    const src = sourceEvents.find((e) => e.id === id);
    if (!src) return;
    setRaceType(src.raceType);
    setStartTime(firstStartTime(src));
    setProvince(src.province);
    setVenue(src.venue);
    setRows(rowsOf(src, today));
  };

  const setRow = (key: string, patch: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setServerError('');
  };

  /* what is still missing, in words, for the footer */
  const missing: string[] = [];
  if (errors.titleTh) missing.push(tx('ชื่องาน'));
  if (errors.raceType) missing.push(tx('ประเภทงาน'));
  if (errors.eventDate) missing.push(tx('วันจัดงาน'));
  if (errors.startTime) missing.push(tx('เวลาปล่อยตัว'));
  if (errors.province) missing.push(tx('จังหวัด'));
  if (errors.categories) missing.push(tx('ระยะ'));
  Object.entries(errors.rows ?? {}).forEach(([i, e]) => {
    const r = rows[Number(i)];
    const label = r?.name.trim() || txf('ระยะที่ {0}', Number(i) + 1);
    if (e.name) missing.push(txf('ชื่อระยะที่ {0}', Number(i) + 1));
    if (e.distanceKm) missing.push(txf('ระยะทาง {0}', label));
    if (e.priceBaht) missing.push(txf('ราคา {0}', label));
    if (e.quota) missing.push(txf('จำนวนรับ {0}', label));
  });

  const prices = input.categories.map((c) => c.priceBaht).filter((n) => Number.isInteger(n));
  const priceRange = prices.length
    ? Math.min(...prices) === Math.max(...prices)
      ? `฿${Math.min(...prices).toLocaleString('th-TH')}`
      : `฿${Math.min(...prices).toLocaleString('th-TH')}–฿${Math.max(...prices).toLocaleString('th-TH')}`
    : '';

  /* moving race day, start or place after people signed up needs a second look */
  const movedFacts: string[] = [];
  if (isEdit) {
    if (eventDate !== event!.eventDate) movedFacts.push(txf('วันงาน {0} เป็น {1}', thaiDate(event!.eventDate), thaiDate(eventDate)));
    if (startTime !== firstStartTime(event!)) movedFacts.push(txf('เวลาปล่อยตัว {0} เป็น {1} น.', firstStartTime(event!), startTime));
    if (province.trim() !== event!.province || venue.trim() !== event!.venue) movedFacts.push(tx('สถานที่จัดงาน'));
  }

  const submit = async (confirmed = false) => {
    setTried(true);
    setServerError('');
    setSavedAt('');
    if (hasSetupErrors(errors)) {
      // send keyboard and screen-reader users to the first box that needs fixing
      window.setTimeout(() => {
        (document.querySelector('.ef-form [aria-invalid="true"]') as HTMLElement | null)?.focus();
      }, 0);
      return;
    }
    if (isEdit && heldTotal > 0 && movedFacts.length && !confirmed) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setBusy(true);
    const res = await onSave({
      ...input,
      ...(mode === 'create' && startFrom === 'copy' && sourceId ? { copyFromEventId: sourceId } : {}),
      ...(mode === 'create' ? { requestProductionHelp: wantQuote } : {}),
    });
    setBusy(false);
    if (!res.ok) {
      setServerError(res.error ?? tx('บันทึกไม่สำเร็จ ลองอีกครั้ง'));
      return;
    }
    if (isEdit) {
      setTried(false);
      const at = new Intl.DateTimeFormat('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }).format(new Date());
      savedNote.set(event!.id, at);
      setSavedAt(at);
    }
  };

  const readOnly = !canEdit;
  // the race-day year wheel: this year and the next three, plus a saved date's own year
  const thisYear = Number(today.slice(0, 4));
  const eventYears = [...new Set([...(isEdit ? [Number(event!.eventDate.slice(0, 4))] : []), thisYear, thisYear + 1, thisYear + 2, thisYear + 3])]
    .filter((y) => Number.isFinite(y))
    .sort((a, b) => a - b);

  const dirty =
    !isEdit &&
    (startFrom === 'copy' ||
      !!titleTh.trim() ||
      !!raceType ||
      !!eventDate ||
      !!startTime ||
      !!province.trim() ||
      !!venue.trim() ||
      wantQuote ||
      rows.some((r) => r.name || r.km || r.price || r.quota));
  const requestClose = () => {
    if (busy) return;
    confirmDiscardClose(dirty, () => onCancel?.());
  };
  const bodyRef = useRef<HTMLDivElement>(null);
  const isModal = layout === 'modal';
  // the dialog closes only from ยกเลิก or the X (2 Dec 2026, user request): Escape and a click on
  // the backdrop do not close it; Escape still steps back from the confirm step
  useEscapeToClose(() => {
    if (isModal && confirming) setConfirming(false);
  });
  useEffect(() => {
    if (!isModal) return;
    const opener = document.activeElement as HTMLElement | null;
    document.getElementById('ef-name')?.focus();
    // the page under the dialog stays put
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      opener?.focus?.();
    };
  }, [isModal]);
  const fieldErr = (key: keyof SetupErrors, id: string) =>
    show[key] ? (
      <span className="ef-msg" id={`${id}-err`}>
        {tx(String(show[key]))}
      </span>
    ) : null;
  const invalid = (key: keyof SetupErrors) => (show[key] ? true : undefined);
  const describe = (key: keyof SetupErrors, id: string) => (show[key] ? `${id}-err` : undefined);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submit();
  };

  const pageHead = (
        <div className="ef-head">
          <div>
            <h2 id="ef-h">{tx(isEdit ? 'ชื่อ วัน สถานที่ และระยะ' : 'เริ่มงานแบบร่าง')}</h2>
            <p className="ef-sub">
              {tx(
                isEdit
                  ? 'ข้อมูลหลักที่ขึ้นบนหน้างาน ใบสมัคร และใบยืนยัน'
                  : 'กรอกเท่าที่รู้ตอนนี้ แก้ได้ทุกช่อง นักวิ่งยังไม่เห็นงานนี้จนกว่าคุณจะเปิดรับสมัคร'
              )}
            </p>
          </div>
          {isEdit && (
            <span className={`ef-badge${heldTotal ? ' is-amber' : ''}`}>
              {heldTotal ? txf('มีผู้สมัครแล้ว {0} คน', heldTotal) : tx('ยังไม่มีผู้สมัคร · แก้ได้ทุกช่อง')}
            </span>
          )}
        </div>
  );

  const body = (
    <>
        {isEdit && heldTotal > 0 && (
          <p className="ef-warn" role="note">
            <FaIcon name="triangle-exclamation" />
            <span>
              {tx(
                'มีผู้สมัครแล้ว แก้วันงาน เวลาปล่อยตัว หรือสถานที่ ระบบจะถามยืนยันก่อนบันทึก ระยะที่มีคนสมัครแล้วลบไม่ได้และแก้ระยะทางไม่ได้ ราคาใหม่ใช้กับใบสมัครใหม่เท่านั้น'
              )}
            </span>
          </p>
        )}

        {/* 1. start from (create) */}
        {!isEdit && (
          <section className="ef-sec" aria-labelledby="ef-s1">
            <h3 id="ef-s1" className="ef-sec-title">
              <b>1</b>
              {tx('เริ่มจาก')}
            </h3>
            <div className="ef-start" role="radiogroup" aria-labelledby="ef-s1">
              {(
                [
                  ['blank', 'งานใหม่ทั้งหมด', 'ตั้งระยะและราคาเองด้านล่าง'],
                  ['copy', 'คัดลอกจากงานเดิม', 'เหมาะกับงานที่จัดทุกปี'],
                ] as const
              ).map(([v, label, sub]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={startFrom === v}
                  disabled={v === 'copy' && sourceEvents.length === 0}
                  onClick={() => {
                    setStartFrom(v);
                    if (v === 'blank') {
                      setSourceId('');
                      setRows([blankRow()]);
                    }
                  }}
                >
                  <i className="ef-dot" aria-hidden="true" />
                  <span>
                    <strong>{tx(label)}</strong>
                    <span>{tx(sub)}</span>
                  </span>
                </button>
              ))}
            </div>
            {startFrom === 'copy' && (
              <div className="ef-copy">
                <div className="ef-field">
                  <label htmlFor="ef-source">{tx('งานต้นแบบ')}</label>
                  <SelectMenu
                    id="ef-source"
                    value={sourceId}
                    placeholder={tx('เลือกงานที่จะคัดลอก')}
                    options={sourceEvents.map((e) => ({ value: e.id, label: `${e.titleTh} · ${thaiDate(e.eventDate)}` }))}
                    onChange={pickSource}
                  />
                </div>
                <ul className="ef-copy-list" aria-label={tx('สิ่งที่คัดลอก')}>
                  {['ระยะ ราคา จำนวนรับ', 'เกณฑ์อายุ', 'คำถามในใบสมัคร', 'หน้างาน', 'ไซซ์เสื้อ'].map((t) => (
                    <li key={t}>
                      <FaIcon name="check" />
                      {tx(t)}
                    </li>
                  ))}
                  {['ผู้สมัครและข้อมูลส่วนตัว', 'ยอดขาย'].map((t) => (
                    <li key={t} className="is-no">
                      <FaIcon name="xmark" />
                      {tx(t)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* 2. the event */}
        <section className="ef-sec" aria-labelledby="ef-s2">
          <h3 id="ef-s2" className="ef-sec-title">
            {!isEdit && <b>2</b>}
            {tx('ข้อมูลงาน')}
          </h3>
          <div className="ef-grid">
            <div className="ef-field is-full">
              <label htmlFor="ef-name"><RequiredFieldText text={tx('ชื่องาน *')} /></label>
              <input
                id="ef-name"
                className="ef-in"
                value={titleTh}
                maxLength={120}
                readOnly={readOnly}
                placeholder={tx('เช่น ขอนแก่น ซิตี้ รัน 2027')}
                aria-invalid={invalid('titleTh')}
                aria-describedby={describe('titleTh', 'ef-name')}
                onChange={(e) => setTitleTh(e.target.value)}
              />
              {fieldErr('titleTh', 'ef-name')}
            </div>
            <div className="ef-field is-full">
              <span className="ef-lab" id="ef-type-l">
                <RequiredFieldText text={tx('ประเภทงาน *')} />
              </span>
              <div className="ef-chips" role="radiogroup" aria-labelledby="ef-type-l" aria-describedby={describe('raceType', 'ef-type')}>
                {RACE_TYPE_OPTIONS.map((o, i) => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    className="ef-chip"
                    aria-checked={raceType === o.value}
                    aria-invalid={i === 0 ? invalid('raceType') : undefined}
                    disabled={readOnly}
                    onClick={() => setRaceType(o.value)}
                  >
                    {raceType === o.value && <FaIcon name="check" />}
                    {tx(o.label)}
                  </button>
                ))}
              </div>
              {fieldErr('raceType', 'ef-type')}
            </div>
            <div className="ef-field">
              <label htmlFor="ef-date"><RequiredFieldText text={tx('วันจัดงาน *')} /></label>
              {/* the same day / month / year fields as the profile's date of birth (2 Dec 2026, user
                  request), from this year on; the date must still be in the future (setup check) */}
              {readOnly ? (
                <input id="ef-date" className="ef-in" readOnly value={eventDate ? thaiDate(eventDate) : ''} />
              ) : (
                <DateOfBirthInput
                  id="ef-date"
                  valueIso={eventDate}
                  onChangeIso={setEventDate}
                  years={eventYears}
                  fallbackIso={today}
                  groupLabel="วันจัดงาน"
                  yearLabel="ปีที่จัดงาน"
                  invalid={!!invalid('eventDate')}
                  ariaDescribedBy={describe('eventDate', 'ef-date')}
                />
              )}
              {fieldErr('eventDate', 'ef-date')}
              {isEdit && heldTotal > 0 && !show.eventDate && (
                <span className="ef-lock">{txf('เปลี่ยนแล้วระบบถามยืนยันก่อนบันทึก มีผู้สมัคร {0} คน', heldTotal)}</span>
              )}
            </div>
            <div className="ef-field">
              <label htmlFor="ef-time"><RequiredFieldText text={tx('เวลาปล่อยตัวรอบแรก *')} /></label>
              {readOnly ? (
                <input id="ef-time" className="ef-in" readOnly value={startTime} />
              ) : (
                <TimeOfDayInput
                  id="ef-time"
                  value={startTime}
                  onChange={setStartTime}
                  groupLabel={tx('เวลาปล่อยตัวรอบแรก')}
                  invalid={!!invalid('startTime')}
                  ariaDescribedBy={show.startTime ? 'ef-time-err' : 'ef-time-hint'}
                />
              )}
              {fieldErr('startTime', 'ef-time')}
              <span className="ef-hint" id="ef-time-hint">
                {tx('ใช้นับถอยหลังบนหน้างาน · เวลาประเทศไทย')}
              </span>
            </div>
            <div className="ef-field ef-typeahead">
              <TypeaheadField
                id="ef-prov"
                label={tx('จังหวัด')}
                required
                value={province}
                placeholder={tx('พิมพ์หรือเลือกจังหวัด')}
                options={ALL_THAI_PROVINCES.map((pv) => ({ key: pv, value: pv, data: pv }))}
                invalid={invalid('province')}
                describedBy={describe('province', 'ef-prov')}
                onType={(text) => setProvince(text)}
                onPick={(o) => setProvince(o.data)}
              />
              {fieldErr('province', 'ef-prov')}
              <span className="ef-hint">{tx('พิมพ์ค้นหาได้ · ภาคคิดจากจังหวัดให้เอง')}</span>
            </div>
            <div className="ef-field">
              <label htmlFor="ef-venue">
                {tx('สถานที่ปล่อยตัว')}
              </label>
              <input
                id="ef-venue"
                className="ef-in"
                value={venue}
                maxLength={200}
                readOnly={readOnly}
                placeholder={tx('เช่น ลานจอดรถ อุทยานแห่งชาติ')}
                aria-invalid={invalid('venue')}
                aria-describedby={describe('venue', 'ef-venue')}
                onChange={(e) => setVenue(e.target.value)}
              />
              {fieldErr('venue', 'ef-venue')}
            </div>
          </div>
        </section>

        {/* 3. distances, typed by the organizer */}
        <section className="ef-sec" aria-labelledby="ef-s3">
          <h3 id="ef-s3" className="ef-sec-title">
            {!isEdit && <b>3</b>}
            {tx('ระยะและราคา')}
          </h3>
          <p className="ef-sub ef-sec-sub">{tx('ใส่ระยะทางจริงของแต่ละระยะ เช่น 10.5 หรือ 21.1 กม. เพิ่มได้หลายระยะ')}</p>
          {show.categories && (
            <p className="ef-msg" role="alert">
              {tx(show.categories)}
            </p>
          )}
          <div className="ef-dist">
            <div className="ef-dist-head" aria-hidden="true">
              <span><RequiredFieldText text={tx('ชื่อระยะ *')} /></span>
              <span><RequiredFieldText text={tx('ระยะทาง (กม.) *')} /></span>
              <span><RequiredFieldText text={tx('ราคาค่าสมัคร *')} /></span>
              <span><RequiredFieldText text={tx('จำนวนรับ (คน) *')} /></span>
              <span />
            </div>
            {rows.length === 0 && <p className="ef-dist-empty">{tx('ยังไม่มีระยะ กด "เพิ่มระยะ" แล้วใส่ระยะทาง')}</p>}
            {rows.map((r, i) => {
              const e = rowErr(i);
              const taken = isEdit && r.id ? held.get(r.id) : undefined;
              const lockedKm = !!taken && taken.held > 0;
              const cantRemove = !!taken && taken.any > 0;
              const label = r.name.trim() || txf('ระยะที่ {0}', i + 1);
              const idp = `ef-r${r.key}`;
              const tier = isEdit && r.id ? event!.categories.find((c) => c.id === r.id) : undefined;
              const tierLabel = tier ? editablePriceTier(tier, today)?.label : undefined;
              return (
                <div key={r.key} className={`ef-row${Object.keys(e).length ? ' is-bad' : ''}`}>
                  <div className="ef-c-name">
                    <label className="ef-c-lab" htmlFor={`${idp}-n`}>
                      <RequiredFieldText text={tx('ชื่อระยะ *')} />
                    </label>
                    <input
                      id={`${idp}-n`}
                      className="ef-in"
                      value={r.name}
                      maxLength={60}
                      readOnly={readOnly}
                      placeholder={tx('เช่น Half Marathon')}
                      aria-invalid={e.name ? true : undefined}
                      aria-describedby={e.name ? `${idp}-err` : undefined}
                      onChange={(ev) => setRow(r.key, { name: ev.target.value })}
                    />
                  </div>
                  <div className="ef-c-km">
                    <label className="ef-c-lab" htmlFor={`${idp}-k`}>
                      <RequiredFieldText text={tx('ระยะทาง (กม.) *')} />
                    </label>
                    <input
                      id={`${idp}-k`}
                      className="ef-in mono-num"
                      inputMode="decimal"
                      value={r.km}
                      readOnly={readOnly || lockedKm}
                      placeholder={tx('เช่น 10.5')}
                      aria-invalid={e.distanceKm ? true : undefined}
                      aria-describedby={e.distanceKm ? `${idp}-err` : lockedKm ? `${idp}-lock` : undefined}
                      onChange={(ev) => setRow(r.key, { km: ev.target.value })}
                    />
                  </div>
                  <div className="ef-c-price">
                    <label className="ef-c-lab" htmlFor={`${idp}-p`}>
                      <RequiredFieldText text={tx('ราคา *')} />
                    </label>
                    <span className="ef-money">
                      <input
                        id={`${idp}-p`}
                        className="ef-in mono-num"
                        inputMode="numeric"
                        value={r.price}
                        readOnly={readOnly}
                        placeholder={tx('เช่น 650')}
                        aria-invalid={e.priceBaht ? true : undefined}
                        aria-describedby={e.priceBaht ? `${idp}-err` : undefined}
                        onChange={(ev) => setRow(r.key, { price: ev.target.value })}
                      />
                    </span>
                  </div>
                  <div className="ef-c-quota">
                    <label className="ef-c-lab" htmlFor={`${idp}-q`}>
                      <RequiredFieldText text={tx('จำนวนรับ (คน) *')} />
                    </label>
                    <input
                      id={`${idp}-q`}
                      className="ef-in mono-num"
                      inputMode="numeric"
                      value={r.quota}
                      readOnly={readOnly}
                      placeholder={tx('เช่น 300')}
                      aria-invalid={e.quota ? true : undefined}
                      aria-describedby={e.quota ? `${idp}-err` : undefined}
                      onChange={(ev) => setRow(r.key, { quota: ev.target.value })}
                    />
                  </div>
                  <div className="ef-c-del">
                    {!readOnly && (
                      <button
                        type="button"
                        className="ef-del"
                        aria-label={txf('ลบ {0}', label)}
                        disabled={cantRemove}
                        title={cantRemove ? tx('มีผู้สมัครแล้ว ลบไม่ได้') : undefined}
                        onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                      >
                        <FaIcon name="xmark" />
                      </button>
                    )}
                  </div>
                  {Object.keys(e).length > 0 && (
                    <span className="ef-msg ef-row-msg" id={`${idp}-err`}>
                      {Object.values(e)
                        .map((m) => tx(String(m)))
                        .join(' · ')}
                    </span>
                  )}
                  {taken && taken.any > 0 && (
                    <span className="ef-taken" id={`${idp}-lock`}>
                      {txf('สมัครแล้ว {0} คน', taken.held)}
                      {' · '}
                      {tx(lockedKm ? 'ลบไม่ได้ · แก้ระยะทางไม่ได้' : 'ลบไม่ได้')}
                      {tierLabel && tier && tier.priceTiers.length > 1 ? ` · ${txf('ราคาที่แก้คือช่วง {0}', tierLabel)}` : ''}
                    </span>
                  )}
                </div>
              );
            })}
            {!readOnly && rows.length < 12 && (
              <button
                type="button"
                className="ef-add"
                onClick={() => {
                  const r = blankRow();
                  setRows((rs) => [...rs, r]);
                  window.setTimeout(() => document.getElementById(`ef-r${r.key}-n`)?.focus(), 0);
                }}
              >
                <FaIcon name="plus" />
                {tx('เพิ่มระยะ')}
              </button>
            )}
          </div>
          <p className="ef-fee">{tx('ค่าบริการระบบ 5% + ฿15 ต่อใบสมัคร เลือกทีหลังได้ว่านักวิ่งหรือผู้จัดเป็นคนจ่าย')}</p>
        </section>

        {/* 4. help from the team (create) */}
        {!isEdit && (
          <section className="ef-sec" aria-labelledby="ef-s4">
            <h3 id="ef-s4" className="ef-sec-title">
              <b>4</b>
              {tx('ให้ทีมกระต่ายช่วย')}
            </h3>
            <label className="ef-check">
              <input type="checkbox" checked={wantQuote} onChange={(e) => setWantQuote(e.target.checked)} />
              <span>{tx('ขอใบเสนอราคาผลิตเสื้อและเหรียญของงานนี้ ทีมจะติดต่อกลับทางอีเมลองค์กร')}</span>
            </label>
          </section>
        )}

        {confirming && (
          <div className="ef-confirm" role="alertdialog" aria-labelledby="ef-cf-h" aria-describedby="ef-cf-d">
            <h3 id="ef-cf-h">{txf('ยืนยันเปลี่ยนข้อมูลงานที่มีผู้สมัครแล้ว {0} คน', heldTotal)}</h3>
            <p id="ef-cf-d">
              {movedFacts.join(' · ')}
              {'. '}
              {tx('ผู้สมัครจะเห็นข้อมูลใหม่ในหน้างานและใบยืนยัน ควรแจ้งผู้สมัครทางช่องทางขององค์กรด้วย')}
            </p>
            <div className="ef-btns">
              <button type="button" className="oe-btn" onClick={() => setConfirming(false)}>
                {tx('กลับไปแก้')}
              </button>
              <button type="button" className="oe-btn is-primary" autoFocus onClick={() => void submit(true)}>
                {tx('ยืนยันบันทึก')}
              </button>
            </div>
          </div>
        )}
    </>
  );

  const footer = readOnly ? null : (
          <div className="ef-foot">
            <div className="ef-sum" aria-live="polite">
              {serverError ? (
                <span className="ef-sum-bad" role="alert">
                  {serverError}
                </span>
              ) : tried && missing.length ? (
                <span className="ef-sum-bad" role="alert">
                  {txf('ยังขาด {0} ช่อง', missing.length)}
                  {/* the list stays on wide screens; on a phone the boxes are marked and the bar stays short */}
                  <span className="ef-sum-list">: {missing.join(', ')}</span>
                </span>
              ) : savedAt ? (
                <span className="ef-sum-ok">
                  <FaIcon name="circle-check" />
                  {txf('บันทึกแล้ว {0} น.', savedAt)}
                </span>
              ) : !isEdit ? (
                <span>
                  {txf('จะสร้างงานร่าง {0} ระยะ', rows.length)}
                  {priceRange ? ` ${txf('ราคา {0}', priceRange)}` : ''}
                </span>
              ) : null}
            </div>
            <div className="ef-btns">
              {onCancel && (
                <button type="button" className="oe-btn" onClick={isModal ? requestClose : onCancel}>
                  {tx('ยกเลิก')}
                </button>
              )}
              <button type="submit" className="oe-btn is-primary" disabled={busy || confirming} aria-busy={busy || undefined}>
                {tx(busy ? 'กำลังบันทึก…' : isEdit ? 'บันทึก' : 'สร้างงานร่าง')}
              </button>
            </div>
          </div>
  );

  // "สร้างงานใหม่" opens over the event list (30 Nov 2026, user request "สร้างงานใหม่ทำเป็น modal")
  if (layout === 'modal') {
    return createPortal(
      <div className="runner-modal-backdrop ef-modal-backdrop">
        <div className="runner-modal-dialog ef-modal" role="dialog" aria-modal="true" aria-labelledby="ef-h" aria-describedby="ef-h-sub">
          <form className="runner-modal-form ef-form" noValidate onSubmit={onSubmit}>
            <div className="runner-modal-header">
              <div>
                <h2 id="ef-h" className="ef-modal-title">
                  {tx('สร้างงานใหม่')}
                </h2>
                <p id="ef-h-sub" className="ef-sub">
                  {tx('กรอกเท่าที่รู้ตอนนี้ แก้ได้ทุกช่อง นักวิ่งยังไม่เห็นงานนี้จนกว่าคุณจะเปิดรับสมัคร')}
                </p>
              </div>
              <button type="button" className="runner-modal-close-btn" aria-label={tx('ปิดหน้าต่างสร้างงาน')} onClick={requestClose}>
                <FaIcon name="xmark" />
              </button>
            </div>
            <div className="runner-modal-body ef-modal-body" ref={bodyRef}>
              {body}
            </div>
            {footer}
          </form>
        </div>
      </div>,
      document.body
    );
  }

  return (
    <div className="ef-layout">
      <form className="ef-form oe-panel" noValidate onSubmit={onSubmit} aria-labelledby="ef-h">
        {pageHead}
        {body}
        {footer}
      </form>

      <aside className="ef-aside">
        {isEdit ? (
          <div className="oe-panel">
            <h3>{tx('ขึ้นที่ไหนบ้าง')}</h3>
            <ol className="ef-next">
              <li>
                <span>
                  <strong>{tx('หน้างาน')}</strong>
                  {tx('ชื่อ วัน สถานที่ นับถอยหลัง')}
                </span>
              </li>
              <li>
                <span>
                  <strong>{tx('ใบสมัครและใบยืนยัน')}</strong>
                  {tx('ระยะ ราคา เวลาปล่อยตัว')}
                </span>
              </li>
              <li>
                <span>
                  <strong>{tx('ปฏิทินงานวิ่ง')}</strong>
                  {tx('วันงาน จังหวัด ประเภท')}
                </span>
              </li>
            </ol>
          </div>
        ) : (
          <>
            <div className="oe-panel">
              <h3>{tx('หลังสร้างงาน')}</h3>
              <ol className="ef-next">
                <li>
                  <span>
                    <strong>{tx('หน้างานและฟอร์มสมัคร')}</strong>
                    {tx('ภาพปก รายละเอียด คำถามในใบสมัคร')}
                  </span>
                </li>
                <li>
                  <span>
                    <strong>{tx('เสื้อและของที่ได้รับ')}</strong>
                    {tx('ไซซ์ จำนวน วิธีรับของ')}
                  </span>
                </li>
                <li>
                  <span>
                    <strong>{tx('เปิดรับสมัคร')}</strong>
                    {tx('กดเปิดเองที่หน้าหลักของงานเมื่อพร้อม')}
                  </span>
                </li>
              </ol>
            </div>
            <p className="ef-note">
              {tx('ระบบไม่ใส่ระยะ ราคา หรือจำนวนรับแทนให้ ทุกระยะต้องมีระยะทาง ราคา และจำนวนรับ ส่วนสถานที่ที่ยังว่างจะขึ้นในรายการ "ต้องทำ" ของงาน')}
            </p>
          </>
        )}
      </aside>
    </div>
  );
};
