import type {
  CustomRegistrationField,
  EditorLock,
  FormCoreBlock,
  FormStepDef,
  OrganizerFormStep,
  RaceEvent,
  RetiredFormBlock,
} from '../types';
import { CORE_STEP, FORM_LIMITS, fieldShown, isContentField, type AnswerContext, type AnsweredIndex } from './registrationForm';

/**
 * The order of the registration steps.
 *
 * Since 30 Nov 2026 (user decision "ทำแบบ B", output/form-block-panel-mockup): the organizer shapes
 * only the sign-up details. The form always runs
 *
 *   ข้อมูลผู้สมัคร (distance + runner details) → the organizer's own pages → ของที่ระลึก →
 *   ที่อยู่ (kit delivery) → สรุป → ชำระเงิน
 *
 * The organizer may rename the details step, add / rename / reorder / hide / remove their own pages
 * (which follow the details step), and put questions in the details step or their pages. The system
 * steps after them keep their place and name; souvenirs show only while something is for sale.
 * (27–30 Nov 2026 every step could move or go; flows saved then are brought back to this order by
 * `skeletonFlow`, questions kept.)
 *
 * Shared by the editor, the runner's form and the server, like registrationForm.ts.
 */

export const FLOW_LIMITS = {
  /** every step, payment not counted (user decision 27 Nov 2026); hidden pages count here */
  steps: 10,
  /** the organizer's own pages runners see (hidden ones not counted), the one limit for pages
   *  since 30 Nov 2026 (user decision: 2) */
  ownPages: FORM_LIMITS.steps,
  /** people one registration order may hold: the organizer picks 1–20, 10 when not set (28 Nov 2026) */
  entriesDefault: 10,
  entriesMax: 20,
};

/** the organizer's "สมัครได้สูงสุดต่อครั้ง", or null when it is not a whole number in range */
export function checkMaxEntries(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= FLOW_LIMITS.entriesMax ? n : null;
}

export interface CoreBlockDef {
  key: FormCoreBlock;
  /** what the editor calls it */
  label: string;
  icon: string;
  /** parts that must come before this one in the form */
  after: FormCoreBlock[];
}

export const CORE_BLOCKS: CoreBlockDef[] = [
  { key: 'category', label: 'เลือกระยะ', icon: 'route', after: [] },
  // the souvenir shirt is part of the runner details since 28 Nov 2026 (user request: one card per
  // person holds general details, the organizer's questions and the souvenirs); the shirt is
  // stocked by the picked distance, so the details come after the distance too
  { key: 'participant', label: 'ข้อมูลผู้สมัคร', icon: 'id-card', after: ['category'] },
  // souvenirs and the summary are priced by the picked distance
  { key: 'souvenir', label: 'ของที่ระลึก', icon: 'bag-shopping', after: ['category'] },
  { key: 'delivery', label: 'วิธีรับอุปกรณ์และที่อยู่', icon: 'truck', after: [] },
  { key: 'review', label: 'สรุปและยอมรับกติกา', icon: 'receipt', after: ['category'] },
];
const BLOCK_KEYS = new Set<FormCoreBlock>(CORE_BLOCKS.map((b) => b.key));
export const coreBlockOf = (key: FormCoreBlock) => CORE_BLOCKS.find((b) => b.key === key) as CoreBlockDef;

/** ids of the system steps; the details step keeps the id questions always used */
export const DEFAULT_STEP_IDS = {
  category: CORE_STEP,
  participant: CORE_STEP,
  souvenir: 'souvenir',
  delivery: 'address',
  review: 'review',
} as const satisfies Record<FormCoreBlock, string>;
/** every id a system step has had ('start' held the distance until 30 Nov 2026) */
const SYSTEM_IDS = new Set<string>(['start', CORE_STEP, 'souvenir', 'address', 'review']);

const DEFAULT_TITLES: Record<Exclude<FormCoreBlock, 'category'>, string> = {
  participant: 'ข้อมูลผู้สมัคร',
  souvenir: 'ของที่ระลึก',
  delivery: 'ที่อยู่',
  review: 'สรุป',
};

