import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { CustomRegistrationField, GlobalFormFieldDef, LibraryQuestion, OrganizerFieldRequest, RaceEvent, UserAccount } from '../src/types';
import { isContentField } from '../src/data/registrationForm';
import { REQUEST_LIMITS, checkRequest, contentDiff, contentOf, libraryFor, libraryOf, starterQuestion, withLibraryContent, type EventLibrary } from '../src/data/questionLibrary';

/**
 * Registration questions owned by the Platform Owner (3 Dec 2026, docs/registration-form-editor-plan.md
 * section 11), the server side for organizers:
 *
 *  - the event's own questions (`event_questions`); the organizer's questions from before this
 *    change are moved there once, keeping their ids (answers are stored by id) and their places
 *  - the rule on saving a form draft: a question must come from the event's library and only its
 *    place, "บังคับตอบ", distances and "hidden" may differ; its text, kind and choices are the platform's
 *  - organizer requests for a new question or a change (`field_requests`), and cancelling one
 *
 * The Platform Owner's side (the request queue, making a question from a request) is not built yet.
 */

type Fail = { ok: false; status: number; error: string };

/* ------------------------------------------------------------------ */
/* The event's own questions                                           */
/* ------------------------------------------------------------------ */

/** the platform's starter questions (`global_fields`); each event holds its own copy */
function readStarters(db: DatabaseSync): GlobalFormFieldDef[] {
  return (db.prepare('SELECT detail_json FROM global_fields ORDER BY sort_order ASC, rowid ASC').all() as { detail_json: string }[]).map(
    (r) => JSON.parse(r.detail_json) as GlobalFormFieldDef
  );
}

function readOwn(db: DatabaseSync, eventId: string): LibraryQuestion[] {
  return (db.prepare('SELECT detail_json FROM event_questions WHERE event_id = ? ORDER BY sort_order ASC, rowid ASC').all(eventId) as { detail_json: string }[]).map(
    (r) => JSON.parse(r.detail_json) as LibraryQuestion
  );
}

/** every question the event may place */
export function eventLibrary(db: DatabaseSync, eventId: string): EventLibrary {
  return libraryFor(eventId, readOwn(db, eventId));
}

/** the fields an event holds anywhere, newest intent first: the draft, a timed publish, what runners
 *  answer now, then older versions */
function storedFields(ev: RaceEvent): CustomRegistrationField[] {
  const history = [...(ev.formVersionHistory ?? [])].reverse().flatMap((v) => v.fields ?? []);
  return [...(ev.formDraft?.fields ?? []), ...(ev.formSchedule?.snapshot.fields ?? []), ...(ev.customFields ?? []), ...history];
}

/**
 * Gives an event its own copy of the platform's starter questions (3 Dec 2026, user decision: no
 * shared set, "ย้ายคำถามในชุดกลางไปอยู่ในของงานนี้"). Same ids as before, so answers already given
 * still match. A question the event already holds is left as it is. Returns how many were added.
 */
