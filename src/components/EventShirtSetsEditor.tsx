/**
 * The shirt size sets of one event (1 Dec 2026, user picked layout A of output/size-sets-mockup):
 * sets are copied from the organization's library, so later edits to the library do not change
 * the event ("ดึงค่าล่าสุดจากคลัง" brings them in on purpose). Each set names the distances that
 * offer it and how many shirts each size has; "taken" is the server's count of entries holding a
 * place. Used on the "เสื้อและของที่ได้รับ" page and, compact, in the form editor's side panel.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEscapeToClose } from './modalShared';
import type { EventShirtSet, OrgSizeSet, PlatformShirtSizeOption, RaceEvent } from '../types';
import { tx, txf } from '../i18n';
import { FaIcon } from './FaIcon';
import { OrgSizeSetsView, SizeSetTypeTag } from './OrgSizeSetsView';
import { LEGACY_SET_ID, eventShirtSets, sizeSetTypeLabel, unitLabel } from '../utils/shirtSets';
import { formatBasisDate } from '../utils/age';
import '../size-sets.css';

type Result = { ok: boolean; error?: string };
type DraftSet = Omit<EventShirtSet, 'sizes'> & { sizes: (EventShirtSet['sizes'][number] & { text: string })[] };

const newId = () => `evset-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const toDraft = (sets: EventShirtSet[]): DraftSet[] =>
  sets.map((s) => ({ ...s, sizes: s.sizes.map((z) => ({ ...z, text: String(z.total) })) }));
const countOf = (t: string) => {
  const v = t.trim();
  if (!/^\d+$/.test(v)) return null;
  return Number(v);
};

/** copy a library set into the event; sizes that already hold bookings stay even if the library
 *  dropped them, and every size keeps the number of shirts it had */
function fromLibrary(lib: OrgSizeSet, prev?: DraftSet): DraftSet {
  const keep = new Map((prev?.sizes ?? []).map((z) => [z.code, z]));
  const sizes = lib.sizes.map((z) => {
    const old = keep.get(z.code);
    return { code: z.code, chest: z.chest, length: z.length, total: old?.total ?? 0, reservedOrConfirmed: old?.reservedOrConfirmed ?? 0, text: old?.text ?? '0' };
  });
  for (const z of prev?.sizes ?? []) if (z.reservedOrConfirmed > 0 && !sizes.some((x) => x.code === z.code)) sizes.push(z);
  return {
    id: prev?.id ?? newId(),
    fromSetId: lib.id,
    copiedAt: new Date().toISOString(),
    name: lib.name,
    type: lib.type,
    customType: lib.customType,
    unit: lib.unit,
    categoryIds: prev?.categoryIds,
    sizes,
  };
}