const systemStep = (block: Exclude<FormCoreBlock, 'category' | 'participant'>): FormStepDef => ({
  id: DEFAULT_STEP_IDS[block],
  title: DEFAULT_TITLES[block],
  blocks: [block],
});

const ownStep = (s: OrganizerFormStep): FormStepDef => ({
  id: s.id,
  title: s.title,
  ...(s.description ? { description: s.description } : {}),
  ...(s.categoryCodes?.length ? { categoryCodes: [...s.categoryCodes] } : {}),
  ...(s.hidden ? { hidden: true } : {}),
});

/** a step the organizer shapes: the details step, or one of their own pages */
export const isEditableStep = (s: FormStepDef | undefined) => !!s && (s.id === CORE_STEP || !s.blocks?.length);
/** a step that belongs to the system and keeps its place (souvenirs, address, summary) */
export const isSystemStep = (s: FormStepDef | undefined) => !!s && !isEditableStep(s);
/** one of the organizer's own pages (no system part) */
export const isOwnPage = (s: FormStepDef | undefined) => !!s && !s.blocks?.length && !SYSTEM_IDS.has(s.id);
/** the organizer's pages runners see (not hidden) */
export const shownOwnPages = (flow: FormStepDef[]) => flow.filter((s) => isOwnPage(s) && !s.hidden);

/**
 * Too many pages for runners (30 Nov 2026): kept apart from `flowProblem`, which only checks the
 * order (a live form with more pages from before keeps working; it cannot be saved until a page
 * is hidden or removed).
 */
export function ownPagesProblem(flow: FormStepDef[]): string | null {
  return shownOwnPages(flow).length > FLOW_LIMITS.ownPages
    ? `หน้าของผู้จัดที่แสดงกับนักวิ่งมีได้ไม่เกิน ${FLOW_LIMITS.ownPages} หน้า ซ่อนหรือลบหน้าที่ไม่จำเป็นก่อน`
    : null;
}

/**
 * The organizer's pages turned into sections of the details step (30 Nov 2026, user decision "ก":
 * no more pages; "ข้อมูลเพิ่มเติม" with headings instead). Each page with questions becomes a
 * heading (its title), a note (its description) and its questions, after the details step's own
 * questions; a page for some distances gives them to its heading and to the questions that had
 * none; a hidden page's questions are retired (hidden), as they were not asked. Nothing is lost:
 * the questions keep their ids, so answers given stay theirs.
 */
export function pagesToSections<T extends { fields: CustomRegistrationField[]; flow: FormStepDef[] }>(form: T): T {
  const pages = form.flow.filter(isOwnPage);
  if (!pages.length) return form;
  const pageOf = (f: CustomRegistrationField) => pages.find((p) => p.id === flowStepOf(f, form.flow));
  const taken = new Set(form.fields.map((f) => f.id));
  const newId = (want: string) => {
    let id = want.slice(0, 56);
    for (let n = 2; taken.has(id); n++) id = `${want.slice(0, 52)}-${n}`;
    taken.add(id);
    return id;
  };
  const moved: CustomRegistrationField[] = [];
  for (const p of pages) {
    const qs = form.fields.filter((f) => pageOf(f) === p);
    if (!qs.length) continue;
    const codes = p.categoryCodes?.length ? [...p.categoryCodes] : undefined;
    const shared = { stepKey: CORE_STEP, required: false, isSensitive: false, ...(codes ? { categoryCodes: codes } : {}), ...(p.hidden ? { hidden: true } : {}) };
    moved.push({ id: newId(`sec-${p.id}`), type: 'heading', label: p.title, ...shared });
    if (p.description) moved.push({ id: newId(`sec-${p.id}-note`), type: 'note', label: p.description, ...shared });
    for (const f of qs) {
      moved.push({
        ...f,
        stepKey: CORE_STEP,
        ...(codes && !f.categoryCodes?.length ? { categoryCodes: codes } : {}),
        ...(p.hidden ? { hidden: true } : {}),
      });
    }
  }
  return { ...form, fields: [...form.fields.filter((f) => !pageOf(f)), ...moved], flow: form.flow.filter((s) => !isOwnPage(s)) };
}

