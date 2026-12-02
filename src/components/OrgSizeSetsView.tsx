/**
 * The organization's shirt size library (1 Dec 2026, user picked layout B of
 * output/size-sets-mockup: cards, and a dialog to edit one; on phones the dialog rises from the
 * bottom). Sets made here are reused by this organization's own events only; an event takes a copy
 * (docs/size-sets-plan.md), so editing a set here does not change an event that already uses it.
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Modifier,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import Swal from 'sweetalert2';
import type { OrgSizeSet, PlatformShirtSizeOption, RaceEvent, SizeSetType } from '../types';
import { tx, txf } from '../i18n';
import { FaIcon } from './FaIcon';
import { SelectMenu } from './SelectMenu';
import { confirmDiscardClose, useEscapeToClose } from './modalShared';
import { sizeSetProblem, sizeSetTemplate, sizeSetTypeLabel, unitLabel } from '../utils/shirtSets';
import '../event-home.css';
import '../size-sets.css';

type Result = { ok: boolean; error?: string };

const newId = () => `set-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** a size row while typing: numbers stay text until saved */
type DraftSize = { key: string; code: string; chest: string; length: string };
type Draft = Omit<OrgSizeSet, 'sizes'> & { sizes: DraftSize[] };

const toDraft = (s: OrgSizeSet): Draft => ({
  ...s,
  sizes: s.sizes.map((z, i) => ({
    key: `${i}-${z.code}`,
    code: z.code,
    chest: z.chest === null ? '' : String(z.chest),
    length: z.length === null ? '' : String(z.length),
  })),
});
const toNumber = (t: string): number | null => {
  const v = t.trim();
  if (!v) return null;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};
const fromDraft = (d: Draft): OrgSizeSet => ({
  ...d,
  name: d.name.trim(),
  customType: d.type === 'custom' ? d.customType?.trim() ?? '' : undefined,
  sizes: d.sizes.map((z) => ({ code: z.code.trim(), chest: toNumber(z.chest), length: toNumber(z.length) })),
});

const TYPE_TAG: Record<SizeSetType, string> = {
  men: 'is-men',
  women: 'is-women',
  kids: 'is-kids',
  unisex: 'is-unisex',
  custom: 'is-custom',
};

export function SizeSetTypeTag({ set }: { set: { type: SizeSetType; customType?: string } }) {
  return <span className={`ss-tag ${TYPE_TAG[set.type]}`}>{tx(sizeSetTypeLabel(set))}</span>;
}

