/*
 * Sandbox tools on a public site (1 Dec 2026): the user chose to run kratai.hybrid.run with the
 * Dev / Demo switcher on and no gate in front. Anyone can switch, so the switcher and the
 * simulated social sign-in must only reach the shared demo accounts, never an account someone
 * signed up for themselves.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 3990 + Math.floor(Math.random() * 9);
const BASE = `http://127.0.0.1:${PORT}`;
const DB_NAME = `sandbox-test-${process.pid}-${Date.now()}.sqlite`;
const DB_PATH = path.resolve(process.cwd(), 'data', DB_NAME);
let server: ChildProcess;

async function call(method: string, url: string, body?: unknown, cookie?: string | null) {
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
    body: (await res.json().catch(() => ({}))) as Record<string, any>,
    cookie: setCookie ? setCookie.split(';')[0] : null,
  };
}

before(async () => {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: {
      ...process.env,
      API_PORT: String(PORT),
      API_HOST: '127.0.0.1',
      KRATAI_DB_FILENAME: DB_NAME,
      ENABLE_SANDBOX_TOOLS: '1',
      SERVE_STATIC: '0',
      ADMIN_HOST: '',
    },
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
      // leave it; data/ is not committed
    }
  }
});

test('the switcher reaches demo accounts but not an account someone signed up for', async () => {
  const demo = await call('POST', '/api/auth/dev-switch', { userId: 'usr-owner' });
  assert.equal(demo.status, 200);
  assert.equal(demo.body.currentUserId, 'usr-owner');

  const signup = await call('POST', '/api/auth/register-runner', {
    email: `own-${Date.now()}@example.test`,
    fullNameTh: 'บัญชี ส่วนตัว',
    password: 'Own-account-1',
  });
  assert.equal(signup.status, 200);
  const ownId = signup.body.currentUserId;

  const sw = await call('POST', '/api/auth/dev-switch', { userId: ownId });
  assert.equal(sw.status, 404);
  assert.equal(sw.cookie, null);
  const social = await call('POST', '/api/auth/social-login', { userId: ownId, provider: 'google' });
  assert.equal(social.status, 404);
  assert.equal(social.cookie, null);
});

test('a visitor sees the demo accounts for the switcher, not other sign-ups', async () => {
  const r = await call('GET', '/api/bootstrap');
  assert.equal(r.body.config.sandboxTools, true);
  assert.ok(r.body.state.users.length > 0);
  assert.ok(r.body.state.users.every((u: { isDemoPreset?: boolean }) => u.isDemoPreset));
});
