/**
 * "สต็อก" tab of "เสื้อและของที่ได้รับ" — the event's race shirts per size (2 Dec 2026, user approved
 * output/menu-data-move-mockup, then "รวมแบบมีแท็บ": one menu, this is its second tab). The numbers
 * move every day while entries are open, so they sit apart from the one-time set-up tab.
 * Nothing about the counting changed: the server counts entries holding a place (confirmed and
 * awaiting payment) per set and size, and an organizer can never open fewer than are booked.
 * The souvenir "จำนวนคงเหลือ" switch went back to the event shop the same day: the size table on the
 * event page got its own switch in the page editor (user request "คุมเองได้เลย").
 */
import React, { useId, useState } from 'react';
import type {
  EventShirtSet,
  OrgSizeSet,
  PlatformShirtSizeOption,
  RaceEvent,
  ShirtSizeCode,
  ShirtSizeMeasurement,
  ShirtStock,
} from '../types';
import { resolveShirtSpec } from '../data/runnerProfileDefaults';
import { tx, txf } from '../i18n';
import { FaIcon } from './FaIcon';
import { SelectMenu } from './SelectMenu';
import { EventShirtSetsEditor } from './EventShirtSetsEditor';
import '../event-home.css';
import '../event-setup.css';
import '../event-shop.css';

type ShirtPatch = {
  shirtStocks?: ShirtStock[];
  customSizeChart?: Record<string, ShirtSizeMeasurement>;
};

export interface EventStockViewProps {
  event: RaceEvent;
  platformSizes: PlatformShirtSizeOption[];
  canEdit: boolean;
  /** the event's size sets with their numbers per size (the usual path) */
  librarySets?: OrgSizeSet[];
  onSaveShirtSets?: (sets: EventShirtSet[]) => Promise<{ ok: boolean; error?: string }>;
  /** events without sets: the plain list of sizes */
  onUpdateShirtConfig?: (patch: ShirtPatch) => void;
  /** sets, distances and production requests live on the "ตั้งค่า" tab */
  onOpenKit: () => void;
}

export const EventStockView: React.FC<EventStockViewProps> = (p) => {
  const uid = useId();
  const { event } = p;
  return (
    <>

      {p.onSaveShirtSets ? (
        <section className="es-panel" aria-labelledby={`${uid}-sets-h`}>
          <div className="es-panel-head">
            <h2 id={`${uid}-sets-h`}>{tx('เสื้อแข่งตามชุดไซซ์')}</h2>
            <span className="es-sub">{tx('ลดต่ำกว่าที่จองแล้วไม่ได้ · ไซซ์ที่เต็ม นักวิ่งจะเลือกไม่ได้')}</span>
            <button type="button" className="es-link es-push" onClick={p.onOpenKit}>
              {tx('เพิ่มชุดไซซ์หรือขอผลิตเพิ่มที่แท็บ "ตั้งค่า"')}
              <FaIcon name="chevron-right" />
            </button>
          </div>
          <EventShirtSetsEditor
            event={event}
            library={p.librarySets ?? []}
            canEdit={p.canEdit}
            stockOnly
            onSave={p.onSaveShirtSets}
          />
        </section>
      ) : (
        <ShirtSizes id={`${uid}-sizes`} {...p} />
      )}
    </>
  );
};

/* ---------------- shirts per size ---------------- */

