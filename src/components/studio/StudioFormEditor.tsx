import { useEffect, useState } from 'react';
import { ZoomControl, usePreviewZoom } from './previewZoom';
import Swal from 'sweetalert2';
import { DndContext, DragOverlay, KeyboardSensor, MeasuringStrategy, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type DragMoveEvent, type DragStartEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CustomFieldType, CustomRegistrationField, EditorLock, FormStepDef, RaceEvent, StandardFieldKey, StandardFieldMode, StandardFields, StandardOrderKey } from '../../types';
import {
  FORM_LIMITS,
  PROFILE_BLOCKS,
  QUESTION_KINDS,
  STANDARD_FIELDS,
  STANDARD_ORDER,
  isContentField,
  kindOf,
  normalizeStandard,
  profileBlockOf,
  standardModeOf,
  standardOrderOf,
} from '../../data/registrationForm';
import { evaluateCategoryAge } from '../../utils/age';
import { CORE_STEP } from '../../data/registrationForm';
import { FLOW_LIMITS, coreBlockOf, customStepsOf, flowProblem, flowStepOf, flowWarnings, isEditableStep, isSystemStep, stepWithBlock, ownPagesProblem, shownOwnPages, isOwnPage } from '../../data/formFlow';
import { tx, txf } from '../../i18n';
import { FaIcon } from '../FaIcon';
import { useFlipMove } from '../useFlipMove';
import { FormDataPanel, type FormDataActions, type FormDataPart } from './FormDataPanel';
import { PanelFoldButton, PanelResizeHandle, panelWidthStyle, usePanelFold } from './panelFold';
import {
  CategoryPicker,
  PaletteItem,
  QuestionCard,
  RunnerFormPreview,
  blankField,
  dropTarget,
  swalLook,
  type WizardStep,
} from '../RegistrationFormEditor';
import '../../form-editor.css';

/**
 * The registration form part of the combined editor (27 Nov 2026, docs/registration-form-editor-plan.md
 * section 9). Since 30 Nov 2026 (user decision "ทำแบบ B", output/form-block-panel-mockup) the
 * organizer shapes only the sign-up details: the details step and their own pages after it; the
 * system steps (souvenirs, address, summary, payment) keep their place (formFlow.ts).
 *
 * The right panel works like a block editor: "เพิ่มบล็อก" (the standard set, profile blocks that
 * fill themselves in, questions, structure), "บล็อกที่เลือก" (Google-Forms-like cards of the step's
 * questions, or the event data behind a system part) and "ฟอร์ม" (the step or page settings).
 *
 * Controlled: the shell (EventStudio) owns the form and saves it as a draft; this part reports every
 * change through `onChange`. A change that breaks the step rules is refused with a message.
 */

export type FlowForm = { fields: CustomRegistrationField[]; flow: FormStepDef[]; maxEntries: number; standard?: StandardFields };

