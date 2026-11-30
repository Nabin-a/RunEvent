/**
 * Event data behind the system parts of the sign-up form, edited from the form editor's panel
 * (30 Nov 2026, user request "ทำให้แก้ไขข้อมูลได้หมดทุกอย่าง" — everything in the form plus the
 * event data it shows). Each part saves through the same server checks as its own menu:
 * distances / prices / seats → `PUT /api/events/:id/setup`, shirt sizes → the shirt settings,
 * kit shipping fee and who pays the service fee → the event settings. Souvenirs are products of
 * the event shop, so the panel lists them and opens the shop menu.
 */
import { useState } from 'react';
import type { FeeBearerPolicy, RaceEvent, ShirtStock } from '../../types';
import { tx, txf } from '../../i18n';
import { FaIcon } from '../FaIcon';
import { FeeBearerPicker } from '../FeeBearerPicker';
import { ALL_THAI_PROVINCES } from '../../data/thaiPostalAddresses';
import { todayIsoInTimeZone } from '../../utils/age';
import { formatThb } from '../../utils/pricing';
import {
  editablePriceTier,
  firstStartTime,
  hasSetupErrors,
  parseBaht,
  parseCount,
  parseKm,
  validateEventSetup,
  type EventSetupInput,
} from '../../utils/eventSetup';

type Result = { ok: boolean; error?: string };

export interface FormDataActions {
  saveSetup: (payload: EventSetupInput) => Promise<Result>;
  saveShirts: (stocks: ShirtStock[]) => void;
  saveShippingFee: (satang: number) => Promise<Result>;
  saveFeeBearer: (policy: FeeBearerPolicy) => void;
}

export type FormDataPart = 'category' | 'participant' | 'shirts' | 'souvenir' | 'delivery' | 'review' | 'pay';

const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'];

export function FormDataPanel({
  event,
  canEdit,
  part,
  actions,
  onOpenSection,
}: {
  event: RaceEvent;
  canEdit: boolean;
  part: FormDataPart;
  actions?: FormDataActions;
  onOpenSection: (section: string) => void;
}) {
  const editable = canEdit && !!actions;
  return (
    <section className="st-panel-sec fdp" aria-label={tx('ข้อมูลงานในส่วนนี้')}>
      <p className="st-panel-h">
        <FaIcon name="database" /> {tx('ข้อมูลงานในส่วนนี้')}
      </p>
      {part === 'category' && <Distances event={event} editable={editable} actions={actions} onOpenSection={onOpenSection} />}
      {(part === 'participant' || part === 'shirts') && <Shirts event={event} editable={editable} actions={actions} />}
      {part === 'souvenir' && <Souvenirs event={event} onOpenSection={onOpenSection} />}
      {part === 'delivery' && <Shipping event={event} editable={editable} actions={actions} />}
      {(part === 'review' || part === 'pay') && (
        <div className="fdp-block">
          <p className="fdp-label">{tx('ใครจ่ายค่าบริการระบบ')}</p>
          <FeeBearerPicker event={event} canEdit={editable} onChange={(p) => actions?.saveFeeBearer(p)} />
        </div>
      )}
    </section>
  );
}

