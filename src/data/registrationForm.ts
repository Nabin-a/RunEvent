import type { ConditionalRule, CustomFieldType, CustomRegistrationField, OrganizerFormStep, ProfileBlockKey, RunnerProfileData, StandardFieldKey, StandardFieldMode, StandardFields, StandardOrderKey } from '../types';

/**
 * Registration form built by the organizer (24 Nov 2026, docs/registration-form-editor-plan.md):
 * questions and content in the "runner details" step and in up to 3 steps of the organizer's own,
 * which sit after "runner details" and before the shop. The core steps keep their order.
 *
 * One module for the editor, the runner's form and the server, so the same rules apply everywhere:
 * what a question may look like, when it is shown, whether an answer is valid, and what may change
 * once runners have answered.
 */

/** questions with this step key (or one that is not an organizer step) belong to "runner details" */
export const CORE_STEP = 'core';

export const FORM_LIMITS = {
  fields: 40,
  /** the organizer's own pages: none since 30 Nov 2026 (user decision "ก": questions go in the
   *  details step, grouped by headings). Pages saved before become headed sections
   *  (`pagesToSections` in formFlow.ts). FLOW_LIMITS.ownPages. */
  steps: 0,
  label: 200,
  description: 500,
  placeholder: 120,
  options: 30,
  option: 120,
  stepTitle: 60,
  stepDescription: 300,
  answer: 2000,
};

export type QuestionGroup = 'text' | 'choice' | 'content';

/** what the organizer can add, Google-Forms style (no brand, plain names) */
export const QUESTION_KINDS: { type: CustomFieldType; label: string; icon: string; group: QuestionGroup }[] = [
  { type: 'text', label: 'ข้อความสั้น', icon: 'font', group: 'text' },
  { type: 'textarea', label: 'ข้อความยาว', icon: 'align-left', group: 'text' },
  { type: 'number', label: 'ตัวเลข', icon: 'hashtag', group: 'text' },
  { type: 'date', label: 'วันที่', icon: 'calendar-day', group: 'text' },
  { type: 'email', label: 'อีเมล', icon: 'at', group: 'text' },
  { type: 'phone', label: 'เบอร์โทร', icon: 'phone', group: 'text' },
  { type: 'radio', label: 'เลือกข้อเดียว', icon: 'circle-dot', group: 'choice' },
  { type: 'multiselect', label: 'เลือกหลายข้อ', icon: 'square-check', group: 'choice' },
  { type: 'select', label: 'ดรอปดาวน์', icon: 'caret-down', group: 'choice' },
  { type: 'checkbox', label: 'ติ๊กยืนยัน', icon: 'check', group: 'choice' },
  { type: 'heading', label: 'หัวข้อย่อย', icon: 'heading', group: 'content' },
  { type: 'note', label: 'ข้อความอธิบาย', icon: 'paragraph', group: 'content' },
];

/**
 * The standard set (30 Nov 2026, user decision "ทำแบบ B"): what every sign-up form asks, filled in
 * from the runner's profile. These live in the runner card itself; the editor lists them as the
 * blocks of the standard set (not removable yet).
 */
export const STANDARD_PROFILE_SET: { label: string; icon: string }[] = [
  { label: 'ระยะ', icon: 'route' },
  { label: 'ชื่อ-นามสกุล (ไทย/อังกฤษ)', icon: 'id-card' },
  { label: 'ชื่อเล่น', icon: 'comment' },
  { label: 'วันเกิด', icon: 'cake-candles' },
  { label: 'เพศ', icon: 'venus-mars' },
  { label: 'เบอร์โทร', icon: 'phone' },
  { label: 'เอกสารยืนยันตัวตน', icon: 'address-card' },
  { label: 'ผู้ติดต่อฉุกเฉิน', icon: 'kit-medical' },
  { label: 'เสื้อตามสิทธิ์', icon: 'shirt' },
];

/**
 * The standard set's fields the organizer may switch (30 Nov 2026, user decision "ทำแบบ B" +
 * "ทำต่อ"). The rest of the set is always asked and required: distance, the English name,
 * the emergency contact and the shirt (LOCKED_STANDARD). The date of birth cannot be hidden or
 * made optional while a distance has an age rule; the phone cannot be hidden (a friend's own
 * phone is always asked).
 */
