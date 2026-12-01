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
