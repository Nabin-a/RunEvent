import type { CustomFieldType, CustomRegistrationField, GlobalFormFieldDef, LibraryQuestion, QuestionKind, QuestionScope, StandardFieldKey } from '../types';
import { FORBIDDEN_QUESTION_WORDS, FORM_LIMITS, PROFILE_BLOCKS } from './registrationForm';

/**
 * The question library (3 Dec 2026, docs/registration-form-editor-plan.md section 11): the
 * Platform Owner writes every registration question; the organizer places them in the form.
 * One module for the editor and the server, so both read a question the same way.
 *
 * Where a question comes from:
 *  - standard   the set every form starts from (in code): the runner card's own fields and the
 *               questions that fill themselves in from the runner's profile
 *  - event      made by the platform for one event (`event_questions`); the organizer's own
 *               questions from before 3 Dec 2026 moved here with the same ids and answers
 *
 * No shared set (3 Dec 2026, user decision "เอาชุดกลางออกให้ใช้เฉพาะงานใครงานมัน", then "ย้าย
 * คำถามในชุดกลางไปอยู่ในของงานนี้"): the platform's starter questions (the `global_fields` table)
 * are copied into each event's own library, so every event keeps its own copy.
 */

export const QUESTION_KIND_DEFS: { kind: QuestionKind; label: string; icon: string; hint: string }[] = [
  { kind: 'text', label: 'ข้อความ', icon: 'font', hint: 'พิมพ์ตอบเอง' },
  { kind: 'radio', label: 'เลือกข้อเดียว', icon: 'circle-dot', hint: 'ตัวเลือกไม่เกิน 5' },
  { kind: 'checkbox', label: 'ช่องติ๊ก', icon: 'square-check', hint: 'เลือกได้หลายข้อ' },
  { kind: 'select', label: 'ดรอปดาวน์', icon: 'caret-down', hint: 'เลือกจากรายการยาว' },
];
export const kindDef = (k: QuestionKind) => QUESTION_KIND_DEFS.find((d) => d.kind === k)!;
export const isQuestionKind = (v: unknown): v is QuestionKind => QUESTION_KIND_DEFS.some((d) => d.kind === v);

/** which of the four kinds a stored question is shown under (older types fold into the nearest);
 *  null = not a question the organizer places (headings, notes, system parts) */
export function kindOfType(t: CustomFieldType): QuestionKind | null {
  switch (t) {
    case 'radio':
    case 'image_choice':
      return 'radio';
    case 'checkbox':
    case 'multiselect':
      return 'checkbox';
    case 'select':
      return 'select';
    case 'text':
    case 'textarea':
    case 'email':
    case 'phone':
    case 'number':
    case 'date':
    case 'address':
      return 'text';
    default:
      return null;
  }
}

/** a kind with choices */
export const kindHasOptions = (k: QuestionKind) => k !== 'text';

/** what the platform pins on a question: the organizer may not change any of it */
export const CONTENT_KEYS = [
  'label',
  'type',
  'options',
  'descriptionTh',
  'placeholderTh',
  'isSensitive',
  'allowOther',
  'minLength',
  'maxLength',
  'minValue',
  'maxValue',
  'minChoices',
  'maxChoices',
  'profileKey',
] as const;

/** the runner card's fields that read as questions of the four kinds (the rest are system parts:
 *  date of birth, ID document, emergency contact, shirt, distance, English name) */
const CARD_QUESTIONS: { key: StandardFieldKey; label: string; type: CustomFieldType; options?: string[] }[] = [
  { key: 'nameTh', label: 'ชื่อ-นามสกุล (ไทย)', type: 'text' },
  { key: 'nickname', label: 'ชื่อเล่น', type: 'text' },
  { key: 'gender', label: 'เพศ', type: 'radio', options: ['ชาย', 'หญิง', 'ไม่ระบุ'] },
  { key: 'phone', label: 'เบอร์โทร', type: 'text' },
];

/** the standard set's questions ("ค่าเริ่มต้น"), in the order the dialog lists them */
export const STANDARD_QUESTIONS: LibraryQuestion[] = [
  ...CARD_QUESTIONS.map(
    (c): LibraryQuestion => ({ id: `std-${c.key}`, scope: 'standard', standardKey: c.key, label: c.label, type: c.type, isSensitive: false, ...(c.options ? { options: c.options } : {}) })
  ),
  ...PROFILE_BLOCKS.map(
    (b): LibraryQuestion => ({
      id: `std-${b.key}`,
      scope: 'standard',
      profileKey: b.key,
      label: b.field.label,
      type: b.field.type,
      isSensitive: false,
      ...(b.field.options ? { options: [...b.field.options] } : {}),
    })
  ),
];

/** a starter question the platform keeps (`global_fields`) as an event's own copy; the platform's
 *  system fields are not questions the organizer places */
export function starterQuestion(gf: GlobalFormFieldDef, ev: { id: string; organizationId: string }, at: string): LibraryQuestion | null {
  if (gf.categoryTag === 'system' || !kindOfType(gf.type)) return null;
  return { ...contentOf(gf), id: gf.id, scope: 'event', eventId: ev.id, organizationId: ev.organizationId, createdAt: at, createdBy: 'ชุดเริ่มต้นของแพลตฟอร์ม' };
}