function Distances({
  event,
  editable,
  actions,
  onOpenSection,
}: {
  event: RaceEvent;
  editable: boolean;
  actions?: FormDataActions;
  onOpenSection: (section: string) => void;
}) {
  const today = todayIsoInTimeZone('Asia/Bangkok');
  const start = () =>
    event.categories.map((c) => ({
      id: c.id as string | undefined,
      name: c.name,
      km: String(c.distanceKm),
      price: String(Math.round((editablePriceTier(c, today)?.priceSatang ?? 0) / 100)),
      quota: String(c.categoryQuota),
    }));
  const [rows, setRows] = useState(start);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(rows) !== JSON.stringify(start());

  const payload: EventSetupInput = {
    titleTh: event.titleTh,
    raceType: event.raceType,
    eventDate: event.eventDate,
    startTime: firstStartTime(event) || '06:00',
    province: event.province,
    venue: event.venue,
    categories: rows.map((r) => ({
      id: r.id,
      name: r.name.trim(),
      distanceKm: parseKm(r.km),
      priceBaht: parseBaht(r.price),
      quota: parseCount(r.quota),
    })),
  };
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => {
    setMsg(null);
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  const save = async () => {
    if (!actions) return;
    const errs = validateEventSetup(payload, { today, provinces: ALL_THAI_PROVINCES, allowPastDate: true });
    if (hasSetupErrors(errs)) {
      const row = errs.rows ? Object.entries(errs.rows)[0] : undefined;
      setMsg({ ok: false, text: row ? txf('ระยะที่ {0}: {1}', Number(row[0]) + 1, tx(String(Object.values(row[1])[0]))) : tx(String(errs.categories ?? 'ข้อมูลยังไม่ครบ')) });
      return;
    }
    setBusy(true);
    const res = await actions.saveSetup(payload);
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: tx('บันทึกแล้ว ราคาใหม่ใช้กับใบสมัครใหม่') } : { ok: false, text: res.error ?? tx('บันทึกไม่สำเร็จ') });
  };

  return (
    <div className="fdp-block">
      <p className="fdp-label">{tx('ระยะ ราคา และจำนวนรับ')}</p>
      <ul className="fdp-rows">
        {rows.map((r, i) => (
          <li key={r.id ?? `new-${i}`} className="fdp-dist">
            <input
              className="fdp-in fdp-wide"
              aria-label={tx('ชื่อระยะ')}
              value={r.name}
              readOnly={!editable}
              onChange={(e) => set(i, { name: e.target.value })}
            />
            <label className="fdp-mini">
              <span>{tx('กม.')}</span>
              <input className="fdp-in" inputMode="decimal" value={r.km} readOnly={!editable} onChange={(e) => set(i, { km: e.target.value })} />
            </label>
            <label className="fdp-mini">
              <span>{tx('ราคา ฿')}</span>
              <input className="fdp-in" inputMode="numeric" value={r.price} readOnly={!editable} onChange={(e) => set(i, { price: e.target.value })} />
            </label>
            <label className="fdp-mini">
              <span>{tx('รับ (คน)')}</span>
              <input className="fdp-in" inputMode="numeric" value={r.quota} readOnly={!editable} onChange={(e) => set(i, { quota: e.target.value })} />
            </label>
            {editable && (
              <button
                type="button"
                className="pe-icon-btn fdp-del"
                aria-label={txf('ลบ {0}', r.name || tx('ระยะนี้'))}
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
              >
                <FaIcon name="trash" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <button type="button" className="st-add" onClick={() => setRows((rs) => [...rs, { id: undefined, name: '', km: '', price: '', quota: '' }])}>
          <FaIcon name="plus" />
          <span>{tx('เพิ่มระยะ')}</span>
        </button>
      )}
      {msg && (
        <p className={`fdp-msg ${msg.ok ? 'is-ok' : 'is-err'}`} role="status">
          {msg.text}
        </p>
      )}
      <div className="fdp-actions">
        <button type="button" className="btn-secondary" onClick={() => onOpenSection('evt_info')}>
          {tx('ข้อมูลงานทั้งหมด')}
        </button>
        {editable && (
          <button type="button" className="btn-primary" disabled={!dirty || busy} onClick={() => void save()}>
            {tx(busy ? 'กำลังบันทึก…' : 'บันทึก')}
          </button>
        )}
      </div>
      <p className="fdp-note">{tx('ระยะที่มีคนสมัครแล้วลบหรือแก้ระยะทางไม่ได้ และลดจำนวนรับต่ำกว่าคนที่สมัครแล้วไม่ได้')}</p>
    </div>
  );
}

function Shirts({ event, editable, actions }: { event: RaceEvent; editable: boolean; actions?: FormDataActions }) {
  const start = () => event.shirtStocks.map((s) => ({ ...s, text: String(s.total) }));
  const [rows, setRows] = useState(start);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = rows.some((r, i) => r.text !== String(event.shirtStocks[i]?.total)) || rows.length !== event.shirtStocks.length;
  const missing = SIZE_ORDER.filter((s) => !rows.some((r) => r.size === s));
  const save = () => {
    if (!actions) return;
    const bad = rows.find((r) => {
      const n = parseCount(r.text);
      return !Number.isInteger(n) || n < r.reservedOrConfirmed;
    });
    if (bad) {
      setMsg({ ok: false, text: txf('ไซซ์ {0}: ใส่จำนวนเต็ม ไม่ต่ำกว่าที่จองแล้ว {1} ตัว', bad.size, bad.reservedOrConfirmed) });
      return;
    }
    actions.saveShirts(rows.map(({ size, reservedOrConfirmed, text }) => ({ size, reservedOrConfirmed, total: parseCount(text) })));
    setMsg({ ok: true, text: tx('บันทึกแล้ว') });
  };
  return (
    <div className="fdp-block">
      <p className="fdp-label">{tx('เสื้อแข่ง: จำนวนเปิดจองต่อไซซ์')}</p>
      <ul className="fdp-rows fdp-sizes">
        {rows.map((r, i) => (
          <li key={r.size}>
            <label className="fdp-mini">
              <span>
                {r.size}
                {r.reservedOrConfirmed > 0 && <small> · {txf('จองแล้ว {0}', r.reservedOrConfirmed)}</small>}
              </span>
              <input
                className="fdp-in"
                inputMode="numeric"
                value={r.text}
                readOnly={!editable}
                onChange={(e) => {
                  setMsg(null);
                  setRows((rs) => rs.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)));
                }}
              />
            </label>
          </li>
        ))}
      </ul>
      {editable && missing.length > 0 && (
        <div className="fdp-add-sizes">
          {missing.map((s) => (
            <button
              key={s}
              type="button"
              className="fdp-chip"
              onClick={() => setRows((rs) => [...rs, { size: s as ShirtStock['size'], total: 0, reservedOrConfirmed: 0, text: '0' }])}
            >
              <FaIcon name="plus" /> {s}
            </button>
          ))}
        </div>
      )}
      {msg && (
        <p className={`fdp-msg ${msg.ok ? 'is-ok' : 'is-err'}`} role="status">
          {msg.text}
        </p>
      )}
      {editable && (
        <div className="fdp-actions">
          <button type="button" className="btn-primary" disabled={!dirty} onClick={save}>
            {tx('บันทึก')}
          </button>
        </div>
      )}
    </div>
  );
}

