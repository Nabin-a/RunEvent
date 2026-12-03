/*
 * Endpoint ownership checks (1 Dec 2026, TODO 1.11 item 7).
 *
 * Starts the real API on a throw-away database (data/<random>.sqlite, seeded with the usual test
 * accounts) with the sandbox tools off, as in production, and tries the requests a stranger would
 * use to take over an account, an organization, a team or someone else's entry.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const DB_NAME = `access-test-${process.pid}-${Date.now()}.sqlite`;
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

async function signIn(email: string, password = 'demo1234'): Promise<{ cookie: string; body: Json }> {
  const r = await call('POST', '/api/auth/login', { email, password });
  assert.equal(r.status, 200, `sign-in ${email}: ${JSON.stringify(r.body)}`);
  assert.ok(r.cookie);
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
  // wait for the API to exit first: Windows keeps the database file locked until then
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

const OWNER = 'tantawan.owner@demo.kratai.local';
const RUNNER = 'kanpitcha.runner@demo.kratai.local';
const ADMIN = 'akira.admin@demo.kratai.local';

const organizerForm = (extra: Json) => ({
  firstName: 'ทดสอบ',
  lastName: 'ผู้จัด',
  phone: '0800000000',
  position: 'ผู้จัดการ',
  orgNameTh: 'องค์กรทดสอบสิทธิ์',
  orgNameEn: 'Access Test Org',
  orgType: 'Private Company',
  documents: [],
  ...extra,
});

test('sign-up as organizer with an existing email does not sign in as that account', async () => {
  for (const email of [OWNER, ADMIN]) {
    const r = await call('POST', '/api/auth/register-organizer', organizerForm({ email, password: 'whatever-123' }));
    assert.equal(r.status, 409, email);
    assert.equal(r.cookie, null, `${email}: no session may be issued`);
  }
});

test('sign-up as organizer needs a password of 8+ characters (no default password)', async () => {
  const email = `no-pass-${Date.now()}@example.test`;
  const r = await call('POST', '/api/auth/register-organizer', organizerForm({ email }));
  assert.equal(r.status, 400);
  const short = await call('POST', '/api/auth/register-organizer', organizerForm({ email, password: 'short' }));
  assert.equal(short.status, 400);
  const demo = await call('POST', '/api/auth/login', { email, password: 'demo1234' });
  assert.equal(demo.status, 401);
});

test('a proposed organization id that already exists is not reused or overwritten', async () => {
  const owner = await signIn(OWNER);
  const target = owner.body.state.organizations.find((o: Json) =>
    owner.body.user.memberships.some((m: Json) => m.organizationId === o.id && m.role === 'owner')
  );
  assert.ok(target, 'owner has an organization');

  // new organizer account proposing that id
  const email = `org-hijack-${Date.now()}@example.test`;
  const r = await call(
    'POST',
    '/api/auth/register-organizer',
    organizerForm({ email, password: 'Hijack-test-1', clientOrgId: target.id })
  );
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.notEqual(r.body.organization.id, target.id);
  assert.ok(!r.body.user.memberships.some((m: Json) => m.organizationId === target.id));

  // signed-in runner creating an organization with that id
  const runner = await signIn(RUNNER);
  const r2 = await call('POST', '/api/organizations', { id: target.id, orgNameTh: 'ยึดองค์กร' }, runner.cookie);
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  const me = r2.body.state.users.find((u: Json) => u.id === runner.body.user.id);
  assert.ok(!me.memberships.some((m: Json) => m.organizationId === target.id));

  // the owner's organization is unchanged
  const again = await call('GET', '/api/bootstrap', undefined, owner.cookie);
  const still = again.body.state.organizations.find((o: Json) => o.id === target.id);
  assert.equal(still.nameTh, target.nameTh);
  assert.equal(still.verificationStatus, target.verificationStatus);
});

test('registering for a race needs a signed-in account', async () => {
  const r = await call('POST', '/api/registrations', {
    eventId: 'any',
    categoryId: 'any',
    participantNameTh: 'ใคร',
    acceptedTerms: true,
  });
  assert.equal(r.status, 401);
  const o = await call('POST', '/api/registration-orders', { eventId: 'any', entries: [{}], acceptedTerms: true });
  assert.equal(o.status, 401);
});

test("signed out or another runner cannot pay for, cancel or read someone else's entry", async () => {
  const owner = await signIn(OWNER);
  const reg = owner.body.state.registrations.find((r: Json) => r.registrationStatus === 'pending_payment')
    ?? owner.body.state.registrations[0];
  assert.ok(reg, 'seed has an entry');
  const runner = await signIn(RUNNER);
  for (const cookie of [null, runner.cookie]) {
    if (reg.runnerUserId === runner.body.user.id) continue;
    const c = await call('POST', `/api/registrations/${reg.id}/confirm-payment`, {}, cookie);
    assert.equal(c.status, 404);
    const co = await call('POST', `/api/registration-orders/${reg.orderCode}/confirm-payment`, {}, cookie);
    assert.equal(co.status, 404);
    const h = await call('POST', `/api/registrations/${reg.id}/cancel-hold`, {}, cookie);
    assert.ok(h.status === 401 || h.status === 404);
  }
});

test('invite codes are long and random, and guessing them is limited', async () => {
  const owner = await signIn(OWNER);
  const orgId = owner.body.user.memberships.find((m: Json) => m.role === 'owner').organizationId;
  const weak = await call('POST', '/api/invitations', { orgId, role: 'staff', inviteCode: 'INV-STAF-123' }, owner.cookie);
  assert.equal(weak.status, 200);
  assert.match(weak.body.invitation.inviteCode, /^INV-STAF-[A-HJ-NP-Z2-9]{10}$/);

  const badRole = await call('POST', '/api/invitations', { orgId, role: 'platform_owner' }, owner.cookie);
  assert.equal(badRole.status, 400);

  const runner = await signIn(RUNNER);
  const results: number[] = [];
  for (let i = 0; i < 11; i += 1) {
    const r = await call('POST', '/api/invitations/accept', { code: `INV-STAF-${100 + i}` }, runner.cookie);
    results.push(r.status);
  }
  assert.deepEqual(results.slice(0, 10), Array(10).fill(404));
  assert.equal(results[10], 429);
});

test('simulated social sign-in endpoints are off without sandbox tools', async () => {
  const r = await call('POST', '/api/auth/verify-collision-password', { userId: 'usr-owner', password: 'x' });
  assert.equal(r.status, 404);
  const s = await call('POST', '/api/auth/social-login', { userId: 'usr-owner' });
  assert.equal(s.status, 404);
});

test('changing the contact email without a code does not mark it verified', async () => {
  const email = `email-change-${Date.now()}@example.test`;
  const reg = await call('POST', '/api/auth/register-runner', { email, fullNameTh: 'เปลี่ยน อีเมล', password: 'Email-test-1' });
  assert.equal(reg.status, 200);
  const next = `changed-${Date.now()}@example.test`;
  const r = await call('POST', '/api/account/verify-email', { email: next }, reg.cookie);
  assert.equal(r.status, 200);
  assert.equal(r.body.user.emailVerified, false);
});

/* the organizer opens registration without a platform review (2 Dec 2026, user decision) */
test('only the owner or event manager opens registration, and only when the event is ready', async () => {
  const STAFF = 'nattapon.staff@demo.kratai.local';
  const runner = await signIn(RUNNER);
  const staff = await signIn(STAFF);
  const owner = await signIn(OWNER);
  const statusOf = (body: Json, id: string) =>
    (body.state?.events as { id: string; status: string }[] | undefined)?.find((e) => e.id === id)?.status;

  // a runner, and kit staff of the same organization, cannot
  assert.equal((await call('POST', '/api/events/evt-pingnight-2027/open-registration', undefined, runner.cookie)).status, 403);
  assert.equal((await call('POST', '/api/events/evt-pingnight-2027/open-registration', undefined, staff.cookie)).status, 403);

  // the owner opens a ready draft; opening it again is refused
  const opened = await call('POST', '/api/events/evt-pingnight-2027/open-registration', undefined, owner.cookie);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.equal(statusOf(opened.body, 'evt-pingnight-2027'), 'published');
  assert.equal((await call('POST', '/api/events/evt-pingnight-2027/open-registration', undefined, owner.cookie)).status, 409);

  // an event left waiting for the old review: with no shirt open it is refused and stays as it was
  const closeShirts = await call(
    'PATCH',
    '/api/events/evt-phuketoldtown-2027',
    { shirtStocks: ['XS', 'S', 'M', 'L', 'XL', '2XL'].map((size) => ({ size, total: 0, reservedOrConfirmed: 0 })) },
    owner.cookie
  );
  assert.equal(closeShirts.status, 200, JSON.stringify(closeShirts.body));
  const refused = await call('POST', '/api/events/evt-phuketoldtown-2027/open-registration', undefined, owner.cookie);
  assert.equal(refused.status, 400);
  assert.match(String(refused.body.error), /เสื้อ/);
  const after = await call('GET', '/api/bootstrap', undefined, owner.cookie);
  assert.equal(statusOf(after.body, 'evt-phuketoldtown-2027'), 'in_review');

  // the old review endpoint is gone
  assert.equal((await call('POST', '/api/events/evt-pingnight-2027/submit-review', undefined, owner.cookie)).status, 404);
});

