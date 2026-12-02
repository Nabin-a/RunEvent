/*
 * Shirt size sets (1 Dec 2026, docs/size-sets-plan.md).
 *
 * Starts the real API on a throw-away database (data/<random>.sqlite, seeded with the usual test
 * accounts, sandbox tools off) and checks that a library belongs to its own organization, that an
 * event's sets keep the server's own count of shirts taken, and that booking takes and gives back
 * a shirt of the right set and size.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 3990 + Math.floor(Math.random() * 9);
const BASE = `http://127.0.0.1:${PORT}`;
const DB_NAME = `shirt-sets-test-${process.pid}-${Date.now()}.sqlite`;
const DB_PATH = path.resolve(process.cwd(), 'data', DB_NAME);
let server: ChildProcess;

type Json = Record<string, any>;
interface Reply {
  status: number;
  body: Json;
  cookie: string | null;
}

async function call(method: string, url: string, body?: unknown, cookie?: string | null): Promise<Reply> {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return {
    status: res.status,
    body: (await res.json().catch(() => ({}))) as Json,
    cookie: setCookie ? setCookie.split(';')[0] : null,
  };
}

async function signIn(email: string): Promise<{ cookie: string; body: Json }> {
  const r = await call('POST', '/api/auth/login', { email, password: 'demo1234' });
  assert.equal(r.status, 200, `sign-in ${email}: ${JSON.stringify(r.body)}`);
  return { cookie: r.cookie!, body: r.body };
}

before(async () => {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: {
      ...process.env,
      API_PORT: String(PORT),
      API_HOST: '127.0.0.1',
      KRATAI_DB_FILENAME: DB_NAME,
      ENABLE_SANDBOX_TOOLS: '0',
      SERVE_STATIC: '0',
      ADMIN_HOST: '',
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i += 1) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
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
      // leave it; data/ is not committed
    }
  }
});

const OWNER = 'tantawan.owner@demo.kratai.local'; // owner of org-andaman and org-lanna
const MANAGER = 'phakin.manager@demo.kratai.local'; // event manager of org-lanna only
const RUNNER = 'kanpitcha.runner@demo.kratai.local';
const EVENT = 'evt-krabi-ao-nang-2027'; // org-andaman
const CAT_5K = 'cat-kbi-5k';
const CAT_10K = 'cat-kbi-10k';

const libSet = (id: string, name: string, type: string, sizes: [string, number, number][]) => ({
  id,
  name,
  type,
  unit: 'inch',
  sizes: sizes.map(([code, chest, length]) => ({ code, chest, length })),
});

const eventSets = (menM: number, extra: Json = {}) => [
  {
    id: 'ev-men',
    fromSetId: 'lib-men',
    name: 'เสื้อวิ่งผู้ชาย',
    type: 'men',
    unit: 'inch',
    categoryIds: [CAT_5K, CAT_10K],
    sizes: [
      { code: 'M', chest: 38, length: 27, total: menM, reservedOrConfirmed: 99 },
      { code: 'L', chest: 40, length: 28, total: 0 },
    ],
    ...extra,
  },
  {
    id: 'ev-kids',
    name: 'เสื้อเด็ก',
    type: 'kids',
    unit: 'cm',
    categoryIds: [CAT_10K],
    sizes: [{ code: '120', chest: 70, length: 50, total: 5 }],
  },
];

const booking = (shirtSetId: string, shirtSize: string, categoryId = CAT_5K) => ({
  id: `shirt-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  eventId: EVENT,
  categoryId,
  buyerName: 'กานต์พิชชา',
  participantNameTh: 'กานต์พิชชา วัฒนากูล',
  participantNameEn: 'Kanpitcha Wattanakul',
  phone: '0814429910',
  forFriend: false,
  emergencyContact: 'วีระ 0891102211',
  shirtSize,
  shirtSetId,
  kitDeliveryMethod: 'pickup_at_expo',
  participantSnapshot: { firstNameEn: 'Kanpitcha', lastNameEn: 'Wattanakul', dateOfBirth: '1994-05-14' },
  marketingConsent: false,
  simulateImmediateWebhook: false,
  acceptedRules: true,
  acceptedPaymentTermsVersion: 'v1',
  acceptedPrivacyVersion: 'v1',
});

const menM = (state: Json) =>
  state.events.find((e: Json) => e.id === EVENT).shirtSets.find((s: Json) => s.id === 'ev-men').sizes.find((z: Json) => z.code === 'M');

test('a size library belongs to its own organization and is not public', async () => {
  const owner = await signIn(OWNER);
  const saved = await call(
    'PUT',
    '/api/organizations/org-andaman/size-sets',
    { sets: [libSet('lib-men', 'เสื้อวิ่งผู้ชาย', 'men', [['M', 38, 27], ['L', 40, 28]])] },
    owner.cookie
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const mine = saved.body.state.organizations.find((o: Json) => o.id === 'org-andaman');
  assert.equal(mine.sizeSets.length, 1);

  // an event manager of another organization, a runner and a guest cannot change it
  const manager = await signIn(MANAGER);
  for (const cookie of [manager.cookie, (await signIn(RUNNER)).cookie, null]) {
    const r = await call('PUT', '/api/organizations/org-andaman/size-sets', { sets: [] }, cookie);
    assert.equal(r.status, 403);
  }
  // a guest sees the organizer, not its library
  const guest = await call('GET', '/api/bootstrap');
  const pub = guest.body.state.organizations.find((o: Json) => o.id === 'org-andaman');
  assert.ok(pub);
  assert.equal(pub.sizeSets, undefined);

  // a bad set is refused with a reason
  const dup = await call(
    'PUT',
    '/api/organizations/org-andaman/size-sets',
    { sets: [libSet('lib-x', 'ชุดซ้ำ', 'men', [['M', 38, 27], ['m', 40, 28]])] },
    owner.cookie
  );
  assert.equal(dup.status, 400);
  const custom = await call('PUT', '/api/organizations/org-andaman/size-sets', { sets: [libSet('lib-y', 'ชุดใหม่', 'custom', [['M', 1, 1]])] }, owner.cookie);
  assert.equal(custom.status, 400, 'a custom type needs its own name');
});

test("an event's sets keep the server's count and take only this organization's library", async () => {
  const owner = await signIn(OWNER);
  const saved = await call('PUT', `/api/events/${EVENT}/shirt-sets`, { sets: eventSets(1) }, owner.cookie);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(menM(saved.body.state).reservedOrConfirmed, 0, 'taken comes from the entries, not the page');

  const foreign = await call(
    'PUT',
    `/api/events/${EVENT}/shirt-sets`,
    { sets: eventSets(1, { id: 'ev-other', fromSetId: 'lib-of-someone-else' }) },
    owner.cookie
  );
  assert.equal(foreign.status, 400);
  const badDistance = await call('PUT', `/api/events/${EVENT}/shirt-sets`, { sets: eventSets(1, { categoryIds: ['cat-not-here'] }) }, owner.cookie);
  assert.equal(badDistance.status, 400);

  const manager = await signIn(MANAGER);
  const r = await call('PUT', `/api/events/${EVENT}/shirt-sets`, { sets: eventSets(5) }, manager.cookie);
  assert.equal(r.status, 403);
});

test('booking takes a shirt of the chosen set and size, and gives it back', async () => {
  const owner = await signIn(OWNER);
  const runner = await signIn(RUNNER);

  // the kids set is not offered for 5 km; a size missing from the set; a size with none left
  assert.equal((await call('POST', '/api/registrations', booking('ev-kids', '120'), runner.cookie)).status, 400);
  assert.equal((await call('POST', '/api/registrations', booking('ev-men', 'XXL'), runner.cookie)).status, 400);
  assert.equal((await call('POST', '/api/registrations', booking('ev-men', 'L'), runner.cookie)).status, 409);

  const ok = await call('POST', '/api/registrations', booking('ev-men', 'M'), runner.cookie);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.reg.shirtSetId, 'ev-men');
  assert.equal(ok.body.reg.shirtSetName, 'เสื้อวิ่งผู้ชาย', 'the name is the server copy');
  assert.equal(menM(ok.body.state).reservedOrConfirmed, 1);

  // the organizer cannot drop below what is taken, nor remove a set or size that holds a booking
  assert.equal((await call('PUT', `/api/events/${EVENT}/shirt-sets`, { sets: eventSets(0) }, owner.cookie)).status, 409);
  assert.equal((await call('PUT', `/api/events/${EVENT}/shirt-sets`, { sets: [eventSets(1)[1]] }, owner.cookie)).status, 409);

  // giving the place back gives the shirt back
  const back = await call('POST', `/api/registrations/${ok.body.reg.id}/cancel-hold`, {}, runner.cookie);
  assert.equal(back.status, 200, JSON.stringify(back.body));
  const now = await call('GET', '/api/bootstrap', undefined, owner.cookie);
  assert.equal(menM(now.body.state).reservedOrConfirmed, 0);
});

test("an event with no sets of its own offers the organization's default sets, on its own stock", async () => {
  const owner = await signIn(OWNER);
  const runner = await signIn(RUNNER);
  const EV = 'evt-state-almost'; // org-andaman, no sets of its own; stock S/M/L/XL
  const lib = [
    { ...libSet('lib-men', 'เสื้อวิ่งผู้ชาย', 'men', [['M', 38, 27], ['L', 40, 28]]), isDefault: true },
    { ...libSet('lib-kids', 'เสื้อเด็ก', 'kids', [['120', 70, 50]]), isDefault: true },
    libSet('lib-other', 'ชุดไม่ใช่ค่าเริ่มต้น', 'women', [['M', 36, 25]]),
  ];
  assert.equal((await call('PUT', '/api/organizations/org-andaman/size-sets', { sets: lib }, owner.cookie)).status, 200);

  // the guest sees the default sets on the event, not the library itself
  const guest = await call('GET', '/api/bootstrap');
  const ev = guest.body.state.events.find((e: Json) => e.id === EV);
  assert.deepEqual(ev.defaultSizeSets.map((s: Json) => s.id), ['lib-men', 'lib-kids']);

  const book = (setId: string, size: string) => ({ ...booking(setId, size, 'cat-almost-5k'), eventId: EV });
  // not a default set; a size the default set lacks; a size the event has no shirts of
  assert.equal((await call('POST', '/api/registrations', book('lib-other', 'M'), runner.cookie)).status, 400);
  assert.equal((await call('POST', '/api/registrations', book('lib-men', 'S'), runner.cookie)).status, 400);
  assert.equal((await call('POST', '/api/registrations', book('lib-kids', '120'), runner.cookie)).status, 400);

  const before = guest.body.state.events.find((e: Json) => e.id === EV).shirtStocks.find((s: Json) => s.size === 'M').reservedOrConfirmed;
  const ok = await call('POST', '/api/registrations', book('lib-men', 'M'), runner.cookie);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.reg.shirtSetName, 'เสื้อวิ่งผู้ชาย');
  assert.equal(ok.body.reg.shirtSetTypeLabel, 'ผู้ชาย');
  // the shirt comes off the event's own pool
  const after = ok.body.state.events.find((e: Json) => e.id === EV).shirtStocks.find((s: Json) => s.size === 'M').reservedOrConfirmed;
  assert.equal(after, before + 1);
  assert.equal((await call('POST', `/api/registrations/${ok.body.reg.id}/cancel-hold`, {}, runner.cookie)).status, 200);
});

test("the Finisher shirt keeps its own sets, separate from the race shirt and without stock", async () => {
  const owner = await signIn(OWNER);
  const fin = [{ id: 'fin-1', fromSetId: 'lib-men', name: 'Finisher ชาย', type: 'men', unit: 'inch', sizes: [{ code: 'M', chest: 38, length: 27, total: 50, reservedOrConfirmed: 7 }] }];
  const ok = await call('PUT', `/api/events/${EVENT}/finisher-sets`, { sets: fin }, owner.cookie);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const ev = ok.body.state.events.find((e: Json) => e.id === EVENT);
  assert.deepEqual(ev.finisherSets.map((s: Json) => s.name), ['Finisher ชาย']);
  assert.equal(ev.finisherSets[0].sizes[0].total, 0, 'no stock for the Finisher shirt');
  assert.ok(ev.shirtSets.every((s: Json) => s.id !== 'fin-1'), 'the race shirt sets are untouched');

  // another organization's set, a stranger, and an empty list (back to the standard tabs)
  assert.equal((await call('PUT', `/api/events/${EVENT}/finisher-sets`, { sets: [{ ...fin[0], id: 'fin-2', fromSetId: 'lib-of-someone-else' }] }, owner.cookie)).status, 400);
  assert.equal((await call('PUT', `/api/events/${EVENT}/finisher-sets`, { sets: [] }, (await signIn(MANAGER)).cookie)).status, 403);
  const cleared = await call('PUT', `/api/events/${EVENT}/finisher-sets`, { sets: [] }, owner.cookie);
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.state.events.find((e: Json) => e.id === EVENT).finisherSets.length, 0);
});