export const STANDARD_FIELDS: { key: StandardFieldKey; label: string; icon: string; modes: StandardFieldMode[] }[] = [
  { key: 'nameTh', label: 'ชื่อ-นามสกุล (ไทย)', icon: 'signature', modes: ['off', 'optional', 'required'] },
  { key: 'nickname', label: 'ชื่อเล่น', icon: 'comment', modes: ['off', 'optional', 'required'] },
  { key: 'dob', label: 'วันเกิด', icon: 'cake-candles', modes: ['off', 'optional', 'required'] },
  { key: 'gender', label: 'เพศ', icon: 'venus-mars', modes: ['off', 'optional', 'required'] },
  { key: 'phone', label: 'เบอร์โทร', icon: 'phone', modes: ['optional', 'required'] },
  { key: 'idDoc', label: 'เอกสารยืนยันตัวตน', icon: 'address-card', modes: ['off', 'optional', 'required'] },
];
export const LOCKED_STANDARD: { label: string; icon: string }[] = [
  { label: 'ระยะ', icon: 'route' },
  { label: 'ชื่อ-นามสกุล (อังกฤษ)', icon: 'id-card' },
  { label: 'ผู้ติดต่อฉุกเฉิน', icon: 'kit-medical' },
  { label: 'เสื้อตามสิทธิ์', icon: 'shirt' },
];

/**
 * The person card's places the organizer may move (30 Nov 2026, "เรียงลำดับช่องในชุดมาตรฐาน"), in the
 * default order. The distance stays first and the shirt keeps its own step. `kind` groups the card
 * under its headings: names, personal details, emergency contact.
 */
export const STANDARD_ORDER: { key: StandardOrderKey; label: string; icon: string; kind: 'names' | 'personal' | 'emergency' }[] = [
  { key: 'nameEn', label: 'ชื่อ-นามสกุล (อังกฤษ)', icon: 'id-card', kind: 'names' },
  { key: 'nameTh', label: 'ชื่อ-นามสกุล (ไทย)', icon: 'signature', kind: 'names' },
  { key: 'nickname', label: 'ชื่อเล่น', icon: 'comment', kind: 'names' },
  { key: 'dob', label: 'วันเกิด', icon: 'cake-candles', kind: 'personal' },
  { key: 'gender', label: 'เพศ', icon: 'venus-mars', kind: 'personal' },
  { key: 'phone', label: 'เบอร์โทร', icon: 'phone', kind: 'personal' },
  { key: 'idDoc', label: 'เอกสารยืนยันตัวตน', icon: 'address-card', kind: 'personal' },
  { key: 'emergency', label: 'ผู้ติดต่อฉุกเฉิน', icon: 'kit-medical', kind: 'emergency' },
];

/** the card's order: the saved one with unknown places dropped and missing ones added in default order */
export function standardOrderOf(std: StandardFields | undefined): StandardOrderKey[] {
  const known = STANDARD_ORDER.map((o) => o.key);
  const raw: unknown = std?.order;
  const saved = (Array.isArray(raw) ? (raw as StandardOrderKey[]) : []).filter((k, i, a) => known.includes(k) && a.indexOf(k) === i);
  return [...saved, ...known.filter((k) => !saved.includes(k))];
}

/** how a standard field is asked; `ageRule`: some distance needs the date of birth */
export function standardModeOf(std: StandardFields | undefined, key: StandardFieldKey, opts: { ageRule?: boolean } = {}): StandardFieldMode {
  if (key === 'dob' && opts.ageRule) return 'required';
  const def = STANDARD_FIELDS.find((f) => f.key === key);
  const v = std?.[key];
  return v && def?.modes.includes(v) ? v : 'optional';
}

/** the switches as saved: known keys and modes only, "optional" (the default) left out */
export function normalizeStandard(raw: unknown): StandardFields {
  const out: StandardFields = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const def of STANDARD_FIELDS) {
    const v = (raw as Record<string, unknown>)[def.key];
    if (typeof v === 'string' && v !== 'optional' && def.modes.includes(v as StandardFieldMode)) out[def.key] = v as StandardFieldMode;
  }
  // the card's order, kept only when it differs from the default
  const order = standardOrderOf(raw as StandardFields);
  if (order.some((k, i) => k !== STANDARD_ORDER[i].key)) out.order = order;
  return out;
}

