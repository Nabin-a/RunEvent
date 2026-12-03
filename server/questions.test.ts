/*
 * Registration questions owned by the Platform Owner (3 Dec 2026, docs/registration-form-editor-plan.md
 * section 11, TODO 1.13): the organizer places questions from the library and asks the platform for
 * new ones; the server refuses a question whose text, kind or choices were changed, a question from
 * another event, and requests from people who may not change the event's form.
 *
 * Starts the real API on a throw-away database (data/<random>.sqlite, seeded) with the sandbox
 * tools off, as in production.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { formFlowOf } from '../src/data/formFlow';
import { libraryFor, libraryOf, contentDiff } from '../src/data/questionLibrary';
import { matchLibrary } from './questions';
import type { CustomRegistrationField, GlobalFormFieldDef, LibraryQuestion, RaceEvent } from '../src/types';

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const DB_NAME = `questions-test-${process.pid}-${Date.now()}.sqlite`;
const DB_PATH = path.resolve(process.cwd(), 'data', DB_NAME);
let server: ChildProcess;

type Json = Record<string, any>;
async function call(method: string, url: string, body?: unknown, cookie?: string | null): Promise<{ status: number; body: Json; cookie: string | null }> {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Json, cookie: setCookie ? setCookie.split(';')[0] : null };
}
async function signIn(email: string): Promise<{ cookie: string; body: Json }> {
  const r = await call('POST', '/api/auth/login', { email, password: 'demo1234' });
  assert.equal(r.status, 200, `sign-in ${email}: ${JSON.stringify(r.body)}`);
  return { cookie: r.cookie!, body: r.body };
}

before(async () => {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, API_PORT: String(PORT), API_HOST: '127.0.0.1', KRATAI_DB_FILENAME: DB_NAME, ENABLE_SANDBOX_TOOLS: '0', SERVE_STATIC: '0', ADMIN_HOST: '' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('API did not start');
});

after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await exited;
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(DB_PATH + suffix, { force: true });
    } catch {
      // data/ is not committed
    }
  }
});

const OWNER = 'tantawan.owner@demo.kratai.local'; // owner of org-lanna
const MANAGER = 'phakin.manager@demo.kratai.local'; // event manager of org-lanna, two events assigned
const RUNNER = 'kanpitcha.runner@demo.kratai.local';
const NAN = 'evt-doisuthep-2026'; // org-lanna, questions made before 3 Dec 2026; the manager is assigned
const CLOSING = 'evt-oldmoat-2026'; // org-lanna, not assigned to the manager
const PROMTHEP = 'evt-promthep-2026'; // org-andaman

const evOf = (state: Json, id: string) => state.events.find((e: RaceEvent) => e.id === id) as RaceEvent;
const formOf = (ev: RaceEvent, fields: CustomRegistrationField[] = ev.customFields ?? []) => ({
  form: { fields, flow: formFlowOf(ev), maxEntries: ev.maxEntriesPerOrder ?? 10, standard: ev.formStandardFields ?? {} },
});

test('the organizer questions from before moved into their event library, ids kept', async () => {
  const owner = await signIn(OWNER);
  const s = owner.body.state;
  const nan = evOf(s, NAN);
  const own: LibraryQuestion[] = s.eventQuestions.filter((q: LibraryQuestion) => q.eventId === NAN);
  const lib = libraryFor(NAN, s.eventQuestions);
  for (const f of nan.customFields ?? []) {
    if (f.type === 'heading' || f.type === 'note') continue;
    const q = libraryOf(f, lib);
    assert.ok(q, `${f.id} is in the library`);
    assert.deepEqual(contentDiff(f, q!), [], `${f.id} keeps its text, kind and choices`);
  }
  assert.ok(own.length > 0);
  // no shared set (3 Dec 2026): every event holds its own copy of the platform's starter questions
  const starters = (s.globalFields as GlobalFormFieldDef[]).filter((g) => g.categoryTag !== 'system').map((g) => g.id);
  assert.ok(starters.length > 0);
  for (const id of starters) {
    const q = own.find((x) => x.id === id);
    assert.ok(q, `${id} is one of nan's own questions`);
    assert.equal(q!.scope, 'event');
  }
  assert.ok(!(s.eventQuestions as LibraryQuestion[]).some((x) => (x.scope as string) === 'central'));
  // every answered question of the organization's events can still be read from the library
  for (const r of s.registrations as Json[]) {
    const ev = evOf(s, r.eventId);
    if (!ev) continue;
    const evLib = libraryFor(ev.id, s.eventQuestions);
    for (const id of Object.keys(r.customAnswers ?? {})) {
      const f = [...(ev.customFields ?? []), ...(ev.formVersionHistory ?? []).flatMap((v) => v.fields ?? [])].find((x) => x.id === id);
      if (!f || f.type === 'heading' || f.type === 'note') continue;
      assert.ok(libraryOf(f, evLib), `answered ${ev.id}/${id} is in the library`);
    }
  }
  // a manager gets the questions of the events they look after only (one organization)
  const manager = await signIn(MANAGER);
  const mine = manager.body.state.eventQuestions as LibraryQuestion[];
  assert.ok(mine.length > 0);
  assert.ok(mine.every((q) => q.organizationId === 'org-lanna' && ['evt-doisuthep-2026', 'evt-pingnight-2027'].includes(q.eventId!)));
  const runner = await signIn(RUNNER);
  assert.deepEqual(runner.body.state.eventQuestions, []);
});

test('the organizer may reorder, require and limit questions to distances', async () => {
  const owner = await signIn(OWNER);
  const nan = evOf(owner.body.state, NAN);
  const fields = [...(nan.customFields ?? [])];
  const qi = fields.findIndex((f) => f.type !== 'heading' && f.type !== 'note');
  const moved = { ...fields[qi], required: !fields[qi].required, categoryCodes: [nan.categories[0].code] };
  const next = [...fields.slice(0, qi), ...fields.slice(qi + 1), moved];
  const r = await call('POST', `/api/events/${NAN}/form/draft`, formOf(nan, next), owner.cookie);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const saved = evOf(r.body.state, NAN).formDraft!;
  const back = saved.fields.find((f) => f.id === moved.id)!;
  assert.equal(back.required, moved.required);
  assert.deepEqual(back.categoryCodes, moved.categoryCodes);
  assert.equal(back.label, fields[qi].label);
  assert.equal(saved.fields[saved.fields.length - 1].id, moved.id);
  // a library question removed from the form (nobody answered it in the seed)
  const r2 = await call('POST', `/api/events/${NAN}/form/discard`, {}, owner.cookie);
  assert.equal(r2.status, 200);
});

test('text, kind and choices of a question cannot be changed by the organizer', async () => {
  const owner = await signIn(OWNER);
  const nan = evOf(owner.body.state, NAN);
  const fields = nan.customFields ?? [];
  const choice = fields.find((f) => f.options && f.options.length > 1)!;
  const text = fields.find((f) => f.type === 'text')!;
  const tries: [string, CustomRegistrationField[]][] = [
    ['label', fields.map((f) => (f.id === text.id ? { ...f, label: `${f.label} (แก้)` } : f))],
    ['options', fields.map((f) => (f.id === choice.id ? { ...f, options: [...(f.options ?? []), 'ตัวเลือกใหม่'] } : f))],
    ['type', fields.map((f) => (f.id === text.id ? { ...f, type: 'textarea' as const } : f))],
    ['help', fields.map((f) => (f.id === text.id ? { ...f, descriptionTh: 'คำอธิบายที่ผู้จัดพิมพ์เอง' } : f))],
    ['sensitive', fields.map((f) => (f.id === text.id ? { ...f, isSensitive: !f.isSensitive } : f))],
  ];
  for (const [what, next] of tries) {
    const r = await call('POST', `/api/events/${NAN}/form/draft`, formOf(nan, next), owner.cookie);
    assert.equal(r.status, 403, `${what}: ${JSON.stringify(r.body)}`);
  }
  // a brand-new question written by the organizer
  const own: CustomRegistrationField = { id: 'q-made-by-organizer', label: 'คำถามที่ผู้จัดเขียนเอง', type: 'text', required: false, isSensitive: false, stepKey: 'core', policy: 'CUSTOMIZABLE' };
  const r1 = await call('POST', `/api/events/${NAN}/form/draft`, formOf(nan, [...fields, own]), owner.cookie);
  assert.equal(r1.status, 404, JSON.stringify(r1.body));
  // a new heading
  const head: CustomRegistrationField = { ...own, id: 'sec-new', type: 'heading', label: 'หัวข้อใหม่' };
  const r2 = await call('POST', `/api/events/${NAN}/form/draft`, formOf(nan, [...fields, head]), owner.cookie);
  assert.equal(r2.status, 403, JSON.stringify(r2.body));
  assert.equal(evOf(r2.body.state ?? owner.body.state, NAN).formDraft, undefined);
});

test('a question of another event is not found, another organization is refused', async () => {
  const owner = await signIn(OWNER);
  const s = owner.body.state;
  const nan = evOf(s, NAN);
  // a copy of another event: its questions get new ids and belong to the copy only
  const dup = await call('POST', `/api/events/${CLOSING}/duplicate`, {}, owner.cookie);
  assert.equal(dup.status, 200, JSON.stringify(dup.body));
  const copy = (dup.body.state.events as RaceEvent[]).find((e) => !s.events.some((x: RaceEvent) => x.id === e.id))!;
  assert.ok(copy, 'the copy is made');
  const other = (copy.customFields ?? []).find((f) => f.type !== 'heading' && f.type !== 'note')!;
  assert.ok(dup.body.state.eventQuestions.some((q: LibraryQuestion) => q.eventId === copy.id && q.id === other.id), 'the copy has its own questions');
  const r = await call('POST', `/api/events/${NAN}/form/draft`, formOf(nan, [...(nan.customFields ?? []), other]), owner.cookie);
  assert.equal(r.status, 404, JSON.stringify(r.body));
  // the manager belongs to org-lanna only: another organization's event is refused
  const prom = evOf(s, PROMTHEP);
  const manager = await signIn(MANAGER);
  const r2 = await call('POST', `/api/events/${PROMTHEP}/form/draft`, formOf(prom), manager.cookie);
  assert.equal(r2.status, 403);
  const r3 = await call('POST', `/api/events/${PROMTHEP}/question-requests`, { kind: 'text', label: 'ทดสอบ', purpose: 'ทดสอบ' }, manager.cookie);
  assert.equal(r3.status, 403);
  // a question of another organization's event on the manager's own event: not found
  const promQ = (prom.customFields ?? [])[0];
  const ds = evOf(manager.body.state, NAN);
  const own = (s.eventQuestions as LibraryQuestion[]).filter((q) => q.eventId === PROMTHEP);
  if (own.some((q) => q.id === promQ.id) && !(s.eventQuestions as LibraryQuestion[]).some((q) => q.eventId === NAN && q.id === promQ.id)) {
    const r4 = await call('POST', `/api/events/${NAN}/form/draft`, formOf(ds, [...(ds.customFields ?? []), { ...promQ, id: promQ.id }]), manager.cookie);
    assert.equal(r4.status, 404);
  }
});

test('requests: send, duplicate, cancel, and who may send', async () => {
  const owner = await signIn(OWNER);
  const body = { kind: 'select', label: 'ขนาดรองเท้าวิ่ง (EU)', options: ['39', '40', '41', '40'], descriptionTh: 'ใช้จัดรองเท้า', purpose: 'ผู้สนับสนุนมอบรองเท้าให้ผู้สมัคร' };
  const r = await call('POST', `/api/events/${NAN}/question-requests`, body, owner.cookie);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const made = r.body.state.fieldRequests.find((x: Json) => x.id === r.body.requestId);
  assert.equal(made.status, 'pending');
  assert.equal(made.kind, 'select');
  assert.deepEqual(made.options, ['39', '40', '41']);
  assert.equal(made.requestedByName, owner.body.user.fullNameTh);

  const dup = await call('POST', `/api/events/${NAN}/question-requests`, { ...body, label: '  ขนาดรองเท้าวิ่ง  (EU) ' }, owner.cookie);
  assert.equal(dup.status, 409);

  for (const bad of [
    { ...body, kind: 'date' },
    { ...body, label: '' },
    { ...body, options: [] },
    { ...body, purpose: ' ' },
    { ...body, label: 'รหัสผ่าน LINE' },
  ]) {
    const x = await call('POST', `/api/events/${NAN}/question-requests`, bad, owner.cookie);
    assert.equal(x.status, 400, JSON.stringify(bad));
  }
  const unknown = await call('POST', `/api/events/${NAN}/question-requests`, { ...body, label: 'เปลี่ยนตัวเลือก', changeOfId: 'q-not-here' }, owner.cookie);
  assert.equal(unknown.status, 404);
  const change = await call('POST', `/api/events/${NAN}/question-requests`, { ...body, label: 'เปลี่ยนตัวเลือก', changeOfId: 'cf_blood' }, owner.cookie);
  assert.equal(change.status, 200, JSON.stringify(change.body));

  // signed out, a runner, a manager of other events
  assert.equal((await call('POST', `/api/events/${NAN}/question-requests`, body)).status, 403);
  const runner = await signIn(RUNNER);
  assert.equal((await call('POST', `/api/events/${NAN}/question-requests`, body, runner.cookie)).status, 403);
  const manager = await signIn(MANAGER);
  assert.equal((await call('POST', `/api/events/${CLOSING}/question-requests`, { ...body, label: 'อื่น' }, manager.cookie)).status, 403);
  // the assigned manager may send one
  const fromManager = await call('POST', `/api/events/${NAN}/question-requests`, { ...body, label: 'คำขอจากผู้จัดการงาน' }, manager.cookie);
  assert.equal(fromManager.status, 200, JSON.stringify(fromManager.body));

  // cancel: only while waiting, only on its own event
  assert.equal((await call('POST', `/api/events/${CLOSING}/question-requests/${made.id}/cancel`, {}, owner.cookie)).status, 404);
  const c = await call('POST', `/api/events/${NAN}/question-requests/${made.id}/cancel`, {}, owner.cookie);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.state.fieldRequests.find((x: Json) => x.id === made.id).status, 'cancelled');
  assert.equal((await call('POST', `/api/events/${NAN}/question-requests/${made.id}/cancel`, {}, owner.cookie)).status, 409);
  // the same request may be sent again once cancelled
  assert.equal((await call('POST', `/api/events/${NAN}/question-requests`, body, owner.cookie)).status, 200);
});

test('the older ways to write questions are closed', async () => {
  const owner = await signIn(OWNER);
  const old = await call('POST', '/api/form-builder/field-requests', { organizationId: 'org-lanna', eventId: NAN, status: 'approved' }, owner.cookie);
  assert.equal(old.status, 410);
  const tpl = await call('PATCH', `/api/events/${NAN}`, { templateId: 'tpl-funrun' }, owner.cookie);
  assert.equal(tpl.status, 410);
  const cf = await call('PATCH', `/api/events/${NAN}`, { customFields: [] }, owner.cookie);
  assert.equal(cf.status, 410);
});

test('matchLibrary: the library text wins when not strict', () => {
  const q: LibraryQuestion = { id: 'q1', scope: 'event', eventId: 'e', label: 'คำถามใหม่จากแพลตฟอร์ม', type: 'radio', options: ['ก', 'ข'], isSensitive: false };
  const lib = { standard: [], event: [q] };
  const old: CustomRegistrationField = { id: 'q1', label: 'ข้อความเดิม', type: 'radio', options: ['ก'], required: true, isSensitive: false, stepKey: 'core', policy: 'CUSTOMIZABLE' };
  const loose = matchLibrary([old], lib, [], false);
  assert.ok(loose.ok);
  const [f] = (loose as { fields: CustomRegistrationField[] }).fields;
  assert.equal(f.label, q.label);
  assert.deepEqual(f.options, q.options);
  assert.equal(f.required, true);
  const strict = matchLibrary([old], lib, [], true);
  assert.equal(strict.ok, false);
  assert.equal((strict as { status: number }).status, 403);
});
