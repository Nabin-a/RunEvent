import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CustomRegistrationField, LibraryQuestion, OrganizerFieldRequest, QuestionKind, QuestionScope } from '../../types';
import { FORM_LIMITS, optionLabel } from '../../data/registrationForm';
import { QUESTION_KIND_DEFS, REQUEST_LIMITS, checkRequest, kindDef, kindHasOptions, kindOfType, scopeLabel, type EventLibrary, type RequestInput } from '../../data/questionLibrary';
import { tx, txf } from '../../i18n';
import { FaIcon } from '../FaIcon';
import { confirmDiscardClose, useEscapeToClose } from '../modalShared';
import { RunnerQuestion } from '../PublicEventView';
import '../../question-library.css';

/**
 * The organizer's side of the question library (3 Dec 2026, output/po-questions-mockup):
 *  - PickQuestionsDialog   the questions of one kind in two groups (ค่าเริ่มต้น, ของงานนี้; no shared set since 3 Dec 2026),
 *                          several picked and put in the form at once
 *  - RequestQuestionDialog a new question (or a change to one) asked of the platform team
 *  - RequestsList          the event's requests and where each stands
 * The text of a question is the platform's; the organizer never edits it here.
 */

export type InForm = 'in' | 'hidden' | 'locked' | null;

/** the field type a question of a kind is drawn with in a preview */
const previewType = (k: QuestionKind): CustomRegistrationField['type'] => (k === 'checkbox' ? 'multiselect' : k);

const optionsLine = (q: Pick<LibraryQuestion, 'options' | 'type'>) =>
  q.options?.length ? q.options.map((o) => tx(optionLabel(o))).join(' · ') : tx(kindOfType(q.type) === 'text' ? 'พิมพ์ตอบเอง' : '');

export function ScopeTag({ scope, locked = false }: { scope: QuestionScope | 'required'; locked?: boolean }) {
  return (
    <span className={`ql-src is-${scope}`}>
      {locked && <FaIcon name="lock" />}
      {tx(scope === 'required' ? 'ต้องมี' : scopeLabel[scope])}
    </span>
  );
}

function Modal({ labelledBy, wide = false, onClose, children }: { labelledBy: string; wide?: boolean; onClose: () => void; children: React.ReactNode }) {
  useEscapeToClose(onClose);
  const back = useRef<Element | null>(document.activeElement);
  useEffect(() => {
    const el = back.current;
    return () => {
      if (el instanceof HTMLElement && el.isConnected) el.focus();
    };
  }, []);
  return createPortal(
    <div
      className="runner-modal-backdrop ql-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`runner-modal-dialog ql-dialog${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        <div className="runner-modal-form">{children}</div>
      </div>
    </div>,
    document.querySelector('.app-root') ?? document.body
  );
}

/* ------------------------------------------------------------------ */
/* Picking questions of one kind                                       */
/* ------------------------------------------------------------------ */

type Group = 'standard' | 'event';
const GROUPS: { key: Group; label: string }[] = [
  { key: 'standard', label: 'ค่าเริ่มต้น' },
  { key: 'event', label: 'ของงานนี้' },
];