/** the first required standard field a person lacks, or null (the browser and the server) */
export function standardProblem(
  std: StandardFields | undefined,
  p: { nameTh?: string; nickname?: string; dob?: string; gender?: string; phone?: string; idNumber?: string },
  opts: { ageRule?: boolean } = {}
): string | null {
  const need = (k: StandardFieldKey) => standardModeOf(std, k, opts) === 'required';
  const blank = (v?: string) => !String(v ?? '').trim();
  if (need('nameTh') && blank(p.nameTh)) return 'กรุณากรอกชื่อ-นามสกุลภาษาไทย';
  if (need('nickname') && blank(p.nickname)) return 'กรุณากรอกชื่อเล่น';
  if (need('dob') && blank(p.dob)) return 'กรุณากรอกวันเกิด';
  if (need('gender') && (blank(p.gender) || p.gender === 'ไม่ระบุ')) return 'กรุณาเลือกเพศ';
  if (need('phone') && blank(p.phone)) return 'กรุณากรอกเบอร์โทรศัพท์ผู้เข้าแข่งขัน';
  if (need('idDoc') && blank(p.idNumber)) return 'กรุณากรอกเลขเอกสารยืนยันตัวตน';
  return null;
}

/**
 * Profile blocks the organizer may add: a question that fills itself in from the runner's profile
 * when they register themself (they can still change it). For a friend it starts empty.
 */
export const PROFILE_BLOCKS: {
  key: ProfileBlockKey;
  label: string;
  icon: string;
  field: Pick<CustomRegistrationField, 'type' | 'label' | 'options'>;
  valueOf: (p: RunnerProfileData) => string | undefined;
}[] = [
  { key: 'nationality', label: 'สัญชาติ', icon: 'earth-asia', field: { type: 'text', label: 'สัญชาติ' }, valueOf: (p) => p.nationality },
  { key: 'province', label: 'จังหวัดที่อยู่', icon: 'map-location-dot', field: { type: 'text', label: 'จังหวัดที่อยู่' }, valueOf: (p) => p.province },
  {
    key: 'homeAddress',
    label: 'ที่อยู่',
    icon: 'house',
    field: { type: 'textarea', label: 'ที่อยู่' },
    valueOf: (p) =>
      [p.address, p.subdistrict && `ต.${p.subdistrict}`, p.district && `อ.${p.district}`, p.province && `จ.${p.province}`, p.postalCode]
        .filter(Boolean)
        .join(' ') || undefined,
  },
  {
    key: 'runningExperience',
    label: 'ประสบการณ์วิ่ง',
    icon: 'person-running',
    field: { type: 'radio', label: 'ประสบการณ์วิ่ง', options: ['มือใหม่', 'ปานกลาง', 'มีประสบการณ์'] },
    valueOf: (p) =>
      p.runningExperience === 'Beginner' ? 'มือใหม่' : p.runningExperience === 'Intermediate' ? 'ปานกลาง' : p.runningExperience === 'Advanced' ? 'มีประสบการณ์' : undefined,
  },
  { key: 'runningGoal', label: 'เป้าหมายการวิ่ง', icon: 'bullseye', field: { type: 'text', label: 'เป้าหมายการวิ่ง' }, valueOf: (p) => p.runningGoal },
];
export const profileBlockOf = (key: string | undefined) => PROFILE_BLOCKS.find((b) => b.key === key);

/** every type the form may hold (older template fields keep their types) */
const ALL_TYPES = new Set<CustomFieldType>([
  'text', 'textarea', 'email', 'phone', 'number', 'date', 'select', 'radio', 'checkbox', 'multiselect',
  'file', 'image_choice', 'address', 'size_selector', 'distance_selector', 'heading', 'note',
]);
const CHOICE_TYPES = new Set<CustomFieldType>(['radio', 'multiselect', 'select', 'image_choice']);
const TEXT_TYPES = new Set<CustomFieldType>(['text', 'textarea', 'address']);

export const isContentField = (f: Pick<CustomRegistrationField, 'type'>) => f.type === 'heading' || f.type === 'note';
export const isChoiceField = (f: Pick<CustomRegistrationField, 'type'>) => CHOICE_TYPES.has(f.type);
export const kindOf = (type: CustomFieldType) => QUESTION_KINDS.find((k) => k.type === type);