function Souvenirs({ event, onOpenSection }: { event: RaceEvent; onOpenSection: (section: string) => void }) {
  const shown = event.showProductStock !== false;
  return (
    <div className="fdp-block">
      {/* the stock switch lives on the shop page (30 Nov 2026, user request: easier to find) */}
      <p className="fdp-note">
        {tx(shown ? 'นักวิ่งเห็นจำนวนคงเหลือ' : 'ซ่อนจำนวนคงเหลืออยู่')} · {tx('เปลี่ยนได้ที่ร้านค้าของงาน')}
      </p>
      <p className="fdp-label">{tx('สินค้าในร้านค้าของงาน')}</p>
      {event.products.length === 0 ? (
        <p className="fdp-note">{tx('ยังไม่มีสินค้า ขั้นนี้จะไม่แสดงกับนักวิ่งจนกว่าจะมีสินค้าที่ยังขายได้')}</p>
      ) : (
        <ul className="fdp-rows fdp-products">
          {event.products.map((p) => (
            <li key={p.id}>
              <span>{tx(p.nameTh)}</span>
              <span className="mono-num">{formatThb(p.priceSatang)}</span>
              <small>{txf('ขายแล้ว {0}/{1}', p.soldCount, p.stockOrCeiling)}</small>
            </li>
          ))}
        </ul>
      )}
      <div className="fdp-actions">
        <button type="button" className="btn-secondary" onClick={() => onOpenSection('evt_storefront')}>
          {tx('จัดการสินค้า')}
        </button>
      </div>
    </div>
  );
}

function Shipping({ event, editable, actions }: { event: RaceEvent; editable: boolean; actions?: FormDataActions }) {
  const [text, setText] = useState(event.kitShippingFeeSatang !== undefined ? String(Math.round(event.kitShippingFeeSatang / 100)) : '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async () => {
    if (!actions) return;
    const baht = parseBaht(text);
    if (!Number.isInteger(baht) || baht < 0 || baht > 1000) {
      setMsg({ ok: false, text: tx('ค่าส่งต้องเป็นบาทเต็ม 0–1,000') });
      return;
    }
    const res = await actions.saveShippingFee(baht * 100);
    setMsg(res.ok ? { ok: true, text: tx('บันทึกแล้ว ใช้กับใบสมัครใหม่') } : { ok: false, text: res.error ?? tx('บันทึกไม่สำเร็จ') });
  };
  return (
    <div className="fdp-block">
      <label className="fdp-mini fdp-mini-wide">
        <span>{tx('ค่าส่งชุดแข่งทางไปรษณีย์ต่อคน (บาท)')}</span>
        <input
          className="fdp-in"
          inputMode="numeric"
          value={text}
          readOnly={!editable}
          placeholder={tx('ยังไม่ได้กำหนด')}
          onChange={(e) => {
            setMsg(null);
            setText(e.target.value);
          }}
        />
      </label>
      <p className="fdp-note">
        {event.kitPickupWindow ? txf('รับที่หน้างาน: {0}', tx(event.kitPickupWindow)) : tx('ยังไม่ได้ระบุวันและเวลารับของหน้างาน')}
      </p>
      {msg && (
        <p className={`fdp-msg ${msg.ok ? 'is-ok' : 'is-err'}`} role="status">
          {msg.text}
        </p>
      )}
      {editable && (
        <div className="fdp-actions">
          <button type="button" className="btn-primary" onClick={() => void save()}>
            {tx('บันทึก')}
          </button>
        </div>
      )}
    </div>
  );
}