/** the content keys of a field or question, with empty ones left out */
export function contentOf(f: Partial<CustomRegistrationField> & Pick<CustomRegistrationField, 'label' | 'type'>): Omit<LibraryQuestion, 'id' | 'scope'> {
  const out: Record<string, unknown> = {};
  for (const k of CONTENT_KEYS) {
    const v = (f as Record<string, unknown>)[k];
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) {
      if (v.length) out[k] = [...v];
      continue;
    }
    out[k] = v;
  }
  out.isSensitive = f.isSensitive === true;
  return out as unknown as Omit<LibraryQuestion, 'id' | 'scope'>;
}

const norm = (v: unknown) => {
  if (v === undefined || v === null || v === '' || v === false) return null;
  if (Array.isArray(v)) return v.length ? JSON.stringify(v) : null;
  return JSON.stringify(v);
};
/** the content keys where a field differs from its library question (none = the same question) */
export function contentDiff(f: Partial<CustomRegistrationField>, q: LibraryQuestion): string[] {
  return CONTENT_KEYS.filter((k) => {
    // a key the field does not carry is taken from the library, not a change
    if (!(k in f)) return false;
    return norm((f as Record<string, unknown>)[k]) !== norm((q as unknown as Record<string, unknown>)[k]);
  });
}

/** a field with the library's content: the organizer's settings stay, the platform's text wins */
export function withLibraryContent(f: CustomRegistrationField, q: LibraryQuestion): CustomRegistrationField {
  const out: Record<string, unknown> = { ...f };
  for (const k of CONTENT_KEYS) delete out[k];
  return { ...(out as unknown as CustomRegistrationField), ...contentOf(q as unknown as CustomRegistrationField) };
}

export type EventLibrary = { standard: LibraryQuestion[]; event: LibraryQuestion[] };

/** every question an event may place: the standard set and the event's own */
export function libraryFor(eventId: string, eventQuestions: LibraryQuestion[]): EventLibrary {
  return {
    standard: STANDARD_QUESTIONS,
    event: eventQuestions.filter((q) => q.eventId === eventId),
  };
}

/**
 * The library question behind a placed field: a profile question by its profile key, else the
 * event's own question with that id. The runner card's fields are not
 * placed as questions (they are the standard set's switches).
 */
export function libraryOf(f: Pick<CustomRegistrationField, 'id' | 'profileKey'>, lib: EventLibrary): LibraryQuestion | null {
  if (f.profileKey) return lib.standard.find((q) => q.profileKey === f.profileKey) ?? null;
  return lib.event.find((q) => q.id === f.id) ?? null;
}

/** the field a library question becomes when it is put in the form */
export function fieldFromLibrary(q: LibraryQuestion, stepKey: string): CustomRegistrationField {
  return {
    ...contentOf(q as unknown as CustomRegistrationField),
    // a profile question gets an id of its own; the others keep the library id (their answers are
    // stored under it)
    id: q.profileKey ? `q-${q.profileKey}-${Date.now().toString(36)}` : q.id,
    label: q.label,
    type: q.type,
    isSensitive: q.isSensitive === true,
    required: false,
    stepKey,
    policy: 'CUSTOMIZABLE',
  };
}

export const scopeLabel: Record<QuestionScope, string> = { standard: 'ค่าเริ่มต้น', event: 'ของงานนี้' };

/* ------------------------------------------------------------------ */
/* Requests to the platform                                            */
/* ------------------------------------------------------------------ */

export const REQUEST_LIMITS = { purpose: 500, pendingPerEvent: 20 };

export type RequestInput = { kind: QuestionKind; label: string; options: string[]; descriptionTh?: string; purpose: string; changeOfId?: string };

const line = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .trim()
    .slice(0, max);

/** a request as the organizer sends it, checked (the page and the server use the same rules) */
export function checkRequest(raw: unknown): { ok: true; value: RequestInput } | { ok: false; error: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!isQuestionKind(r.kind)) return { ok: false, error: 'เลือกประเภทคำถามที่อยากได้' };
  const label = line(r.label, FORM_LIMITS.label);
  if (!label) return { ok: false, error: 'ใส่หัวข้อคำถาม' };
  const lower = label.toLowerCase();
  if (FORBIDDEN_QUESTION_WORDS.some((w) => lower.includes(w))) return { ok: false, error: `คำถาม "${label}" ขอข้อมูลที่ห้ามเก็บ (รหัสผ่าน บัตรชำระเงิน หรือรหัสลับ)` };
  const options = kindHasOptions(r.kind)
    ? [...new Set((Array.isArray(r.options) ? r.options : []).map((o) => line(o, FORM_LIMITS.option)).filter(Boolean))]
    : [];
  if (kindHasOptions(r.kind) && options.length === 0) return { ok: false, error: 'ใส่ตัวเลือกอย่างน้อย 1 ข้อ' };
  if (options.length > FORM_LIMITS.options) return { ok: false, error: `ใส่ตัวเลือกได้ไม่เกิน ${FORM_LIMITS.options} ข้อ` };
  const descriptionTh = line(r.descriptionTh, FORM_LIMITS.description);
  const purpose = String(r.purpose ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, REQUEST_LIMITS.purpose);
  if (!purpose) return { ok: false, error: 'บอกว่างานนี้ใช้คำตอบทำอะไร' };
  const changeOfId = typeof r.changeOfId === 'string' && r.changeOfId ? line(r.changeOfId, 60) : undefined;
  return { ok: true, value: { kind: r.kind, label, options, ...(descriptionTh ? { descriptionTh } : {}), purpose, ...(changeOfId ? { changeOfId } : {}) } };
}