/** types a question can switch to without losing what it holds */
export function compatibleTypes(type: CustomFieldType): CustomFieldType[] {
  if (CHOICE_TYPES.has(type)) return ['radio', 'multiselect', 'select'];
  if (TEXT_TYPES.has(type)) return ['text', 'textarea'];
  return [type];
}

/** a multi-choice answer is stored as one string, one choice per line */
export const splitMulti = (v: unknown): string[] =>
  String(v ?? '')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
export const joinMulti = (values: string[]) => values.join('\n');
/** the "Other" choice is stored with this prefix and the runner's text */
export const OTHER_PREFIX = 'อื่น ๆ: ';

/**
 * Blood group choices (25 Nov 2026, user request): the stored values are the ones given by the
 * user, "unknown" included; it reads "ไม่ทราบ" in Thai and "Unknown" in English.
 * Answers saved before this change (A, B, AB, O) are kept as they were.
 */
export const BLOOD_GROUP_OPTIONS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'];

/** option values whose label differs from the value: the Thai label (tx() gives the English one) */
const OPTION_LABELS: Record<string, string> = { unknown: 'ไม่ทราบ' };

/** the Thai source text shown for a choice value; wrap it in tx() for the current language */
export const optionLabel = (value: string): string => OPTION_LABELS[value] ?? value;

/** an answer as people read it (exports, the registrant panel) */
export function answerText(field: CustomRegistrationField, value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (field.type === 'checkbox') return value === true ? 'ยืนยันแล้ว' : 'ไม่ได้ยืนยัน';
  if (field.type === 'multiselect') return splitMulti(value).map(optionLabel).join(', ');
  if (field.type === 'select' || field.type === 'radio') return optionLabel(String(value));
  return String(value);
}

export function evaluateConditionRule(
  rule: ConditionalRule | undefined,
  answers: Record<string, string | boolean>,
  contextValues: { raceDistance?: string; shirtSize?: string }
): boolean {
  if (!rule) return true;
  let actualValue = '';
  if (rule.sourceFieldKey === 'race_distance') actualValue = contextValues.raceDistance ?? '';
  else if (rule.sourceFieldKey === 'shirt_size') actualValue = contextValues.shirtSize ?? '';
  else actualValue = String(answers[rule.sourceFieldKey] ?? '');
  if (rule.operator === 'equals') return actualValue === rule.value;
  if (rule.operator === 'not_equals') return actualValue !== '' && actualValue !== rule.value;
  if (rule.operator === 'contains') return actualValue.toLowerCase().includes(rule.value.toLowerCase());
  return true;
}

export type AnswerContext = { raceDistance?: string; shirtSize?: string };

/** asked of this runner right now (not retired, approved, right distance, condition met) */
export function fieldShown(field: CustomRegistrationField, answers: Record<string, string | boolean>, ctx: AnswerContext): boolean {
  if (field.hidden || field.approval === 'pending') return false;
  if (field.categoryCodes && field.categoryCodes.length > 0 && !field.categoryCodes.includes(ctx.raceDistance ?? '')) return false;
  return evaluateConditionRule(field.visibilityCondition, answers, ctx);
}

/** which step a question lives in: one of the organizer's steps, or "runner details" */
export function stepOf(field: CustomRegistrationField, steps: OrganizerFormStep[] = []): string {
  return field.stepKey && steps.some((s) => s.id === field.stepKey) ? field.stepKey : CORE_STEP;
}