/**
 * The organizer's pages this person is asked, in order: shown, and for their distance
 * (30 Nov 2026, user decision "ถามรายคน": a group order asks each person in their own card).
 */
export const personPages = (flow: FormStepDef[], raceDistance: string | undefined) =>
  shownOwnPages(flow).filter((s) => !s.categoryCodes?.length || s.categoryCodes.includes(raceDistance ?? ''));

/**
 * The questions a runner is actually asked: not on a hidden page, nor on a page for another
 * distance (the browser and the server check the same set, 30 Nov 2026).
 */
export function askedFields<F extends CustomRegistrationField>(fields: F[], flow: FormStepDef[] | undefined, raceDistance: string | undefined): F[] {
  if (!flow?.length) return fields;
  return fields.filter((f) => {
    const st = flow.find((s) => s.id === flowStepOf(f, flow));
    if (!st) return true;
    if (st.hidden) return false;
    return !st.categoryCodes?.length || st.categoryCodes.includes(raceDistance ?? '');
  });
}

/**
 * Any saved order in the shape above: the details step first (keeping the name the organizer
 * gave it), then the organizer's own pages in their order (any system part they held is dropped),
 * then souvenirs, address and summary. No page of the organizer is removed.
 */
export function skeletonFlow(flow: FormStepDef[]): FormStepDef[] {
  const info = flow.find((s) => s.id === CORE_STEP);
  const own = flow
    .filter((s) => s && !SYSTEM_IDS.has(s.id))
    .map(({ blocks: _parts, ...rest }) => rest as FormStepDef);
  return [
    {
      id: CORE_STEP,
      title: info?.title?.trim() || DEFAULT_TITLES.participant,
      ...(info?.description ? { description: info.description } : {}),
      blocks: ['category', 'participant'],
      ...(info?.lock ? { lock: info.lock } : {}),
    },
    ...own,
    systemStep('souvenir'),
    systemStep('delivery'),
    systemStep('review'),
  ];
}

/** the default order: details, the organizer's pages, souvenirs, address, summary */
export function defaultFlow(customSteps: OrganizerFormStep[] = []): FormStepDef[] {
  return skeletonFlow(customSteps.map(ownStep));
}

/**
 * A step order saved before 28 Nov 2026 without the old "เสื้อที่ระลึก" part (the shirt now sits in
 * the runner details). A step that held only the shirt goes away, unless the organizer put
 * questions in it (then it stays as the organizer's own step). Anything else is unchanged.
 */
export function withoutRetiredBlocks(
  flow: FormStepDef[],
  fields: Pick<CustomRegistrationField, 'stepKey'>[] = []
): FormStepDef[] {
  const retired = new Set<string>(['shirt' satisfies RetiredFormBlock]);
  // (also used on raw drafts from the browser, so a step may not even be an object)
  const has = (s: FormStepDef) => Array.isArray(s?.blocks) && s.blocks.some((b) => retired.has(b));
  if (!flow.some(has)) return flow;
  const out: FormStepDef[] = [];
  for (const s of flow) {
    if (!has(s)) {
      out.push(s);
      continue;
    }
    const had = s.blocks ?? [];
    const kept = had.filter((b) => !retired.has(b));
    if (kept.length === had.length) {
      out.push(s);
      continue;
    }
    if (kept.length === 0 && !fields.some((f) => f.stepKey === s.id)) continue;
    const { blocks: _gone, ...rest } = s;
    out.push(kept.length ? { ...rest, blocks: kept } : rest);
  }
  return out;
}

/** the event's steps in order (payment not included) */
export function formFlowOf(ev: Pick<RaceEvent, 'formFlow' | 'formCustomSteps' | 'customFields'>): FormStepDef[] {
  if (Array.isArray(ev.formFlow) && ev.formFlow.length > 0) {
    const flow = skeletonFlow(withoutRetiredBlocks(ev.formFlow, ev.customFields ?? []));
    if (flowProblem(flow) === null) return flow;
  }
  return defaultFlow(ev.formCustomSteps ?? []);
}

