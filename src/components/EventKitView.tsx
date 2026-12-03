/**
 * "เสื้อและของที่ได้รับ" — approved mockup (24 Nov 2026).
 * What a runner gets for the entry fee, which shirt size sets the event uses, how runners collect
 * the kit, and the shirt production count worked out from real numbers (never counted twice).
 * A request for a production price is not a production order: production starts only after the
 * organizer approves design, price and quantity on the production request itself.
 * 2 Dec 2026 (user approved output/menu-data-move-mockup): the postal fee moved to "ระยะ ราคา และ
 * การรับสมัคร". The shirts per size (open / booked / left) first got a menu of their own, then the
 * user asked for one menu with tabs ("รวมแบบมีแท็บ"): "ตั้งค่า" is set up once before entries open,
 * "สต็อก" (EventStockView) moves every day while they are open.
 */
import React, { useId, useMemo, useRef, useState } from 'react';
import type {
  EventShirtSet,
  OrgSizeSet,
  ProductionInquiry,
  RaceEvent,
  RegistrationRecord,
} from '../types';
import { formatThb } from '../utils/pricing';
import { tx, txf } from '../i18n';
import { FaIcon } from './FaIcon';
import { EventShirtSetsEditor } from './EventShirtSetsEditor';
import { PictureSlot } from './PicturePick';
import { eventShirtSets } from '../utils/shirtSets';
import '../event-home.css';
import '../event-setup.css';

export interface EventKitViewProps {
  event: RaceEvent;
  /** registrations of this event only */
  registrations: RegistrationRecord[];
  /** production requests of this event, newest first */
  productionInquiries: ProductionInquiry[];
  canEdit: boolean;
  onRequestQuote: (payload: {
    packageQty: number;
    addonQty: number;
    bufferQty: number;
    existingStockQty: number;
    targetDeliveryDate: string;
  }) => void;
  onOpenPageContent: () => void;
  onOpenAllRequests: () => void;
  /** the open tab, and switching it (each tab is its own section, so links can open either) */
  tab: 'setup' | 'stock';
  onTab: (tab: 'setup' | 'stock') => void;
  /** the "สต็อก" tab's content (EventStockView) */
  stock: React.ReactNode;
  /** the postal fee lives on the pricing page */
  onOpenPricing: () => void;
  /** shirt size sets (1 Dec 2026): the organization's library and saving the event's copies */
  librarySets?: OrgSizeSet[];
  onSaveShirtSets?: (sets: EventShirtSet[]) => Promise<{ ok: boolean; error?: string }>;
  onOpenSizeLibrary?: () => void;
  libraryManager?: React.ComponentProps<typeof EventShirtSetsEditor>['libraryManager'];
  /** the Finisher shirt's own sets (2 Dec 2026) */
  onSaveFinisherSets?: (sets: EventShirtSet[]) => Promise<{ ok: boolean; error?: string }>;
  /** a size set's front or back picture for the event page ('' removes it; 3 Dec 2026) */
  onSaveShirtImage?: (setId: string, side: 'front' | 'back', url: string) => Promise<{ ok: boolean; error?: string }>;
}