/** the organizer's steps this runner goes through: shown, right distance, and with a question to answer */
export function stepsShown(
  steps: OrganizerFormStep[] = [],
  fields: CustomRegistrationField[] = [],
  answers: Record<string, string | boolean>,
  ctx: AnswerContext
): OrganizerFormStep[] {
  return steps.filter(
    (s) =>
      !s.hidden &&
      (!s.categoryCodes || s.categoryCodes.length === 0 || s.categoryCodes.includes(ctx.raceDistance ?? '')) &&
      fields.some((f) => stepOf(f, steps) === s.id && !isContentField(f) && fieldShown(f, answers, ctx))
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9][0-9\s-]{7,16}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** one answer: null when fine, otherwise what to tell the runner */
export function validateAnswer(field: CustomRegistrationField, value: string | boolean | undefined): string | null {
  if (isContentField(field)) return null;
  const v = value ?? field.defaultValue;
  if (field.type === 'checkbox') return field.required && v !== true ? `กรุณายืนยัน "${field.label}"` : null;
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return field.required ? (isChoiceField(field) ? `กรุณาเลือก "${field.label}"` : `กรุณากรอก "${field.label}"`) : null;
  if (s.length > FORM_LIMITS.answer) return `"${field.label}" มีความยาวเกิน ${FORM_LIMITS.answer} ตัวอักษร`;
  const options = field.options ?? [];
  const okChoice = (x: string) => options.includes(x) || (field.allowOther === true && x.startsWith(OTHER_PREFIX) && x.length > OTHER_PREFIX.length);
  switch (field.type) {
    case 'email':
      return EMAIL_RE.test(s) ? null : `กรุณากรอก "${field.label}" เป็นอีเมลที่ถูกต้อง เช่น name@example.com`;
    case 'phone':
      return PHONE_RE.test(s) ? null : `กรุณากรอก "${field.label}" เป็นหมายเลขโทรศัพท์ที่ถูกต้อง เช่น 0812345678`;
    case 'number': {
      const n = Number(s);
      if (!Number.isFinite(n)) return `กรุณากรอก "${field.label}" เป็นตัวเลข`;
      if (field.minValue !== undefined && n < field.minValue) return `"${field.label}" ต้องมีค่าไม่น้อยกว่า ${field.minValue}`;
      if (field.maxValue !== undefined && n > field.maxValue) return `"${field.label}" ต้องมีค่าไม่เกิน ${field.maxValue}`;
      return null;
    }
    case 'date':
      return DATE_RE.test(s) && !Number.isNaN(Date.parse(s)) ? null : `กรุณาระบุ "${field.label}" เป็นวันที่ที่ถูกต้อง`;
    case 'radio':
    case 'select':
    case 'image_choice':
      return okChoice(s) ? null : `กรุณาเลือก "${field.label}" จากตัวเลือกที่กำหนด`;
    case 'multiselect': {
      const picked = splitMulti(s);
      if (picked.some((x) => !okChoice(x))) return `กรุณาเลือก "${field.label}" จากตัวเลือกที่กำหนด`;
      if (field.minChoices && picked.length < field.minChoices) return `กรุณาเลือก "${field.label}" อย่างน้อย ${field.minChoices} ข้อ`;
      if (field.maxChoices && picked.length > field.maxChoices) return `กรุณาเลือก "${field.label}" ไม่เกิน ${field.maxChoices} ข้อ`;
      return null;
    }
    default:
      if (field.minLength && s.length < field.minLength) return `"${field.label}" ต้องมีความยาวอย่างน้อย ${field.minLength} ตัวอักษร`;
      if (field.maxLength && s.length > field.maxLength) return `"${field.label}" ต้องมีความยาวไม่เกิน ${field.maxLength} ตัวอักษร`;
      return null;
  }
}

/** answers of the questions this runner is asked (optionally of one step only): field id -> message */
export function validateAnswers(
  fields: CustomRegistrationField[] = [],
  answers: Record<string, string | boolean>,
  ctx: AnswerContext,
  only?: { steps: OrganizerFormStep[]; stepId: string }
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    if (only && stepOf(f, only.steps) !== only.stepId) continue;
    if (!fieldShown(f, answers, ctx)) continue;
    const msg = validateAnswer(f, answers[f.id]);
    if (msg) out[f.id] = msg;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Saving the form (server and editor)                                 */
/* ------------------------------------------------------------------ */

/** questions that must never be asked (blueprint 17.6) */
export const FORBIDDEN_QUESTION_WORDS = ['password', 'รหัสผ่าน', 'cvv', 'credit card', 'เลขบัตรเครดิต', 'pin atm', 'secret token', 'otp'];

const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
const clean = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .slice(0, max);
const line = (v: unknown, max: number) => clean(v, max).replace(/\n/g, ' ').trim();
const int = (v: unknown, lo: number, hi: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : undefined;
};

/** what runners have already answered: question ids, and the choices picked per question */
export type AnsweredIndex = { fieldIds: Set<string>; options: Map<string, Set<string>> };

export function answeredIndex(registrations: { customAnswers?: Record<string, string | boolean> }[]): AnsweredIndex {
  const fieldIds = new Set<string>();
  const options = new Map<string, Set<string>>();
  for (const r of registrations) {
    for (const [id, v] of Object.entries(r.customAnswers ?? {})) {
      if (v === '' || v === false || v === undefined || v === null) continue;
      fieldIds.add(id);
      const set = options.get(id) ?? new Set<string>();
      if (typeof v === 'string') for (const x of splitMulti(v)) set.add(x);
      options.set(id, set);
    }
  }
  return { fieldIds, options };
}

export type FormDraft = { fields: CustomRegistrationField[]; steps: OrganizerFormStep[] };

/**
 * The form the organizer wants to publish, checked against what is live: field rules, locked and
 * configurable fields kept as the platform set them, answered questions not removed or retyped,
 * answered choices not dropped, sensitive questions sent for approval. Returns the form to store.
 */
export function normalizeForm(
  raw: unknown,
  prev: FormDraft,
  answered: AnsweredIndex,
  /**
   * The step order of 27 Nov 2026 (formFlow.ts), already checked by normalizeFormFlow: questions may
   * sit in any of its steps, steps are not limited to 3 and may be empty (the runner skips them).
   * The returned `steps` is then empty; the caller derives the organizer's steps from the flow.
   */
  flowMode?: { stepIds: string[]; defaultStep: string }
): { ok: true; value: FormDraft; summary: string } | { ok: false; error: string } {
  const r = (raw ?? {}) as { fields?: unknown; steps?: unknown };
  if (!Array.isArray(r.fields) || (!flowMode && !Array.isArray(r.steps))) return { ok: false, error: 'ข้อมูลฟอร์มไม่ถูกต้อง' };
  if (r.fields.length > FORM_LIMITS.fields) return { ok: false, error: `ฟอร์มมีคำถามได้ไม่เกิน ${FORM_LIMITS.fields} ข้อ` };

  // steps
  const steps: OrganizerFormStep[] = [];
  for (const s of (flowMode ? [] : r.steps) as Record<string, unknown>[]) {
    const id = String(s?.id ?? '');
    if (!ID_RE.test(id) || id === CORE_STEP) return { ok: false, error: 'รหัสขั้นตอนไม่ถูกต้อง' };
    if (steps.some((x) => x.id === id)) return { ok: false, error: 'มีขั้นตอนซ้ำกัน' };
    const title = line(s?.title, FORM_LIMITS.stepTitle);
    if (!title) return { ok: false, error: 'ตั้งชื่อขั้นตอนให้ครบทุกขั้น' };
    const description = clean(s?.description, FORM_LIMITS.stepDescription).trim();
    const codes = Array.isArray(s?.categoryCodes) ? (s.categoryCodes as unknown[]).map((c) => line(c, 20)).filter(Boolean).slice(0, 20) : [];
    steps.push({
      id,
      title,
      ...(description ? { description } : {}),
      ...(codes.length ? { categoryCodes: codes } : {}),
      ...(s?.hidden === true ? { hidden: true } : {}),
    });
  }
  if (!flowMode && steps.filter((s) => !s.hidden).length > FORM_LIMITS.steps) return { ok: false, error: `เพิ่มขั้นตอนของผู้จัดได้ไม่เกิน ${FORM_LIMITS.steps} ขั้น` };

  // fields
  const prevById = new Map(prev.fields.map((f) => [f.id, f]));
  const fields: CustomRegistrationField[] = [];
  for (const f of r.fields as Record<string, unknown>[]) {
    const id = String(f?.id ?? '');
    if (!ID_RE.test(id)) return { ok: false, error: 'รหัสคำถามไม่ถูกต้อง' };
    if (fields.some((x) => x.id === id)) return { ok: false, error: 'มีคำถามซ้ำกัน' };
    const before = prevById.get(id);
    const stepKey = flowMode
      ? typeof f?.stepKey === 'string' && flowMode.stepIds.includes(f.stepKey)
        ? (f.stepKey as string)
        : flowMode.defaultStep
      : typeof f?.stepKey === 'string' && steps.some((s) => s.id === f.stepKey)
        ? (f.stepKey as string)
        : CORE_STEP;

    // fields the platform locked: kept exactly; configurable: only "required" may change
    if (before?.policy === 'LOCKED') {
      fields.push({ ...before, stepKey: before.stepKey ?? stepKey, hidden: undefined });
      continue;
    }
    if (before?.policy === 'CONFIGURABLE') {
      fields.push({ ...before, required: f?.required === true, hidden: f?.hidden === true ? true : undefined });
      continue;
    }

    const type = String(f?.type ?? '') as CustomFieldType;
    if (!ALL_TYPES.has(type)) return { ok: false, error: 'ประเภทคำถามไม่ถูกต้อง' };
    const content = type === 'heading' || type === 'note';
    const label = content && type === 'note' ? clean(f?.label, FORM_LIMITS.description).trim() : line(f?.label, FORM_LIMITS.label);
    if (!label) return { ok: false, error: content ? 'ใส่ข้อความของหัวข้อย่อย/ข้อความอธิบายให้ครบ' : 'ตั้งชื่อคำถามให้ครบทุกข้อ' };
    const lower = label.toLowerCase();
    if (FORBIDDEN_QUESTION_WORDS.some((w) => lower.includes(w))) return { ok: false, error: `คำถาม "${label}" ขอข้อมูลที่ห้ามเก็บ (รหัสผ่าน บัตรชำระเงิน หรือรหัสลับ)` };

    if (before && answered.fieldIds.has(id) && before.type !== type) {
      return { ok: false, error: `"${before.label}" มีคนตอบแล้ว เปลี่ยนประเภทคำถามไม่ได้` };
    }

    const out: CustomRegistrationField = {
      ...(before ?? {}),
      id,
      label,
      type,
      stepKey,
      required: content ? false : f?.required === true,
      isSensitive: content ? false : f?.isSensitive === true,
      policy: before?.policy ?? 'CUSTOMIZABLE',
    };
    // a profile block keeps which profile data it fills in from
    if (!content && profileBlockOf(f?.profileKey as string | undefined)) out.profileKey = f.profileKey as ProfileBlockKey;
    else delete out.profileKey;
    const description = clean(f?.descriptionTh, FORM_LIMITS.description).trim();
    if (description && !content) out.descriptionTh = description;
    else delete out.descriptionTh;
    const placeholder = line(f?.placeholderTh, FORM_LIMITS.placeholder);
    if (placeholder && !content) out.placeholderTh = placeholder;
    else delete out.placeholderTh;

    if (CHOICE_TYPES.has(type)) {
      const opts = Array.isArray(f?.options) ? (f.options as unknown[]).map((o) => line(o, FORM_LIMITS.option)).filter(Boolean) : [];
      const unique = [...new Set(opts)];
      if (unique.length === 0) return { ok: false, error: `"${label}" ต้องมีตัวเลือกอย่างน้อย 1 ข้อ` };
      if (unique.length > FORM_LIMITS.options) return { ok: false, error: `"${label}" มีตัวเลือกได้ไม่เกิน ${FORM_LIMITS.options} ข้อ` };
      const picked = answered.options.get(id);
      const lost = picked ? [...picked].filter((x) => !x.startsWith(OTHER_PREFIX) && !unique.includes(x)) : [];
      if (lost.length > 0) return { ok: false, error: `"${label}": ตัวเลือก "${lost[0]}" มีคนเลือกแล้ว ลบไม่ได้` };
      out.options = unique;
      if ((type === 'radio' || type === 'multiselect') && f?.allowOther === true) out.allowOther = true;
      else delete out.allowOther;
    } else {
      delete out.options;
      delete out.allowOther;
    }
    if (type === 'multiselect') {
      const lo = int(f?.minChoices, 0, FORM_LIMITS.options);
      const hi = int(f?.maxChoices, 0, FORM_LIMITS.options);
      if (lo) out.minChoices = lo;
      else delete out.minChoices;
      if (hi) out.maxChoices = hi;
      else delete out.maxChoices;
      if (lo && hi && lo > hi) return { ok: false, error: `"${label}": จำนวนเลือกขั้นต่ำมากกว่าสูงสุด` };
    } else {
      delete out.minChoices;
      delete out.maxChoices;
    }
    if (TEXT_TYPES.has(type)) {
      const lo = int(f?.minLength, 0, FORM_LIMITS.answer);
      const hi = int(f?.maxLength, 0, FORM_LIMITS.answer);
      if (lo) out.minLength = lo;
      else delete out.minLength;
      if (hi) out.maxLength = hi;
      else delete out.maxLength;
    } else {
      delete out.minLength;
      delete out.maxLength;
    }
    if (type === 'number') {
      const lo = Number(f?.minValue);
      const hi = Number(f?.maxValue);
      if (f?.minValue !== undefined && f?.minValue !== '' && Number.isFinite(lo)) out.minValue = lo;
      else delete out.minValue;
      if (f?.maxValue !== undefined && f?.maxValue !== '' && Number.isFinite(hi)) out.maxValue = hi;
      else delete out.maxValue;
    } else {
      delete out.minValue;
      delete out.maxValue;
    }
    const codes = Array.isArray(f?.categoryCodes) ? (f.categoryCodes as unknown[]).map((c) => line(c, 20)).filter(Boolean).slice(0, 20) : [];
    if (codes.length) out.categoryCodes = codes;
    else delete out.categoryCodes;
    if (f?.hidden === true) out.hidden = true;
    else delete out.hidden;
    // sensitive questions the organizer writes wait for the Platform Owner (decision 23 Nov 2026);
    // the organizer cannot approve them by sending "approved"
    // A sensitive question that is already live and unchanged keeps its standing (one approved
    // before, or one the platform's template brought in, which has no approval mark); a new one,
    // or one whose wording or type changed, waits.
    if (out.isSensitive) {
      const unchangedLive =
        !!before && before.isSensitive && before.approval !== 'pending' && before.label === out.label && before.type === out.type;
      if (unchangedLive) {
        if (before.approval === 'approved') out.approval = 'approved';
        else delete out.approval;
      } else out.approval = 'pending';
    } else delete out.approval;
    // the text editor does not touch these; the rest of the old field is kept above
    delete out.regexPattern;
    fields.push(out);
  }

  // answered questions stay (they may be retired with "hidden")
  for (const before of prev.fields) {
    if (!fields.some((f) => f.id === before.id) && answered.fieldIds.has(before.id)) {
      return { ok: false, error: `"${before.label}" มีคนตอบแล้ว ลบไม่ได้ ใช้ "ซ่อน" แทน` };
    }
    if (before.policy === 'LOCKED' && !fields.some((f) => f.id === before.id)) {
      return { ok: false, error: `"${before.label}" เป็นช่องที่แพลตฟอร์มล็อกไว้ ลบไม่ได้` };
    }
  }
  // steps that hold answered questions stay (they may be hidden); in flow mode normalizeFormFlow checks it
  for (const s of flowMode ? [] : prev.steps) {
    if (steps.some((x) => x.id === s.id)) continue;
    const holds = prev.fields.some((f) => f.stepKey === s.id && answered.fieldIds.has(f.id));
    if (holds) return { ok: false, error: `ขั้น "${s.title}" มีคำถามที่คนตอบแล้ว ลบไม่ได้ ใช้ "ซ่อน" แทน` };
  }
  // a step runners can reach needs a question (an empty step is skipped in flow mode, 27 Nov 2026)
  for (const s of flowMode ? [] : steps) {
    if (s.hidden) continue;
    const has = fields.some((f) => f.stepKey === s.id && !f.hidden && !isContentField(f));
    if (!has) return { ok: false, error: `ขั้น "${s.title}" ยังไม่มีคำถาม ใส่อย่างน้อย 1 ข้อหรือลบขั้นนี้` };
  }

  const pending = fields.filter((f) => f.approval === 'pending').length;
  const summary = [
    `คำถาม ${fields.filter((f) => !isContentField(f) && !f.hidden).length} ข้อ`,
    ...(flowMode ? [] : [`ขั้นของผู้จัด ${steps.filter((s) => !s.hidden).length} ขั้น`]),
    ...(pending ? [`รอ Platform Owner อนุมัติ ${pending} ข้อ`] : []),
  ].join(' · ');
  return { ok: true, value: { fields, steps }, summary };
}