const newId = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function StudioFormEditor({
  event,
  canEdit,
  answerCounts,
  value,
  onChange,
  view,
  onView,
  onStatus,
  dataActions,
  onOpenSection,
}: {
  event: RaceEvent;
  canEdit: boolean;
  answerCounts: Record<string, number>;
  value: FlowForm;
  onChange: (next: FlowForm) => void;
  /** the step open (a step id, or 'pay') */
  view: string;
  onView: (stepId: string) => void;
  onStatus: (s: { tone: 'idle' | 'err' | 'warn' | 'ok'; text: string }) => void;
  /** saves the event data shown by the system parts (distances, prices, shirts, fees) */
  dataActions?: FormDataActions;
  /** another organizer menu (the shop, the event's data) */
  onOpenSection?: (section: string) => void;
  /** adds a page of the organizer's own after the step open (the step tree does the same) */
}) {
  // what is picked on the real page: `field:<id>`, `step:<id>` or `block:<part>` (30 Nov 2026)
  const [pick, setPick] = useState<string | null>(null);
  const selected = pick?.startsWith('field:') ? pick.slice(6) : null;
  const setSelected = (id: string | null) => setPick(id ? `field:${id}` : null);
  const [mode, setMode] = useState<'edit' | 'try'>('edit');
  // the right panel's tab (block editor style, 30 Nov 2026)
  const [panelTab, setPanelTab] = useState<'add' | 'block' | 'form'>('block');
  const fold = usePanelFold();
  const [findBlock, setFindBlock] = useState('');
  /** the question cards of the block tab: a card moved with its arrows slides to its place */
  const qFlip = useFlipMove<HTMLDivElement>('.fe-card[data-q]', 'data-q');
  /** a standard-set block clicked in the add tab: its row in the settings comes into view */
  const [stdFocus, setStdFocus] = useState<{ key: string; n: number } | null>(null);
  const [fullDevice, setFullDevice] = useState<'desktop' | 'phone'>('desktop');
  const [zoom, setZoom] = usePreviewZoom();
  const [formFit, setFormFit] = useState(1);
  const [dragging, setDragging] = useState<string | null>(null);
  const [nodeOver, setNodeOver] = useState<string | null>(null);

  const { fields, flow } = value;
  const cats = event.categories.map((c) => ({ code: c.code, name: c.name }));
  const answered = (id: string) => (answerCounts[id] ?? 0) > 0;
  const stepOfField = (f: CustomRegistrationField) => flowStepOf(f, flow);
  const fieldsOf = (stepId: string) => fields.filter((f) => stepOfField(f) === stepId);
  const stepById = (id: string) => flow.find((s) => s.id === id);
  const stepHasAnswers = (id: string) => fields.some((f) => stepOfField(f) === id && answered(f.id));
  const questionCount = fields.filter((f) => !isContentField(f) && !f.hidden).length;
  // questions go in the details step and the organizer's pages only (30 Nov 2026)
  const canEditStep = (s?: FormStepDef) => canEdit && isEditableStep(s) && s!.lock !== 'all';
  const canMoveStep = (s?: FormStepDef) => canEdit && !!s && !s.blocks?.length && !s.lock;

  /** every change goes through here: the step rules are kept (the server checks them again) */
  const commit = (next: FlowForm, done?: string) => {
    // more pages than runners may see: refused only when this change adds one (a form saved
    // before 30 Nov 2026 with more pages can still be edited, and a page hidden)
    const tooMany = shownOwnPages(next.flow).length > shownOwnPages(value.flow).length ? ownPagesProblem(next.flow) : null;
    const problem = flowProblem(next.flow) ?? tooMany;
    if (problem) {
      onStatus({ tone: 'err', text: problem });
      return false;
    }
    onChange(next);
    const notes = flowWarnings(next.flow);
    onStatus({ tone: notes.length ? 'warn' : 'idle', text: notes[0] ?? done ?? '' });
    return true;
  };
  const setFields = (fn: (f: CustomRegistrationField[]) => CustomRegistrationField[]) => commit({ ...value, fields: fn(fields), flow });
  const setFlow = (fn: (s: FormStepDef[]) => FormStepDef[], done?: string) => commit({ ...value, fields, flow: fn(flow) }, done);
  const patchStep = (id: string, patch: Partial<FormStepDef>) => setFlow((ss) => ss.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const patchField = (id: string, patch: Partial<CustomRegistrationField>) =>
    setFields((fs) => {
      const head = fs.find((f) => f.id === id);
      if (!head || head.type !== 'heading' || !('categoryCodes' in patch)) return fs.map((f) => (f.id === id ? { ...f, ...patch } : f));
      // a heading's distances are its section's (30 Nov 2026, user decision "ก"): the questions under
      // it, up to the next heading of the same step, get the same distances
      const under = new Set(sectionOf(fs, id));
      return fs.map((f) => (f.id === id || under.has(f.id) ? { ...f, categoryCodes: patch.categoryCodes } : f));
    });
  /** the fields under a heading: after it in its step, up to the next heading */
  const sectionOf = (fs: CustomRegistrationField[], headId: string): string[] => {
    const head = fs.find((f) => f.id === headId);
    if (!head) return [];
    const step = flowStepOf(head, flow);
    const list = fs.filter((f) => flowStepOf(f, flow) === step);
    const out: string[] = [];
    for (const f of list.slice(list.findIndex((f) => f.id === headId) + 1)) {
      if (f.type === 'heading') break;
      out.push(f.id);
    }
    return out;
  };
  /** the heading a field sits under in its step (none before the first heading) */
  const headingAbove = (fs: CustomRegistrationField[], id: string): CustomRegistrationField | undefined => {
    const f = fs.find((x) => x.id === id);
    if (!f) return undefined;
    const step = flowStepOf(f, flow);
    const list = fs.filter((x) => flowStepOf(x, flow) === step);
    for (let i = list.findIndex((x) => x.id === id) - 1; i >= 0; i--) if (list[i].type === 'heading') return list[i];
    return undefined;
  };
  const sameCodes = (a?: string[], b?: string[]) => (a ?? []).slice().sort().join('|') === (b ?? []).slice().sort().join('|');

  /** put a field at a position of a step (the list order is the order inside each step) */
  const placeField = (field: CustomRegistrationField, stepId: string, beforeId: string | null) =>
    setFields((fs) => {
      const placed = placeIn(fs, field, stepId, beforeId);
      return resection(fs, placed, [field.id]);
    });
  /**
   * A question moved into a section takes its distances; one leaving a section drops the
   * distances it had from there (its own choice, when different, stays) (30 Nov 2026, "ก").
   */
  const resection = (before: CustomRegistrationField[], after: CustomRegistrationField[], ids: string[]) =>
    after.map((f) => {
      if (!ids.includes(f.id) || f.type === 'heading') return f;
      const was = before.some((x) => x.id === f.id) ? headingAbove(before, f.id) : undefined;
      const now = headingAbove(after, f.id);
      if (was?.id === now?.id) return f;
      const inherited = !!was?.categoryCodes?.length && sameCodes(f.categoryCodes, was.categoryCodes);
      const codes = now?.categoryCodes?.length ? now.categoryCodes : inherited ? undefined : f.categoryCodes;
      return { ...f, categoryCodes: codes?.length ? codes : undefined };
    });
  const placeIn = (fs: CustomRegistrationField[], field: CustomRegistrationField, stepId: string, beforeId: string | null): CustomRegistrationField[] => {
      const rest = fs.filter((f) => f.id !== field.id);
      const moved = { ...field, stepKey: stepId };
      if (beforeId) {
        const at = rest.findIndex((f) => f.id === beforeId);
        if (at >= 0) return [...rest.slice(0, at), moved, ...rest.slice(at)];
      }
      let last = -1;
      rest.forEach((f, i) => {
        if (flowStepOf(f, flow) === stepId) last = i;
      });
      return last >= 0 ? [...rest.slice(0, last + 1), moved, ...rest.slice(last + 1)] : [...rest, moved];
  };

  const currentStep = stepById(view);
  const addTarget = currentStep && canEditStep(currentStep) ? currentStep.id : null;
  const addField = (type: CustomFieldType, stepId = addTarget, beforeId: string | null = null) => {
    if (!canEdit || !stepId) return;
    if (!canEditStep(stepById(stepId))) {
      onStatus({ tone: 'err', text: tx('ขั้นนี้ล็อกทั้งหมดอยู่ ปลดล็อกก่อนจึงเพิ่มคำถามได้') });
      return;
    }
    if (fields.length >= FORM_LIMITS.fields) {
      onStatus({ tone: 'err', text: txf('ฟอร์มมีคำถามได้ไม่เกิน {0} ข้อ', FORM_LIMITS.fields) });
      return;
    }
    const f = blankField(type, stepId);
    placeField(f, stepId, beforeId);
    setSelected(f.id);
    setPanelTab('block');
  };
  /** a profile block: a question that fills itself in from the runner's profile (30 Nov 2026) */
  const addProfileBlock = (key: string, stepId = addTarget, beforeId: string | null = null) => {
    const def = profileBlockOf(key);
    if (!def || !canEdit || !stepId || !canEditStep(stepById(stepId))) return;
    if (fields.some((f) => f.profileKey === def.key)) {
      onStatus({ tone: 'err', text: txf('"{0}" อยู่ในฟอร์มแล้ว', tx(def.label)) });
      return;
    }
    if (fields.length >= FORM_LIMITS.fields) {
      onStatus({ tone: 'err', text: txf('ฟอร์มมีคำถามได้ไม่เกิน {0} ข้อ', FORM_LIMITS.fields) });
      return;
    }
    const f: CustomRegistrationField = {
      ...blankField(def.field.type, stepId),
      label: def.field.label,
      ...(def.field.options ? { options: [...def.field.options] } : {}),
      profileKey: def.key,
    };
    placeField(f, stepId, beforeId);
    setSelected(f.id);
    setPanelTab('block');
    onStatus({ tone: 'idle', text: txf('เพิ่ม "{0}" แล้ว นักวิ่งที่สมัครให้ตัวเองจะได้ค่าจากโปรไฟล์', tx(def.label)) });
  };
  const moveField = (id: string, d: -1 | 1) => {
    const f = fields.find((x) => x.id === id);
    if (!f) return;
    const list = fieldsOf(stepOfField(f));
    const i = list.findIndex((x) => x.id === id);
    const other = list[i + d];
    if (!other) return;
    // the two cards slide past each other (30 Nov 2026)
    qFlip.arm();
    setFields((fs) => {
      const a = fs.findIndex((x) => x.id === id);
      const b = fs.findIndex((x) => x.id === other.id);
      const next = [...fs];
      [next[a], next[b]] = [next[b], next[a]];
      return resection(fs, next, [id, other.id]);
    });
  };
  const removeField = (f: CustomRegistrationField) => {
    if (answered(f.id) || f.policy === 'LOCKED') return;
    setFields((fs) => fs.filter((x) => x.id !== f.id));
    setSelected(null);
  };
  const duplicateField = (f: CustomRegistrationField) => {
    if (f.policy === 'LOCKED') return;
    const copy: CustomRegistrationField = { ...f, id: newId('q'), policy: 'CUSTOMIZABLE', approval: undefined, hidden: undefined };
    placeField(copy, stepOfField(f), fields[fields.findIndex((x) => x.id === f.id) + 1]?.id ?? null);
    setSelected(copy.id);
  };

  /** removes one of the organizer's own pages (and its questions, after asking) */
  const removeStep = async (st: FormStepDef) => {
    if (!canMoveStep(st)) return;
    if (stepHasAnswers(st.id)) {
      onStatus({ tone: 'err', text: tx('หน้านี้มีคำถามที่คนตอบแล้ว ลบไม่ได้ ใช้ "ซ่อน" แทน') });
      return;
    }
    const n = fieldsOf(st.id).length;
    const res = await Swal.fire({
      ...swalLook,
      icon: 'warning',
      title: txf('ลบหน้า "{0}"?', tx(st.title)),
      text: n ? txf('คำถาม {0} ข้อในหน้านี้จะถูกลบด้วย ย้อนกลับได้ด้วยปุ่มย้อนกลับ', n) : tx('ย้อนกลับได้ด้วยปุ่มย้อนกลับ'),
      showCancelButton: true,
      confirmButtonText: tx('ลบหน้า'),
      cancelButtonText: tx('ยกเลิก'),
    });
    if (!res.isConfirmed) return;
    const i = flow.findIndex((s) => s.id === st.id);
    const ok = commit(
      { ...value, flow: flow.filter((s) => s.id !== st.id), fields: fields.filter((f) => flowStepOf(f, flow) !== st.id) },
      txf('ลบหน้า "{0}" แล้ว', tx(st.title))
    );
    if (ok) onView(flow[i - 1]?.id ?? flow[0].id);
  };

  /* ---------------- drag and drop (questions; the step tree has its own) ---------------- */
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const pointerAt = (e: { activatorEvent: Event; delta: { x: number; y: number } }) => {
    const start = e.activatorEvent as PointerEvent | KeyboardEvent;
    return 'clientX' in start ? { x: start.clientX + e.delta.x, y: start.clientY + e.delta.y } : null;
  };
  const stepButtonAt = (p: { x: number; y: number } | null) => {
    if (!p) return null;
    const el = document.elementFromPoint(p.x, p.y)?.closest<HTMLElement>('[data-fe-step]');
    return el && el.dataset.feDrop === 'yes' ? (el.dataset.feStep ?? null) : null;
  };
  const onDragStart = (e: DragStartEvent) => setDragging(String(e.active.id));
  const onDragMove = (e: DragMoveEvent) => {
    const key = stepButtonAt(pointerAt(e));
    if (key !== nodeOver) setNodeOver(key);
  };
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    setNodeOver(null);
    const a = String(e.active.id);
    const onStep = stepButtonAt(pointerAt(e));
    if (onStep && canEdit) {
      if (a.startsWith('pal:')) {
        addField(a.slice(4) as CustomFieldType, onStep, null);
        onView(onStep);
        return;
      }
      const moving = fields.find((x) => `f:${x.id}` === a);
      if (!moving) return;
      if (moving.policy === 'LOCKED' && onStep !== stepOfField(moving)) {
        onStatus({ tone: 'err', text: tx('ช่องที่แพลตฟอร์มล็อกไว้ย้ายข้ามขั้นตอนไม่ได้') });
        return;
      }
      if (!canEditStep(stepById(onStep))) {
        onStatus({ tone: 'err', text: tx('ขั้นนี้ล็อกทั้งหมดอยู่ ปลดล็อกก่อนจึงย้ายคำถามเข้าไปได้') });
        return;
      }
      placeField(moving, onStep, null);
      onStatus({ tone: 'idle', text: txf('ย้าย "{0}" ไปขั้น "{1}" แล้ว', moving.label || tx('คำถาม'), tx(stepById(onStep)?.title ?? '')) });
      return;
    }
    const o = e.over ? String(e.over.id) : null;
    if (!o || !canEdit) return;
    let stepId: string;
    let beforeId: string | null = null;
    if (o.startsWith('step:')) stepId = o.slice(5);
    else {
      const overField = fields.find((f) => `f:${f.id}` === o);
      if (!overField) return;
      stepId = stepOfField(overField);
      const overRect = e.over!.rect;
      const start = e.activatorEvent as PointerEvent | KeyboardEvent;
      const pointerY = 'clientY' in start ? start.clientY + e.delta.y : null;
      const activeRect = e.active.rect.current.translated;
      const y = pointerY ?? (activeRect ? activeRect.top + activeRect.height / 2 : overRect.top);
      if (y > overRect.top + overRect.height / 2) {
        const list = fieldsOf(stepId);
        beforeId = list[list.findIndex((f) => f.id === overField.id) + 1]?.id ?? null;
      } else beforeId = overField.id;
    }
    if (!canEditStep(stepById(stepId))) return;
    if (a.startsWith('pal:')) return addField(a.slice(4) as CustomFieldType, stepId, beforeId);
    const f = fields.find((x) => `f:${x.id}` === a);
    if (!f || beforeId === f.id) return;
    if (f.policy === 'LOCKED' && stepId !== stepOfField(f)) {
      onStatus({ tone: 'err', text: tx('ช่องที่แพลตฟอร์มล็อกไว้ย้ายข้ามขั้นตอนไม่ได้') });
      return;
    }
    placeField(f, stepId, beforeId);
  };

  /* ---------------- the step open, and what is picked on the real page ---------------- */
  const wizard: WizardStep[] = [
    ...flow.map((s) => ({ key: s.id, label: s.title || tx('ขั้นใหม่'), kind: (s.blocks?.length ? 'core' : 'own') as WizardStep['kind'], hidden: s.hidden })),
    { key: 'pay', label: tx('ชำระเงิน'), kind: 'locked' },
  ];
  const at = Math.max(0, wizard.findIndex((w) => w.key === view));
  const current = wizard[at];
  const step = stepById(current.key);
  const onPagePick = (key: string) => {
    setPick(key);
    if (!key.startsWith('step:')) setPanelTab('block');
    else setPanelTab('form');
    if (key.startsWith('field:')) {
      const f = fields.find((x) => x.id === key.slice(6));
      if (f) onView(stepOfField(f));
    } else if (key.startsWith('step:')) {
      onView(key.slice(5));
    }
    // a system part is picked on the step the page shows: stay there (the distance is also
    // picked inside each person's window, away from its own step, 30 Nov 2026)
  };
  /** text changed in place on the page: `field-label:<id>`, `field-help:<id>`, `field-opt:<id>:<n>`, `step-title:<id>`, `step-desc:<id>` */
  const onPageText = (target: string, value: string) => {
    const [kind, id, n] = target.split(':');
    const f = fields.find((x) => x.id === id);
    const st = stepById(id);
    if (kind === 'field-label' && f) {
      if (!value.trim()) return onStatus({ tone: 'err', text: tx('ชื่อคำถามต้องไม่ว่าง') });
      patchField(f.id, { label: value.trim() });
    } else if (kind === 'field-help' && f) {
      patchField(f.id, { descriptionTh: value.trim() || undefined });
    } else if (kind === 'field-opt' && f) {
      const opts = [...(f.options ?? [])];
      const i = Number(n);
      if (!Number.isInteger(i) || i < 0 || i >= opts.length) return;
      const v = value.trim();
      if (!v) return onStatus({ tone: 'err', text: tx('ตัวเลือกต้องไม่ว่าง ลบตัวเลือกได้ที่แผงด้านขวา') });
      if (opts.some((o, j) => j !== i && o === v)) return onStatus({ tone: 'err', text: tx('ตัวเลือกนี้มีอยู่แล้ว') });
      opts[i] = v;
      patchField(f.id, { options: opts });
    } else if (kind === 'step-title' && st) {
      if (!value.trim()) return onStatus({ tone: 'err', text: tx('ชื่อขั้นต้องไม่ว่าง') });
      patchStep(st.id, { title: value.trim() });
    } else if (kind === 'step-desc' && st) {
      patchStep(st.id, { description: value.trim() || undefined });
    } else {
      return;
    }
    onStatus({ tone: 'idle', text: tx('แก้ข้อความแล้ว') });
  };
  /** a question or a choice dragged in the page (30 Nov 2026, the preview draggable like the panel) */
  const onPageMove = (key: string, before: string | null) => {
    if (key.startsWith('field:')) {
      const f = fields.find((x) => `field:${x.id}` === key);
      const b = before ? fields.find((x) => `field:${x.id}` === before) : null;
      if (!f || (before && !b)) return;
      const stepId = b ? stepOfField(b) : stepOfField(f);
      if (!canEditStep(stepById(stepId)) || !canEditStep(stepById(stepOfField(f)))) return;
      qFlip.arm();
      placeField(f, stepId, b ? b.id : null);
      setSelected(f.id);
      onStatus({ tone: 'idle', text: txf('ย้าย "{0}" แล้ว', f.label || tx(kindOf(f.type)?.label ?? '')) });
      return;
    }
    const m = /^opt:(.+):(\d+)$/.exec(key);
    if (!m) return;
    const f = fields.find((x) => x.id === m[1]);
    const from = Number(m[2]);
    const bm = before ? /^opt:(.+):(\d+)$/.exec(before) : null;
    if (!f || !f.options || (before && (!bm || bm[1] !== f.id)) || !canEditStep(stepById(stepOfField(f)))) return;
    const opts = [...f.options];
    const [moved] = opts.splice(from, 1);
    if (moved === undefined) return;
    let to = bm ? Number(bm[2]) : opts.length;
    if (bm && Number(bm[2]) > from) to -= 1;
    opts.splice(to, 0, moved);
    patchField(f.id, { options: opts });
    onStatus({ tone: 'idle', text: txf('ย้ายตัวเลือก "{0}" แล้ว', moved) });
  };
  const pickedPart = pick?.startsWith('block:') ? (pick.slice(6) as FormDataPart) : null;
  const draggedField = dragging?.startsWith('f:') ? fields.find((f) => `f:${f.id}` === dragging) : null;
  const draggedKind = dragging?.startsWith('pal:') ? kindOf(dragging.slice(4) as CustomFieldType) : draggedField ? kindOf(draggedField.type) : null;
  const previewForm = { fields, steps: customStepsOf(flow), flow, standard: value.standard, showStock: event.showProductStock !== false };
  // some distance has an age rule: the date of birth stays required (30 Nov 2026)
  const ageRule = event.categories.some((c) => evaluateCategoryAge(event, c, '', null).status !== 'not_required');
  // saved the way the server keeps it, so the unsaved-changes check agrees with it
  const setStandard = (key: StandardFieldKey, mode: StandardFieldMode) =>
    commit(
      { ...value, standard: normalizeStandard({ ...value.standard, [key]: mode }) },
      txf('"{0}" {1}', tx(STANDARD_FIELDS.find((f) => f.key === key)?.label ?? ''), tx(STD_MODE_LABEL[mode]))
    );
  const setStandardOrder = (order: StandardOrderKey[], moved: StandardOrderKey) =>
    commit(
      { ...value, standard: normalizeStandard({ ...value.standard, order }) },
      txf('ย้าย "{0}"', tx(STANDARD_ORDER.find((o) => o.key === moved)?.label ?? ''))
    );
  const standardPanel = (
    <StandardSetPanel standard={value.standard} ageRule={ageRule} canEdit={canEditStep(stepById(CORE_STEP))} onChange={setStandard} onOrder={setStandardOrder} focus={stdFocus} />
  );

  /** a new question goes right after the open one, else at the end of the step (Google Forms) */
  const afterOpen = (stepId: string | null) => {
    if (!stepId || !selected) return null;
    const list = fieldsOf(stepId);
    const i = list.findIndex((f) => f.id === selected);
    if (i < 0) return null;
    return list[i + 1]?.id ?? fields[fields.findIndex((f) => f.id === selected) + 1]?.id ?? null;
  };
  const openInStep = (stepId: string | null) => !!stepId && !!selected && fieldsOf(stepId).some((f) => f.id === selected);
  // the open question card stays in view in the panel (also when it was picked on the page)
  useEffect(() => {
    if (!selected) return;
    const t = window.setTimeout(
      () => document.querySelector(`.st-qcards [data-q="${selected}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
      60
    );
    return () => window.clearTimeout(t);
  }, [selected]);

  const card = (f: CustomRegistrationField, index: number, count: number, compact = false) => (
    <QuestionCard
      key={f.id}
      compact={compact}
      field={f}
      index={index}
      count={count}
      selected={selected === f.id}
      canEdit={canEditStep(step)}
      answers={answerCounts[f.id] ?? 0}
      cats={cats}
      onSelect={() => setSelected(selected === f.id ? null : f.id)}
      onChange={(patch) => patchField(f.id, patch)}
      onMove={(d) => moveField(f.id, d)}
      onDuplicate={() => duplicateField(f)}
      onRemove={() => removeField(f)}
    />
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={dropTarget}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      autoScroll={{ threshold: { x: 0, y: 0.06 } }}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setDragging(null);
        setNodeOver(null);
      }}
    >
      <div className="st-form" style={panelWidthStyle(fold.width)}>
        <div className="st-center">
          <div className="st-center-bar">
            <span className="fe-seg" role="group" aria-label={tx('โหมด')}>
              {(
                [
                  ['edit', 'pen', 'แก้ไข'],
                  ['try', 'hand-pointer', 'ลองกรอก'],
                ] as const
              ).map(([m, icon, label]) => (
                <button key={m} type="button" aria-pressed={mode === m} className={mode === m ? 'is-on' : ''} onClick={() => setMode(m)}>
                  <FaIcon name={icon} />
                  <span>{tx(label)}</span>
                </button>
              ))}
            </span>
            {(
              <span className="fe-seg" role="group" aria-label={tx('ขนาดจอของตัวอย่าง')}>
                {(['desktop', 'phone'] as const).map((d) => (
                  <button key={d} type="button" aria-pressed={fullDevice === d} className={fullDevice === d ? 'is-on' : ''} onClick={() => setFullDevice(d)}>
                    <FaIcon name={d === 'phone' ? 'mobile-screen' : 'desktop'} />
                    <span>{tx(d === 'phone' ? 'มือถือ' : 'เดสก์ท็อป')}</span>
                  </button>
                ))}
              </span>
            )}
            <ZoomControl zoom={zoom} fit={formFit} onChange={setZoom} />
            <span className="fe-count">
              {txf('คำถาม {0}/{1}', questionCount, FORM_LIMITS.fields)} · {txf('หน้าของผู้จัด {0}/{1}', shownOwnPages(flow).length, FLOW_LIMITS.ownPages)}
            </span>
          </div>

          {/* the runner's real sign-up page (30 Nov 2026, user request): in "แก้ไข" a click picks a
              part for the panel on the right and a double-click edits its text in place; in
              "ลองกรอก" it is filled in like a runner would (nothing is sent) */}
          <div className="st-preview">
            <RunnerFormPreview
              event={event}
              form={previewForm}
              step={view}
              device={fullDevice}
              busy={false}
              zoom={zoom}
              onFit={setFormFit}
              edit={mode === 'edit'}
              selected={mode === 'edit' ? pick : null}
              onPick={onPagePick}
              onText={onPageText}
              onMove={onPageMove}
              onStep={(key) => {
                if (key === 'pay' || flow.some((s) => s.id === key)) onView(key);
              }}
            />
          </div>
        </div>

        <aside className={`st-panel is-tabbed${fold.mini ? ' is-mini' : ''}`} aria-label={tx('แผงบล็อก')}>
          <PanelFoldButton />
          <div className="st-ptabs" role="tablist" aria-label={tx('แผงบล็อก')} aria-orientation={fold.mini ? 'vertical' : 'horizontal'}>
            {(
              [
                ['add', 'plus', 'เพิ่มบล็อก'],
                ['block', 'cube', 'บล็อกที่เลือก'],
                ['form', 'sliders', 'ตั้งค่าขั้น'],
              ] as const
            ).map(([k, icon, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={panelTab === k}
                className={panelTab === k ? 'is-on' : ''}
                // folded: the icon still names the tab, and picking one opens the panel on it
                aria-label={fold.mini ? tx(label) : undefined}
                title={fold.mini ? tx(label) : undefined}
                onClick={() => {
                  setPanelTab(k);
                  if (fold.mini) fold.setMini(false);
                }}
              >
                <FaIcon name={icon} />
                <span>{tx(label)}</span>
              </button>
            ))}
          </div>

          {/* ---- เพิ่มบล็อก: the standard set, profile blocks, questions, structure ---- */}
          {panelTab === 'add' && (
            <div className="st-pbody">
              {!addTarget && (
                <p className="st-pnote">
                  <FaIcon name="circle-info" /> {tx('เพิ่มบล็อกได้ในขั้นข้อมูลผู้สมัครและหน้าของผู้จัด เลือกขั้นจากแถบซ้ายก่อน')}
                </p>
              )}
              <label className="st-find">
                <FaIcon name="magnifying-glass" />
                <input type="search" value={findBlock} placeholder={tx('ค้นหาบล็อก เช่น สัญชาติ, เลือกข้อเดียว')} onChange={(e) => setFindBlock(e.target.value)} aria-label={tx('ค้นหาบล็อก')} />
              </label>
              {(() => {
                const q = findBlock.trim().toLowerCase();
                const hit = (label: string) => !q || tx(label).toLowerCase().includes(q) || label.toLowerCase().includes(q);
                const profileHits = PROFILE_BLOCKS.filter((b) => hit(b.label));
                // the standard set in the card's order: distance, the places, the shirt
                const stdHits = [
                  { key: 'dist', label: 'ระยะ', icon: 'route' },
                  ...standardOrderOf(value.standard).map((k) => STANDARD_ORDER.find((o) => o.key === k)!),
                  { key: 'shirt', label: 'เสื้อตามสิทธิ์', icon: 'shirt' },
                ].filter((b) => hit(b.label));
                const groups = (['text', 'choice', 'content'] as const).map((g) => [g, QUESTION_KINDS.filter((k) => k.group === g && hit(k.label))] as const);
                return (
                  <>
                    {stdHits.length > 0 && (
                      <section className="st-pgroup">
                        <h4>{tx('ชุดฟอร์ม')}</h4>
                        <div className="st-tpl is-on">
                          <p className="st-tpl-h">
                            <FaIcon name="clipboard-list" /> {tx('มาตรฐาน · ข้อมูลจากโปรไฟล์')}
                            <span className="st-tpl-tag">{tx('ใช้อยู่')}</span>
                          </p>
                          <p className="fe-hint">{tx('ทุกฟอร์มถามชุดนี้ นักวิ่งที่เข้าสู่ระบบได้ค่าจากโปรไฟล์ กรอกเพิ่มเฉพาะที่ขาด')}</p>
                          {/* the set's fields as blocks already in the form (30 Nov 2026, user request): a
                              picked block opens its row in the settings, a switched-off one is added back */}
                          <div className="st-tiles">
                            {stdHits.map((b) => {
                              const field = STANDARD_FIELDS.find((f) => f.key === b.key);
                              const mode = field ? standardModeOf(value.standard, field.key, { ageRule }) : 'required';
                              const on = mode !== 'off';
                              const state = !field ? 'บังคับเสมอ' : STD_MODE_LABEL[mode];
                              return (
                                <button
                                  key={b.key}
                                  type="button"
                                  className={`st-tile is-std${on ? ' is-picked' : ''}`}
                                  aria-pressed={on}
                                  disabled={!on && !canEditStep(stepById(CORE_STEP))}
                                  title={on ? tx('ตั้งค่าช่องนี้') : tx('เพิ่มกลับเข้าฟอร์ม')}
                                  onClick={() => {
                                    if (!on && field) setStandard(field.key, 'optional');
                                    onView(CORE_STEP);
                                    setPanelTab('block');
                                    setStdFocus({ key: b.key, n: Date.now() });
                                  }}
                                >
                                  {on ? (
                                    <FaIcon name="circle-check" className="st-tile-check" />
                                  ) : (
                                    <FaIcon name="plus" className="st-tile-check" />
                                  )}
                                  <FaIcon name={b.icon} />
                                  <span>{tx(b.label)}</span>
                                  <small>{tx(state)}</small>
                                </button>
                              );
                            })}
                          </div>
                          {!q && (
                            <button
                              type="button"
                              className="btn-secondary st-padd"
                              onClick={() => {
                                onView(CORE_STEP);
                                setPanelTab('block');
                                setStdFocus(null);
                              }}
                            >
                              <FaIcon name="sliders" />
                              <span>{tx('ตั้งค่าช่องในชุดนี้')}</span>
                            </button>
                          )}
                        </div>
                      </section>
                    )}
                    {profileHits.length > 0 && (
                      <section className="st-pgroup">
                        <h4>{tx('บล็อกจากโปรไฟล์ · เติมให้อัตโนมัติ')}</h4>
                        <div className="st-tiles">
                          {profileHits.map((b) => {
                            const used = fields.some((f) => f.profileKey === b.key);
                            return (
                              <button
                                key={b.key}
                                type="button"
                                className={`st-tile is-profile${used ? ' is-used' : ''}`}
                                disabled={!addTarget || used}
                                onClick={() => addProfileBlock(b.key, addTarget, afterOpen(addTarget))}
                              >
                                <FaIcon name={b.icon} />
                                <span>{tx(b.label)}</span>
                                {used && <small>{tx('ใช้แล้ว')}</small>}
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    )}
                    {groups.map(([g, kinds]) =>
                      kinds.length ? (
                        <section key={g} className="st-pgroup">
                          <h4>{g === 'text' ? tx('คำถามแบบพิมพ์') : g === 'choice' ? tx('คำถามแบบเลือก') : tx('โครงฟอร์ม')}</h4>
                          <div className="st-tiles">
                            {kinds.map((k) => (
                              <PaletteItem key={k.type} type={k.type} label={tx(k.label)} icon={k.icon} disabled={!addTarget} onAdd={() => addField(k.type, addTarget, afterOpen(addTarget))} />
                            ))}
                          </div>
                        </section>
                      ) : null
                    )}
                    {q && !stdHits.length && !profileHits.length && groups.every(([, k]) => !k.length) && <p className="fe-hint">{tx('ไม่พบบล็อกที่ตรงกับคำค้น')}</p>}
                  </>
                );
              })()}
              <p className="fe-hint">
                {addTarget
                  ? tx(openInStep(addTarget) ? 'คลิกเพื่อใส่ต่อจากคำถามที่เปิดอยู่ หรือลากไปวางตรงที่ต้องการ' : 'คลิกเพื่อใส่ท้ายขั้นนี้ หรือลากไปวางตรงที่ต้องการ')
                  : ''}
              </p>
            </div>
          )}

          {/* ---- บล็อกที่เลือก: the event data behind a system part, then the step's question cards ---- */}
          {panelTab === 'block' && (
            <div className="st-pbody">
              {/* the two tabs apart (30 Nov 2026, user request "แยกให้ชัด"): this one is what the step
                  holds (the standard set, event data, questions); "ตั้งค่าขั้น" is the step itself */}
              <p className="st-tabintro">{tx('สิ่งที่อยู่ในขั้นนี้: ช่อง ข้อมูลงาน และคำถาม คลิกบล็อกในหน้าเพื่อเลือก')}</p>
              {(() => {
                // a system step without a pick shows its own data (souvenirs, delivery, summary/payment)
                const stepPart: FormDataPart | null =
                  view === 'pay' ? 'pay' : step && isSystemStep(step) ? ((step.blocks?.[0] ?? null) as FormDataPart | null) : null;
                const part = mode === 'edit' && pickedPart ? pickedPart : stepPart;
                return (
                  <>
                    {part && <FormDataPanel event={event} canEdit={canEdit} part={part} actions={dataActions} onOpenSection={(sec) => onOpenSection?.(sec)} />}
                    {/* the details step's fields: the standard set lives here only */}
                    {(step?.id === CORE_STEP || part === 'participant') && standardPanel}
                  </>
                );
              })()}
              {step && isOwnPage(step) && <OwnPageNotes show="tip" questions={fieldsOf(step.id).filter((f) => !isContentField(f) && !f.hidden).length} />}
              {step && isEditableStep(step) && (
                <section className="st-pgroup">
                  <h4>{txf('คำถามในขั้นนี้ ({0})', fieldsOf(step.id).length)}</h4>
                  {fieldsOf(step.id).length ? (
                    <SortableContext items={fieldsOf(step.id).map((f) => `f:${f.id}`)} strategy={verticalListSortingStrategy}>
                      <div className="st-qcards" ref={qFlip.ref}>
                        {fieldsOf(step.id).map((f, i, list) => card(f, i, list.length, true))}
                      </div>
                    </SortableContext>
                  ) : (
                    <p className="fe-hint">{tx('ยังไม่มีคำถามของผู้จัดในขั้นนี้')}</p>
                  )}
                  <button type="button" className="btn-secondary st-padd" disabled={!addTarget} onClick={() => setPanelTab('add')}>
                    <FaIcon name="plus" />
                    <span>{tx('เพิ่มบล็อก')}</span>
                  </button>
                </section>
              )}
              {step && isSystemStep(step) && (
                <p className="st-pnote">
                  <FaIcon name="shield-halved" /> {tx('ขั้นของระบบ ใส่คำถามไม่ได้ ข้อมูลด้านบนแก้ได้')}
                </p>
              )}
              {mode === 'edit' && !pick && step && isEditableStep(step) && (
                <p className="fe-hint">{tx('คลิกบล็อกในหน้าเพื่อแก้ ดับเบิลคลิกข้อความเพื่อพิมพ์แก้ตรงนั้น')}</p>
              )}
            </div>
          )}

          {/* ---- ฟอร์ม: the step / page settings ---- */}
          {panelTab === 'form' && (
            <div className="st-pbody">
              <p className="st-tabintro">{tx('ตั้งค่าตัวขั้น: ชื่อ คำอธิบาย และใครเห็นขั้นนี้ ช่องและคำถามอยู่ในแท็บบล็อกที่เลือก')}</p>
              {step ? (
                <StepSettings
                  step={step}
                  index={flow.indexOf(step)}
                  cats={cats}
                  canEdit={canEdit}
                  hasAnswers={stepHasAnswers(step.id)}
                  maxEntries={value.maxEntries}
                  questions={fieldsOf(step.id).filter((f) => !isContentField(f) && !f.hidden).length}
                  onMaxEntries={(n) => commit({ ...value, maxEntries: n })}
                  onChange={(patch) => patchStep(step.id, patch)}
                  onRemove={() => void removeStep(step)}
                />
              ) : null}
              {step ? null : (
                <section className="st-pgroup">
                  <h4>
                    <FaIcon name="lock" /> {tx('ชำระเงิน')}
                  </h4>
                  <p className="fe-hint">{tx('ขั้นชำระเงินเป็นของระบบ อยู่ท้ายเสมอ')}</p>
                </section>
              )}
            </div>
          )}
        </aside>
        <PanelResizeHandle />
      </div>
      <DragOverlay dropAnimation={null} style={{ pointerEvents: 'none' }}>
        {draggedKind ? (
          <div className="fe-ghost">
            <FaIcon name={draggedKind.icon} />
            <span>{draggedField ? draggedField.label || tx(draggedKind.label) : tx(draggedKind.label)}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

const STD_MODE_LABEL: Record<StandardFieldMode, string> = { off: 'ไม่ถาม', optional: 'ถาม', required: 'บังคับ' };

/**
 * The standard set's settings (30 Nov 2026): every field is a question card like the organizer's
 * own questions, Google Forms style (user request "ให้ทำ template เหมือนกันทั้งหมดคือแบบ google form"):
 * a closed card is one line; the open one has the "บังคับตอบ" switch, move up/down and hide
 * (= not asked). The distance stays first and the shirt last; the cards between them can be
 * dragged into another order ("เรียงลำดับช่องในชุดมาตรฐาน"): the grip by mouse or finger,
 * Space + arrows or Alt + arrows by keyboard. Saved with the form (draft → publish).
 */
function StandardSetPanel({
  standard,
  ageRule,
  canEdit,
  onChange,
  onOrder,
  focus,
}: {
  standard?: StandardFields;
  ageRule: boolean;
  canEdit: boolean;
  onChange: (key: StandardFieldKey, mode: StandardFieldMode) => void;
  onOrder: (order: StandardOrderKey[], moved: StandardOrderKey) => void;
  focus?: { key: string; n: number } | null;
}) {
  const order = standardOrderOf(standard);
  const [open, setOpen] = useState<string | null>(null);
  // a card moved with its arrows (or Alt + arrows) slides to its place (30 Nov 2026)
  const flip = useFlipMove<HTMLDivElement>('.fe-card[data-std]', 'data-std');
  const listRef = flip.ref;
  // a block clicked in the add tab: its card opens, comes into view and is marked for a moment
  useEffect(() => {
    if (!focus) return;
    setOpen(focus.key);
    const t0 = window.setTimeout(() => {
      const card = listRef.current?.querySelector<HTMLElement>(`[data-std="${focus.key}"]`);
      if (!card) return;
      card.scrollIntoView({ block: 'center', behavior: 'smooth' });
      card.classList.add('is-flash');
      card.querySelector<HTMLElement>('.fe-card-face')?.focus({ preventScroll: true });
      window.setTimeout(() => card.classList.remove('is-flash'), 1400);
    }, 30);
    return () => window.clearTimeout(t0);
  }, [focus]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const move = (key: StandardOrderKey, to: number) => {
    const from = order.indexOf(key);
    if (from < 0 || to < 0 || to >= order.length || to === from) return;
    onOrder(arrayMove(order, from, to), key);
  };
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    move(e.active.id as StandardOrderKey, order.indexOf(e.over.id as StandardOrderKey));
  };
  const toggle = (key: string) => setOpen((o) => (o === key ? null : key));
  return (
    <section className="st-pgroup st-std" aria-label={tx('ชุดมาตรฐาน')}>
      <h4>
        <FaIcon name="clipboard-list" /> {tx('ชุดมาตรฐาน · ข้อมูลจากโปรไฟล์')}
      </h4>
      <p className="fe-hint">{tx('นักวิ่งที่สมัครให้ตัวเองได้ค่าจากโปรไฟล์ ช่องที่ซ่อนจะไม่ถามและไม่ถูกส่งไปกับใบสมัคร ลากที่จับเพื่อเรียงลำดับในการ์ดผู้สมัคร')}</p>
      <div className="st-qcards st-std-cards" ref={listRef}>
        <StandardCard id="dist" label="ระยะ" icon="route" note="อยู่บนสุดของการ์ดผู้สมัครเสมอ" open={open === 'dist'} onToggle={() => toggle('dist')} />
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={order} strategy={verticalListSortingStrategy}>
            {order.map((key, i) => {
              const def = STANDARD_ORDER.find((o) => o.key === key)!;
              const field = STANDARD_FIELDS.find((f) => f.key === key);
              const mode = field ? standardModeOf(standard, field.key, { ageRule }) : 'required';
              const fixed = field?.key === 'dob' && ageRule;
              const note = !field
                ? 'ช่องหลักของการ์ดผู้สมัคร บังคับตอบเสมอ ซ่อนไม่ได้'
                : fixed
                  ? 'งานนี้มีรุ่นอายุ ต้องใช้วันเกิด บังคับตอบเสมอ'
                  : field.key === 'phone'
                    ? 'ซ่อนไม่ได้ สมัครให้เพื่อนถามเบอร์ของเพื่อนเสมอ'
                    : 'เติมจากโปรไฟล์เมื่อนักวิ่งสมัครให้ตัวเอง';
              return (
                <StandardCard
                  key={key}
                  id={key}
                  label={def.label}
                  icon={def.icon}
                  note={note}
                  open={open === key}
                  onToggle={() => toggle(key)}
                  sortable={{
                    canMove: canEdit,
                    first: i === 0,
                    last: i === order.length - 1,
                    onMove: (d) => {
                      flip.arm();
                      move(key, i + d);
                    },
                  }}
                  mode={mode}
                  canRequire={!!field && canEdit && !fixed && mode !== 'off'}
                  canHide={!!field && canEdit && !fixed && field.modes.includes('off')}
                  onRequire={(on) => field && onChange(field.key, on ? 'required' : 'optional')}
                  onHide={() => field && onChange(field.key, mode === 'off' ? 'optional' : 'off')}
                />
              );
            })}
          </SortableContext>
        </DndContext>
        <StandardCard id="shirt" label="เสื้อตามสิทธิ์" icon="shirt" note="เลือกท้ายการ์ดผู้สมัครเสมอ" open={open === 'shirt'} onToggle={() => toggle('shirt')} />
      </div>
      {!!standard?.order && canEdit && (
        <button type="button" className="btn-ghost-sm st-std-reset" onClick={() => onOrder(STANDARD_ORDER.map((o) => o.key), order[0])}>
          <FaIcon name="rotate-left" /> {tx('กลับไปลำดับเริ่มต้น')}
        </button>
      )}
    </section>
  );
}

/**
 * One field of the standard set as a compact question card (the same look as the organizer's
 * questions). Without `sortable` it keeps its place (the distance, the shirt).
 */
function StandardCard({
  id,
  label,
  icon,
  note,
  open,
  onToggle,
  sortable,
  mode = 'required',
  canRequire = false,
  canHide = false,
  onRequire,
  onHide,
}: {
  id: string;
  label: string;
  icon: string;
  note: string;
  open: boolean;
  onToggle: () => void;
  sortable?: { canMove: boolean; first: boolean; last: boolean; onMove: (d: -1 | 1) => void };
  mode?: StandardFieldMode;
  canRequire?: boolean;
  canHide?: boolean;
  onRequire?: (on: boolean) => void;
  onHide?: () => void;
}) {
  const canMove = !!sortable?.canMove;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !sortable || !canMove });
  const off = mode === 'off';
  const labelId = `st-std-${id}`;
  return (
    <article
      ref={sortable ? setNodeRef : undefined}
      style={sortable ? { transform: CSS.Transform.toString(transform), transition } : undefined}
      className={`fe-card is-compact${open ? ' is-selected' : ''}${off ? ' is-hidden' : ''}${isDragging ? ' is-dragging' : ''}`}
      aria-labelledby={labelId}
      data-std={id}
      onKeyDown={(e) => {
        if (!sortable || !canMove || !e.altKey) return;
        if (e.key === 'ArrowUp' && !sortable.first) {
          e.preventDefault();
          sortable.onMove(-1);
        } else if (e.key === 'ArrowDown' && !sortable.last) {
          e.preventDefault();
          sortable.onMove(1);
        }
      }}
    >
      <div className="fe-card-top">
        {sortable ? (
          <button
            type="button"
            className="fe-grip"
            aria-label={txf('ลากเพื่อย้าย {0} (หรือ Alt+ลูกศรขึ้น/ลง)', tx(label))}
            {...attributes}
            {...listeners}
            tabIndex={canMove ? 0 : -1}
            disabled={!canMove}
          >
            <FaIcon name="grip-vertical" />
          </button>
        ) : (
          <span className="fe-grip is-off" title={tx('ตำแหน่งคงที่')}>
            <FaIcon name="thumbtack" />
            <span className="sr-only">{tx('ตำแหน่งคงที่')}</span>
          </span>
        )}
        <button type="button" className="fe-card-face" onClick={onToggle} aria-expanded={open}>
          <span id={labelId} className="fe-card-label">
            <FaIcon name={icon} /> {tx(label)}
            {mode === 'required' && (
              <span className="required-field-marker" aria-label={tx('บังคับตอบ')}>
                {' *'}
              </span>
            )}
          </span>
          <span className="fe-badges">
            {off && <span className="fe-badge">{tx('ไม่ถาม')}</span>}
          </span>
        </button>
      </div>
      {open && (
        <div className="fe-card-edit">
          <p className="fe-hint">{tx(note)}</p>
          <div className="fe-card-foot">
            <label className="fe-switch">
              <input type="checkbox" checked={mode === 'required'} disabled={!canRequire} onChange={(e) => onRequire?.(e.target.checked)} />
              <span>{tx('บังคับตอบ')}</span>
            </label>
            <span className="fe-tools">
              {sortable && (
                <>
                  <button type="button" className="pe-icon-btn" aria-label={tx('ย้ายขึ้น')} disabled={!canMove || sortable.first} onClick={() => sortable.onMove(-1)}>
                    <FaIcon name="arrow-up" />
                  </button>
                  <button type="button" className="pe-icon-btn" aria-label={tx('ย้ายลง')} disabled={!canMove || sortable.last} onClick={() => sortable.onMove(1)}>
                    <FaIcon name="arrow-down" />
                  </button>
                </>
              )}
              <button
                type="button"
                className="pe-icon-btn"
                aria-label={off ? tx('ถามข้อนี้อีกครั้ง') : tx('ซ่อนข้อนี้ (ไม่ถาม)')}
                title={off ? tx('ถามข้อนี้อีกครั้ง') : tx('ซ่อนข้อนี้ (ไม่ถาม)')}
                disabled={!canHide}
                onClick={onHide}
              >
                <FaIcon name={off ? 'eye' : 'eye-slash'} />
              </button>
            </span>
          </div>
        </div>
      )}
    </article>
  );
}

/** what each system step does (shown instead of settings: it keeps its place) */
const SYSTEM_STEP_NOTES: Record<string, string> = {
  souvenir: 'แสดงเมื่องานมีสินค้าเหลือขาย จัดการสินค้าที่ร้านค้าของงาน',
  address: 'นักวิ่งเลือกรับอุปกรณ์ที่หน้างานหรือส่งไปรษณีย์ ตามที่ตั้งไว้ในข้อมูลงาน',
  review: 'สรุปผู้สมัคร ยอดชำระ และยอมรับกติกา ก่อนชำระเงินเสมอ',
};

/** the open step's settings: the details step, one of the organizer's pages, or a system step */
/**
 * What the organizer should know about one of their pages (30 Nov 2026, user decision "ทำข้อ 2-4
 * ถามรายคน"): a group order asks each person in their own card, and a page with only a few
 * questions is better as a heading in the details step (each page is one more step).
 */
function OwnPageNotes({ questions, show }: { questions: number; show: 'tip' | 'who' }) {
  return (
    <>
      {show === 'who' && (
        <p className="st-pnote">
          <FaIcon name="users" /> {tx('ถามทุกคน: สมัครหลายคนในคำสั่งซื้อเดียว คำถามในหน้านี้อยู่ในการ์ดของแต่ละคน')}
        </p>
      )}
      {show === 'tip' && questions < 3 && (
        <p className="st-pnote is-tip">
          <FaIcon name="lightbulb" />{' '}
          {questions === 0
            ? tx('หน้านี้ยังไม่มีคำถาม นักวิ่งจะไม่เห็นหน้านี้จนกว่าจะมีคำถาม')
            : txf('หน้านี้มี {0} คำถาม ถ้าไม่ถึง 3 ข้อ ใส่ไว้ในขั้นข้อมูลผู้สมัครแล้วแบ่งด้วย "หัวข้อย่อย" ก็พอ นักวิ่งไม่ต้องกดหน้าเพิ่ม', questions)}
        </p>
      )}
    </>
  );
}

function StepSettings({
  step,
  index,
  cats,
  canEdit,
  hasAnswers,
  maxEntries,
  questions,
  onMaxEntries,
  onChange,
  onRemove,
}: {
  step: FormStepDef;
  index: number;
  cats: { code: string; name: string }[];
  canEdit: boolean;
  hasAnswers: boolean;
  maxEntries: number;
  /** questions runners answer on this page (headings and notes not counted) */
  questions: number;
  onMaxEntries: (n: number) => void;
  onChange: (patch: Partial<FormStepDef>) => void;
  onRemove: () => void;
}) {
  if (isSystemStep(step)) {
    return (
      <section className="st-pgroup">
        <h4>
          <FaIcon name={coreBlockOf(step.blocks![0]).icon} /> {txf('ขั้นที่ {0}: {1}', index + 1, tx(step.title))}
        </h4>
        <p className="st-pnote">
          <FaIcon name="shield-halved" /> {tx('ขั้นของระบบ อยู่ที่เดิมเสมอ ย้าย ซ่อน หรือลบไม่ได้')}
        </p>
        <p className="fe-hint">{tx(SYSTEM_STEP_NOTES[step.id] ?? '')}</p>
      </section>
    );
  }
  const details = !!step.blocks?.length;
  const editable = canEdit && step.lock !== 'all';
  const lock = step.lock ?? 'none';
  const setLock = (v: EditorLock | 'none') => onChange({ lock: v === 'none' ? undefined : v });
  return (
    <section className="st-pgroup">
      <h4>
        <FaIcon name={details ? 'id-card' : 'file-lines'} /> {details ? txf('ขั้นที่ {0} · ฟอร์มกรอกข้อมูล', index + 1) : txf('ขั้นที่ {0} · หน้าของผู้จัด', index + 1)}
      </h4>
      <label className="st-field">
        <span>{tx(details ? 'ชื่อขั้น' : 'ชื่อหน้า')}</span>
        <input type="text" value={step.title} maxLength={FORM_LIMITS.stepTitle} disabled={!editable} onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      <label className="st-field">
        <span>{tx('คำอธิบายใต้ชื่อ')}</span>
        <textarea rows={2} value={step.description ?? ''} maxLength={FORM_LIMITS.stepDescription} disabled={!editable} onChange={(e) => onChange({ description: e.target.value || undefined })} />
      </label>

      {details ? (
        /* group registration (28 Nov 2026): how many people one order may hold */
        <div className="st-field">
          <span id="st-max-entries">{tx('สมัครได้สูงสุดต่อครั้ง')}</span>
          <span className="st-stepper" role="group" aria-labelledby="st-max-entries">
            <button type="button" className="pe-icon-btn" aria-label={tx('ลดจำนวน')} disabled={!canEdit || maxEntries <= 1} onClick={() => onMaxEntries(maxEntries - 1)}>
              <FaIcon name="minus" />
            </button>
            <output className="mono-num" aria-live="polite">
              {txf('{0} คน', maxEntries)}
            </output>
            <button type="button" className="pe-icon-btn" aria-label={tx('เพิ่มจำนวน')} disabled={!canEdit || maxEntries >= FLOW_LIMITS.entriesMax} onClick={() => onMaxEntries(maxEntries + 1)}>
              <FaIcon name="plus" />
            </button>
          </span>
          <small className="fe-hint">
            {txf('นักวิ่งสมัครให้ตัวเองและเพื่อนในคำสั่งซื้อเดียวได้ไม่เกินจำนวนนี้ (1–{0} คน) จ่ายครั้งเดียว แต่ละคนได้ใบสมัคร BIB และ QR ของตัวเอง', FLOW_LIMITS.entriesMax)}
          </small>
        </div>
      ) : (
        <>
          <OwnPageNotes show="who" questions={questions} />
          <CategoryPicker label={tx('แสดงหน้านี้กับ')} cats={cats} codes={step.categoryCodes ?? []} disabled={!editable} onChange={(c) => onChange({ categoryCodes: c.length ? c : undefined })} />
          <div className="st-field">
            <span>{tx('ล็อก')}</span>
            <span className="st-seg" role="group" aria-label={tx('ล็อก')}>
              {(
                [
                  ['none', 'lock-open', 'ไม่ล็อก'],
                  ['position', 'thumbtack', 'ล็อกตำแหน่ง'],
                  ['all', 'lock', 'ล็อกทั้งหมด'],
                ] as const
              ).map(([v, icon, label]) => (
                <button key={v} type="button" aria-pressed={lock === v} disabled={!canEdit} onClick={() => setLock(v)}>
                  <FaIcon name={icon} />
                  <span>{tx(label)}</span>
                </button>
              ))}
            </span>
            <small className="fe-hint">
              {tx(lock === 'position' ? 'แก้ชื่อและคำถามได้ แต่ย้ายหรือลบหน้าไม่ได้' : lock === 'all' ? 'แก้ ย้าย หรือลบหน้าและคำถามในหน้าไม่ได้ จนกว่าจะปลดล็อก' : 'ย้าย แก้ และลบได้')}
            </small>
          </div>
          <div className="st-panel-actions">
            {hasAnswers && (
              <button type="button" className="btn-secondary" disabled={!editable} onClick={() => onChange({ hidden: step.hidden ? undefined : true })}>
                <FaIcon name={step.hidden ? 'eye' : 'eye-slash'} />
                <span>{tx(step.hidden ? 'แสดงหน้านี้' : 'ซ่อนหน้านี้')}</span>
              </button>
            )}
            {!hasAnswers && (
              <button type="button" className="btn-secondary is-danger" disabled={!canEdit || !!step.lock} onClick={onRemove}>
                <FaIcon name="trash-can" />
                <span>{tx('ลบหน้านี้')}</span>
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** a new page of the organizer's own, placed after the step open (or after their last page) */
export function newOwnStep(index: number): FormStepDef {
  return { id: newId('st'), title: txf('หน้าใหม่ {0}', index) };
}

export { stepWithBlock };