/** steps without system parts, in the shape the runner's form reads today (until it reads the flow) */
export function customStepsOf(flow: FormStepDef[]): OrganizerFormStep[] {
  return flow
    .filter((s) => !s.blocks?.length)
    .map((s) => ({
      id: s.id,
      title: s.title,
      ...(s.description ? { description: s.description } : {}),
      ...(s.categoryCodes?.length ? { categoryCodes: [...s.categoryCodes] } : {}),
      ...(s.hidden ? { hidden: true } : {}),
    }));
}

/** the step a system part sits in */
export const stepWithBlock = (flow: FormStepDef[], block: FormCoreBlock) => flow.find((s) => s.blocks?.includes(block));

/**
 * Which step a question lives in: the details step or one of the organizer's pages. A question
 * whose step is gone, never had one, or sat in a system step (allowed 27–30 Nov 2026) belongs
 * with the runner details.
 */
export function flowStepOf(field: Pick<CustomRegistrationField, 'stepKey'>, flow: FormStepDef[]): string {
  if (field.stepKey && isEditableStep(flow.find((s) => s.id === field.stepKey))) return field.stepKey;
  return stepWithBlock(flow, 'participant')?.id ?? CORE_STEP;
}

/**
 * The steps this runner goes through, in order: not retired, right distance, and with something
 * to do (a system part that applies, or a question they are asked). An empty step is skipped
 * (user decision 27 Nov 2026: an empty step does not stop publishing).
 */
export function runnerFlow(
  flow: FormStepDef[],
  fields: CustomRegistrationField[],
  answers: Record<string, string | boolean>,
  ctx: AnswerContext,
  opts: { hasSouvenirs: boolean }
): FormStepDef[] {
  return flow.filter((s) => {
    if (s.hidden) return false;
    if (s.categoryCodes?.length && !s.categoryCodes.includes(ctx.raceDistance ?? '')) return false;
    const hasBlock = (s.blocks ?? []).some((b) => b !== 'souvenir' || opts.hasSouvenirs);
    if (hasBlock) return true;
    return fields.some((f) => flowStepOf(f, flow) === s.id && !isContentField(f) && fieldShown(f, answers, ctx));
  });
}

/** null when the order is usable, otherwise what is wrong (for the organizer) */
export function flowProblem(flow: FormStepDef[]): string | null {
  if (flow.length > FLOW_LIMITS.steps) return `ฟอร์มมีได้ไม่เกิน ${FLOW_LIMITS.steps} ขั้น (ไม่นับขั้นชำระเงิน)`;
  const first = flow[0];
  if (!first || first.id !== CORE_STEP || (first.blocks ?? []).join() !== 'category,participant')
    return 'ขั้นข้อมูลผู้สมัครเป็นของระบบ ต้องอยู่ขั้นแรก';
  if (first.hidden || first.categoryCodes?.length) return 'ขั้นข้อมูลผู้สมัครต้องแสดงกับนักวิ่งทุกคน';
  const tail = flow.slice(-3);
  const want: [string, FormCoreBlock][] = [
    ['souvenir', 'souvenir'],
    ['address', 'delivery'],
    ['review', 'review'],
  ];
  for (const [i, [id, block]] of want.entries()) {
    const s = tail[i];
    if (!s || s.id !== id || (s.blocks ?? []).join() !== block || s.hidden || s.categoryCodes?.length)
      return 'ของที่ระลึก ที่อยู่ สรุป และชำระเงิน เป็นขั้นของระบบ เรียงท้ายฟอร์มเสมอ';
  }
  for (const s of flow.slice(1, -3)) {
    if (s.blocks?.length || SYSTEM_IDS.has(s.id)) return 'หน้าของผู้จัดอยู่ระหว่างขั้นข้อมูลผู้สมัครกับขั้นของที่ระลึก';
  }
  return null;
}