export function seedStarterQuestions(db: DatabaseSync, ev: Pick<RaceEvent, 'id' | 'organizationId'>): number {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO event_questions (event_id, id, sort_order, detail_json, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  const now = new Date().toISOString();
  let n = 0;
  readStarters(db).forEach((gf, i) => {
    const q = starterQuestion(gf, ev, now);
    if (q && Number(insert.run(ev.id, q.id, 100 + i, JSON.stringify(q), now).changes) > 0) n += 1;
  });
  return n;
}

/**
 * Moves the event's questions that the library does not hold into the event's own library (the
 * move of 3 Dec 2026; also used for a copied event). A profile question stays in the standard set.
 * Nothing in the event itself changes. Returns how many questions were added.
 */
export function ensureEventQuestions(db: DatabaseSync, ev: RaceEvent, by = 'ย้ายจากฟอร์มเดิม', fields = storedFields(ev)): number {
  const lib = libraryFor(ev.id, readOwn(db, ev.id));
  const insert = db.prepare(
    'INSERT OR IGNORE INTO event_questions (event_id, id, sort_order, detail_json, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  const now = new Date().toISOString();
  const seen = new Set(lib.event.map((q) => q.id));
  let n = 0;
  for (const f of fields) {
    if (!f?.id || isContentField(f) || f.profileKey || seen.has(f.id)) continue;
    const q: LibraryQuestion = {
      ...contentOf(f),
      id: f.id,
      scope: 'event',
      eventId: ev.id,
      organizationId: ev.organizationId,
      createdAt: now,
      createdBy: by,
    };
    insert.run(ev.id, f.id, 500 + seen.size, JSON.stringify(q), now);
    seen.add(f.id);
    n += 1;
  }
  return n;
}

/** the move for every event, once per database (re-run after a demo reset). v2 (3 Dec 2026): the
 *  shared set is gone, so every event also gets its own copy of the starter questions */
export function migrateEventQuestions(db: DatabaseSync): number {
  const done = db.prepare("SELECT detail_json FROM platform_config WHERE key = 'migration_event_questions_v2'").get();
  if (done) return 0;
  let n = 0;
  let starters = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const r of db.prepare('SELECT detail_json FROM events').all() as { detail_json: string }[]) {
      const ev = JSON.parse(r.detail_json) as RaceEvent;
      // the event's own form first: a question it already holds under a starter's id keeps the
      // event's text (its answers were given to that text)
      n += ensureEventQuestions(db, ev);
      starters += seedStarterQuestions(db, ev);
    }
    db.prepare("INSERT OR REPLACE INTO platform_config (key, detail_json) VALUES ('migration_event_questions_v2', ?)").run(
      JSON.stringify({ at: new Date().toISOString(), moved: n, starters })
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  if (n) console.log(`[Kratai API] moved ${n} organizer questions into their events' question libraries`);
  return n;
}

/* ------------------------------------------------------------------ */
/* The rule on saving a form                                           */
/* ------------------------------------------------------------------ */

export const LIBRARY_ERRORS = {
  changed: 'ข้อความ ประเภท และตัวเลือกของคำถามแก้ได้โดยทีมแพลตฟอร์มเท่านั้น ใช้ "ขอเปลี่ยนแปลงคำถามนี้" แทน',
  unknown: 'ไม่พบคำถามนี้ในคลังคำถามของงาน เลือกจากคลังหรือขอคำถามใหม่จากทีมแพลตฟอร์ม',
  card: 'ช่องนี้อยู่ในการ์ดผู้สมัคร ตั้งค่าในชุดมาตรฐาน',
  heading: 'หัวข้อย่อยและข้อความอธิบายเพิ่มหรือแก้ไม่ได้แล้ว เอาออกได้อย่างเดียว',
};

/**
 * The questions of a form the organizer sends, matched to the library. `strict` (a draft the
 * organizer saves): a question whose text, kind or choices differ from the library is refused (403),
 * one the library does not hold is not found (404), a new or changed heading / note is refused.
 * Not strict (publishing a draft, a timed publish, an older version brought back): the library's
 * text replaces what the form held, so a change the platform made goes out with the next publish.
 * The organizer's settings are kept; normalizeForm checks the rest afterwards.
 */
export function matchLibrary(
  raw: unknown,
  lib: EventLibrary,
  known: CustomRegistrationField[],
  strict: boolean
): { ok: true; fields: unknown } | Fail {
  if (!Array.isArray(raw)) return { ok: true, fields: raw };
  const out: unknown[] = [];
  for (const item of raw as Record<string, unknown>[]) {
    const f = (item ?? {}) as unknown as CustomRegistrationField;
    if (f.type === 'heading' || f.type === 'note') {
      // the organizer's headings and notes from before stay as they were; no new ones
      if (strict && !known.some((k) => k.id === f.id && k.type === f.type && k.label === f.label)) return { ok: false, status: 403, error: LIBRARY_ERRORS.heading };
      out.push(item);
      continue;
    }
    if (lib.standard.some((q) => q.standardKey && q.id === f.id)) return { ok: false, status: 400, error: LIBRARY_ERRORS.card };
    const q = libraryOf({ id: String(f.id ?? ''), profileKey: f.profileKey }, lib);
    if (!q) return { ok: false, status: 404, error: LIBRARY_ERRORS.unknown };
    if (strict && contentDiff(f, q).length > 0) return { ok: false, status: 403, error: LIBRARY_ERRORS.changed };
    out.push(withLibraryContent(f, q));
  }
  return { ok: true, fields: out };
}

/* ------------------------------------------------------------------ */
/* Requests to the platform                                            */
/* ------------------------------------------------------------------ */

export interface QuestionDeps {
  db: DatabaseSync;
  sessionUser: (req: Request) => UserAccount | null;
  /** owner / event manager of the event's organization (event assignment honoured) */
  canEdit: (user: UserAccount | null, ev: RaceEvent) => boolean;
  audit: (user: UserAccount | null, ev: RaceEvent, summary: string, detail: string) => void;
  stamp: () => string;
  reply: (res: Response, userId: string, extra: Record<string, unknown>) => void;
}

function readEvent(db: DatabaseSync, id: string): RaceEvent | null {
  const row = db.prepare('SELECT detail_json FROM events WHERE id = ?').get(id) as { detail_json: string } | undefined;
  return row ? (JSON.parse(row.detail_json) as RaceEvent) : null;
}

function readRequests(db: DatabaseSync, eventId: string): OrganizerFieldRequest[] {
  return (db.prepare('SELECT detail_json FROM field_requests WHERE event_id = ?').all(eventId) as { detail_json: string }[]).map(
    (r) => JSON.parse(r.detail_json) as OrganizerFieldRequest
  );
}

const sameText = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

export function registerQuestionRoutes(app: Express, deps: QuestionDeps): void {
  const { db } = deps;

  /** the event, and the signed-in organizer who may change its form */
  const gate = (req: Request, res: Response): { ev: RaceEvent; user: UserAccount } | null => {
    const user = deps.sessionUser(req);
    const ev = readEvent(db, String(req.params.id));
    if (!ev) {
      res.status(404).json({ ok: false, error: 'ไม่พบงานวิ่ง' });
      return null;
    }
    if (!user || !deps.canEdit(user, ev)) {
      res.status(403).json({ ok: false, error: 'เฉพาะเจ้าขององค์กรหรือผู้จัดการงานที่ดูแลงานนี้จึงส่งคำขอคำถามได้' });
      return null;
    }
    return { ev, user };
  };

  app.post('/api/events/:id/question-requests', (req, res) => {
    const g = gate(req, res);
    if (!g) return;
    const { ev, user } = g;
    const checked = checkRequest(req.body);
    if (!checked.ok) return res.status(400).json({ ok: false, error: checked.error });
    const v = checked.value;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (v.changeOfId) {
        ensureEventQuestions(db, ev);
        const lib = eventLibrary(db, ev.id);
        const known = [...lib.standard, ...lib.event].some((q) => q.id === v.changeOfId);
        if (!known) {
          db.exec('ROLLBACK');
          return res.status(404).json({ ok: false, error: 'ไม่พบคำถามที่ขอเปลี่ยนในคลังของงานนี้' });
        }
      }
      const waiting = readRequests(db, ev.id).filter((r) => r.status === 'pending');
      if (waiting.some((r) => sameText(r.requestedLabelTh, v.label) && (r.changeOfId ?? '') === (v.changeOfId ?? ''))) {
        db.exec('ROLLBACK');
        return res.status(409).json({ ok: false, error: `คำขอ "${v.label}" รอทีมแพลตฟอร์มอยู่แล้ว` });
      }
      if (waiting.length >= REQUEST_LIMITS.pendingPerEvent) {
        db.exec('ROLLBACK');
        return res.status(409).json({ ok: false, error: `งานนี้มีคำขอที่รออยู่ ${REQUEST_LIMITS.pendingPerEvent} รายการแล้ว รอผลก่อนหรือยกเลิกบางรายการ` });
      }
      const cnt = (db.prepare('SELECT COUNT(*) AS cnt FROM field_requests').get() as { cnt: number }).cnt;
      let code = `REQ-Q-${String(cnt + 1).padStart(4, '0')}`;
      for (let i = 2; db.prepare('SELECT 1 FROM field_requests WHERE request_code = ?').get(code); i++) code = `REQ-Q-${String(cnt + i).padStart(4, '0')}`;
      const now = deps.stamp();
      const reqRow: OrganizerFieldRequest = {
        id: `freq-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        requestCode: code,
        organizationId: ev.organizationId,
        eventId: ev.id,
        requestedByName: user.fullNameTh,
        requestedById: user.id,
        requestedLabelTh: v.label,
        requestedFieldKey: '',
        inputType: v.kind === 'checkbox' ? 'multiselect' : v.kind,
        kind: v.kind,
        targetStepKey: 'core',
        required: false,
        isSensitive: false,
        ...(v.options.length ? { options: v.options } : {}),
        ...(v.descriptionTh ? { descriptionTh: v.descriptionTh } : {}),
        ...(v.changeOfId ? { changeOfId: v.changeOfId } : {}),
        reasonNote: v.purpose,
        status: 'pending',
        createdAt: now,
      };
      db.prepare(
        'INSERT INTO field_requests (id, sort_order, request_code, organization_id, event_id, status, created_at, detail_json) VALUES (?, 1, ?, ?, ?, ?, ?, ?)'
      ).run(reqRow.id, reqRow.requestCode, reqRow.organizationId, reqRow.eventId, reqRow.status, reqRow.createdAt, JSON.stringify(reqRow));
      deps.audit(
        user,
        ev,
        `${v.changeOfId ? 'ขอเปลี่ยนคำถาม' : 'ขอคำถามใหม่'}จากทีมแพลตฟอร์ม งาน ${ev.code} (${code})`,
        `${v.label} · ${v.kind}${v.options.length ? ` · ${v.options.length} ตัวเลือก` : ''} · ใช้เพื่อ: ${v.purpose.slice(0, 120)}`
      );
      db.exec('COMMIT');
      return deps.reply(res, user.id, { requestId: reqRow.id });
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* already rolled back */
      }
      throw err;
    }
  });

  app.post('/api/events/:id/question-requests/:rid/cancel', (req, res) => {
    const g = gate(req, res);
    if (!g) return;
    const { ev, user } = g;
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare('SELECT detail_json FROM field_requests WHERE id = ? AND event_id = ?').get(String(req.params.rid), ev.id) as
        | { detail_json: string }
        | undefined;
      if (!row) {
        db.exec('ROLLBACK');
        return res.status(404).json({ ok: false, error: 'ไม่พบคำขอนี้ในงานนี้' });
      }
      const r = JSON.parse(row.detail_json) as OrganizerFieldRequest;
      if (r.status !== 'pending') {
        db.exec('ROLLBACK');
        return res.status(409).json({ ok: false, error: 'คำขอนี้ไม่ได้รออยู่แล้ว ยกเลิกไม่ได้' });
      }
      const next: OrganizerFieldRequest = { ...r, status: 'cancelled', cancelledAt: deps.stamp(), cancelledByName: user.fullNameTh };
      db.prepare('UPDATE field_requests SET status = ?, detail_json = ? WHERE id = ?').run(next.status, JSON.stringify(next), r.id);
      deps.audit(user, ev, `ยกเลิกคำขอคำถาม ${r.requestCode} งาน ${ev.code}`, r.requestedLabelTh);
      db.exec('COMMIT');
      return deps.reply(res, user.id, {});
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* already rolled back */
      }
      throw err;
    }
  });
}