export const EventKitView: React.FC<EventKitViewProps> = (p) => {
  const uid = useId();
  const ids = {
    items: `${uid}-items`,
    sizes: `${uid}-sizes`,
    pickup: `${uid}-pickup`,
    make: `${uid}-make`,
  };
  const jumps = [
    { id: ids.items, label: 'ของในชุดแข่ง' },
    { id: ids.sizes, label: 'ชุดไซซ์เสื้อ' },
    { id: ids.pickup, label: 'วิธีรับของ' },
    { id: ids.make, label: 'สั่งผลิต' },
  ];

  const tabs: { id: 'setup' | 'stock'; label: string; icon: string }[] = [
    { id: 'setup', label: 'ตั้งค่า', icon: 'sliders' },
    { id: 'stock', label: 'สต็อก', icon: 'boxes-stacked' },
  ];
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  return (
    <div className="es-page">
      <header className="es-head">
        <div>
          <h1>{tx('เสื้อและของที่ได้รับ')}</h1>
          <p className="es-sub">
            {tx(
              p.tab === 'stock'
                ? 'จำนวนเสื้อแข่งที่เปิดจอง จองแล้ว และเหลือ ต่อไซซ์ · นับใบสมัครที่ยืนยันและรอชำระ'
                : 'ตั้งค่าครั้งเดียวก่อนเปิดรับสมัคร: ของในชุดแข่ง ชุดไซซ์เสื้อ วิธีรับของ และการสั่งผลิต'
            )}
          </p>
        </div>
      </header>

      <div className="kt-tabs" role="tablist" aria-label={tx('เสื้อและของที่ได้รับ')}>
        {tabs.map((t, i) => {
          const on = p.tab === t.id;
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${uid}-tab-${t.id}`}
              aria-selected={on}
              aria-controls={`${uid}-panel`}
              tabIndex={on ? 0 : -1}
              className={on ? 'is-active' : undefined}
              onClick={() => p.onTab(t.id)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                const next = tabs[(i + 1) % tabs.length];
                p.onTab(next.id);
                tabRefs.current[(i + 1) % tabs.length]?.focus();
              }}
            >
              <FaIcon name={t.icon} />
              {tx(t.label)}
            </button>
          );
        })}
      </div>

      <div id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-tab-${p.tab}`} className="kt-tabpanel">
        {p.tab === 'stock' ? (
          p.stock
        ) : (
          <>
            <nav className="es-jumps" aria-label={tx('ไปยังส่วนของหน้านี้')}>
              {jumps.map((j) => (
                <a key={j.id} href={`#${j.id}`} className="es-jump">
                  {tx(j.label)}
                </a>
              ))}
            </nav>

            <KitItems id={ids.items} event={p.event} canEdit={p.canEdit} onEdit={p.onOpenPageContent} />
            <section id={ids.sizes} className="es-panel es-anchor" aria-labelledby={`${ids.sizes}-h`}>
              <div className="es-panel-head">
                <h2 id={`${ids.sizes}-h`}>{tx('เสื้อแข่ง')}</h2>
                <span className="es-sub">{tx('เลือกชุดไซซ์จากคลังขององค์กร และเลือกว่าชุดไหนใช้กับระยะไหน')}</span>
                <button type="button" className="es-link es-push" onClick={() => p.onTab('stock')}>
                  {tx('จำนวนเสื้อต่อไซซ์อยู่ที่แท็บ "สต็อก"')}
                  <FaIcon name="chevron-right" />
                </button>
              </div>
              {p.onSaveShirtSets ? (
                <EventShirtSetsEditor
                  event={p.event}
                  library={p.librarySets ?? []}
                  canEdit={p.canEdit}
                  hideStock
                  onSave={p.onSaveShirtSets}
                  onOpenLibrary={p.onOpenSizeLibrary}
                  libraryManager={p.libraryManager}
                />
              ) : (
                <p className="es-sub" style={{ margin: 0 }}>{tx('ไซซ์เสื้อและจำนวนของงานนี้ตั้งที่แท็บ "สต็อก"')}</p>
              )}
              {p.onSaveShirtImage && <ShirtPicturesPanel event={p.event} canEdit={p.canEdit} onSave={p.onSaveShirtImage} />}
              {p.onSaveFinisherSets && (
                <>
                  <div className="es-panel-head" style={{ marginTop: '1.25rem' }}>
                    <h3>{tx('เสื้อ Finisher')}</h3>
                    <span className="es-sub">{tx('ชุดไซซ์ของเสื้อ Finisher แยกจากเสื้อแข่ง ไม่ได้เลือกไว้ = ชาย / หญิง / เด็ก ขนาดมาตรฐาน')}</span>
                  </div>
                  <EventShirtSetsEditor
                    event={p.event}
                    library={p.librarySets ?? []}
                    canEdit={p.canEdit}
                    kind="finisher"
                    onSave={p.onSaveFinisherSets}
                    onOpenLibrary={p.onOpenSizeLibrary}
                    libraryManager={p.libraryManager}
                  />
                </>
              )}
            </section>
            <div className="kt-grid2">
              <Pickup id={ids.pickup} {...p} />
              <Production id={ids.make} {...p} />
            </div>
          </>
        )}
      </div>
    </div>
  );
};

/* ---------------- kit items ---------------- */

const KitItems: React.FC<{ id: string; event: RaceEvent; canEdit: boolean; onEdit: () => void }> = ({
  id,
  event,
  canEdit,
  onEdit,
}) => {
  const items = event.racePackItems ?? [];
  return (
    <section id={id} className="es-panel es-anchor" aria-labelledby={`${id}-h`}>
      <div className="es-panel-head">
        <h2 id={`${id}-h`}>{tx('ของในชุดแข่ง')}</h2>
        <span className="es-sub">{tx('ได้ตามสิทธิ์สมัคร ไม่ใช่ของที่ซื้อเพิ่ม')}</span>
        {canEdit && (
          <button type="button" className="es-link" onClick={onEdit}>
            {tx('แก้รายการในเนื้อหาหน้างาน')}
            <FaIcon name="chevron-right" />
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="es-empty">{tx('ยังไม่ได้ระบุของในชุดแข่ง นักวิ่งจะไม่เห็นว่าได้อะไรบ้าง')}</p>
      ) : (
        <ul className="kt-items">
          {items.map((it, i) => (
            <li key={`${it.title}-${i}`} className="kt-item">
              <FaIcon name={it.icon || 'box-open'} />
              <span className="kt-item-main">
                <strong>{tx(it.title)}</strong>
                {it.scope && <span className="es-sub">{tx(it.scope)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

/* ---------------- pickup methods ---------------- */

const Pickup: React.FC<EventKitViewProps & { id: string }> = ({
  id,
  event,
  registrations,
  onOpenPricing,
}) => {
  const counts = useMemo(() => {
    let pickup = 0;
    let post = 0;
    for (const r of registrations) {
      if (r.registrationStatus !== 'confirmed' && r.registrationStatus !== 'pending_payment') continue;
      if (r.kitDeliveryMethod === 'postal_shipping') post += 1;
      else pickup += 1;
    }
    return { pickup, post };
  }, [registrations]);

  return (
    <section id={id} className="es-panel es-anchor" aria-labelledby={`${id}-h`}>
      <div className="es-panel-head">
        <h2 id={`${id}-h`}>{tx('วิธีรับชุดแข่ง')}</h2>
        <span className="es-sub">{tx('นักวิ่งเลือกตอนสมัคร · นับใบสมัครที่ยืนยันและรอชำระ')}</span>
      </div>
      <div className="kt-methods">
        <div className="kt-method">
          <div className="kt-method-head">
            <FaIcon name="store" />
            <strong>{tx('รับหน้างาน')}</strong>
            <span className="kt-method-count mono-num">{txf('{0} คน', counts.pickup)}</span>
          </div>
          <span className="es-sub">{event.kitPickupWindow ? tx(event.kitPickupWindow) : tx('ยังไม่ได้ระบุวันและสถานที่รับ')}</span>
        </div>
        <div className="kt-method">
          <div className="kt-method-head">
            <FaIcon name="truck-fast" />
            <strong>{tx('ส่งไปรษณีย์')}</strong>
            <span className="kt-method-count mono-num">{txf('{0} คน', counts.post)}</span>
          </div>
          <span className="es-sub">
            {event.kitShippingFeeSatang === undefined
              ? tx('ค่าส่งยังไม่ได้กำหนด หน้าสมัครใช้ค่าเริ่มต้น 50 บาท')
              : txf('ค่าส่ง {0} ต่อคน', formatThb(event.kitShippingFeeSatang))}
          </span>
          <button type="button" className="es-link" style={{ alignSelf: 'flex-start' }} onClick={onOpenPricing}>
            {tx('แก้ค่าส่งที่ "ระยะ ราคา และการรับสมัคร"')}
            <FaIcon name="chevron-right" />
          </button>
        </div>
      </div>
    </section>
  );
};

/* ---------------- production ---------------- */

const QUOTE_STATUS: Record<ProductionInquiry['quoteStatus'], { label: string; tone: string }> = {
  draft: { label: 'ร่าง', tone: 'is-wait' },
  submitted: { label: 'รอใบเสนอราคา', tone: 'is-wait' },
  quoted_demo: { label: 'ได้ใบเสนอราคาแล้ว', tone: 'is-wait' },
  accepted: { label: 'อนุมัติราคาแล้ว', tone: 'is-ok' },
};

const MAKE_STATUS: Record<ProductionInquiry['productionStatus'], { label: string; tone: string }> = {
  awaiting_approval: { label: 'ยังไม่เริ่ม · รอคุณอนุมัติแบบ', tone: 'is-wait' },
  ready_to_produce: { label: 'พร้อมผลิต', tone: 'is-ok' },
  in_production: { label: 'กำลังผลิต', tone: 'is-ok' },
  qc_passed: { label: 'ตรวจคุณภาพผ่าน', tone: 'is-ok' },
};

const Production: React.FC<EventKitViewProps & { id: string }> = ({
  id,
  event,
  productionInquiries,
  canEdit,
  onRequestQuote,
  onOpenAllRequests,
}) => {
  const uid = useId();
  const [buffer, setBuffer] = useState('15');
  const [existing, setExisting] = useState('0');
  const [target, setTarget] = useState('');
  const [sent, setSent] = useState(false);

  const pkg = event.shirtStocks.reduce((s, x) => s + x.reservedOrConfirmed, 0);
  const shop = event.products.filter((x) => x.categoryLabel === 'เสื้อที่ระลึก').reduce((s, x) => s + x.soldCount, 0);
  const buf = Math.max(0, Math.floor(Number(buffer) || 0));
  const have = Math.max(0, Math.floor(Number(existing) || 0));
  const net = Math.max(0, pkg + shop + buf - have);

  // waterfall geometry: each step starts where the previous one ended
  const peak = Math.max(pkg + shop + buf, net, 1);
  const h = (n: number) => `${(n / peak) * 100}%`;
  const steps = [
    { label: 'สิทธิ์สมัคร', value: pkg, base: 0, kind: '' , sign: '' },
    { label: 'ซื้อในร้าน', value: shop, base: pkg, kind: 'is-add', sign: '+' },
    { label: 'สำรอง', value: buf, base: pkg + shop, kind: 'is-add', sign: '+' },
    { label: 'มีอยู่แล้ว', value: have, base: Math.max(0, pkg + shop + buf - have), kind: 'is-sub', sign: '−' },
    { label: 'ต้องผลิต', value: net, base: 0, kind: 'is-total', sign: '' },
  ];
  const latest = productionInquiries[0];

  return (
    <section id={id} className="es-panel es-anchor" aria-labelledby={`${id}-h`}>
      <div className="es-panel-head">
        <h2 id={`${id}-h`}>{tx('สั่งผลิตเสื้อ')}</h2>
        <span className="es-sub">{tx('คำนวณจากยอดจริง ไม่นับซ้ำ')}</span>
      </div>

      <div
        role="img"
        aria-label={txf(
          'สิทธิ์สมัคร {0} บวกซื้อในร้าน {1} บวกสำรอง {2} ลบที่มีอยู่แล้ว {3} เท่ากับต้องผลิต {4} ตัว',
          pkg,
          shop,
          buf,
          have,
          net
        )}
      >
        <div className="kt-fall" aria-hidden="true">
          {steps.map((s) => (
            <div key={s.label} className="kt-fall-col">
              <span className={`kt-fall-bar ${s.kind}`} style={{ bottom: h(s.base), height: h(s.value) }} />
              <span className="kt-fall-val mono-num" style={{ bottom: h(s.base + s.value) }}>
                {s.sign}
                {s.value}
              </span>
            </div>
          ))}
        </div>
        <div className="kt-fall-labels" aria-hidden="true">
          {steps.map((s) => (
            <span key={s.label}>{tx(s.label)}</span>
          ))}
        </div>
      </div>

      {canEdit && (
        <form
          className="kt-calc-inputs"
          onSubmit={(e) => {
            e.preventDefault();
            if (net <= 0 || !target) return;
            onRequestQuote({
              packageQty: pkg,
              addonQty: shop,
              bufferQty: buf,
              existingStockQty: have,
              targetDeliveryDate: target,
            });
            setSent(true);
          }}
        >
          <label className="kt-field" htmlFor={`${uid}-b`}>
            {tx('สำรองเผื่อ (ตัว)')}
            <input id={`${uid}-b`} type="number" min={0} inputMode="numeric" className="mono-num" value={buffer} onChange={(e) => { setBuffer(e.target.value); setSent(false); }} />
          </label>
          <label className="kt-field" htmlFor={`${uid}-e`}>
            {tx('มีอยู่แล้ว (ตัว)')}
            <input id={`${uid}-e`} type="number" min={0} inputMode="numeric" className="mono-num" value={existing} onChange={(e) => { setExisting(e.target.value); setSent(false); }} />
          </label>
          <label className="kt-field" htmlFor={`${uid}-d`}>
            {tx('ต้องการรับของ')}
            <input id={`${uid}-d`} type="date" value={target} onChange={(e) => { setTarget(e.target.value); setSent(false); }} style={{ width: '10rem' }} />
          </label>
          <button type="submit" className="es-btn is-primary" disabled={net <= 0 || !target}>
            {txf('ขอราคาผลิต {0} ตัว', net)}
          </button>
          <p className="es-sub" style={{ flexBasis: '100%', margin: 0 }}>
            {!target
              ? tx('เลือกวันที่ต้องการรับของก่อนส่งคำขอ')
              : tx('ขอราคายังไม่ใช่การสั่งผลิต จะเริ่มผลิตเมื่อคุณอนุมัติแบบ ราคา และจำนวนแล้ว')}
          </p>
          {sent && (
            <p className="es-ok" role="status" style={{ margin: 0 }}>
              {tx('ส่งคำขอราคาแล้ว ดูสถานะด้านล่าง')}
            </p>
          )}
        </form>
      )}

      {latest ? (
        <div className="kt-rfq">
          <div className="es-panel-head">
            <strong>{txf('คำขอ {0} · {1} {2} ตัว', latest.inquiryCode, tx(latest.itemType), latest.netQtyToProduce)}</strong>
            <span className="es-sub">{txf('ส่งเมื่อ {0}', latest.createdAt)}</span>
          </div>
          <ul className="kt-rfq-steps">
            <li>
              <span className="es-sub">{tx('ราคา')}</span>
              <span className={`es-tag ${QUOTE_STATUS[latest.quoteStatus].tone}`}>{tx(QUOTE_STATUS[latest.quoteStatus].label)}</span>
            </li>
            <li>
              <span className="es-sub">{tx('การผลิต')}</span>
              <span className={`es-tag ${MAKE_STATUS[latest.productionStatus].tone}`}>{tx(MAKE_STATUS[latest.productionStatus].label)}</span>
            </li>
            {latest.quotedTotalSatang !== undefined && (
              <li>
                <span className="es-sub">{tx('ยอดตามใบเสนอราคา')}</span>
                <strong className="mono-num">{formatThb(latest.quotedTotalSatang)}</strong>
              </li>
            )}
          </ul>
          <button type="button" className="es-link" style={{ alignSelf: 'flex-start' }} onClick={onOpenAllRequests}>
            {tx('ดูคำขอผลิตทั้งหมดขององค์กร')}
            <FaIcon name="chevron-right" />
          </button>
        </div>
      ) : (
        <p className="es-sub" style={{ margin: 0 }}>{tx('ยังไม่มีคำขอผลิตของงานนี้')}</p>
      )}
    </section>
  );
};

/** each size set's front and back for the event page; the page can't publish a new version without
 *  them (3 Dec 2026, user decision). Saved on their own, so the shirt counts are never touched. */
const ShirtPicturesPanel: React.FC<{
  event: RaceEvent;
  canEdit: boolean;
  onSave: NonNullable<EventKitViewProps['onSaveShirtImage']>;
}> = ({ event, canEdit, onSave }) => {
  const sets = eventShirtSets(event).filter((s) => s.sizes.length > 0);
  if (!sets.length) return null;
  const missing = sets.reduce((n, s) => n + (event.shirtImages?.[s.id]?.front ? 0 : 1) + (event.shirtImages?.[s.id]?.back ? 0 : 1), 0);
  return (
    <>
      <div className="es-panel-head" style={{ marginTop: '1.25rem' }}>
        <h3>{tx('รูปเสื้อบนหน้างาน')}</h3>
        <span className="es-sub">
          {missing
            ? txf('ขาด {0} รูป · หน้ารายละเอียดงานฉบับใหม่เผยแพร่ไม่ได้จนกว่าจะครบ', missing)
            : tx('ครบทุกชุด · แสดงข้างตารางไซส์บนหน้างาน')}
        </span>
      </div>
      <div className="pg-shirt-sets">
        {sets.map((s) => (
          <div key={s.id} className="pg-shirt-set">
            {sets.length > 1 && <h4>{tx(s.name)}</h4>}
            <div className="pg-slots">
              {(['front', 'back'] as const).map((side) => (
                <PictureSlot
                  key={side}
                  square
                  label={tx(side === 'front' ? 'ด้านหน้า' : 'ด้านหลัง')}
                  url={event.shirtImages?.[s.id]?.[side]}
                  canEdit={canEdit}
                  onSave={(url) => onSave(s.id, side, url)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
};