/** is a part in the form and shown (a part in a hidden step counts as taken out) */
export const blockShown = (flow: FormStepDef[], block: FormCoreBlock) => flow.some((s) => !s.hidden && s.blocks?.includes(block));

/** Notes that do not stop publishing (none since the system steps keep their place, 30 Nov 2026) */
export function flowWarnings(_flow: FormStepDef[]): string[] {
  return [];
}

const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
const line = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .slice(0, max)
    .trim();
const text = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .slice(0, max)
    .trim();

/**
 * The step order the organizer wants to save, checked against what is live: shape and limits,
 * the system steps put in their place, and pages holding answered questions kept (they may be
 * hidden instead).
 */
export function normalizeFormFlow(
  raw: unknown,
  prev: { flow: FormStepDef[]; fields: CustomRegistrationField[] },
  answered: AnsweredIndex,
  /** the questions the saved form keeps: a page may go when its answered questions moved elsewhere */
  keptFieldIds?: Set<string>
): { ok: true; value: FormStepDef[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: 'ข้อมูลขั้นตอนไม่ถูกต้อง' };
  // a draft made before 28 Nov 2026 may still carry the old shirt part
  const steps = withoutRetiredBlocks(raw as FormStepDef[], prev.fields) as unknown[];
  if (steps.length > FLOW_LIMITS.steps) return { ok: false, error: `ฟอร์มมีได้ไม่เกิน ${FLOW_LIMITS.steps} ขั้น (ไม่นับขั้นชำระเงิน)` };
  const flow: FormStepDef[] = [];
  for (const s of steps as Record<string, unknown>[]) {
    const id = String(s?.id ?? '');
    if (!ID_RE.test(id) || id === 'pay') return { ok: false, error: 'รหัสขั้นตอนไม่ถูกต้อง' };
    if (flow.some((x) => x.id === id)) return { ok: false, error: 'มีขั้นตอนซ้ำกัน' };
    const title = line(s?.title, FORM_LIMITS.stepTitle);
    if (!title) return { ok: false, error: 'ตั้งชื่อขั้นตอนให้ครบทุกขั้น' };
    const description = text(s?.description, FORM_LIMITS.stepDescription);
    const blocks = Array.isArray(s?.blocks) ? (s.blocks as unknown[]).map(String) : [];
    if (blocks.some((b) => !BLOCK_KEYS.has(b as FormCoreBlock))) return { ok: false, error: 'ส่วนของระบบในขั้นตอนไม่ถูกต้อง' };
    const codes = Array.isArray(s?.categoryCodes)
      ? (s.categoryCodes as unknown[]).map((c) => line(c, 20)).filter(Boolean).slice(0, 20)
      : [];
    const lock = s?.lock === 'position' || s?.lock === 'all' ? (s.lock as EditorLock) : undefined;
    flow.push({
      id,
      title,
      ...(description ? { description } : {}),
      ...(blocks.length ? { blocks: blocks as FormCoreBlock[] } : {}),
      ...(codes.length ? { categoryCodes: codes } : {}),
      ...(s?.hidden === true ? { hidden: true } : {}),
      ...(lock ? { lock } : {}),
    });
  }
  // the system steps keep their place and name whatever the draft says (30 Nov 2026)
  const fixed = skeletonFlow(flow);
  const problem = flowProblem(fixed) ?? ownPagesProblem(fixed);
  if (problem) return { ok: false, error: problem };
  // a page holding questions runners answered stays (it may be hidden)
  for (const s of prev.flow) {
    if (SYSTEM_IDS.has(s.id) || fixed.some((x) => x.id === s.id)) continue;
    const holds = prev.fields.some((f) => flowStepOf(f, prev.flow) === s.id && answered.fieldIds.has(f.id) && !keptFieldIds?.has(f.id));
    if (holds) return { ok: false, error: `ขั้น "${s.title}" มีคำถามที่คนตอบแล้ว ลบไม่ได้ ใช้ "ซ่อน" แทน` };
  }
  return { ok: true, value: fixed };
}