const ShirtSizes: React.FC<EventStockViewProps & { id: string }> = ({
  id,
  event,
  platformSizes,
  canEdit,
  onUpdateShirtConfig,
}) => {
  const [openSize, setOpenSize] = useState<string | null>(null);
  const editable = canEdit && !!onUpdateShirtConfig;
  const spec = (size: string) => resolveShirtSpec(size, 'Unisex', platformSizes, event.customSizeChart);
  const missing = platformSizes.filter((o) => o.enabled && !event.shirtStocks.some((s) => s.size === o.code));
  const totals = event.shirtStocks.reduce(
    (a, s) => ({ booked: a.booked + s.reservedOrConfirmed, open: a.open + s.total }),
    { booked: 0, open: 0 }
  );

  return (
    <section id={id} className="es-panel es-anchor" aria-labelledby={`${id}-h`}>
      <div className="es-panel-head">
        <h2 id={`${id}-h`}>{tx('เสื้อตามไซซ์')}</h2>
        <span className="es-sub">
          {txf('จองแล้ว {0} จากที่เปิดให้จอง {1} ตัว', totals.booked, totals.open)}
        </span>
      </div>

      {event.shirtStocks.length === 0 ? (
        <p className="es-empty">{tx('ยังไม่ได้เปิดไซซ์เสื้อ นักวิ่งจะเลือกไซซ์ไม่ได้')}</p>
      ) : (
        <>
          <p className="es-legend" aria-hidden="true">
            <span><i className="es-sw is-confirmed" />{tx('จองแล้ว (ยืนยัน + รอชำระ)')}</span>
            <span><i className="es-sw" style={{ background: 'var(--es-trk)' }} />{tx('ยังว่าง')}</span>
          </p>
          <div className="kt-size-head" aria-hidden="true">
            <span>{tx('ไซซ์')}</span>
            <span className="kt-size-spec">{tx('รอบอก · ยาว (นิ้ว)')}</span>
            <span />
            <span style={{ textAlign: 'right' }}>{tx('จองแล้ว / เปิดจอง')}</span>
          </div>
          <ul className="kt-sizes">
            {event.shirtStocks.map((st) => {
              const sp = spec(st.size);
              const left = Math.max(0, st.total - st.reservedOrConfirmed);
              const closed = st.total === 0;
              const full = !closed && left === 0;
              const low = !closed && !full && left <= Math.max(5, Math.ceil(st.total * 0.1));
              const open = openSize === st.size;
              return (
                <li key={st.size}>
                  <button
                    type="button"
                    className={`kt-size-row${open ? ' is-open' : ''}`}
                    disabled={!editable}
                    aria-expanded={editable ? open : undefined}
                    aria-label={txf(
                      'ไซซ์ {0} จองแล้ว {1} จาก {2} ตัว เหลือ {3}',
                      st.size,
                      st.reservedOrConfirmed,
                      st.total,
                      left
                    )}
                    onClick={() => setOpenSize(open ? null : st.size)}
                  >
                    <span className="kt-size-code">{st.size}</span>
                    <span className="kt-size-spec es-sub mono-num">
                      {sp.chestInch} · {sp.lengthInch}
                    </span>
                    <span className="kt-size-bar" aria-hidden="true">
                      <span
                        className={`kt-size-fill${low || full ? ' is-low' : ''}`}
                        style={{ width: `${st.total ? (st.reservedOrConfirmed / st.total) * 100 : 0}%` }}
                      />
                    </span>
                    <span className="kt-size-num">
                      <span className="mono-num">
                        {st.reservedOrConfirmed} / {st.total}
                      </span>
                      {closed ? (
                        <span className="es-sub">{tx('ยังไม่เปิดจอง')}</span>
                      ) : full ? (
                        <span className="es-tag is-bad">{tx('เต็มแล้ว')}</span>
                      ) : low ? (
                        <span className="es-tag is-wait">{txf('ใกล้หมด · เหลือ {0}', left)}</span>
                      ) : (
                        <span className="es-sub">{txf('เหลือ {0}', left)}</span>
                      )}
                    </span>
                  </button>
                  {open && editable && (
                    <SizeEditor
                      stock={st}
                      spec={sp}
                      onCancel={() => setOpenSize(null)}
                      onSave={(total, chest, length) => {
                        onUpdateShirtConfig!({
                          shirtStocks: event.shirtStocks.map((x) => (x.size === st.size ? { ...x, total } : x)),
                          customSizeChart: {
                            ...(event.customSizeChart ?? {}),
                            [st.size]: { chestInch: chest, lengthInch: length },
                          },
                        });
                        setOpenSize(null);
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <p className="es-note">
        {editable
          ? tx('กดแถวเพื่อแก้จำนวนเปิดจองและขนาดเสื้อ · ลดต่ำกว่าที่จองแล้วไม่ได้ · ไซซ์ที่เต็ม นักวิ่งจะเลือกไม่ได้')
          : tx('ไซซ์ที่เต็ม นักวิ่งจะเลือกไม่ได้')}
      </p>

      {editable && missing.length > 0 && (
        <AddSize
          missing={missing}
          onAdd={(size, total) =>
            onUpdateShirtConfig!({
              shirtStocks: [...event.shirtStocks, { size, total, reservedOrConfirmed: 0 }],
            })
          }
        />
      )}
    </section>
  );
};

const SizeEditor: React.FC<{
  stock: ShirtStock;
  spec: ShirtSizeMeasurement;
  onSave: (total: number, chest: string, length: string) => void;
  onCancel: () => void;
}> = ({ stock, spec, onSave, onCancel }) => {
  const uid = useId();
  const [total, setTotal] = useState(String(stock.total));
  const [chest, setChest] = useState(spec.chestInch);
  const [length, setLength] = useState(spec.lengthInch);
  const n = Number(total);
  const error =
    !Number.isInteger(n) || n < 0
      ? tx('จำนวนต้องเป็นจำนวนเต็ม')
      : n < stock.reservedOrConfirmed
        ? txf('ลดต่ำกว่าที่จองแล้ว ({0} ตัว) ไม่ได้', stock.reservedOrConfirmed)
        : null;

  return (
    <form
      className="kt-size-edit"
      onSubmit={(e) => {
        e.preventDefault();
        if (!error) onSave(n, chest.trim(), length.trim());
      }}
    >
      <label className="kt-field" htmlFor={`${uid}-t`}>
        {txf('เปิดจองไซซ์ {0} (ตัว)', stock.size)}
        <input
          id={`${uid}-t`}
          type="number"
          inputMode="numeric"
          className="mono-num"
          min={stock.reservedOrConfirmed}
          value={total}
          onChange={(e) => setTotal(e.target.value)}
          autoFocus
        />
      </label>
      <label className="kt-field" htmlFor={`${uid}-c`}>
        {tx('รอบอก (นิ้ว)')}
        <input id={`${uid}-c`} type="text" value={chest} onChange={(e) => setChest(e.target.value)} />
      </label>
      <label className="kt-field" htmlFor={`${uid}-l`}>
        {tx('ยาว (นิ้ว)')}
        <input id={`${uid}-l`} type="text" value={length} onChange={(e) => setLength(e.target.value)} />
      </label>
      <button type="submit" className="es-btn is-primary es-btn-sm" disabled={!!error}>
        {tx('บันทึก')}
      </button>
      <button type="button" className="es-btn es-btn-sm" onClick={onCancel}>
        {tx('ยกเลิก')}
      </button>
      {error && (
        <p className="es-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
};

const AddSize: React.FC<{
  missing: PlatformShirtSizeOption[];
  onAdd: (size: ShirtSizeCode, total: number) => void;
}> = ({ missing, onAdd }) => {
  const uid = useId();
  const [pick, setPick] = useState<string>(missing[0].code);
  const [qty, setQty] = useState('20');
  const code = missing.some((m) => m.code === pick) ? pick : missing[0].code;
  const n = Number(qty);
  const ok = Number.isInteger(n) && n >= 1;
  return (
    <form
      className="kt-calc-inputs"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onAdd(code as ShirtSizeCode, n);
      }}
    >
      <label className="kt-field" htmlFor={`${uid}-s`}>
        {tx('เพิ่มไซซ์')}
        <SelectMenu
          id={`${uid}-s`}
          value={code}
          onChange={(v) => setPick(v)}
          options={missing.map((m) => ({ value: m.code, label: `${m.code} (${m.chartByType.Unisex.chestInch})` }))}
        />
      </label>
      <label className="kt-field" htmlFor={`${uid}-q`}>
        {tx('เปิดจอง (ตัว)')}
        <input
          id={`${uid}-q`}
          type="number"
          inputMode="numeric"
          className="mono-num"
          min={1}
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
      </label>
      <button type="submit" className="es-btn es-btn-sm" disabled={!ok}>
        <FaIcon name="plus" />
        {tx('เปิดไซซ์นี้')}
      </button>
    </form>
  );
};