/* the cover is picked in the page editor and goes live with the page (2 Dec 2026) */
test('a cover in the page draft changes nothing until the page is published', async () => {
  const owner = await signIn(OWNER);
  const { DEFAULT_EVENT_DETAIL_LAYOUT } = await import('../src/data/eventDetailLayout');
  const id = 'evt-pingnight-2027';
  const eventOf = async () =>
    ((await call('GET', '/api/bootstrap', undefined, owner.cookie)).body.state.events as Json[]).find((e) => e.id === id)!;
  const before = await eventOf();
  const page = { layout: DEFAULT_EVENT_DETAIL_LAYOUT.map((l) => ({ ...l })), customBlocks: [], v: 3 };

  // a cover the page cannot hold is refused
  const bad = await call('POST', `/api/events/${id}/page/draft`, { page: { ...page, cover: { url: 'javascript:alert(1)' } } }, owner.cookie);
  assert.equal(bad.status, 400);

  const draft = await call('POST', `/api/events/${id}/page/draft`, { page: { ...page, cover: { url: '/event-covers/new-test.webp', alt: 'ทดสอบรูปปก' } } }, owner.cookie);
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.equal((await eventOf()).coverImageUrl, before.coverImageUrl);

  // a new page version needs the shirts' and products' pictures (3 Dec 2026)
  const noPictures = await call('POST', `/api/events/${id}/page/publish`, {}, owner.cookie);
  assert.equal(noPictures.status, 409);
  assert.match(String(noPictures.body.error), /รูป/);
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal((await call('PUT', `/api/events/${id}/products/${String((before.products as Json[])[0]?.id)}/image`, { imageUrl: 'javascript:alert(1)' }, owner.cookie)).status, 400);
  assert.equal((await call('PUT', `/api/events/${id}/products/x-none/image`, { imageUrl: PNG }, owner.cookie)).status, 404);
  for (const p of (before.products as Json[]) ?? []) {
    const r = await call('PUT', `/api/events/${id}/products/${String(p.id)}/image`, { imageUrl: PNG }, owner.cookie);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  for (const s of (before.shirtSets as Json[]) ?? []) {
    const r = await call('PUT', `/api/events/${id}/shirt-sets/${String(s.id)}/images`, { front: PNG, back: PNG }, owner.cookie);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  // a runner may not put pictures on an organizer's event
  const runner = await signIn(RUNNER);
  assert.equal((await call('PUT', `/api/events/${id}/products/${String((before.products as Json[])[0]?.id)}/image`, { imageUrl: '' }, runner.cookie)).status, 403);

  const published = await call('POST', `/api/events/${id}/page/publish`, {}, owner.cookie);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const after = await eventOf();
  assert.equal(after.coverImageUrl, '/event-covers/new-test.webp');
  assert.equal(after.coverImageAlt, 'ทดสอบรูปปก');

  // '' goes back to the drawn cover
  await call('POST', `/api/events/${id}/page/draft`, { page: { ...page, cover: { url: '' } } }, owner.cookie);
  await call('POST', `/api/events/${id}/page/publish`, {}, owner.cookie);
  assert.equal((await eventOf()).coverImageUrl, undefined);
});

/* announce first, open later; runners follow (2 Dec 2026, approved output/announce-follow-mockup) */
test('an announced event cannot be entered before it opens, and runners can follow it', async () => {
  const owner = await signIn(OWNER);
  const runner = await signIn(RUNNER);
  // the seeded event left waiting for the old review (an earlier test closed its shirts; open them again)
  const target = 'evt-phuketoldtown-2027';
  const shirts = await call(
    'PATCH',
    `/api/events/${target}`,
    { shirtStocks: ['XS', 'S', 'M', 'L', 'XL', '2XL'].map((size) => ({ size, total: 10, reservedOrConfirmed: 0 })) },
    owner.cookie
  );
  assert.equal(shirts.status, 200, JSON.stringify(shirts.body));
  const ev = async (cookie: string | null) =>
    ((await call('GET', '/api/bootstrap', undefined, cookie)).body.state.events as Json[]).find((e) => e.id === target);
  const tomorrow = new Date(Date.now() + 7 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);

  // a time in the past is refused
  const past = await call('POST', `/api/events/${target}/open-registration`, { opensAt: '2020-01-01T09:00' }, owner.cookie);
  assert.equal(past.status, 400);

  const announced = await call('POST', `/api/events/${target}/open-registration`, { opensAt: `${tomorrow}T09:00` }, owner.cookie);
  assert.equal(announced.status, 200, JSON.stringify(announced.body));
  const live = await ev(null);
  assert.equal(live?.status, 'published');
  assert.equal(live?.registrationOpensAt, `${tomorrow}T09:00:00+07:00`);
  // the opening price tier moves with the opening, so the page and the prices agree
  const firstStart = (live?.categories as Json[]).flatMap((c) => (c.priceTiers as Json[]).map((t) => String(t.startsAt).slice(0, 10))).sort()[0];
  assert.equal(firstStart, tomorrow);

  // no entry before it opens
  const early = await call(
    'POST',
    '/api/registration-orders',
    { eventId: target, entries: [{ categoryId: (live!.categories as Json[])[0].id, participantNameTh: 'ทดสอบ' }], acceptedRules: true, acceptedPaymentTermsVersion: 'v1', acceptedPrivacyVersion: 'v1' },
    runner.cookie
  );
  assert.equal(early.status, 409, JSON.stringify(early.body));

  // following: signed-in only, counted, the list is the runner's own
  assert.equal((await call('POST', `/api/events/${target}/follow`)).status, 401);
  const f = await call('POST', `/api/events/${target}/follow`, undefined, runner.cookie);
  assert.equal(f.status, 200);
  assert.ok((f.body.state.eventFollows as Json[]).some((x) => x.eventId === target));
  assert.equal((await ev(null))?.followerCount, 1);
  assert.equal(((await call('GET', '/api/bootstrap', undefined, owner.cookie)).body.state.eventFollows as Json[]).length, 0);
  // following twice still counts once
  await call('POST', `/api/events/${target}/follow`, undefined, runner.cookie);
  assert.equal((await ev(null))?.followerCount, 1);
  const un = await call('DELETE', `/api/events/${target}/follow`, undefined, runner.cookie);
  assert.equal(un.status, 200);
  assert.equal((await ev(null))?.followerCount, 0);

  // a draft cannot be followed
  assert.equal((await call('POST', '/api/events/evt-drf-none/follow', undefined, runner.cookie)).status, 404);

  // the organizer opens it now: the opening becomes this moment (kept for followers' notices),
  // entries are taken again
  const now = await call('POST', `/api/events/${target}/open-registration`, {}, owner.cookie);
  assert.equal(now.status, 200, JSON.stringify(now.body));
  const openedAt = Date.parse(String((await ev(null))?.registrationOpensAt));
  assert.ok(Number.isFinite(openedAt) && openedAt <= Date.now(), 'the opening moment is now');
  // and once open, asking again is refused
  assert.equal((await call('POST', `/api/events/${target}/open-registration`, {}, owner.cookie)).status, 409);
});