export const EventShirtSetsEditor: React.FC<{
  event: RaceEvent;
  library: OrgSizeSet[];
  canEdit: boolean;
  /** the form editor's narrow side panel */
  compact?: boolean;
  /** leave out the per-size stock tables (the form editor's panel, 1 Dec 2026 user request
   *  "เอาออกเฉพาะตารางยกเว้นปุ่มเพิ่มชุดจากคลัง"); the stock is edited on the kit page
   *  ("เสื้อและของที่ได้รับ") */
  hideStock?: boolean;
  /** which shirt the sets are for (2 Dec 2026): the Finisher shirt has its own sets, no stock, and
   *  falls back to the standard tabs (never the organization's defaults) */
  kind?: 'race' | 'finisher';
  /** the shirt stock page ("สต็อกเสื้อ", 2 Dec 2026): only the numbers per size; adding,
   *  removing and pulling sets, and their distances, stay on "เสื้อและของที่ได้รับ" */
  stockOnly?: boolean;
  onSave: (sets: EventShirtSet[]) => Promise<Result>;
  onOpenLibrary?: () => void;
  /** manage the organization's library in a dialog over this page (1 Dec 2026, user request) */
  libraryManager?: {
    orgName: string;
    events: RaceEvent[];
    platformSizes: PlatformShirtSizeOption[];
    canEdit: boolean;
    onSave: (sets: OrgSizeSet[]) => Promise<Result>;
  };
}> = ({ event, library, canEdit, compact, hideStock: hideStockProp, kind = 'race', stockOnly = false, onSave, onOpenLibrary, libraryManager }) => {
  const finisher = kind === 'finisher';
  const hideStock = hideStockProp || finisher;
  const server = useMemo(() => (finisher ? event.finisherSets ?? [] : eventShirtSets(event)), [event, finisher]);
  const [draft, setDraft] = useState<DraftSet[]>(() => toDraft(server));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [managing, setManaging] = useState(false);
  // what the organizer can change, without the server's counts: tells "unsaved" apart
  const shape = (sets: DraftSet[]) =>
    JSON.stringify(sets.map(({ sizes, copiedAt: _c, ...x }) => ({ ...x, sizes: sizes.map((z) => ({ code: z.code, chest: z.chest, length: z.length, total: countOf(z.text) })) })));
  const serverShape = shape(toDraft(server));
  const dirty = shape(draft) !== serverShape;
  // a new answer from the server (new counts after a booking, or the saved copy) replaces the
  // draft when the organizer has nothing unsaved
  const lastServer = useRef(serverShape);
  useEffect(() => {
    if (shape(draft) === lastServer.current) setDraft(toDraft(server));
    lastServer.current = serverShape;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server]);

  const editable = canEdit && event.status !== 'completed' && event.status !== 'cancelled';
  // the set itself (library, distances, removing) is changed on the kit page, not the stock page
  const setsEditable = editable && !stockOnly;
  const cats = event.categories;
  const used = new Set(draft.map((s) => s.fromSetId).filter(Boolean));
  const unusedLibrary = library.filter((l) => !used.has(l.id));
  const patchSet = (i: number, patch: Partial<DraftSet>) => {
    setMsg(null);
    setDraft((d) => d.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  };

  const problems = draft.flatMap((s) =>
    s.sizes
      .map((z) => {
        const n = countOf(z.text);
        if (n === null) return `${s.name} ${z.code}: ${tx('ใส่เป็นจำนวนเต็ม')}`;
        if (n < z.reservedOrConfirmed) return `${s.name} ${z.code}: ${txf('ต้องไม่ต่ำกว่าที่จองแล้ว {0} ตัว', z.reservedOrConfirmed)}`;
        return null;
      })
      .filter((x): x is string => !!x)
  );

  const save = async () => {
    if (problems.length > 0) {
      setMsg({ ok: false, text: problems[0] });
      return;
    }
    // the Finisher shirt may go back to the standard tabs; the race shirt keeps at least one set
    if (draft.length === 0 && !finisher) {
      setMsg({ ok: false, text: tx('งานต้องมีชุดไซซ์เสื้ออย่างน้อย 1 ชุด') });
      return;
    }
    setBusy(true);
    const res = await onSave(draft.map(({ sizes, ...s }) => ({ ...s, sizes: sizes.map(({ text, ...z }) => ({ ...z, total: countOf(text) ?? 0 })) })));
    setBusy(false);
    if (res.ok) {
      // take the server's saved copy (its counts and copy dates) when it arrives
      lastServer.current = shape(draft);
      setMsg({ ok: true, text: tx('บันทึกแล้ว') });
    }
    else setMsg({ ok: false, text: res.error ?? tx('บันทึกไม่สำเร็จ') });
  };

  /* What the form shows when the event has no sets of its own (1 Dec 2026, user report "ทำไมใน
     form กับ table ใน sidebar ไม่ตรงกัน"): the panel without stock names the tabs the runner sees,
     instead of the event's own stock pool ("เสื้อตามสิทธิ์"), which is only shown with the stock */
  const ownDraft = draft.some((s) => s.id !== LEGACY_SET_ID);
  const formTabs = ownDraft
    ? null
    : event.shirtUnisex
      ? { from: tx('ตารางเดียว เสื้อ Unisex ทรงเดียว'), names: [] as string[] }
      : !finisher && (event.defaultSizeSets?.length ?? 0) > 0
        ? { from: tx('ชุดเริ่มต้นขององค์กร'), names: event.defaultSizeSets!.map((s) => tx(sizeSetTypeLabel(s))) }
        : { from: tx('ขนาดมาตรฐานของแพลตฟอร์ม'), names: [tx('ชาย'), tx('หญิง'), tx('เด็ก')] };
  // the no-stock panel shows the event's own sets only (its stock pool is not a tab)
  const shownDraft = hideStock ? draft.filter((s) => s.id !== LEGACY_SET_ID) : draft;

  return (
    <div className={`ss-event${compact ? ' is-compact' : ''}`}>
      {hideStock && formTabs && (
        <div className="ss-formtabs">
          <span className="ss-muted">{tx('แท็บในฟอร์มตอนนี้')}</span>
          {formTabs.names.length > 0 && (
            <span className="ss-chips">
              {formTabs.names.map((n) => (
                <span key={n} className="ss-chip">
                  {n}
                </span>
              ))}
            </span>
          )}
          <small>{formTabs.from}</small>
          <small>{tx('เพิ่มชุดจากคลังเพื่อใช้แท็บของงานนี้เอง')}</small>
        </div>
      )}
      {shownDraft.map((s) => {
        const i = draft.indexOf(s);
        const lib = s.fromSetId ? library.find((l) => l.id === s.fromSetId) : undefined;
        const taken = s.sizes.reduce((a, z) => a + z.reservedOrConfirmed, 0);
        const all = !s.categoryIds || s.categoryIds.length === 0;
        const sum = s.sizes.reduce(
          (a, z) => {
            const n = countOf(z.text) ?? 0;
            return { total: a.total + n, taken: a.taken + z.reservedOrConfirmed, left: a.left + Math.max(0, n - z.reservedOrConfirmed) };
          },
          { total: 0, taken: 0, left: 0 }
        );
        return (
          <section key={s.id} className="ss-ev-set" aria-label={s.name}>
            <div className="ss-ev-head">
              <strong>{s.name}</strong>
              <SizeSetTypeTag set={s} />
              <span className="ss-ev-src">
                <FaIcon name={s.fromSetId ? 'copy' : 'shirt'} />
                {s.copiedAt ? txf('สำเนาจากคลัง {0}', formatBasisDate(s.copiedAt.slice(0, 10))) : tx('ชุดเดิมของงานนี้')}
              </span>
              <span className="ss-spacer" />
              {setsEditable && lib && (
                <button type="button" className="btn-ghost-sm" onClick={() => patchSet(i, fromLibrary(lib, s))}>
                  <FaIcon name="rotate" /> {tx('ดึงค่าล่าสุดจากคลัง')}
                </button>
              )}
              {setsEditable && (
                <button
                  type="button"
                  className="ss-icon is-danger"
                  disabled={taken > 0}
                  title={taken > 0 ? tx('มีคนจองเสื้อชุดนี้แล้ว เอาออกไม่ได้') : undefined}
                  aria-label={txf('เอาชุด {0} ออกจากงาน', s.name)}
                  onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}
                >
                  <FaIcon name="trash" />
                </button>
              )}
            </div>
            {cats.length > 1 && (
              <fieldset className="ss-dist">
                <legend>{tx('ใช้กับระยะ')}</legend>
                {cats.map((c) => {
                  const on = all || s.categoryIds!.includes(c.id);
                  return (
                    <label key={c.id} className="ss-dist-chip">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={!setsEditable}
                        onChange={() => {
                          const cur = all ? cats.map((x) => x.id) : s.categoryIds!;
                          const next = on ? cur.filter((x) => x !== c.id) : [...cur, c.id];
                          if (next.length === 0) return; // a set offered to no distance would be lost
                          patchSet(i, { categoryIds: next.length === cats.length ? undefined : next });
                        }}
                      />
                      {tx(c.name)}
                    </label>
                  );
                })}
              </fieldset>
            )}
            {!hideStock && (
            <table className="ss-stock">
              <thead>
                <tr>
                  <th scope="col">
                    {tx('ไซซ์')} {!compact && <span className="ss-muted">{txf('อก/ยาว ({0})', tx(unitLabel(s.unit)))}</span>}
                  </th>
                  <th scope="col">{tx('ทั้งหมด')}</th>
                  <th scope="col">{tx('จองแล้ว')}</th>
                  <th scope="col">{tx('เหลือ')}</th>
                </tr>
              </thead>
              <tbody>
                {s.sizes.map((z, k) => {
                  const n = countOf(z.text);
                  const bad = n === null || n < z.reservedOrConfirmed;
                  const left = n === null ? null : Math.max(0, n - z.reservedOrConfirmed);
                  const pct = n && n > 0 ? Math.min(100, Math.round((z.reservedOrConfirmed / n) * 100)) : z.reservedOrConfirmed > 0 ? 100 : 0;
                  const inputId = `ss-${s.id}-${k}`;
                  return (
                    <React.Fragment key={z.code}>
                      <tr className={bad ? 'is-bad' : left === 0 ? 'is-out' : undefined}>
                        <th scope="row">
                          <label htmlFor={inputId} className="ss-size">
                            {z.code}
                          </label>
                          {!compact && (z.chest !== null || z.length !== null) && (
                            <span className="ss-muted mono-num"> {`${z.chest ?? '–'}/${z.length ?? '–'}`}</span>
                          )}
                        </th>
                        <td>
                          <input
                            id={inputId}
                            className="ss-count mono-num"
                            inputMode="numeric"
                            value={z.text}
                            readOnly={!editable}
                            aria-label={txf('จำนวนเสื้อทั้งหมด {0} ไซซ์ {1}', s.name, z.code)}
                            aria-invalid={bad || undefined}
                            onChange={(e) =>
                              patchSet(i, { sizes: s.sizes.map((x, m) => (m === k ? { ...x, text: e.target.value } : x)) })
                            }
                          />
                        </td>
                        <td className="mono-num">{z.reservedOrConfirmed}</td>
                        <td className="ss-left">
                          <span className="mono-num">{left ?? '—'}</span>
                          {left === 0 && !bad && <span className="ss-out">{tx(n === 0 ? 'ปิดไซซ์' : 'เต็ม')}</span>}
                          <span className="ss-bar" aria-hidden="true">
                            <span style={{ width: `${pct}%` }} />
                          </span>
                        </td>
                      </tr>
                      {bad && (
                        <tr className="ss-err-row">
                          <td colSpan={4}>
                            {n === null ? tx('ใส่เป็นจำนวนเต็ม') : txf('ต้องไม่ต่ำกว่าที่จองแล้ว {0} ตัว', z.reservedOrConfirmed)}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
              {s.sizes.length > 1 && (
                <tfoot>
                  <tr>
                    <th scope="row">{tx('รวม')}</th>
                    <td className="mono-num">{sum.total}</td>
                    <td className="mono-num">{sum.taken}</td>
                    <td className="mono-num">{sum.left}</td>
                  </tr>
                </tfoot>
              )}
            </table>
            )}
          </section>
        );
      })}

      {/* adding sets from the library: a button that opens a dialog (1 Dec 2026, user request
          "ss-picker ทำเป็น modal แทนได้ไหม") */}
      {setsEditable && (
        <button type="button" className="ss-add-set" onClick={() => setPicking(true)}>
          <FaIcon name="plus" /> {tx('เพิ่มชุดจากคลัง')}
        </button>
      )}
      {picking && (
        <LibraryPicker
          library={library}
          unused={unusedLibrary}
          onOpenLibrary={
            libraryManager
              ? () => {
                  setPicking(false);
                  setManaging(true);
                }
              : onOpenLibrary
          }
          onClose={() => setPicking(false)}
          onPick={(picked) => {
            setMsg(null);
            setDraft((d) => [...d, ...picked.map((l) => fromLibrary(l))]);
            setPicking(false);
          }}
        />
      )}

      {managing && libraryManager && (
        <OrgSizeSetsView
          orgName={libraryManager.orgName}
          sets={library}
          events={libraryManager.events}
          platformSizes={libraryManager.platformSizes}
          canEdit={libraryManager.canEdit}
          onSave={libraryManager.onSave}
          onClose={() => {
            // back to picking, with the library as it is now
            setManaging(false);
            setPicking(true);
          }}
        />
      )}

      {msg && (
        <p className={`ss-msg ${msg.ok ? 'is-ok' : 'is-err'}`} role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </p>
      )}
      {editable && (
        <div className="ss-actions">
          {dirty && <span className="ss-muted">{tx('มีการแก้ไขที่ยังไม่ได้บันทึก')}</span>}
          <button type="button" className="btn-primary" disabled={!dirty || busy} onClick={() => void save()}>
            {tx(busy ? 'กำลังบันทึก…' : finisher ? 'บันทึกเสื้อ Finisher' : stockOnly ? 'บันทึกจำนวนเสื้อ' : 'บันทึกเสื้อแข่ง')}
          </button>
        </div>
      )}
    </div>
  );
};

/** the organization's sets not used by the event yet; tick one or more to copy them in */
function LibraryPicker({
  library,
  unused,
  onOpenLibrary,
  onClose,
  onPick,
}: {
  library: OrgSizeSet[];
  unused: OrgSizeSet[];
  onOpenLibrary?: () => void;
  onClose: () => void;
  onPick: (sets: OrgSizeSet[]) => void;
}) {
  const [chosen, setChosen] = useState<string[]>([]);
  useEscapeToClose(onClose);
  const firstRef = useRef<HTMLInputElement | HTMLButtonElement | null>(null);
  useEffect(() => firstRef.current?.focus(), []);
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  return createPortal(
    <div
      className="runner-modal-backdrop ss-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="runner-modal-dialog ss-dialog" role="dialog" aria-modal="true" aria-labelledby="ss-pick-title">
        <div className="runner-modal-form">
          <div className="runner-modal-header">
            <div>
              <h3 id="ss-pick-title">{tx('เพิ่มชุดจากคลัง')}</h3>
              <p className="es-sub">{tx('เลือกได้หลายชุด งานจะได้สำเนาของชุดที่เลือก')}</p>
            </div>
            <button type="button" className="runner-modal-close-btn" aria-label={tx('ปิดหน้าต่าง')} onClick={onClose}>
              ×
            </button>
          </div>
          <div className="runner-modal-body ss-body">
            {unused.length === 0 ? (
              <div className="ss-empty">
                <FaIcon name="shirt" />
                <p>
                  {library.length === 0
                    ? tx('คลังขององค์กรยังไม่มีชุดไซซ์ สร้างได้ที่ "ชุดไซซ์เสื้อ" ในเมนูองค์กร')
                    : tx('ใช้ทุกชุดในคลังแล้ว')}
                </p>
              </div>
            ) : (
              /* the same cards as the library page (layout B), ticked to pick (1 Dec 2026, user
                 request "ให้ style เดียวกับที่ออกแบบ") */
              <ul className="ss-cards ss-pick-cards">
                {unused.map((l, i) => {
                  const on = chosen.includes(l.id);
                  return (
                    <li key={l.id}>
                      <label className={`ss-card ss-pick-card${on ? ' is-on' : ''}`}>
                        <input
                          ref={i === 0 ? (el) => { firstRef.current = el; } : undefined}
                          type="checkbox"
                          className="ss-pick-check"
                          checked={on}
                          onChange={() => toggle(l.id)}
                          aria-label={txf('เลือกชุด {0}', l.name)}
                        />
                        <span className="ss-card-name">{l.name}</span>
                        <span className="ss-card-meta">
                          <SizeSetTypeTag set={l} />
                          <span>{txf('{0} ไซซ์ · {1}', l.sizes.length, tx(unitLabel(l.unit)))}</span>
                        </span>
                        <span className="ss-chips" aria-hidden="true">
                          {l.sizes.map((z) => (
                            <span key={z.code} className="ss-chip">
                              {z.code}
                            </span>
                          ))}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="runner-modal-footer ss-footer">
            {onOpenLibrary && (
              <button
                type="button"
                className="btn-ghost-sm"
                ref={unused.length === 0 ? (el) => { firstRef.current = el; } : undefined}
                onClick={() => onOpenLibrary()}
              >
                {tx('จัดการคลังชุดไซซ์')}
                <FaIcon name="chevron-right" />
              </button>
            )}
            <span className="ss-spacer" />
            <button type="button" className="btn-secondary" onClick={onClose}>
              {tx('ยกเลิก')}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={chosen.length === 0}
              onClick={() => onPick(unused.filter((l) => chosen.includes(l.id)))}
            >
              <FaIcon name="copy" /> {chosen.length > 0 ? txf('คัดลอก {0} ชุดมาใช้', chosen.length) : tx('คัดลอกมาใช้')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.querySelector('.app-root') ?? document.body
  );
}