export const OrgSizeSetsView: React.FC<{
  orgName: string;
  sets: OrgSizeSet[];
  events: RaceEvent[];
  platformSizes: PlatformShirtSizeOption[];
  canEdit: boolean;
  onSave: (sets: OrgSizeSet[]) => Promise<Result>;
  /** open over another page as a dialog (1 Dec 2026, user request "หน้าจัดการชุดคลังก็ให้เป็น
   *  modal เหมือนกัน": from an event's shirts, without leaving it) */
  onClose?: () => void;
}> = ({ orgName, sets, events, platformSizes, canEdit, onSave, onClose }) => {
  const [editing, setEditing] = useState<{ draft: Draft; isNew: boolean } | null>(null);
  const asDialog = !!onClose;
  // Escape closes the library only when no set is open over it
  const editingOpen = useRef(false);
  editingOpen.current = !!editing;
  useEscapeToClose(() => {
    if (asDialog && !editingOpen.current) onClose!();
  });
  const usedIn = (id: string) => events.filter((e) => e.shirtSets?.some((s) => s.fromSetId === id)).length;

  const startNew = (type: SizeSetType) => {
    const t = sizeSetTemplate(type, platformSizes, newId(), new Date().toISOString());
    setEditing({ draft: toDraft({ ...t, name: tx(t.name) }), isNew: true });
  };
  const saveAll = async (next: OrgSizeSet[]) => {
    const res = await onSave(next);
    if (!res.ok) {
      void Swal.fire({ icon: 'error', title: tx('บันทึกไม่สำเร็จ'), text: res.error ?? '', confirmButtonText: tx('ตกลง') });
    }
    return res;
  };

  const lead = tx('สร้างตารางไซซ์ไว้ครั้งเดียว ใช้ซ้ำได้ทุกงานขององค์กรนี้ องค์กรอื่นไม่เห็นชุดของคุณ งานที่หยิบชุดไปใช้จะได้สำเนา แก้ที่นี่ภายหลังไม่กระทบงานนั้น');
  const content = (
    <>
      {canEdit && (
        <div className="ss-templates" role="group" aria-label={tx('สร้างชุดใหม่จากแม่แบบ')}>
          <span className="ss-templates-label">{tx('สร้างชุดใหม่จากแม่แบบ:')}</span>
          {(['men', 'women', 'kids', 'unisex'] as SizeSetType[]).map((t) => (
            <button key={t} type="button" className="ss-tpl" onClick={() => startNew(t)}>
              <FaIcon name="plus" /> {tx(sizeSetTypeLabel({ type: t }))}
            </button>
          ))}
          <button type="button" className="ss-tpl" onClick={() => startNew('custom')}>
            <FaIcon name="plus" /> {tx('ชุดเปล่า ตั้งประเภทเอง')}
          </button>
        </div>
      )}

      {sets.length === 0 ? (
        <div className="ss-empty">
          <FaIcon name="shirt" />
          <p>
            <strong>{tx('ยังไม่มีชุดไซซ์ในคลัง')}</strong>
            <br />
            {canEdit
              ? tx('เริ่มจากแม่แบบด้านบน แล้วแก้ชื่อไซซ์และขนาดให้ตรงกับเสื้อของคุณ')
              : tx('เจ้าขององค์กรหรือผู้จัดการงานสร้างชุดไซซ์ได้ที่หน้านี้')}
          </p>
        </div>
      ) : (
        <ul className="ss-cards">
          {sets.map((s) => {
            const n = usedIn(s.id);
            const body = (
              <>
                <span className="ss-card-name">{s.name}</span>
                <span className="ss-card-meta">
                  <SizeSetTypeTag set={s} />
                  <span>{txf('{0} ไซซ์ · {1}', s.sizes.length, tx(unitLabel(s.unit)))}</span>
                </span>
                <span className="ss-chips" aria-hidden="true">
                  {s.sizes.map((z) => (
                    <span key={z.code} className="ss-chip">
                      {z.code}
                    </span>
                  ))}
                </span>
                <span className="ss-card-use">
                  {s.isDefault && (
                    <span className="ss-default">
                      <FaIcon name="star" /> {tx('ชุดเริ่มต้น')}
                    </span>
                  )}
                  {n > 0 ? txf('ใช้ใน {0} งาน', n) : tx('ยังไม่ได้ใช้ในงานไหน')}
                </span>
              </>
            );
            return (
              <li key={s.id}>
                {canEdit ? (
                  <button
                    type="button"
                    className="ss-card"
                    aria-label={txf('แก้ชุดไซซ์ {0}', s.name)}
                    onClick={() => setEditing({ draft: toDraft(s), isNew: false })}
                  >
                    {body}
                  </button>
                ) : (
                  <div className="ss-card">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {editing && (
        <SizeSetDialog
          draft={editing.draft}
          isNew={editing.isNew}
          usedIn={usedIn(editing.draft.id)}
          onClose={() => setEditing(null)}
          onSave={async (set) => {
            const next = editing.isNew ? [...sets, set] : sets.map((x) => (x.id === set.id ? set : x));
            const res = await saveAll(next);
            if (res.ok) setEditing(null);
            return res;
          }}
          onCopy={(set) => setEditing({ draft: toDraft({ ...set, id: newId(), name: txf('{0} (สำเนา)', set.name) }), isNew: true })}
          onDelete={async (id) => {
            const res = await saveAll(sets.filter((x) => x.id !== id));
            if (res.ok) setEditing(null);
          }}
        />
      )}
    </>
  );

  if (asDialog) {
    return createPortal(
      <div
        className="runner-modal-backdrop ss-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose!();
        }}
      >
        <div className="runner-modal-dialog ss-dialog ss-lib-dialog" role="dialog" aria-modal="true" aria-labelledby="ss-lib-title">
          <div className="runner-modal-form">
            <div className="runner-modal-header">
              <div>
                <h3 id="ss-lib-title">{tx('คลังชุดไซซ์เสื้อ')}</h3>
                <p className="es-sub">{orgName}</p>
              </div>
              <button type="button" className="runner-modal-close-btn" aria-label={tx('ปิดหน้าต่าง')} onClick={onClose}>
                ×
              </button>
            </div>
            <div className="runner-modal-body ss-body ss-page">
              <p className="ss-hint">{lead}</p>
              {content}
            </div>
            <div className="runner-modal-footer ss-footer">
              <span className="ss-spacer" />
              <button type="button" className="btn-primary" onClick={onClose}>
                {tx('เสร็จแล้ว')}
              </button>
            </div>
          </div>
        </div>
      </div>,
      document.querySelector('.app-root') ?? document.body
    );
  }

  return (
    <div className="eh-page ss-page">
      <header className="eh-header">
        <p className="eh-sub">{txf('ตั้งค่าองค์กร · {0}', orgName)}</p>
        <h1>{tx('ชุดไซซ์เสื้อ')}</h1>
        <p className="eh-sub">{lead}</p>
      </header>
      {content}
    </div>
  );
};

function SizeSetDialog({
  draft: start,
  isNew,
  usedIn,
  onClose,
  onSave,
  onCopy,
  onDelete,
}: {
  draft: Draft;
  isNew: boolean;
  usedIn: number;
  onClose: () => void;
  onSave: (set: OrgSizeSet) => Promise<Result>;
  onCopy: (set: OrgSizeSet) => void;
  onDelete: (id: string) => Promise<void>;
}) {
  const [d, setD] = useState<Draft>(start);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(d) !== JSON.stringify(start);
  const requestClose = () => confirmDiscardClose(dirty, onClose);
  useEscapeToClose(requestClose);
  const set = (patch: Partial<Draft>) => {
    setError(null);
    setD((x) => ({ ...x, ...patch }));
  };
  const setSize = (i: number, patch: Partial<DraftSize>) =>
    set({ sizes: d.sizes.map((z, j) => (j === i ? { ...z, ...patch } : z)) });
  /* the arrows slide the two rows into their new places (FLIP: remember where every row was,
     then after the swap start each one from there and let it glide home) */
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const flipFrom = useRef<Map<string, number> | null>(null);
  useLayoutEffect(() => {
    const from = flipFrom.current;
    flipFrom.current = null;
    if (!from || !tbodyRef.current || reduceMotion()) return;
    tbodyRef.current.querySelectorAll<HTMLTableRowElement>('tr[data-key]').forEach((tr) => {
      const was = from.get(tr.dataset.key!);
      if (was === undefined) return;
      const dy = was - tr.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) return;
      tr.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
        duration: 220,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
      });
    });
  }, [d.sizes]);
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= d.sizes.length) return;
    const tops = new Map<string, number>();
    tbodyRef.current?.querySelectorAll<HTMLTableRowElement>('tr[data-key]').forEach((tr) => tops.set(tr.dataset.key!, tr.getBoundingClientRect().top));
    flipFrom.current = tops;
    const sizes = [...d.sizes];
    [sizes[i], sizes[j]] = [sizes[j], sizes[i]];
    set({ sizes });
  };
  // drag to reorder (1 Dec 2026, user request "สลับตำแหน่ง size ให้มี animation และขอแบบ drag row ได้ด้วย")
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const indexOf = (id: UniqueIdentifier) => d.sizes.findIndex((z) => z.key === id);
  const labelOf = (id: UniqueIdentifier) => {
    const i = indexOf(id);
    return d.sizes[i]?.code || String(i + 1);
  };
  const unit = tx(unitLabel(d.unit));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const out = fromDraft(d);
    const problem = sizeSetProblem(out);
    if (problem) {
      setError(tx(problem));
      return;
    }
    setBusy(true);
    const res = await onSave(out);
    setBusy(false);
    if (!res.ok) setError(res.error ?? tx('บันทึกไม่สำเร็จ'));
  };

  const askDelete = () => {
    void Swal.fire({
      icon: 'warning',
      title: txf('ลบชุด {0} ออกจากคลัง?', d.name || tx('นี้')),
      text:
        usedIn > 0
          ? txf('งาน {0} งานที่ใช้ชุดนี้มีสำเนาของตัวเอง จึงไม่เปลี่ยน แต่จะหยิบชุดนี้ไปใช้กับงานใหม่ไม่ได้อีก', usedIn)
          : tx('ลบแล้วกู้คืนไม่ได้'),
      showCancelButton: true,
      confirmButtonText: tx('ลบชุดนี้'),
      cancelButtonText: tx('ยกเลิก'),
      reverseButtons: true,
      buttonsStyling: false,
      heightAuto: false,
      customClass: { confirmButton: 'btn-primary', cancelButton: 'btn-secondary', actions: 'kratai-swal-actions' },
    }).then((r) => {
      if (r.isConfirmed) void onDelete(d.id);
    });
  };

  return createPortal(
    <div
      className="runner-modal-backdrop ss-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div className="runner-modal-dialog ss-dialog" role="dialog" aria-modal="true" aria-labelledby="ss-dialog-title">
        <form className="runner-modal-form" onSubmit={submit} noValidate>
          <div className="runner-modal-header">
            <div>
              <h3 id="ss-dialog-title">{isNew ? tx('สร้างชุดไซซ์') : tx('แก้ชุดไซซ์')}</h3>
              <p className="es-sub">{usedIn > 0 ? txf('ใช้อยู่ใน {0} งาน (งานเหล่านั้นใช้สำเนา ไม่เปลี่ยนตาม)', usedIn) : tx('ยังไม่ได้ใช้ในงานไหน')}</p>
            </div>
            <button type="button" className="runner-modal-close-btn" aria-label={tx('ปิดหน้าต่างแก้ไข')} onClick={requestClose}>
              ×
            </button>
          </div>

          <div className="runner-modal-body ss-body">
            <div className="ss-grid">
              <label className="ss-field">
                <span>{tx('ชื่อชุด')} *</span>
                <input value={d.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder={tx('เช่น เสื้อวิ่งผู้หญิง')} />
              </label>
              <div className="ss-field">
                <label htmlFor="ss-type">{tx('ประเภท')} *</label>
                <SelectMenu
                  id="ss-type"
                  value={d.type}
                  onChange={(v) => set({ type: v as SizeSetType })}
                  options={(['men', 'women', 'kids', 'unisex', 'custom'] as SizeSetType[]).map((t) => ({
                    value: t,
                    label: t === 'custom' ? tx('อื่น ๆ (ตั้งชื่อเอง)') : tx(sizeSetTypeLabel({ type: t })),
                  }))}
                />
              </div>
              {d.type === 'custom' && (
                <label className="ss-field">
                  <span>{tx('ชื่อประเภทที่ตั้งเอง')} *</span>
                  <input value={d.customType ?? ''} maxLength={40} onChange={(e) => set({ customType: e.target.value })} placeholder={tx('เช่น Singlet, ทีมงาน')} />
                </label>
              )}
              <div className="ss-field">
                <label htmlFor="ss-unit">{tx('หน่วยขนาด')}</label>
                <SelectMenu
                  id="ss-unit"
                  value={d.unit}
                  onChange={(v) => set({ unit: v === 'cm' ? 'cm' : 'inch' })}
                  options={[
                    { value: 'inch', label: tx('นิ้ว') },
                    { value: 'cm', label: tx('ซม.') },
                  ]}
                />
              </div>
            </div>

            {/* option A (1 Dec 2026): a default set is a type tab of every event that has not
                picked sets of its own */}
            <label className="ss-check">
              <input type="checkbox" checked={!!d.isDefault} onChange={(e) => set({ isDefault: e.target.checked || undefined })} />
              <span>
                <strong>{tx('ใช้เป็นชุดเริ่มต้น')}</strong>
                <small>{tx('งานที่ยังไม่ได้เลือกชุดไซซ์เองจะแสดงชุดนี้เป็นแท็บในฟอร์มสมัคร')}</small>
              </span>
            </label>

            <p className="ss-hint">{tx('ไซซ์ในชุดนี้ · ชื่อไซซ์ตั้งเองได้ เช่น 120 หรือ "เด็ก 6–8 ปี" · ลากที่จับหรือใช้ลูกศรเพื่อเรียงลำดับ')}</p>
            <div className="ss-table-wrap">
              <table className="ss-table">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">{tx('ลากเพื่อเรียง')}</span>
                    </th>
                    <th scope="col">{tx('ไซซ์')}</th>
                    <th scope="col">{txf('รอบอก ({0})', unit)}</th>
                    <th scope="col">{txf('ความยาว ({0})', unit)}</th>
                    <th scope="col">
                      <span className="sr-only">{tx('จัดการแถว')}</span>
                    </th>
                  </tr>
                </thead>
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  modifiers={[verticalOnly]}
                  accessibility={{
                    screenReaderInstructions: { draggable: tx('กด Space เพื่อจับแถว ใช้ลูกศรขึ้นลงเพื่อย้าย กด Space อีกครั้งเพื่อวาง หรือ Esc เพื่อยกเลิก') },
                    announcements: {
                      onDragStart: ({ active }) => txf('จับไซซ์ {0} แล้ว', labelOf(active.id)),
                      onDragOver: ({ active, over }) => (over ? txf('ไซซ์ {0} อยู่ตำแหน่งที่ {1}', labelOf(active.id), indexOf(over.id) + 1) : ''),
                      onDragEnd: ({ active, over }) => (over ? txf('วางไซซ์ {0} ที่ตำแหน่งที่ {1}', labelOf(active.id), indexOf(over.id) + 1) : ''),
                      onDragCancel: ({ active }) => txf('ยกเลิกการย้ายไซซ์ {0}', labelOf(active.id)),
                    },
                  }}
                  onDragEnd={({ active, over }) => {
                    if (!over || active.id === over.id) return;
                    set({ sizes: arrayMove(d.sizes, indexOf(active.id), indexOf(over.id)) });
                  }}
                >
                  <SortableContext items={d.sizes.map((z) => z.key)} strategy={verticalListSortingStrategy}>
                    <tbody ref={tbodyRef}>
                      {d.sizes.map((z, i) => (
                        <SizeRow
                          key={z.key}
                          z={z}
                          i={i}
                          last={i === d.sizes.length - 1}
                          onChange={(patch) => setSize(i, patch)}
                          onMove={(dir) => move(i, dir)}
                          onRemove={() => set({ sizes: d.sizes.filter((_, j) => j !== i) })}
                        />
                      ))}
                    </tbody>
                  </SortableContext>
                </DndContext>
              </table>
            </div>
            <button
              type="button"
              className="btn-secondary ss-add"
              onClick={() => set({ sizes: [...d.sizes, { key: `n-${Date.now()}`, code: '', chest: '', length: '' }] })}
            >
              <FaIcon name="plus" /> {tx('เพิ่มไซซ์')}
            </button>
            {error && (
              <p className="ss-error" role="alert">
                {error}
              </p>
            )}
          </div>

          <div className="runner-modal-footer ss-footer">
            {!isNew && (
              <>
                <button type="button" className="btn-ghost-sm ss-delete" onClick={askDelete}>
                  <FaIcon name="trash" /> {tx('ลบชุด')}
                </button>
                <button type="button" className="btn-ghost-sm" onClick={() => onCopy(fromDraft(d))}>
                  <FaIcon name="copy" /> {tx('ทำสำเนา')}
                </button>
              </>
            )}
            <span className="ss-spacer" />
            <button type="button" className="btn-secondary" onClick={requestClose}>
              {tx('ยกเลิก')}
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {tx(busy ? 'กำลังบันทึก…' : 'บันทึกชุด')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.querySelector('.app-root') ?? document.body
  );
}

/** rows move only up and down */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });
const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** one size of the set: drag it by its handle, or move it with the arrows; every move slides */
function SizeRow({
  z,
  i,
  last,
  onChange,
  onMove,
  onRemove,
}: {
  z: DraftSize;
  i: number;
  last: boolean;
  onChange: (patch: Partial<DraftSize>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: z.key,
    transition: reduceMotion() ? null : { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
  });
  const name = z.code || String(i + 1);
  return (
    <tr
      ref={setNodeRef}
      data-key={z.key}
      className={isDragging ? 'is-dragging' : undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <td className="ss-grip-cell">
        <button
          type="button"
          ref={setActivatorNodeRef}
          className="ss-grip"
          aria-label={txf('ลากเพื่อย้ายไซซ์ {0}', name)}
          {...attributes}
          {...listeners}
        >
          <FaIcon name="grip-vertical" />
        </button>
      </td>
      <td>
        <input className="ss-code" value={z.code} maxLength={20} aria-label={txf('ชื่อไซซ์แถวที่ {0}', i + 1)} onChange={(e) => onChange({ code: e.target.value })} />
      </td>
      <td>
        <input className="mono-num" inputMode="decimal" value={z.chest} aria-label={txf('รอบอก ไซซ์ {0}', name)} onChange={(e) => onChange({ chest: e.target.value })} />
      </td>
      <td>
        <input className="mono-num" inputMode="decimal" value={z.length} aria-label={txf('ความยาว ไซซ์ {0}', name)} onChange={(e) => onChange({ length: e.target.value })} />
      </td>
      <td className="ss-row-tools">
        <button type="button" className="ss-icon" disabled={i === 0} aria-label={txf('เลื่อนไซซ์ {0} ขึ้น', name)} onClick={() => onMove(-1)}>
          <FaIcon name="arrow-up" />
        </button>
        <button type="button" className="ss-icon" disabled={last} aria-label={txf('เลื่อนไซซ์ {0} ลง', name)} onClick={() => onMove(1)}>
          <FaIcon name="arrow-down" />
        </button>
        <button type="button" className="ss-icon is-danger" aria-label={txf('ลบไซซ์ {0}', name)} onClick={onRemove}>
          <FaIcon name="trash" />
        </button>
      </td>
    </tr>
  );
}