export function PickQuestionsDialog({
  library,
  startKind,
  inForm,
  canAdd,
  onClose,
  onInsert,
  onAsk,
}: {
  library: EventLibrary;
  startKind: QuestionKind;
  /** where a question stands in the form now */
  inForm: (q: LibraryQuestion) => InForm;
  canAdd: boolean;
  onClose: () => void;
  onInsert: (qs: LibraryQuestion[]) => void;
  /** "ไม่เจอคำถามที่ต้องการ": a request of this kind */
  onAsk: (kind: QuestionKind) => void;
}) {
  const [kind, setKind] = useState<QuestionKind>(startKind);
  const [find, setFind] = useState('');
  const [only, setOnly] = useState<Group | 'all'>('all');
  const [picked, setPicked] = useState<string[]>([]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => searchRef.current?.focus(), []);

  const all: Record<Group, LibraryQuestion[]> = useMemo(
    () => ({ standard: library.standard, event: library.event }),
    [library]
  );
  const ofKind = (k: QuestionKind) => (g: Group) => all[g].filter((q) => kindOfType(q.type) === k);
  const count = (k: QuestionKind) => GROUPS.reduce((n, g) => n + ofKind(k)(g.key).length, 0);
  const q = find.trim().toLowerCase();
  const hit = (x: LibraryQuestion) => !q || tx(x.label).toLowerCase().includes(q) || x.label.toLowerCase().includes(q) || (x.options ?? []).some((o) => o.toLowerCase().includes(q));
  const groups = GROUPS.map((g) => ({ ...g, items: ofKind(kind)(g.key).filter(hit) })).filter((g) => only === 'all' || g.key === only);
  const flat = groups.flatMap((g) => g.items);
  const keyOf = (x: LibraryQuestion) => `${x.scope}:${x.id}`;
  const toggle = (x: LibraryQuestion) => {
    if (inForm(x) === 'in' || inForm(x) === 'locked' || !canAdd) return;
    setPicked((p) => (p.includes(keyOf(x)) ? p.filter((k) => k !== keyOf(x)) : [...p, keyOf(x)]));
    setFocusId(keyOf(x));
  };
  const focused = flat.find((x) => keyOf(x) === focusId) ?? flat.find((x) => picked.includes(keyOf(x))) ?? flat[0];
  const chosen = [...all.standard, ...all.event].filter((x) => picked.includes(keyOf(x)));

  return (
    <Modal labelledBy="ql-pick-title" wide onClose={onClose}>
      <div className="runner-modal-header ql-head">
        <div className="ql-head-main">
          <h3 id="ql-pick-title">{tx('เลือกคำถาม')}</h3>
          <div className="ql-kinds" role="tablist" aria-label={tx('ประเภทคำถาม')}>
            {QUESTION_KIND_DEFS.map((d) => (
              <button
                key={d.kind}
                type="button"
                role="tab"
                aria-selected={kind === d.kind}
                className={kind === d.kind ? 'is-on' : ''}
                onClick={() => {
                  setKind(d.kind);
                  setFocusId(null);
                }}
              >
                <FaIcon name={d.icon} />
                <span>{tx(d.label)}</span>
                <small className="mono-num">{count(d.kind)}</small>
              </button>
            ))}
          </div>
        </div>
        <button type="button" className="runner-modal-close-btn" aria-label={tx('ปิดหน้าต่าง')} onClick={onClose}>
          ×
        </button>
      </div>
      <div className="runner-modal-body ql-pick-body">
        <div className="ql-pick-main">
          <div className="ql-tools">
            <label className="st-find">
              <FaIcon name="magnifying-glass" />
              <input
                ref={searchRef}
                type="search"
                value={find}
                placeholder={txf('ค้นหาใน{0}', tx(kindDef(kind).label))}
                aria-label={txf('ค้นหาใน{0}', tx(kindDef(kind).label))}
                onChange={(e) => setFind(e.target.value)}
              />
            </label>
            <div className="ql-chips" role="group" aria-label={tx('แสดงเฉพาะ')}>
              {(['all', ...GROUPS.map((g) => g.key)] as const).map((k) => {
                const n = k === 'all' ? ofKind(kind)('standard').length + ofKind(kind)('event').length : ofKind(kind)(k).length;
                return (
                  <button key={k} type="button" aria-pressed={only === k} className={only === k ? 'is-on' : ''} onClick={() => setOnly(k)}>
                    {tx(k === 'all' ? 'ทั้งหมด' : k === 'standard' ? 'ค่าเริ่มต้น' : 'ของงานนี้')} <span className="mono-num">{n}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="ql-list" role="group" aria-label={txf('คำถามประเภท{0}', tx(kindDef(kind).label))}>
            {flat.length === 0 && (
              <div className="ql-empty">
                <FaIcon name="inbox" />
                <p>{q ? tx('ไม่พบคำถามที่ตรงกับคำค้น') : tx('ยังไม่มีคำถามประเภทนี้ในกลุ่มที่เลือก')}</p>
              </div>
            )}
            {groups.map((g) =>
              g.items.length ? (
                <section key={g.key} className="ql-group" aria-label={tx(g.label)}>
                  <h4 className="ql-group-h">{tx(g.label)}</h4>
                  {g.items.map((x) => {
                    const state = inForm(x);
                    const on = state === 'in' || state === 'locked' || picked.includes(keyOf(x));
                    const fixed = state === 'in' || state === 'locked';
                    return (
                      <label key={keyOf(x)} className={`ql-item${fixed ? ' is-in' : ''}${picked.includes(keyOf(x)) ? ' is-picked' : ''}${focused && keyOf(focused) === keyOf(x) ? ' is-focus' : ''}`} onMouseEnter={() => setFocusId(keyOf(x))}>
                        <input type="checkbox" checked={on} disabled={fixed || !canAdd} onChange={() => toggle(x)} onFocus={() => setFocusId(keyOf(x))} />
                        <span className="ql-item-text">
                          <span className="ql-item-label">{tx(x.label)}</span>
                          <small>{optionsLine(x)}</small>
                        </span>
                        {fixed ? (
                          <span className="ql-item-end">{tx(state === 'locked' ? 'ในฟอร์มเสมอ' : 'ในฟอร์มแล้ว')}</span>
                        ) : state === 'hidden' ? (
                          <span className="ql-item-end">{tx('ซ่อนอยู่ ใส่กลับได้')}</span>
                        ) : (
                          <ScopeTag scope={x.scope} />
                        )}
                      </label>
                    );
                  })}
                </section>
              ) : null
            )}
          </div>
        </div>
        <aside className="ql-preview" aria-label={tx('ตัวอย่างที่นักวิ่งเห็น')}>
          <h5>{tx('ตัวอย่างที่นักวิ่งเห็น')}</h5>
          {focused ? (
            <>
              <div className="ql-preview-card" inert>
                <RunnerQuestion field={{ ...focused, id: `pv-${focused.id}`, required: false, stepKey: 'core', policy: 'CUSTOMIZABLE', isSensitive: focused.isSensitive === true }} value={undefined} onChange={() => {}} />
              </div>
              <p className="fe-hint">
                <ScopeTag scope={focused.scope} />{' '}
                {tx(focused.scope === 'standard' ? 'ชุดมาตรฐาน ทุกงานใช้ได้' : 'ทีมแพลตฟอร์มดูแล ใช้เฉพาะงานนี้')}
              </p>
              {focused.profileKey || focused.standardKey ? <p className="fe-hint">{tx('เติมจากโปรไฟล์เมื่อนักวิ่งสมัครให้ตัวเอง')}</p> : null}
              {focused.isSensitive && <p className="fe-hint">{tx('ข้อมูลอ่อนไหว เจ้าหน้าที่หน้างานไม่เห็นคำตอบ')}</p>}
              <p className="fe-hint">{tx('ใส่แล้วตั้งบังคับตอบ ถามเฉพาะระยะ และตำแหน่งได้ในฟอร์ม')}</p>
            </>
          ) : (
            <p className="fe-hint">{tx('เลือกคำถามเพื่อดูตัวอย่าง')}</p>
          )}
        </aside>
      </div>
      <div className="runner-modal-footer ql-foot">
        <p className="fe-hint">
          {tx('ไม่เจอคำถามที่ต้องการ')}{' '}
          <button type="button" className="ql-link" onClick={() => onAsk(kind)}>
            {txf('ขอคำถามใหม่ ({0})', tx(kindDef(kind).label))}
          </button>
        </p>
        <span className="ql-spacer" />
        <button type="button" className="btn-secondary" onClick={onClose}>
          {tx('ปิด')}
        </button>
        <button type="button" className="btn-primary" disabled={chosen.length === 0 || !canAdd} onClick={() => onInsert(chosen)}>
          <FaIcon name="plus" /> {chosen.length ? txf('ใส่ {0} คำถามลงฟอร์ม', chosen.length) : tx('ใส่ลงฟอร์ม')}
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Asking the platform for a question                                  */
/* ------------------------------------------------------------------ */

export function RequestQuestionDialog({
  startKind,
  changeOf,
  onClose,
  onSend,
}: {
  startKind: QuestionKind;
  /** "ขอเปลี่ยนแปลงคำถามนี้": the question, its text filled in */
  changeOf?: LibraryQuestion | null;
  onClose: () => void;
  onSend: (input: RequestInput) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [kind, setKind] = useState<QuestionKind>(changeOf ? (kindOfType(changeOf.type) ?? startKind) : startKind);
  const [label, setLabel] = useState(changeOf?.label ?? '');
  const [options, setOptions] = useState<string[]>(changeOf?.options?.length ? changeOf.options.map(optionLabel) : ['', '']);
  const [help, setHelp] = useState(changeOf?.descriptionTh ?? '');
  const [purpose, setPurpose] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const optRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [focusOpt, setFocusOpt] = useState<number | null>(null);
  useEffect(() => titleRef.current?.focus(), []);
  useEffect(() => {
    if (focusOpt === null) return;
    optRefs.current[focusOpt]?.focus();
    setFocusOpt(null);
  }, [focusOpt]);

  const filled = options.map((o) => o.trim()).filter(Boolean);
  // what the dialog opened with (empty, or the question asked to change): anything else is unsent work
  const [initial] = useState(() => JSON.stringify([kind, label.trim(), options.map((o) => o.trim()).filter(Boolean), help.trim(), '']));
  const dirty = JSON.stringify([kind, label.trim(), filled, help.trim(), purpose.trim()]) !== initial;
  const close = () => {
    if (busy) return;
    confirmDiscardClose(dirty, onClose);
  };
  const send = async () => {
    const input = { kind, label, options: kindHasOptions(kind) ? filled : [], descriptionTh: help, purpose, ...(changeOf ? { changeOfId: changeOf.id } : {}) };
    const checked = checkRequest(input);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setBusy(true);
    const res = await onSend(checked.value);
    setBusy(false);
    if (!res.ok) setError(res.error || tx('ส่งคำขอไม่สำเร็จ ลองอีกครั้ง'));
  };
  const preview: CustomRegistrationField = {
    id: 'ql-request-preview',
    label: label.trim() || tx('หัวข้อคำถาม'),
    type: previewType(kind),
    ...(kindHasOptions(kind) ? { options: filled.length ? filled : [tx('ตัวเลือก 1')] } : {}),
    ...(help.trim() ? { descriptionTh: help.trim() } : {}),
    required: false,
    isSensitive: false,
    stepKey: 'core',
    policy: 'CUSTOMIZABLE',
  };

  return (
    <Modal labelledBy="ql-ask-title" wide onClose={close}>
      <div className="runner-modal-header ql-head">
        <div className="ql-head-main">
          <h3 id="ql-ask-title">{tx(changeOf ? 'ขอเปลี่ยนแปลงคำถาม' : 'ขอคำถามใหม่')}</h3>
          <p className="ql-sub">
            {changeOf
              ? txf('ส่งถึงทีมแพลตฟอร์ม แก้ "{0}" ตามที่ขอ ระหว่างรอ คำถามในฟอร์มยังเป็นแบบเดิม', tx(changeOf.label))
              : tx('ส่งถึงทีมแพลตฟอร์ม เมื่อสร้างแล้วคำถามจะขึ้นในประเภทที่เลือก ในกลุ่ม "ของงานนี้" ใช้ได้เฉพาะงานนี้')}
          </p>
        </div>
        <button type="button" className="runner-modal-close-btn" aria-label={tx('ปิดหน้าต่าง')} onClick={close}>
          ×
        </button>
      </div>
      <div className="runner-modal-body ql-pick-body">
        <div className="ql-ask-form">
          <fieldset className="ql-field">
            <legend>
              {tx('อยากได้คำถามประเภทอะไร')} <small>{tx('เลือกไว้ตามประเภทที่ดูอยู่ เปลี่ยนได้')}</small>
            </legend>
            <div className="ql-types">
              {QUESTION_KIND_DEFS.map((d) => (
                <label key={d.kind} className={`ql-type${kind === d.kind ? ' is-on' : ''}`}>
                  <input type="radio" name="ql-kind" value={d.kind} checked={kind === d.kind} onChange={() => setKind(d.kind)} />
                  <FaIcon name={d.icon} />
                  <span>{tx(d.label)}</span>
                  <small>{tx(d.hint)}</small>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="ql-field">
            <span>{tx('หัวข้อคำถาม')}</span>
            <input ref={titleRef} type="text" value={label} maxLength={FORM_LIMITS.label} placeholder={tx('เช่น ขนาดรองเท้าวิ่ง (EU)')} onChange={(e) => setLabel(e.target.value)} />
          </label>
          {kindHasOptions(kind) && (
            <fieldset className="ql-field">
              <legend>
                {tx('ตัวเลือก')} <small>{txf('{0} ตัวเลือก · กด Enter เพื่อเพิ่ม', filled.length)}</small>
              </legend>
              <ol className="ql-opts">
                {options.map((o, i) => (
                  <li key={i}>
                    <input
                      ref={(el) => {
                        optRefs.current[i] = el;
                      }}
                      type="text"
                      value={o}
                      maxLength={FORM_LIMITS.option}
                      aria-label={txf('ตัวเลือกที่ {0}', i + 1)}
                      onChange={(e) => setOptions((p) => p.map((x, j) => (j === i ? e.target.value : x)))}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                        e.preventDefault();
                        if (options.length >= FORM_LIMITS.options) return;
                        setOptions((p) => [...p.slice(0, i + 1), '', ...p.slice(i + 1)]);
                        setFocusOpt(i + 1);
                      }}
                    />
                    <button
                      type="button"
                      className="pe-icon-btn"
                      aria-label={txf('ลบตัวเลือกที่ {0}', i + 1)}
                      disabled={options.length <= 1}
                      onClick={() => setOptions((p) => p.filter((_, j) => j !== i))}
                    >
                      <FaIcon name="xmark" />
                    </button>
                  </li>
                ))}
              </ol>
              <button
                type="button"
                className="btn-ghost-sm ql-add-opt"
                disabled={options.length >= FORM_LIMITS.options}
                onClick={() => {
                  setOptions((p) => [...p, '']);
                  setFocusOpt(options.length);
                }}
              >
                <FaIcon name="plus" /> {tx('เพิ่มตัวเลือก')}
              </button>
            </fieldset>
          )}
          <label className="ql-field">
            <span>
              {tx('คำอธิบายใต้คำถาม')} <small>{tx('ไม่บังคับ')}</small>
            </span>
            <input type="text" value={help} maxLength={FORM_LIMITS.description} placeholder={tx('เช่น ใช้จัดรองเท้าที่ผู้สนับสนุนมอบให้')} onChange={(e) => setHelp(e.target.value)} />
          </label>
          <label className="ql-field">
            <span>
              {tx('งานนี้ใช้คำตอบทำอะไร')} <small>{tx('ช่วยทีมแพลตฟอร์มตัดสินใจ')}</small>
            </span>
            <textarea rows={3} value={purpose} maxLength={REQUEST_LIMITS.purpose} onChange={(e) => setPurpose(e.target.value)} />
          </label>
          {error && (
            <p className="ql-error" role="alert">
              {tx(error)}
            </p>
          )}
        </div>
        <aside className="ql-preview" aria-label={tx('นักวิ่งจะเห็นประมาณนี้')}>
          <h5>{tx('นักวิ่งจะเห็นประมาณนี้')}</h5>
          <div className="ql-preview-card" inert>
            <RunnerQuestion field={preview} value={undefined} onChange={() => {}} />
          </div>
          <p className="fe-hint">{tx('บังคับตอบและถามเฉพาะระยะ ตั้งเองได้หลังคำถามพร้อมใช้')}</p>
        </aside>
      </div>
      <div className="runner-modal-footer ql-foot">
        <p className="fe-hint">{tx('ติดตามผลได้ที่แท็บ "คำขอ"')}</p>
        <span className="ql-spacer" />
        <button type="button" className="btn-secondary" disabled={busy} onClick={close}>
          {tx('ยกเลิก')}
        </button>
        <button type="button" className="btn-primary" disabled={busy} aria-busy={busy || undefined} onClick={() => void send()}>
          <FaIcon name={busy ? 'spinner' : 'paper-plane'} /> {tx(busy ? 'กำลังส่ง…' : 'ส่งคำขอ')}
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* The event's requests                                                */
/* ------------------------------------------------------------------ */

const STATUS: Record<OrganizerFieldRequest['status'], { label: string; tone: string }> = {
  pending: { label: 'รอทีมแพลตฟอร์ม', tone: 'wait' },
  approved: { label: 'สร้างแล้ว', tone: 'done' },
  rejected: { label: 'ไม่ได้สร้าง', tone: 'no' },
  cancelled: { label: 'ยกเลิกแล้ว', tone: 'off' },
};

export function RequestsList({
  requests,
  library,
  inFormId,
  canEdit,
  onNew,
  onCancel,
  onPlace,
}: {
  requests: OrganizerFieldRequest[];
  library: EventLibrary;
  /** a library id is in the form now */
  inFormId: (id: string) => boolean;
  canEdit: boolean;
  onNew: () => void;
  onCancel: (r: OrganizerFieldRequest) => void;
  /** a question made from a request, put in the form */
  onPlace: (q: LibraryQuestion) => void;
}) {
  const all = [...library.standard, ...library.event];
  const list = [...requests].sort((a, b) => (a.status === 'pending') !== (b.status === 'pending') ? (a.status === 'pending' ? -1 : 1) : b.createdAt.localeCompare(a.createdAt));
  return (
    <div className="ql-reqs">
      <button type="button" className="btn-primary ql-wide" disabled={!canEdit} onClick={onNew}>
        <FaIcon name="plus" /> {tx('ขอคำถามใหม่')}
      </button>
      {list.length === 0 && (
        <div className="ql-empty">
          <FaIcon name="paper-plane" />
          <p>{tx('ยังไม่มีคำขอของงานนี้ ไม่เจอคำถามที่ต้องการในคลัง ขอให้ทีมแพลตฟอร์มสร้างได้')}</p>
        </div>
      )}
      <ul className="ql-req-list">
        {list.map((r) => {
          const kind = r.kind ?? kindOfType(r.inputType) ?? 'text';
          const st = STATUS[r.status] ?? STATUS.pending;
          const made = r.resultQuestionId ? all.find((q) => q.id === r.resultQuestionId) : undefined;
          const of = r.changeOfId ? all.find((q) => q.id === r.changeOfId) : undefined;
          return (
            <li key={r.id} className="ql-req">
              <div className="ql-req-h">
                <strong>{r.requestedLabelTh}</strong>
                <span className={`ql-pill is-${st.tone}`}>{tx(st.label)}</span>
              </div>
              {of && <p className="ql-req-meta">{txf('ขอเปลี่ยน: {0}', tx(of.label))}</p>}
              <p className="ql-req-meta">
                {txf('ประเภท: {0}', tx(kindDef(kind).label))}
                {r.options?.length ? ` · ${txf('{0} ตัวเลือก', r.options.length)}` : ''} · {txf('ส่งโดย {0}', r.requestedByName)} · <span className="mono-num">{r.createdAt}</span>
              </p>
              {r.status === 'cancelled' && r.cancelledAt && (
                <p className="ql-req-meta">{txf('ยกเลิกโดย {0} · {1}', r.cancelledByName ?? '', r.cancelledAt)}</p>
              )}
              {r.status === 'approved' && r.resultScope && <p className="ql-req-meta">{tx('ทีมแพลตฟอร์มสร้างเป็นคำถามของงานนี้')}</p>}
              {r.status === 'rejected' && r.adminNote && <p className="ql-reason">{txf('เหตุผล: {0}', r.adminNote)}</p>}
              {r.status === 'pending' && (
                <div className="ql-req-act">
                  <button type="button" className="btn-ghost-sm is-danger" disabled={!canEdit} onClick={() => onCancel(r)}>
                    {tx('ยกเลิกคำขอ')}
                  </button>
                </div>
              )}
              {r.status === 'approved' && made && (
                <div className="ql-req-act">
                  {inFormId(made.id) ? (
                    <span className="ql-req-in">
                      <FaIcon name="circle-check" /> {tx('อยู่ในฟอร์มแล้ว')}
                    </span>
                  ) : (
                    <button type="button" className="btn-secondary" disabled={!canEdit} onClick={() => onPlace(made)}>
                      <FaIcon name="plus" /> {tx('ใส่ลงฟอร์ม')}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** the platform's text of a placed question, read only (the selected block's panel) */
export function QuestionFacts({ q, scope }: { q: Pick<LibraryQuestion, 'label' | 'type' | 'options' | 'descriptionTh' | 'isSensitive' | 'profileKey' | 'allowOther'>; scope: QuestionScope | null }) {
  const k = kindOfType(q.type);
  return (
    <div className="ql-ro">
      <p className={`ql-ro-h is-${scope ?? 'legacy'}`}>
        <FaIcon name="lock" />{' '}
        {scope ? `${tx(scopeLabel[scope])} · ${tx(scope === 'standard' ? 'ชุดมาตรฐาน' : 'ทีมแพลตฟอร์มดูแล ใช้เฉพาะงานนี้')}` : tx('ไม่อยู่ในคลังคำถาม')}
      </p>
      <dl className="ql-kv">
        <dt>{tx('คำถาม')}</dt>
        <dd>{tx(q.label)}</dd>
        <dt>{tx('ประเภท')}</dt>
        <dd>{k ? tx(kindDef(k).label) : q.type}</dd>
        {q.descriptionTh && (
          <>
            <dt>{tx('คำอธิบาย')}</dt>
            <dd className="is-soft">{tx(q.descriptionTh)}</dd>
          </>
        )}
        {!!q.options?.length && (
          <>
            <dt>{tx('ตัวเลือก')}</dt>
            <dd>
              <span className="ql-olist">
                {q.options.map((o) => (
                  <span key={o}>{tx(optionLabel(o))}</span>
                ))}
                {q.allowOther && <span>{tx('อื่น ๆ (ระบุ)')}</span>}
              </span>
            </dd>
          </>
        )}
        {q.profileKey && (
          <>
            <dt>{tx('เติมจาก')}</dt>
            <dd>{tx('โปรไฟล์นักวิ่ง')}</dd>
          </>
        )}
        {q.isSensitive && (
          <>
            <dt>{tx('ข้อมูล')}</dt>
            <dd>{tx('อ่อนไหว · เจ้าหน้าที่หน้างานไม่เห็น')}</dd>
          </>
        )}
      </dl>
      <p className="fe-hint">{tx('ข้อความ ประเภท และตัวเลือกแก้ได้โดยทีมแพลตฟอร์มเท่านั้น')}</p>
    </div>
  );
}
