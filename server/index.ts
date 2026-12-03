import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomInt } from 'node:crypto';
import {
  ADMIN_API_PREFIX,
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_MAX_AGE_SECONDS,
  ADMIN_TOKEN_PREFIX,
  clearSessionCookie,
  generateSessionToken,
  hashSessionToken,
  parseCookies,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  verifyPassword,
} from './auth';
import {
  db,
  DB_FILE_PATH,
  getUserById,
  insertAuditLog,
  readSystemState,
  seedDatabase,
  upsertEventRow,
  upsertMerchOrderRow,
  upsertOrganizationRow,
  upsertPayoutRow,
  upsertPlatformProfileConfig,
  upsertProductionInquiryRow,
  upsertRegistrationRow,
  upsertUserRow,
} from './db';
import { calculateFeeQuote, getCurrentTier, quoteRegistrationShipping } from '../src/utils/pricing';
import { PRIVACY_NOTICE_VERSION } from '../src/data/privacyNotice';
import { isOwnSelfEntry } from '../src/utils/selfEntry';
import {
  LEGACY_SET_ID,
  eventShirtSets,
  entrySetId,
  setsForCategory,
  shirtUsage,
  sizeSetProblem,
  sizeSetTypeLabel,
  usageKey,
} from '../src/utils/shirtSets';
import { bangkokLocal, firstTierStart, isAnnounced } from '../src/utils/registrationOpen';
import { openRegistrationChecks } from '../src/utils/eventReadiness';
import { normalizeDetailPage, normalizePageContent } from '../src/data/eventDetailLayout';
import { contentOf } from '../src/data/questionLibrary';
import { missingRequiredData } from '../src/data/eventPageConvert';
import { answeredIndex, normalizeForm, validateAnswers, standardProblem } from '../src/data/registrationForm';
import { askedFields } from '../src/data/formFlow';
import { formGate } from '../src/data/publishState';
import { registerPublishingRoutes, runDuePublishes, type PublishingDeps } from './publishing';
import { ensureEventQuestions, migrateEventQuestions, registerQuestionRoutes, seedStarterQuestions } from './questions';
import { registerPageImageRoutes } from './pageImages';
import { scopeSnapshot, withoutSecrets, type Viewer } from './scope';
import { pageLang, renderPage, robotsTxt, siteOrigin, sitemapXml } from './prerender';
import { AVATAR_MAX_DATA_URL_CHARS, MAX_EMERGENCY_CONTACTS } from '../src/data/runnerProfileDefaults';
import { firstFriendContactProblem, friendContactProblems } from '../src/utils/friendContact';
import { cloneCustomFieldsSchema, isTotalQuotaEnabled, validateQuotaUpdate } from '../src/utils/eventConfig';
import {
  ageCheckMessage,
  buildAgeSnapshot,
  evaluateCategoryAge,
  validateAgeConfig,
  todayIsoInTimeZone,
  type AgeConfigInput,
} from '../src/utils/age';
import { ALL_THAI_PROVINCES } from '../src/data/thaiPostalAddresses';
import {
  colorFor,
  editablePriceTier,
  firstStartTime,
  freeBibPrefix,
  regionOfProvince,
  validateEventSetup,
  type EventSetupInput,
  type SetupErrors,
} from '../src/utils/eventSetup';
import type {
  AuditLogEntry,
  AuthProviderType,
  ConditionalRule,
  CustomRegistrationField,
  EventProduct,
  EventShirtSet,
  EventStatus,
  FeeBearerPolicy,
  FormFieldPolicy,
  FormTemplate,
  GlobalFormFieldDef,
  LibraryQuestion,
  MerchOrderRecord,
  Organization,
  OrganizerFieldRequest,
  OrganizerVerificationWorkflowStatus,
  OrgRole,
  OrgSizeSet,
  PayoutBatch,
  PayoutStatus,
  PlatformProfileConfig,
  ProductionInquiry,
  RaceCategory,
  RaceEvent,
  RegistrationRecord,
  RegistrationStepDef,
  RunnerProfileData,
  SellerServiceModel,
  ShirtSizeMeasurement,
  ShirtStock,
  TeamInvitation,
  UserAccount,
} from '../src/types';

seedDatabase(false);
migrateEventQuestions(db);

const app = express();
// Behind a reverse proxy (Caddy / nginx) set TRUST_PROXY=1 so req.ip and req.secure are the client's.
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

// Allow same-host cross-port requests (e.g. Nginx :8090 calling API :3001 on the same VM IP)
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    try {
      const originUrl = new URL(origin);
      const reqHost = (req.headers.host ?? '').split(':')[0];
      if (
        originUrl.hostname === reqHost ||
        originUrl.hostname === 'localhost' ||
        originUrl.hostname === '127.0.0.1'
      ) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader(
          'Access-Control-Allow-Methods',
          'GET, POST, PATCH, DELETE, OPTIONS'
        );
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      }
    } catch {
      // ignore malformed origin
    }
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: '12mb' }));

/*
 * Platform Owner console. The admin app calls /admin-api/<path>; that is served by the same
 * /api/<path> handlers, but in the "admin" scope: the session comes from the admin cookie and
 * platform-wide powers (isPlatformActor) exist only here. On the public site a Platform Owner
 * account is an ordinary runner / organizer member.
 */
/*
 * Console on its own host name (1 Dec 2026). With ADMIN_HOST set (e.g. kratai-admin.hybrid.run)
 * the built console (dist-admin) is served at the root of that host only, and /admin-api answers
 * only there. Keeping the console on a separate origin means script on the public site can never
 * call the console API with a Platform Owner's cookie, and the whole console host can sit behind
 * Cloudflare Access. Without ADMIN_HOST (local dev) nothing changes.
 */
const ADMIN_HOST = (process.env.ADMIN_HOST || '').trim().toLowerCase();
const ADMIN_DIST_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist-admin');
const ADMIN_INDEX_HTML = path.join(ADMIN_DIST_DIR, 'index.html');
if (ADMIN_HOST) {
  const adminStatic = express.static(ADMIN_DIST_DIR, { index: false });
  app.use((req, res, next) => {
    const onAdminHost = req.hostname.toLowerCase() === ADMIN_HOST;
    const wantsAdminApi = req.path === ADMIN_API_PREFIX || req.path.startsWith(`${ADMIN_API_PREFIX}/`);
    if (wantsAdminApi) {
      if (onAdminHost) return next();
      return res.status(404).json({ ok: false, error: 'ไม่พบหน้าที่ต้องการ' });
    }
    if (!onAdminHost) return next();
    // the console host serves the console and its API, nothing of the public site
    if (req.path.startsWith('/api/')) return res.status(404).json({ ok: false, error: 'ไม่พบหน้าที่ต้องการ' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(404).end();
    if (!fs.existsSync(ADMIN_INDEX_HTML)) return res.status(503).send('Console build missing');
    adminStatic(req, res, () => res.sendFile(ADMIN_INDEX_HTML));
  });
}

const scopeStore = new AsyncLocalStorage<{ admin: boolean }>();
const inAdminScope = () => scopeStore.getStore()?.admin === true;
/** platform-wide powers: a Platform Owner signed in to the admin console */
function isPlatformActor(user: UserAccount | null | undefined): user is UserAccount {
  return Boolean(user?.isPlatformAdmin) && inAdminScope();
}

/*
 * Client-proposed ids (1 Dec 2026). Some pages name a new row themselves so they can show it before
 * the server answers. Every save here is an upsert, so an id that already exists would overwrite
 * someone else's organization, order or request (and, for an organization, make the caller its
 * owner). A proposed id is kept only when it is well formed and not taken; otherwise the server
 * picks its own.
 */
type FreshIdTable = 'organizations' | 'invitations' | 'merch_orders' | 'production_inquiries' | 'field_requests';
function freshId(table: FreshIdTable, proposed: unknown, fallback: string): string {
  const id = typeof proposed === 'string' ? proposed.trim() : '';
  if (!id || id.length > 80 || !/^[A-Za-z0-9_-]+$/.test(id)) return fallback;
  const taken = db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id);
  return taken ? fallback : id;
}

const ORG_ROLES: OrgRole[] = ['owner', 'event_manager', 'finance', 'staff'];
/** INV-<role>-<10 characters>: about 50 bits, the same shape the team page makes */
const INVITE_CODE_PATTERN = /^INV-[A-Z_]{2,4}-[A-HJ-NP-Z2-9]{10}$/;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newInviteCode(role: OrgRole): string {
  let tail = '';
  for (let i = 0; i < 10; i += 1) tail += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)];
  return `INV-${role.toUpperCase().slice(0, 4)}-${tail}`;
}

app.use((req, res, next) => {
  const isAdmin = req.url === ADMIN_API_PREFIX || req.url.startsWith(`${ADMIN_API_PREFIX}/`);
  if (!isAdmin) {
    scopeStore.run({ admin: false }, next);
    return;
  }
  res.locals.adminScope = true;
  req.url = `/api${req.url.slice(ADMIN_API_PREFIX.length)}`;
  scopeStore.run({ admin: true }, () => {
    const p = req.path;
    if (p === '/api/auth/login' || p === '/api/auth/logout') {
      next();
      return;
    }
    if (p.startsWith('/api/auth/')) {
      res.status(403).json({ ok: false, error: 'ศูนย์ควบคุมเข้าสู่ระบบได้ด้วยอีเมลและรหัสผ่านเท่านั้น' });
      return;
    }
    const { user } = resolveSessionUser(req);
    if (!user) {
      if (p === '/api/bootstrap' && req.method === 'GET') {
        // signed out: no system data, the console shows its sign-in form
        res.json({ ok: true, currentUserId: null, config: { sandboxTools: SANDBOX_TOOLS } });
        return;
      }
      res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบศูนย์ควบคุมอีกครั้ง' });
      return;
    }
    next();
  });
});

function nowThaiStamp(): string {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return fmt.format(now).replace(',', '');
}

function nowIsoBangkok(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .formatToParts(d)
    .reduce<Record<string, string>>((acc, p) => {
      acc[p.type] = p.value;
      return acc;
    }, {});
  return `${parts.year}-${parts.month}-${parts.day}T${pad(Number(parts.hour))}:${parts.minute}:${parts.second}+07:00`;
}

function resolveSessionUser(req: Request): {
  user: UserAccount | null;
  tokenHash: string | null;
} {
  const admin = inAdminScope();
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[admin ? ADMIN_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME];
  if (!rawToken) return { user: null, tokenHash: null };
  // admin tokens only in the admin scope, public tokens only on the public site
  if (admin !== rawToken.startsWith(ADMIN_TOKEN_PREFIX)) return { user: null, tokenHash: null };
  const tokenHash = hashSessionToken(rawToken);
  const row = db
    .prepare('SELECT user_id, expires_at FROM auth_sessions WHERE token_hash = ?')
    .get(tokenHash) as { user_id: string; expires_at: string } | undefined;
  if (!row) return { user: null, tokenHash: null };
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
    return { user: null, tokenHash: null };
  }
  const user = getUserById(row.user_id);
  // an admin session whose account lost Platform Owner rights is no longer valid
  if (admin && !user?.isPlatformAdmin) return { user: null, tokenHash };
  return { user, tokenHash };
}

function issueSession(req: Request, res: Response, userId: string): void {
  const admin = inAdminScope();
  const token = `${admin ? ADMIN_TOKEN_PREFIX : ''}${generateSessionToken()}`;
  const tokenHash = hashSessionToken(token);
  const createdAt = new Date().toISOString();
  const ttlMs = admin ? ADMIN_SESSION_MAX_AGE_SECONDS * 1000 : 7 * 24 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  db.prepare(`
    INSERT INTO auth_sessions (token_hash, user_id, user_agent, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(tokenHash, userId, String(req.headers['user-agent'] || '').slice(0, 200), createdAt, expiresAt);
  setSessionCookie(res, token);
}

function hasOrgRole(
  user: UserAccount | null,
  orgId: string,
  allowedRoles?: OrgRole[],
  eventId?: string
): boolean {
  if (!user) return false;
  // platform-wide access only inside the Platform Owner console
  if (user.isPlatformAdmin && inAdminScope()) return true;
  const mem = user.memberships.find((m) => m.organizationId === orgId);
  if (!mem) return false;
  if (allowedRoles && !allowedRoles.includes(mem.role)) return false;
  if (
    eventId &&
    (mem.role === 'event_manager' || mem.role === 'staff') &&
    Array.isArray(mem.assignedEventIds) &&
    mem.assignedEventIds.length > 0 &&
    !mem.assignedEventIds.includes(eventId)
  ) {
    return false;
  }
  return true;
}

function recordAudit(
  user: UserAccount | null,
  orgId: string,
  actionSummary: string,
  detailChange: string,
  eventId?: string
): void {
  const entry: AuditLogEntry = {
    id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    organizationId: orgId,
    eventId,
    timestamp: nowThaiStamp(),
    actorName: user?.fullNameTh ?? 'ผู้ใช้งานระบบ',
    actorRole: user?.isPlatformAdmin
      ? 'Platform Owner'
      : user && user.memberships.length > 0
      ? 'ทีมผู้จัดงาน'
      : 'ลูกค้า / นักวิ่ง',
    actionSummary,
    detailChange,
  };
  insertAuditLog(entry);
}

/**
 * Sandbox tools = the Dev / Demo account switcher, the database reset and the
 * simulated Google / Facebook / LINE sign-in. They let anyone act as any account,
 * so they are OFF in production unless ENABLE_SANDBOX_TOOLS=1 is set on purpose.
 */
const SANDBOX_TOOLS = process.env.ENABLE_SANDBOX_TOOLS
  ? process.env.ENABLE_SANDBOX_TOOLS === '1'
  : process.env.NODE_ENV !== 'production';

function requireSandboxTools(_req: Request, res: Response, next: () => void) {
  if (!SANDBOX_TOOLS) {
    return res.status(404).json({ ok: false, error: 'ฟังก์ชันนี้ปิดใช้งานในระบบที่เปิดให้ผู้ใช้จริง' });
  }
  next();
}

/**
 * Every handler answers with the system state as the viewer may see it (1 Dec 2026).
 * currentUserId is always the account the response is for (after login / logout / switching it is
 * the new one), so the viewer is taken from it rather than from the request cookie.
 * Records in `extra` (user, reg, order, invitation …) are the caller's own and pass through,
 * except a user record, which never carries the password hint.
 */
function okSnapshot(res: Response, currentUserId: string | null, extra: Record<string, unknown> = {}) {
  const viewer: Viewer = {
    user: currentUserId ? getUserById(currentUserId) : null,
    adminScope: inAdminScope(),
    sandbox: SANDBOX_TOOLS,
  };
  const safeExtra = { ...extra };
  if (safeExtra.user && typeof safeExtra.user === 'object') {
    safeExtra.user = withoutSecrets(safeExtra.user as UserAccount);
  }
  return res.json({
    ok: true,
    currentUserId,
    state: scopeSnapshot(readSystemState(), viewer),
    config: { sandboxTools: SANDBOX_TOOLS },
    ...safeExtra,
  });
}

/* ==================== ACCOUNT ACTIVITY HELPERS ==================== */

// Version label of the terms/privacy text shown at sign-up in this local sandbox build.
// Placeholder until legal-approved documents exist; never treat it as a published policy.
const TERMS_VERSION = 'sandbox-2026-11';
const LOGIN_HISTORY_LIMIT = 50;

function describeDevice(req: Request): string {
  const ua = String(req.headers['user-agent'] || '');
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'เบราว์เซอร์';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'ไม่ทราบระบบ';
  return `${browser} บน ${os}`;
}

function withLoginEvent(
  user: UserAccount,
  req: Request,
  method: string,
  status: 'success' | 'failed'
): UserAccount {
  const entry = {
    id: `lh-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: nowThaiStamp(),
    method,
    deviceLabel: describeDevice(req),
    // Local sandbox: no IP geolocation. Show a coarse label only, never a raw IP.
    ipOrLocation: 'เครือข่ายในเครื่อง (Local)',
    status,
  };
  return {
    ...user,
    loginHistory: [entry, ...(user.loginHistory ?? [])].slice(0, LOGIN_HISTORY_LIMIT),
    lastLoginAt: status === 'success' ? new Date().toISOString() : user.lastLoginAt,
  };
}

/*
 * Password change re-verification (sandbox).
 * Step 1: request a 6-digit code "sent" to the contact email (no real email in the local build;
 *         the sandbox code is SANDBOX_EMAIL_OTP, same as the existing email OTP page).
 * Step 2: verify the code -> server issues a one-time grant (10 min).
 * Step 3: POST /api/account/password must present that grant.
 * Stored in memory only: restarting the API clears pending codes and grants.
 */
const SANDBOX_EMAIL_OTP = '123456';
const PW_CODE_TTL_MS = 10 * 60 * 1000;
const PW_CODE_MAX_ATTEMPTS = 5;
const PW_CODE_RESEND_MS = 30 * 1000;
const pendingPasswordCodes = new Map<
  string,
  { issuedAt: number; expiresAt: number; attempts: number }
>();
const passwordChangeGrants = new Map<string, { grant: string; expiresAt: number }>();

function maskEmailForNotice(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return email;
  return `${local.slice(0, 2)}${'•'.repeat(Math.max(3, local.length - 2))}@${domain}`;
}

function signupConsents(marketingConsent: boolean) {
  const at = new Date().toISOString();
  const base = Date.now();
  return [
    { id: `cs-${base}-t`, type: 'terms' as const, granted: true, version: TERMS_VERSION, recordedAt: at, source: 'signup' as const },
    // Privacy notice acknowledged in the sign-up popup (PrivacyNoticeModal).
    { id: `cs-${base}-p`, type: 'privacy' as const, granted: true, version: PRIVACY_NOTICE_VERSION, recordedAt: at, source: 'signup' as const },
    { id: `cs-${base}-m`, type: 'marketing' as const, granted: marketingConsent, recordedAt: at, source: 'signup' as const },
  ];
}

/* ==================== HEALTH & BOOTSTRAP ==================== */

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    engine: 'node:sqlite',
    dbFile: DB_FILE_PATH,
    timestamp: nowIsoBangkok(),
  });
});

app.get('/api/bootstrap', (req, res) => {
  const { user } = resolveSessionUser(req);
  // unpaid holds past their 15 minutes give their seats back before anyone looks
  expireStaleHolds();
  return okSnapshot(res, user?.id ?? null);
});

/* ==================== AUTH & ACCOUNT SECURITY ==================== */

/*
 * Password guessing limit (1 Dec 2026). Failed password checks are counted per account name and
 * per client IP over a 15-minute window; past the limit the check is refused before the password is
 * looked at. Kept in memory: a restart clears it, which is acceptable for a single-instance build.
 */
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS_PER_ACCOUNT = 10;
const LOGIN_MAX_FAILS_PER_IP = 30;
const loginFailures = new Map<string, number[]>();

function recentFailures(key: string, now: number): number[] {
  const list = (loginFailures.get(key) ?? []).filter((t) => now - t < LOGIN_WINDOW_MS);
  if (list.length) loginFailures.set(key, list);
  else loginFailures.delete(key);
  return list;
}

/** null when the attempt may go ahead, otherwise the message for a 429 */
function loginBlocked(req: Request, account: string): string | null {
  const now = Date.now();
  if (
    recentFailures(`acct:${account}`, now).length >= LOGIN_MAX_FAILS_PER_ACCOUNT ||
    recentFailures(`ip:${req.ip}`, now).length >= LOGIN_MAX_FAILS_PER_IP
  ) {
    return 'ลองรหัสผ่านผิดหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่';
  }
  return null;
}

function noteLoginFailure(req: Request, account: string): void {
  const now = Date.now();
  for (const key of [`acct:${account}`, `ip:${req.ip}`]) {
    loginFailures.set(key, [...recentFailures(key, now), now]);
  }
}

function clearLoginFailures(account: string): void {
  loginFailures.delete(`acct:${account}`);
}

app.post('/api/auth/login', (req, res) => {
  const identifier = String(req.body?.email ?? req.body?.username ?? '')
    .trim()
    .toLowerCase();
  const password = String(req.body?.password ?? '');
  if (!identifier || !password) {
    return res
      .status(400)
      .json({ ok: false, error: 'กรุณากรอกชื่อผู้ใช้/อีเมล และรหัสผ่านให้ครบถ้วน' });
  }
  const blocked = loginBlocked(req, identifier);
  if (blocked) return res.status(429).json({ ok: false, error: blocked });
  const rows = db
    .prepare(
      'SELECT id, code, contact_email, has_password, password_hash FROM users'
    )
    .all() as {
    id: string;
    code: string;
    contact_email: string | null;
    has_password: number;
    password_hash: string | null;
  }[];

  const row = rows.find((r) => {
    const emailLower = (r.contact_email ?? '').toLowerCase();
    const localPart = emailLower.includes('@') ? emailLower.split('@')[0] : '';
    const codeLower = (r.code ?? '').toLowerCase();
    return (
      emailLower === identifier ||
      codeLower === identifier ||
      (localPart !== '' && localPart === identifier)
    );
  });

  if (!row || !row.has_password || !verifyPassword(password, row.password_hash)) {
    noteLoginFailure(req, identifier);
    // Record the failed attempt on the matched account so its owner can spot it.
    if (row) {
      const target = getUserById(row.id);
      if (target) {
        upsertUserRow(withLoginEvent(target, req, 'อีเมล + รหัสผ่าน', 'failed'), {
          preservePasswordHash: true,
        });
      }
    }
    return res.status(401).json({
      ok: false,
      error:
        'ชื่อผู้ใช้/อีเมล หรือรหัสผ่านไม่ถูกต้อง (หากสมัครไว้ด้วย LINE, Facebook หรือ Google อย่างเดียว กรุณาเข้าสู่ระบบด้วยปุ่มช่องทางนั้น)',
    });
  }

  if (inAdminScope() && !getUserById(row.id)?.isPlatformAdmin) {
    return res.status(403).json({ ok: false, error: 'บัญชีนี้ไม่มีสิทธิ์เข้าศูนย์ควบคุม Platform Owner' });
  }
  const user = withLoginEvent(
    getUserById(row.id)!,
    req,
    inAdminScope() ? 'อีเมล + รหัสผ่าน (ศูนย์ควบคุม)' : 'อีเมล + รหัสผ่าน',
    'success'
  );
  upsertUserRow(user, { preservePasswordHash: true });
  clearLoginFailures(identifier);
  issueSession(req, res, user.id);
  return okSnapshot(res, user.id, { user });
});

// part of the simulated social sign-in (an email already on another account): sandbox only
app.post('/api/auth/verify-collision-password', requireSandboxTools, (req, res) => {
  const userId = String(req.body?.userId ?? '');
  const password = String(req.body?.password ?? '');
  const blocked = loginBlocked(req, `id:${userId}`);
  if (blocked) return res.status(429).json({ ok: false, error: blocked });
  const row = db
    .prepare('SELECT id, has_password, password_hash FROM users WHERE id = ?')
    .get(userId) as { id: string; has_password: number; password_hash: string | null } | undefined;

  if (!row || !row.has_password || !verifyPassword(password, row.password_hash)) {
    noteLoginFailure(req, `id:${userId}`);
    return res.status(401).json({
      ok: false,
      error: 'รหัสผ่านของบัญชีเดิมไม่ถูกต้อง ไม่สามารถผูกบัญชีอัตโนมัติได้',
    });
  }
  const user = getUserById(row.id)!;
  const rawProv = String(req.body?.provider ?? 'google');
  const provider = (
    rawProv === 'line' ? 'line' : rawProv === 'facebook' ? 'facebook' : 'google'
  ) as 'google' | 'line' | 'facebook';
  const alreadyLinked = user.identities.some((i) => i.provider === provider);
  const updatedUser: UserAccount = alreadyLinked
    ? user
    : {
        ...user,
        identities: [
          ...user.identities,
          {
            id: `id-${provider}-${Date.now()}`,
            provider,
            providerSubject: `${provider}-verified-${Date.now()}`,
            providerEmail: user.contactEmail ?? undefined,
            linkedAt: nowThaiStamp(),
          },
        ],
      };
  upsertUserRow(updatedUser, { preservePasswordHash: true });
  issueSession(req, res, updatedUser.id);
  return okSnapshot(res, updatedUser.id, { user: updatedUser });
});

app.post('/api/auth/social-login', requireSandboxTools, (req, res) => {
  const userId = String(req.body?.userId ?? '');
  const found = getUserById(userId);
  // nothing proves who is signing in here, so only the shared demo accounts (see dev-switch)
  if (!found || !found.isDemoPreset) {
    return res.status(404).json({ ok: false, error: 'ไม่พบบัญชีผู้ใช้' });
  }
  const provider = String(req.body?.provider ?? '').trim();
  const user = withLoginEvent(
    found,
    req,
    provider ? provider.charAt(0).toUpperCase() + provider.slice(1) : 'บัญชีโซเชียล',
    'success'
  );
  upsertUserRow(user, { preservePasswordHash: true });
  issueSession(req, res, user.id);
  return okSnapshot(res, user.id, { user });
});

app.post('/api/auth/dev-switch', requireSandboxTools, (req, res) => {
  const { tokenHash } = resolveSessionUser(req);
  if (tokenHash) {
    db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
  }
  const userId = req.body?.userId ? String(req.body.userId) : null;
  if (!userId) {
    clearSessionCookie(res);
    return okSnapshot(res, null);
  }
  const found = getUserById(userId);
  // The public site may run with sandbox tools on (1 Dec 2026): anyone can switch, so only to the
  // shared demo accounts, never to an account someone signed up for themselves.
  if (!found || !found.isDemoPreset) {
    return res.status(404).json({ ok: false, error: 'ไม่พบบัญชีทดสอบที่เลือก' });
  }
  // Simulated Google/LINE/Facebook sign-in and the Dev / Demo switcher both land here.
  const user = withLoginEvent(found, req, 'เข้าสู่ระบบ', 'success');
  upsertUserRow(user, { preservePasswordHash: true });
  issueSession(req, res, user.id);
  return okSnapshot(res, user.id, { user });
});

app.post('/api/auth/logout', (req, res) => {
  const { tokenHash } = resolveSessionUser(req);
  if (tokenHash) {
    db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
  }
  clearSessionCookie(res);
  // signed out of the console: no system data in the reply
  if (inAdminScope()) return res.json({ ok: true, currentUserId: null, config: { sandboxTools: SANDBOX_TOOLS } });
  return okSnapshot(res, null);
});

app.post('/api/auth/register-runner', (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const fullNameTh = String(req.body?.fullNameTh ?? '').trim();
  const fullNameEn = String(req.body?.fullNameEn ?? fullNameTh).trim();
  const password = String(req.body?.password ?? '');

  if (!email || !fullNameTh) {
    return res.status(400).json({ ok: false, error: 'กรุณากรอกชื่อและอีเมลให้ครบถ้วน' });
  }
  if (password.length < 8) {
    return res.status(400).json({ ok: false, error: 'รหัสผ่านต้องมีความยาวอย่างน้อย 8 ตัวอักษร' });
  }

  const dup = db
    .prepare('SELECT id FROM users WHERE LOWER(contact_email) = ?')
    .get(email) as { id: string } | undefined;
  if (dup) {
    return res.status(409).json({
      ok: false,
      error: 'ไม่สามารถใช้ช่องทางนี้สร้างบัญชีซ้ำได้ กรุณาเข้าสู่ระบบด้วยบัญชีเดิมหรือกดลืมรหัสผ่าน',
    });
  }

  const totalUsers = (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }).cnt;
  const newUser: UserAccount = {
    id: `usr-${Date.now()}`,
    code: `USR-${totalUsers + 910}`,
    fullNameTh,
    fullNameEn,
    contactEmail: email,
    emailVerified: true,
    hasPassword: true,
    runnerProfile: req.body?.runnerProfile,
    identities: [
      {
        id: `id-pw-${Date.now()}`,
        provider: 'password',
        providerSubject: email,
        providerEmail: email,
        linkedAt: nowThaiStamp(),
      },
    ],
    sessions: [
      {
        id: `ses-${Date.now()}`,
        deviceLabel: 'เบราว์เซอร์ปัจจุบัน (เพิ่งสมัครใหม่)',
        locationHint: 'ไทย',
        lastActiveAt: 'เมื่อสักครู่',
        isCurrentDevice: true,
      },
    ],
    memberships: [],
    demoRoleSummary: 'สมาชิกใหม่สมัครด้วยอีเมล (Runner 2-Step Wizard)',
    isDemoPreset: false,
    createdAt: new Date().toISOString(),
    passwordChangedAt: new Date().toISOString(),
    consents: signupConsents(Boolean(req.body?.marketingConsent)),
  };

  upsertUserRow(withLoginEvent(newUser, req, 'สมัครสมาชิกด้วยอีเมล', 'success'), {
    passwordPlain: password,
    sortOrder: totalUsers + 10,
  });
  issueSession(req, res, newUser.id);
  return okSnapshot(res, newUser.id, { user: newUser });
});

app.post('/api/auth/register-social', requireSandboxTools, (req, res) => {
  const rawProv = String(req.body?.provider ?? 'google');
  const provider = (
    rawProv === 'line' ? 'line' : rawProv === 'facebook' ? 'facebook' : 'google'
  ) as 'google' | 'line' | 'facebook';
  const fullNameTh = String(req.body?.fullNameTh ?? 'สมาชิกใหม่').trim();
  const incomingProf = req.body?.runnerProfile as RunnerProfileData | undefined;
  const derivedEn =
    incomingProf?.firstNameEn || incomingProf?.lastNameEn
      ? `${incomingProf?.firstNameEn ?? ''} ${incomingProf?.lastNameEn ?? ''}`.trim()
      : '';
  const fullNameEn = String(req.body?.fullNameEn || derivedEn || fullNameTh).trim();
  const rawEmail = req.body?.email ? String(req.body.email).trim().toLowerCase() : null;

  if (rawEmail) {
    const dup = db
      .prepare('SELECT id FROM users WHERE LOWER(contact_email) = ?')
      .get(rawEmail) as { id: string } | undefined;
    if (dup) {
      return res.status(409).json({
        ok: false,
        error: 'พบอีเมลตรงกับบัญชีเดิม — ต้องยืนยันเจ้าของก่อนเชื่อม',
      });
    }
  }

  const totalUsers = (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }).cnt;
  const newUser: UserAccount = {
    id: `usr-soc-${Date.now()}`,
    code: `USR-${totalUsers + 920}`,
    fullNameTh,
    fullNameEn,
    contactEmail: rawEmail,
    emailVerified: Boolean(rawEmail),
    hasPassword: false,
    runnerProfile: req.body?.runnerProfile,
    identities: [
      {
        id: `id-soc-${Date.now()}`,
        provider,
        providerSubject: `${provider}-uid-${Date.now()}`,
        providerEmail: rawEmail ?? undefined,
        linkedAt: nowThaiStamp(),
      },
    ],
    sessions: [
      {
        id: `ses-soc-${Date.now()}`,
        deviceLabel: `เข้าผ่าน ${provider.toUpperCase()} (เครื่องปัจจุบัน)`,
        locationHint: 'ไทย',
        lastActiveAt: 'เมื่อสักครู่',
        isCurrentDevice: true,
      },
    ],
    memberships: [],
    demoRoleSummary: `สมาชิกใหม่ผ่าน ${provider.toUpperCase()}`,
    isDemoPreset: false,
    createdAt: new Date().toISOString(),
    consents: signupConsents(Boolean(req.body?.marketingConsent)),
  };

  upsertUserRow(
    withLoginEvent(newUser, req, `สมัครสมาชิกผ่าน ${provider.toUpperCase()}`, 'success'),
    { sortOrder: totalUsers + 10 }
  );
  issueSession(req, res, newUser.id);
  return okSnapshot(res, newUser.id, { user: newUser });
});

app.post('/api/auth/register-organizer', (req, res) => {
  const { user: sessionUser } = resolveSessionUser(req);
  const p = req.body ?? {};
  const email = String(p.email ?? '').trim().toLowerCase();
  const password = String(p.password ?? '');

  // Signed in: the organization goes to the signed-in account. Signed out: this creates a new
  // account, so it needs its own password, and an email that already has an account must sign in
  // first (1 Dec 2026: before this, typing someone else's email signed you in as them).
  if (!sessionUser) {
    if (!email) return res.status(400).json({ ok: false, error: 'กรุณากรอกอีเมล' });
    if (password.length < 8) {
      return res.status(400).json({ ok: false, error: 'รหัสผ่านต้องมีความยาวอย่างน้อย 8 ตัวอักษร' });
    }
    const taken = db.prepare('SELECT id FROM users WHERE LOWER(contact_email) = ?').get(email);
    if (taken) {
      return res.status(409).json({
        ok: false,
        error: 'อีเมลนี้มีบัญชีอยู่แล้ว กรุณาเข้าสู่ระบบด้วยบัญชีนั้นก่อน แล้วจึงขึ้นทะเบียนผู้จัดงาน',
      });
    }
  }

  const orgCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM organizations').get() as { cnt: number }
  ).cnt;
  const userCount = (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }).cnt;

  const newOrgId = freshId('organizations', p.clientOrgId, `org-onb-${Date.now()}`);
  const refNo = `ORG-REF-2026-${8840 + orgCount + 1}`;
  const newOrg: Organization = {
    id: newOrgId,
    code: `ORG-NEW-${orgCount + 10}`,
    nameTh: String(p.orgNameTh ?? '').trim(),
    nameEn: String(p.orgNameEn ?? '').trim(),
    province: String(p.province ?? 'เชียงใหม่'),
    // no platform review of new organizers for now (2 Dec 2026, user decision); the bank account
    // still counts as not ready, since nobody has checked it
    verificationStatus: 'verified',
    workflowStatus: 'APPROVED',
    referenceNumber: refNo,
    orgType: p.orgType,
    businessRegNumber: p.businessRegNumber,
    website: p.website,
    orgPhone: p.orgPhone,
    officeAddress: {
      address: String(p.address ?? ''),
      province: String(p.province ?? ''),
      district: String(p.district ?? ''),
      subdistrict: String(p.subdistrict ?? ''),
      postalCode: String(p.postalCode ?? ''),
      country: 'Thailand',
    },
    descriptionTh: p.descriptionTh,
    previousEvents: p.previousEvents,
    facebookPage: p.facebookPage,
    mainContact: {
      name: String(p.mainContactName ?? ''),
      position: String(p.mainContactPosition ?? ''),
      phone: String(p.mainContactPhone ?? ''),
      email: String(p.mainContactEmail ?? ''),
    },
    documents: Array.isArray(p.documents) ? p.documents : [],
    verificationHistory: [
      {
        id: `vh-${Date.now()}`,
        status: 'APPROVED',
        actorName: `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim(),
        note: `ขึ้นทะเบียนผู้จัดงาน (${p.orgType}) พร้อมเอกสาร ${(p.documents ?? []).length} รายการ`,
        timestamp: nowThaiStamp(),
      },
    ],
    submittedAt: nowThaiStamp(),
    payoutBankSummary: 'ยังไม่ได้ยืนยันบัญชีรับเงิน',
    payoutReady: false,
    contactEmail: String(p.orgEmail || email),
  };

  const existingUser = sessionUser;

  let targetUser: UserAccount;
  db.exec('BEGIN IMMEDIATE');
  try {
    upsertOrganizationRow(newOrg, orgCount + 10);
    if (existingUser) {
      targetUser = {
        ...existingUser,
        memberships: [
          ...existingUser.memberships.filter((m) => m.organizationId !== newOrgId),
          { organizationId: newOrgId, role: 'owner' },
        ],
      };
      upsertUserRow(targetUser, { preservePasswordHash: true });
    } else {
      const fullName = `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || 'ผู้จัดงานใหม่';
      targetUser = {
        id: `usr-org-${Date.now()}`,
        code: `USR-${userCount + 930}`,
        fullNameTh: fullName,
        fullNameEn: fullName,
        contactEmail: email || null,
        emailVerified: true,
        hasPassword: true,
        identities: [
          {
            id: `id-org-pw-${Date.now()}`,
            provider: 'password',
            providerSubject: email,
            providerEmail: email,
            linkedAt: nowThaiStamp(),
          },
        ],
        sessions: [
          {
            id: `ses-org-${Date.now()}`,
            deviceLabel: 'เบราว์เซอร์ปัจจุบัน (ขึ้นทะเบียนผู้จัด)',
            locationHint: `${newOrg.province}, ไทย`,
            lastActiveAt: 'เมื่อสักครู่',
            isCurrentDevice: true,
          },
        ],
        memberships: [{ organizationId: newOrgId, role: 'owner' }],
        demoRoleSummary: `ผู้จัดงานใหม่ (${newOrg.nameTh})`,
        isDemoPreset: false,
      };
      upsertUserRow(targetUser, {
        passwordPlain: password,
        sortOrder: userCount + 10,
      });
    }

    recordAudit(
      targetUser,
      newOrgId,
      `ยื่นคำขอขึ้นทะเบียนผู้จัดงานใหม่ (${refNo})`,
      `${newOrg.nameTh} · สถานะเริ่มต้น SUBMITTED (PENDING_REVIEW)`
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  issueSession(req, res, targetUser.id);
  return okSnapshot(res, targetUser.id, { user: targetUser, organization: newOrg });
});

app.patch('/api/account/profile', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const incoming = (req.body?.profile ?? {}) as RunnerProfileData;
  // profile pictures are cropped to a small JPEG in the browser; refuse anything far larger
  const tooBig = (v?: string) => typeof v === 'string' && v.length > AVATAR_MAX_DATA_URL_CHARS;
  if (tooBig(incoming.avatarDataUrl) || (incoming.savedParticipants ?? []).some((pt) => tooBig(pt.avatarDataUrl))) {
    return res.status(400).json({ ok: false, error: 'รูปโปรไฟล์ใหญ่เกินกำหนด กรุณาเลือกรูปใหม่' });
  }
  // saved friends never carry the owner's own email or phone (26 Nov 2026); entries saved
  // before email was asked for may still lack one, so presence is checked when registering
  if (incoming.savedParticipants) {
    const owner = { email: user.contactEmail, phone: incoming.phone ?? user.runnerProfile?.phone };
    for (const pt of incoming.savedParticipants) {
      const problem = firstFriendContactProblem(friendContactProblems(pt, owner));
      if (problem) return res.status(400).json({ ok: false, error: problem });
    }
  }
  if ((incoming.emergencyContacts?.length ?? 0) > MAX_EMERGENCY_CONTACTS) {
    return res.status(400).json({
      ok: false,
      error: `บันทึกผู้ติดต่อฉุกเฉินได้สูงสุด ${MAX_EMERGENCY_CONTACTS} คน`,
    });
  }
  const fullNameTh = String(
    req.body?.fullNameTh ||
      (incoming.firstName && incoming.lastName
        ? `${incoming.firstName.trim()} ${incoming.lastName.trim()}`.trim()
        : user.fullNameTh)
  );
  const fullNameEn = String(
    req.body?.fullNameEn ||
      (incoming.firstNameEn || incoming.lastNameEn
        ? `${incoming.firstNameEn ?? ''} ${incoming.lastNameEn ?? ''}`.trim()
        : user.fullNameEn)
  );

  // Sync legacy primary emergency contact fields for backward compatibility
  const primaryEc =
    incoming.emergencyContacts?.find((c) => c.isPrimary) ??
    incoming.emergencyContacts?.[0];
  const mergedProfile: RunnerProfileData = {
    ...user.runnerProfile,
    ...incoming,
    phoneVerified: Boolean(
      (incoming.phone ?? user.runnerProfile?.phone ?? '').trim()
    ),
    emergencyContactName: primaryEc?.contactName ?? incoming.emergencyContactName,
    emergencyContactRelation: primaryEc?.relationship ?? incoming.emergencyContactRelation,
    emergencyContactPhone: primaryEc?.phone ?? incoming.emergencyContactPhone,
  };

  // Achievements remain strictly server/system controlled (Runner cannot overwrite)
  const updated: UserAccount = {
    ...user,
    fullNameTh,
    fullNameEn,
    runnerProfile: mergedProfile,
  };
  upsertUserRow(updated, { preservePasswordHash: true });

  recordAudit(
    updated,
    'PLATFORM-HQ',
    `อัปเดตข้อมูล Runner Profile (${updated.code})`,
    `Preferred Shirt: ${mergedProfile.preferredShirtSize ?? '-'} · Addresses: ${
      mergedProfile.savedAddresses?.length ?? 0
    } · Emergency Contacts: ${mergedProfile.emergencyContacts?.length ?? 0}`
  );
  return okSnapshot(res, updated.id, { user: updated });
});

app.post('/api/account/verify-phone', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const phone = String(req.body?.phone ?? '').trim();
  const otp = String(req.body?.otp ?? '').trim();
  if (phone.replace(/\D/g, '').length < 9) {
    return res.status(400).json({ ok: false, error: 'กรุณาระบุเบอร์โทรศัพท์ให้ครบ 9–10 หลัก' });
  }
  if (otp && otp !== '123456') {
    return res.status(400).json({ ok: false, error: 'รหัสยืนยัน OTP ไม่ถูกต้อง' });
  }
  const updatedProfile: RunnerProfileData = {
    ...user.runnerProfile,
    phone,
    phoneVerified: true,
  };
  const updated: UserAccount = { ...user, runnerProfile: updatedProfile };
  upsertUserRow(updated, { preservePasswordHash: true });
  recordAudit(updated, 'PLATFORM-HQ', `ยืนยันเบอร์โทรศัพท์ใหม่ (${updated.code})`, phone);
  return okSnapshot(res, updated.id, { user: updated });
});

app.post('/api/account/status', (req, res) => {
  const { user, tokenHash } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const action = String(req.body?.action ?? '');
  const reason = String(req.body?.reason ?? '').trim();

  if (action === 'deactivate') {
    const updated: UserAccount = { ...user, accountStatus: 'deactivated' };
    upsertUserRow(updated, { preservePasswordHash: true });
    recordAudit(
      updated,
      'PLATFORM-HQ',
      `ผู้ใช้สั่งปิดพักบัญชีชั่วคราว (${updated.code})`,
      reason || 'Account Deactivated by User'
    );
    if (tokenHash) {
      db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
    }
    clearSessionCookie(res);
    return okSnapshot(res, null);
  }

  if (action === 'request_deletion') {
    const confirmCode = String(req.body?.confirmCode ?? '').trim().toUpperCase();
    if (confirmCode !== user.code.toUpperCase()) {
      return res.status(400).json({
        ok: false,
        error: `กรุณาพิมพ์รหัสบัญชี ${user.code} ให้ถูกต้องเพื่อยืนยันคำขอลบบัญชี`,
      });
    }
    const updated: UserAccount = {
      ...user,
      accountStatus: 'deletion_requested',
      deletionRequestReason: reason || 'ขอลบบัญชีตามนโยบายความเป็นส่วนตัว',
      deletionRequestedAt: nowThaiStamp(),
    };
    upsertUserRow(updated, { preservePasswordHash: true });
    recordAudit(
      updated,
      'PLATFORM-HQ',
      `ส่งคำขอลบบัญชีผู้ใช้งาน (${updated.code})`,
      updated.deletionRequestReason!
    );
    return okSnapshot(res, updated.id, { user: updated });
  }

  if (action === 'cancel_deletion') {
    const updated: UserAccount = {
      ...user,
      accountStatus: 'active',
      deletionRequestReason: undefined,
      deletionRequestedAt: undefined,
    };
    upsertUserRow(updated, { preservePasswordHash: true });
    recordAudit(updated, 'PLATFORM-HQ', `ยกเลิกคำขอลบบัญชี (${updated.code})`, 'active');
    return okSnapshot(res, updated.id, { user: updated });
  }

  return res.status(400).json({ ok: false, error: 'ไม่รู้จักคำสั่งจัดการสถานะบัญชี' });
});

app.post('/api/account/verify-email', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const otp = req.body?.otp !== undefined ? String(req.body.otp).trim() : undefined;
  if (!email) return res.status(400).json({ ok: false, error: 'กรุณาระบุอีเมล' });
  if (otp !== undefined && otp !== '123456') {
    return res.status(400).json({ ok: false, error: 'รหัสยืนยัน OTP อีเมลไม่ถูกต้อง' });
  }
  const dup = db
    .prepare('SELECT id FROM users WHERE LOWER(contact_email) = ? AND id != ?')
    .get(email, user.id) as { id: string } | undefined;
  if (dup) {
    return res.status(409).json({ ok: false, error: 'อีเมลนี้ถูกผูกกับบัญชีอื่นในระบบแล้ว' });
  }
  // without a code the email is saved but not marked verified
  const updated: UserAccount = { ...user, contactEmail: email, emailVerified: otp !== undefined };
  upsertUserRow(updated, { preservePasswordHash: true });
  recordAudit(updated, 'PLATFORM-HQ', `ยืนยันอีเมลติดต่อ (${updated.code})`, email);
  return okSnapshot(res, updated.id, { user: updated });
});

app.post('/api/account/password/request-code', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  if (!user.contactEmail) {
    return res.status(400).json({
      ok: false,
      error: 'บัญชีนี้ยังไม่มีอีเมลติดต่อ กรุณาเพิ่มอีเมลก่อนเปลี่ยนรหัสผ่าน',
    });
  }
  const prev = pendingPasswordCodes.get(user.id);
  const now = Date.now();
  if (prev && now - prev.issuedAt < PW_CODE_RESEND_MS) {
    const wait = Math.ceil((PW_CODE_RESEND_MS - (now - prev.issuedAt)) / 1000);
    return res.status(429).json({ ok: false, error: `กรุณารอ ${wait} วินาทีก่อนขอรหัสใหม่` });
  }
  pendingPasswordCodes.set(user.id, { issuedAt: now, expiresAt: now + PW_CODE_TTL_MS, attempts: 0 });
  passwordChangeGrants.delete(user.id);
  recordAudit(user, 'PLATFORM-HQ', `ขอรหัสยืนยันเพื่อเปลี่ยนรหัสผ่าน (${user.code})`, 'sandbox-email');
  return res.json({
    ok: true,
    data: { sentTo: maskEmailForNotice(user.contactEmail), expiresInSec: PW_CODE_TTL_MS / 1000 },
  });
});

app.post('/api/account/password/verify-code', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const pending = pendingPasswordCodes.get(user.id);
  if (!pending || pending.expiresAt < Date.now()) {
    pendingPasswordCodes.delete(user.id);
    return res.status(400).json({ ok: false, error: 'รหัสหมดอายุแล้ว กรุณาขอรหัสใหม่' });
  }
  if (pending.attempts >= PW_CODE_MAX_ATTEMPTS) {
    pendingPasswordCodes.delete(user.id);
    return res.status(429).json({ ok: false, error: 'กรอกรหัสผิดเกินกำหนด กรุณาขอรหัสใหม่' });
  }
  const otp = String(req.body?.otp ?? '').trim();
  if (otp !== SANDBOX_EMAIL_OTP) {
    pending.attempts += 1;
    const left = PW_CODE_MAX_ATTEMPTS - pending.attempts;
    return res.status(400).json({
      ok: false,
      error: `รหัสยืนยันไม่ถูกต้อง (เหลืออีก ${left} ครั้ง)`,
    });
  }
  pendingPasswordCodes.delete(user.id);
  const grant = generateSessionToken();
  passwordChangeGrants.set(user.id, { grant, expiresAt: Date.now() + PW_CODE_TTL_MS });
  return res.json({ ok: true, data: { grant } });
});

app.post('/api/account/password', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const newPassword = String(req.body?.newPassword ?? 'demo1234');
  const hasPwIdentity = user.identities.some((i) => i.provider === 'password');
  if (newPassword.length < 8) {
    return res.status(400).json({ ok: false, error: 'รหัสผ่านต้องมีความยาวอย่างน้อย 8 ตัวอักษร' });
  }
  const grant = String(req.body?.grant ?? '');
  const stored = passwordChangeGrants.get(user.id);
  if (!stored || stored.grant !== grant || stored.expiresAt < Date.now()) {
    return res.status(403).json({
      ok: false,
      error: 'กรุณายืนยันตัวตนด้วยรหัสทางอีเมลก่อนเปลี่ยนรหัสผ่าน (สิทธิ์หมดอายุหรือไม่ถูกต้อง)',
    });
  }
  passwordChangeGrants.delete(user.id);
  const updated: UserAccount = {
    ...user,
    hasPassword: true,
    passwordChangedAt: new Date().toISOString(),
    identities: hasPwIdentity
      ? user.identities
      : [
          ...user.identities,
          {
            id: `id-pw-${Date.now()}`,
            provider: 'password',
            providerSubject: user.contactEmail ?? user.code,
            linkedAt: nowThaiStamp(),
          },
        ],
  };
  upsertUserRow(updated, { passwordPlain: newPassword });
  return okSnapshot(res, updated.id, { user: updated });
});

app.post('/api/account/providers', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const rawProv = String(req.body?.provider ?? 'google');
  const provider = (
    rawProv === 'line' ? 'line' : rawProv === 'facebook' ? 'facebook' : 'google'
  ) as 'google' | 'line' | 'facebook';
  if (user.identities.some((i) => i.provider === provider)) {
    return okSnapshot(res, user.id);
  }
  const updated: UserAccount = {
    ...user,
    identities: [
      ...user.identities,
      {
        id: `id-${provider}-${Date.now()}`,
        provider,
        providerSubject: `${provider}-linked-${Date.now()}`,
        linkedAt: nowThaiStamp(),
      },
    ],
  };
  upsertUserRow(updated, { preservePasswordHash: true });
  return okSnapshot(res, updated.id);
});

app.delete('/api/account/providers/:provider', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const provider = req.params.provider as AuthProviderType;
  if (user.identities.length <= 1) {
    return res.status(400).json({
      ok: false,
      error:
        'ไม่อนุญาตให้ถอดช่องทางเข้าสู่ระบบช่องทางสุดท้าย กรุณาเพิ่มรหัสผ่านหรือเชื่อมช่องทางอื่นทดแทนก่อน',
    });
  }
  const updated: UserAccount = {
    ...user,
    hasPassword: provider === 'password' ? false : user.hasPassword,
    identities: user.identities.filter((i) => i.provider !== provider),
  };
  upsertUserRow(updated, { preservePasswordHash: provider !== 'password' });
  return okSnapshot(res, updated.id);
});

app.delete('/api/account/sessions/:id', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const target = user.sessions.find((s) => s.id === req.params.id);
  if (!target) return res.status(404).json({ ok: false, error: 'ไม่พบอุปกรณ์นี้ในบัญชี' });
  if (target.isCurrentDevice) {
    return res.status(400).json({
      ok: false,
      error: 'ออกจากระบบเครื่องที่กำลังใช้งานอยู่ได้จากเมนูบัญชี (ออกจากระบบ)',
    });
  }
  const updated: UserAccount = {
    ...user,
    sessions: user.sessions.filter((s) => s.id !== target.id),
  };
  upsertUserRow(updated, { preservePasswordHash: true });
  recordAudit(updated, 'PLATFORM-HQ', `ออกจากระบบอุปกรณ์ (${updated.code})`, target.deviceLabel);
  return okSnapshot(res, updated.id);
});

app.post('/api/account/consents', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const type = String(req.body?.type ?? '');
  // Privacy notice acknowledgement after sign-in (new version or no record yet).
  // Only the current version can be acknowledged, and it cannot be "withdrawn" here.
  if (type === 'privacy') {
    const version = String(req.body?.version ?? '');
    if (version !== PRIVACY_NOTICE_VERSION) {
      return res.status(400).json({ ok: false, error: 'เวอร์ชันประกาศความเป็นส่วนตัวไม่ตรงกับฉบับปัจจุบัน' });
    }
    const acknowledged: UserAccount = {
      ...user,
      consents: [
        ...(user.consents ?? []),
        {
          id: `cs-${Date.now()}-p`,
          type: 'privacy',
          granted: true,
          version: PRIVACY_NOTICE_VERSION,
          recordedAt: new Date().toISOString(),
          source: 'login_prompt',
        },
      ],
    };
    upsertUserRow(acknowledged, { preservePasswordHash: true });
    recordAudit(acknowledged, 'PLATFORM-HQ', `รับทราบประกาศความเป็นส่วนตัว (${acknowledged.code})`, PRIVACY_NOTICE_VERSION);
    return okSnapshot(res, acknowledged.id);
  }
  if (type !== 'marketing') {
    // Terms acceptance is captured at sign-up only; it cannot be toggled here.
    return res.status(400).json({ ok: false, error: 'ปรับได้เฉพาะการยินยอมรับข่าวสารการตลาด' });
  }
  const granted = Boolean(req.body?.granted);
  const updated: UserAccount = {
    ...user,
    consents: [
      ...(user.consents ?? []),
      {
        id: `cs-${Date.now()}-m`,
        type: 'marketing',
        granted,
        recordedAt: new Date().toISOString(),
        source: 'account_settings',
      },
    ],
  };
  upsertUserRow(updated, { preservePasswordHash: true });
  recordAudit(
    updated,
    'PLATFORM-HQ',
    `${granted ? 'ยินยอม' : 'ยกเลิกการยินยอม'}รับข่าวสารการตลาด (${updated.code})`,
    'marketing'
  );
  return okSnapshot(res, updated.id);
});

// Personal data copy (PDPA right of access). Returns only the signed-in user's own records.
app.get('/api/account/export', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const state = readSystemState();
  const email = (user.contactEmail ?? '').toLowerCase();
  // by email only for entries no account owns: an email can be typed into a profile without proof
  const registrations = state.registrations.filter(
    (r) =>
      r.runnerUserId === user.id ||
      (!r.runnerUserId && email !== '' && (r.email ?? '').toLowerCase() === email)
  );
  const { demoPasswordHint: _hint, ...safeUser } = user;
  recordAudit(user, 'PLATFORM-HQ', `ดาวน์โหลดสำเนาข้อมูลส่วนบุคคล (${user.code})`, 'export');
  return res.json({
    ok: true,
    data: {
      exportedAt: new Date().toISOString(),
      note: 'สำเนาข้อมูลจากระบบ กระต่าย บนเครื่อง — ไม่รวมรหัสผ่านหรือข้อมูลลับ',
      account: safeUser,
      registrations,
    },
  });
});

app.post('/api/account/revoke-sessions', (req, res) => {
  const { user, tokenHash } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  if (tokenHash) {
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ? AND token_hash != ?').run(
      user.id,
      tokenHash
    );
  }
  const updated: UserAccount = {
    ...user,
    sessions: user.sessions.filter((s) => s.isCurrentDevice),
  };
  upsertUserRow(updated, { preservePasswordHash: true });
  return okSnapshot(res, updated.id);
});

/* ==================== INVITATIONS & QUICK ORG APPLY ==================== */

app.post('/api/invitations/accept', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const code = String(req.body?.code ?? '').trim().toUpperCase();
  // wrong codes count like wrong passwords, so codes cannot be tried one after another
  const guessKey = `invite:${user.id}`;
  if (loginBlocked(req, guessKey)) {
    return res
      .status(429)
      .json({ ok: false, error: 'กรอกรหัสคำเชิญผิดหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่' });
  }
  const invRow = db
    .prepare('SELECT * FROM invitations WHERE UPPER(invite_code) = ?')
    .get(code) as Record<string, unknown> | undefined;
  if (!invRow) {
    noteLoginFailure(req, guessKey);
    return res.status(404).json({ ok: false, error: 'ไม่พบรหัสคำเชิญนี้ในระบบ' });
  }
  if (invRow.used_by_user_id) {
    return res.status(409).json({
      ok: false,
      error: 'รหัสคำเชิญนี้ถูกใช้งานไปแล้ว (คำเชิญทีมจำกัดการใช้เพียงครั้งเดียว)',
    });
  }
  const orgId = String(invRow.organization_id);
  if (user.memberships.some((m) => m.organizationId === orgId)) {
    return res.status(409).json({ ok: false, error: 'บัญชีของคุณเป็นสมาชิกขององค์กรนี้อยู่แล้ว' });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE invitations SET used_by_user_id = ? WHERE id = ?').run(
      user.code,
      String(invRow.id)
    );
    const updatedUser: UserAccount = {
      ...user,
      memberships: [
        ...user.memberships,
        {
          organizationId: orgId,
          role: invRow.role as OrgRole,
          assignedEventIds: invRow.assigned_event_ids_json
            ? (JSON.parse(String(invRow.assigned_event_ids_json)) as string[])
            : undefined,
        },
      ],
    };
    upsertUserRow(updatedUser, { preservePasswordHash: true });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return okSnapshot(res, user.id);
});

app.post('/api/invitations', (req, res) => {
  const { user } = resolveSessionUser(req);
  const orgId = String(req.body?.orgId ?? '');
  const role = String(req.body?.role ?? 'staff') as OrgRole;
  if (!hasOrgRole(user, orgId, ['owner'])) {
    return res.status(403).json({ ok: false, error: 'เฉพาะเจ้าขององค์กรจึงออกรหัสคำเชิญได้' });
  }
  if (!ORG_ROLES.includes(role)) {
    return res.status(400).json({ ok: false, error: 'บทบาทไม่ถูกต้อง' });
  }
  // The code is the only thing standing between a signed-in stranger and the team, so it must not
  // be guessable (it used to be one of ~900): the page proposes a long random one, and anything
  // shorter or already in use is replaced here.
  const proposedCode = String(req.body?.inviteCode ?? '').trim().toUpperCase();
  const codeFree =
    INVITE_CODE_PATTERN.test(proposedCode) &&
    !db.prepare('SELECT 1 FROM invitations WHERE UPPER(invite_code) = ?').get(proposedCode);
  const inv: TeamInvitation = {
    id: freshId('invitations', req.body?.id, `inv-${Date.now()}`),
    inviteCode: codeFree ? proposedCode : newInviteCode(role),
    organizationId: orgId,
    role,
    expiresAt: '2026-12-15',
  };
  db.prepare(`
    INSERT INTO invitations (id, sort_order, invite_code, organization_id, role, expires_at)
    VALUES (?, 1, ?, ?, ?, ?)
  `).run(inv.id, inv.inviteCode, inv.organizationId, inv.role, inv.expiresAt);
  return okSnapshot(res, user!.id, { invitation: inv });
});

app.post('/api/organizations', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  const orgNameTh = String(req.body?.orgNameTh ?? '').trim();
  const province = String(req.body?.province ?? 'เชียงใหม่').trim();
  const orgCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM organizations').get() as { cnt: number }
  ).cnt;
  const newOrg: Organization = {
    id: freshId('organizations', req.body?.id, `org-custom-${Date.now()}`),
    code: `ORG-NEW-0${orgCount + 1}`,
    // no "(รอตรวจสอบผู้จัด)" and no platform review for now (2 Dec 2026, user decision)
    nameTh: orgNameTh.replace(/\s*\(รอตรวจสอบผู้จัด\)/g, ''),
    nameEn: orgNameTh,
    province,
    verificationStatus: 'verified',
    workflowStatus: 'APPROVED',
    payoutBankSummary: 'ยังไม่ได้ยืนยันบัญชีรับเงิน',
    payoutReady: false,
    contactEmail: user.contactEmail ?? 'pending@demo.local',
  };
  db.exec('BEGIN IMMEDIATE');
  try {
    upsertOrganizationRow(newOrg, orgCount + 10);
    const updatedUser: UserAccount = {
      ...user,
      memberships: [
        ...user.memberships.filter((m) => m.organizationId !== newOrg.id),
        { organizationId: newOrg.id, role: 'owner' },
      ],
    };
    upsertUserRow(updatedUser, { preservePasswordHash: true });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return okSnapshot(res, user.id, { organization: newOrg });
});

/* ==================== REGISTRATIONS & MERCH ORDERS (ATOMIC) ==================== */

/* ======================================================================================
 * Registration orders (28 Nov 2026, docs/group-registration-plan.md phase 1): one order holds
 * one or more people, each a registration of their own (own seat, shirt, BIB and QR), paid
 * once. Every seat, shirt and souvenir of the order is booked in one SQLite transaction: the
 * whole order gets its places or none do. The single-person form uses the same code (an order
 * of one), so the rules live in one place.
 * ====================================================================================== */

/** the most people one order may hold, whatever the organizer sets */
const ORDER_ENTRY_CAP = 20;
const maxEntriesOf = (ev: RaceEvent) =>
  Math.min(ORDER_ENTRY_CAP, Math.max(1, Math.floor(Number(ev.maxEntriesPerOrder ?? 10)) || 10));

/** one person of an order, as the browser sends it */
interface OrderEntryInput {
  /** made by the browser for this checkout attempt; a retry resends it (no second seat) */
  id: string;
  categoryId: string;
  forFriend: boolean;
  participantNameTh: string;
  participantNameEn: string;
  phone: string;
  emergencyContact: string;
  shirtSize: string;
  /** the event's shirt set the size is from (1 Dec 2026); may be empty when the distance has one set */
  shirtSetId: string;
  participantSnapshot: RegistrationRecord['participantSnapshot'];
  customAnswers: unknown;
}

interface OrderInput {
  eventId: string;
  buyerName: string;
  entries: OrderEntryInput[];
  acceptedPaymentTermsVersion: string;
  acceptedPrivacyVersion: string;
  marketingConsent: boolean;
  formVersion?: string;
  kitByPost: boolean;
  shippingAddressSnapshot?: string;
  addonItems: unknown[];
  addonOrderId?: string;
  immediate: boolean;
}

const entryFrom = (raw: Record<string, unknown>): OrderEntryInput => ({
  id: raw.id ? String(raw.id).slice(0, 80) : '',
  categoryId: String(raw.categoryId ?? ''),
  forFriend: Boolean(raw.forFriend),
  participantNameTh: String(raw.participantNameTh ?? '').slice(0, 200),
  participantNameEn: String(raw.participantNameEn ?? '').slice(0, 200),
  phone: String(raw.phone ?? '').slice(0, 40),
  emergencyContact: String(raw.emergencyContact ?? '').slice(0, 300),
  shirtSize: String(raw.shirtSize ?? '').slice(0, 20),
  shirtSetId: String(raw.shirtSetId ?? '').slice(0, 80),
  participantSnapshot:
    raw.participantSnapshot && typeof raw.participantSnapshot === 'object'
      ? (raw.participantSnapshot as RegistrationRecord['participantSnapshot'])
      : undefined,
  customAnswers: raw.customAnswers,
});

const orderFrom = (payload: Record<string, unknown>, entries: OrderEntryInput[]): OrderInput => ({
  eventId: String(payload.eventId ?? ''),
  buyerName: String(payload.buyerName ?? '').slice(0, 200),
  entries,
  acceptedPaymentTermsVersion: String(payload.acceptedPaymentTermsVersion ?? ''),
  acceptedPrivacyVersion: String(payload.acceptedPrivacyVersion ?? ''),
  marketingConsent: Boolean(payload.marketingConsent),
  formVersion: typeof payload.formVersion === 'string' ? payload.formVersion : undefined,
  kitByPost: payload.kitDeliveryMethod === 'postal_shipping',
  shippingAddressSnapshot: payload.shippingAddressSnapshot ? String(payload.shippingAddressSnapshot) : undefined,
  addonItems: Array.isArray(payload.addonItems)
    ? payload.addonItems
    : payload.addonProductId || (payload.addonProduct as { id?: string } | undefined)
      ? [{ productId: payload.addonProductId ?? (payload.addonProduct as { id?: string }).id, variantSize: payload.addonSize, quantity: 1 }]
      : [],
  addonOrderId: payload.addonOrderId ? String(payload.addonOrderId) : undefined,
  immediate: Boolean(payload.simulateImmediateWebhook),
});

type BookFail = { fail: true; status: number; body: Record<string, unknown> };
type BookDone = { fail: false; regs: RegistrationRecord[]; addonOrders: MerchOrderRecord[]; replayed: boolean };

/** who a person is, for spotting the same runner twice: English name + date of birth */
function personKey(ps: RegistrationRecord['participantSnapshot'], nameEn?: string): string | null {
  const fromSnap = `${ps?.firstNameEn ?? ''} ${ps?.lastNameEn ?? ''}`.trim();
  const name = (fromSnap || String(nameEn ?? '')).trim().toLowerCase().replace(/\s+/g, ' ');
  const dob = String(ps?.dateOfBirth ?? '').trim().slice(0, 10);
  return name && dob ? `${name}|${dob}` : null;
}

/** every registration of an order, lead (first) first */
function orderRegistrations(orderCode: string): RegistrationRecord[] {
  const rows = db
    .prepare('SELECT detail_json FROM registrations WHERE order_code = ? ORDER BY sort_order, id')
    .all(orderCode) as { detail_json: string }[];
  const regs = rows.map((r) => JSON.parse(r.detail_json) as RegistrationRecord);
  return regs.sort((x, y) => (x.orderEntryNo ?? 1) - (y.orderEntryNo ?? 1));
}

/**
 * Checks and books one order. Call inside BEGIN IMMEDIATE; on a failure nothing has been
 * written and the caller rolls back. Problems name the person ("คนที่ 2: …") when the order
 * holds more than one, so the form can point at the right card.
 */
function bookOrderInTx(user: UserAccount | null, o: OrderInput): BookFail | BookDone {
  const fail = (status: number, error: string, extra: Record<string, unknown> = {}): BookFail => ({
    fail: true,
    status,
    body: { ok: false, error, ...extra },
  });
  const many = o.entries.length > 1;
  const who = (i: number) => (many ? `คนที่ ${i + 1}: ` : '');
  if (o.entries.length === 0) return fail(400, 'กรุณาเพิ่มผู้สมัครอย่างน้อย 1 คน');
  if (o.entries.length > ORDER_ENTRY_CAP) return fail(400, `สมัครได้ไม่เกิน ${ORDER_ENTRY_CAP} คนต่อครั้ง`);

  // a retry of an order already booked gets that order back (no second seat or shirt)
  const ids = o.entries.map((e) => e.id).filter(Boolean);
  if (new Set(ids).size !== ids.length) return fail(400, 'ข้อมูลผู้สมัครซ้ำกัน กรุณาเริ่มสมัครใหม่');
  for (const id of ids) {
    const prior = db.prepare('SELECT runner_user_id, order_code FROM registrations WHERE id = ?').get(id) as
      | { runner_user_id: string | null; order_code: string }
      | undefined;
    if (!prior) continue;
    if ((prior.runner_user_id ?? null) !== (user?.id ?? null)) {
      return fail(409, 'รหัสคำสั่งซื้อนี้ถูกใช้ไปแล้ว กรุณาเริ่มสมัครใหม่');
    }
    const regs = orderRegistrations(prior.order_code);
    const leadCode = regs[0]?.regCode;
    const addonOrders = leadCode ? readSystemState().merchOrders.filter((m) => m.linkedRegistrationCode === leadCode) : [];
    return { fail: false, regs, addonOrders, replayed: true };
  }

  const evRow = db.prepare('SELECT detail_json FROM events WHERE id = ?').get(o.eventId) as
    | { detail_json: string }
    | undefined;
  if (!evRow) return fail(404, 'ไม่พบงานวิ่งที่เลือก');
  const ev = JSON.parse(evRow.detail_json) as RaceEvent;
  if (ev.status !== 'published') return fail(400, 'งานวิ่งนี้ไม่ได้เปิดรับสมัครในขณะนี้');
  // an announced event: the page is up, registration opens later (2 Dec 2026)
  if (isAnnounced(ev, Date.now())) return fail(409, 'งานนี้ยังไม่เปิดรับสมัคร');
  const max = maxEntriesOf(ev);
  if (o.entries.length > max) return fail(400, `งานนี้สมัครได้ไม่เกิน ${max} คนต่อครั้ง`);
  // "yourself" once per order (a friend is anyone else)
  if (o.entries.filter((e) => !e.forFriend).length > 1) {
    return fail(400, 'สมัครให้ตนเองได้ 1 คนต่อคำสั่งซื้อ คนอื่นให้เลือก "สมัครให้ผู้อื่น"');
  }
  // the same person twice: same English name and date of birth (the ID number is kept masked,
  // so it cannot tell two people apart). Twice in this order, or already holding a place in this
  // event from an earlier order (28 Nov 2026, user request "เพิ่มการกันซ้ำ"). Cancelled, refunded
  // and expired entries do not count; holds whose time is up were freed before this runs.
  const people = new Map<string, number>();
  const holders = new Map<string, RegistrationRecord>();
  let ownSelf: RegistrationRecord | undefined;
  for (const row of db
    .prepare(
      `SELECT detail_json FROM registrations WHERE event_id = ? AND registration_status IN ('confirmed', 'pending_payment')`
    )
    .all(ev.id) as { detail_json: string }[]) {
    const r = JSON.parse(row.detail_json) as RegistrationRecord;
    const key = personKey(r.participantSnapshot, r.participantNameEn);
    if (key && !holders.has(key)) holders.set(key, r);
    if (isOwnSelfEntry(r, user)) ownSelf = ownSelf ?? r;
  }
  // "yourself" once per event (1 Dec 2026, user report): the account's own entry is known by its
  // flag, so a second one is refused even when the name or date of birth was typed differently
  const selfAt = o.entries.findIndex((e) => !e.forFriend);
  if (ownSelf && selfAt >= 0) {
    return fail(
      409,
      `${who(selfAt)}คุณสมัครงานนี้แล้ว (${ownSelf.regCode}${ownSelf.registrationStatus === 'pending_payment' ? ' รอชำระเงิน' : ''}) เลือก "สมัครให้ผู้อื่น" สำหรับคนอื่น`,
      { entryIndex: selfAt, duplicate: 'event' }
    );
  }
  for (const [i, e] of o.entries.entries()) {
    const key = personKey(e.participantSnapshot, e.participantNameEn);
    if (!key) continue;
    const at = people.get(key);
    if (at !== undefined) return fail(400, `${who(i)}เป็นคนเดียวกับคนที่ ${at + 1} ในคำสั่งซื้อนี้`, { entryIndex: i, duplicate: 'order' });
    people.set(key, i);
    const held = holders.get(key);
    if (held) {
      // the account's own entry is named; someone else's is not shown to this account
      const mine = held.runnerUserId && held.runnerUserId === user?.id;
      return fail(
        409,
        mine
          ? `${who(i)}ผู้สมัครคนนี้มีใบสมัครในงานนี้แล้ว (${held.regCode}${held.registrationStatus === 'pending_payment' ? ' รอชำระเงิน' : ''}) ดูได้ที่ ประวัติการสมัคร & การสั่งซื้อ`
          : `${who(i)}ผู้สมัครคนนี้มีใบสมัครในงานนี้แล้ว หากไม่ได้สมัครเอง กรุณาติดต่อผู้จัดงาน`,
        { entryIndex: i, duplicate: 'event' }
      );
    }
  }

  // the form version this runner filled in (27 Nov 2026): a runner who started before a new
  // version went live, or before web registration was paused, finishes on what they saw
  const gate = formGate(ev, o.formVersion, Date.now());
  if (!gate.ok) return fail(409, gate.error);

  // Atomic seat counts inside the transaction, with the people of this order added one by one
  const seatsInEvent = (
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM registrations
         WHERE event_id = ? AND registration_status IN ('confirmed', 'pending_payment')`
      )
      .get(ev.id) as { cnt: number }
  ).cnt;
  const seatsByCat = new Map<string, number>();
  const seatsOf = (catId: string) => {
    if (!seatsByCat.has(catId)) {
      seatsByCat.set(
        catId,
        (
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM registrations
               WHERE event_id = ? AND category_id = ? AND registration_status IN ('confirmed', 'pending_payment')`
            )
            .get(ev.id, catId) as { cnt: number }
        ).cnt
      );
    }
    return seatsByCat.get(catId) as number;
  };
  const shirtsTaken = new Map<string, number>();

  type Ready = {
    e: OrderEntryInput;
    cat: RaceCategory;
    answers: Record<string, string | boolean>;
    ageCheck: ReturnType<typeof evaluateCategoryAge>;
    dob: string;
    gender: string | null;
    shirtSize: RegistrationRecord['shirtSize'];
    shirtSet: EventShirtSet;
    /** the name and type booked: the event's set, or the organization's default set shown as a
     *  tab on an event with no sets of its own (its stock stays the event's pool) */
    shirtLabel: { id: string; name: string; type: string };
  };
  const ready: Ready[] = [];
  // shirts: counted from the entries holding a place, per (set, size) (1 Dec 2026)
  const shirtSets = eventShirtSets(ev);
  // an event with no sets of its own offers its organization's default sets as the type tabs
  // (1 Dec 2026, option A); the size must be in that set and in the event's own pool
  const orgRowForSets = db.prepare('SELECT detail_json FROM organizations WHERE id = ?').get(ev.organizationId) as
    | { detail_json: string }
    | undefined;
  const orgDefaults = shirtSets.some((st) => st.id !== LEGACY_SET_ID)
    ? []
    : ((orgRowForSets ? (JSON.parse(orgRowForSets.detail_json) as Organization).sizeSets : undefined) ?? []).filter((st) => st.isDefault);
  const shirtUsed = shirtUsage(
    shirtSets,
    (db
      .prepare(`SELECT detail_json FROM registrations WHERE event_id = ? AND registration_status IN ('confirmed', 'pending_payment')`)
      .all(ev.id) as { detail_json: string }[]).map((row) => JSON.parse(row.detail_json) as RegistrationRecord),
    ev.id
  );
  for (const [i, e] of o.entries.entries()) {
    const cat = ev.categories.find((c) => c.id === e.categoryId);
    if (!cat) return fail(400, `${who(i)}ไม่พบระยะการแข่งขันที่เลือก`, { entryIndex: i });

    // Registering a friend: the friend's own email and phone are required and may not be the
    // account owner's (26 Nov 2026). Checked here too; the form check is only a hint.
    if (e.forFriend) {
      const problem = firstFriendContactProblem(
        friendContactProblems(
          { email: e.participantSnapshot?.email, phone: e.phone },
          { email: user?.contactEmail, phone: user?.runnerProfile?.phone },
          { requireBoth: true }
        )
      );
      if (problem) return fail(400, `${who(i)}${problem}`, { entryIndex: i });
    }

    // The organizer's questions are checked by the server too, against the form version used
    const answers: Record<string, string | boolean> = {};
    if (e.customAnswers && typeof e.customAnswers === 'object') {
      for (const [k, v] of Object.entries(e.customAnswers as Record<string, unknown>)) {
        if (typeof v === 'string') answers[k] = v.slice(0, 4000);
        else if (typeof v === 'boolean') answers[k] = v;
      }
    }
    // only the questions this person is asked: not on a hidden page or a page for another distance (30 Nov 2026)
    const answerProblem = Object.values(validateAnswers(askedFields(gate.fields, gate.flow, cat.code), answers, { raceDistance: cat.code, shirtSize: e.shirtSize }))[0];
    if (answerProblem) return fail(400, `${who(i)}${answerProblem}`, { entryIndex: i });

    // Age eligibility is checked on the server too; the browser check is only a hint.
    const dob = String(e.participantSnapshot?.dateOfBirth ?? '').trim();
    const gender = e.participantSnapshot?.gender ? String(e.participantSnapshot.gender) : null;
    const ageCheck = evaluateCategoryAge(ev, cat, dob, gender);
    if (!ageCheck.eligible) {
      return fail(400, `${who(i)}${ageCheckMessage(ageCheck, cat) ?? 'ผู้เข้าแข่งขันไม่ผ่านเกณฑ์อายุของระยะนี้'}`, { entryIndex: i });
    }

    // the standard set's fields the organizer made required (30 Nov 2026), from the form version used
    const ps = e.participantSnapshot;
    const stdProblem = standardProblem(
      gate.standard,
      {
        nameTh: `${ps?.firstName ?? ''} ${ps?.lastName ?? ''}`,
        nickname: ps?.nickname,
        dob,
        gender: gender ?? '',
        phone: e.phone || ps?.phone || (e.forFriend ? '' : user?.runnerProfile?.phone),
        idNumber: ps?.idNumberMasked,
      },
      { ageRule: ageCheck.status !== 'not_required' }
    );
    if (stdProblem) return fail(400, `${who(i)}${stdProblem}`, { entryIndex: i });

    // seats: the whole-event cap (only while the organizer keeps it on) and the distance quota,
    // counting the people already placed in this order
    const inOrderSoFar = ready.length;
    const eventFull = isTotalQuotaEnabled(ev) && seatsInEvent + inOrderSoFar >= ev.totalEventQuota;
    const catSeats = seatsOf(cat.id);
    if (eventFull || catSeats >= cat.categoryQuota) {
      return fail(
        409,
        many ? `${who(i)}${cat.name} เต็มแล้ว เปลี่ยนระยะของคนนี้แล้วลองอีกครั้ง` : 'ขออภัย โควตาเต็มแล้ว ระบบป้องกันการขายเกินอัตโนมัติ',
        { entryIndex: i, full: 'category' }
      );
    }
    seatsByCat.set(cat.id, catSeats + 1);

    // shirts: the set must be one of this event's, offered for this distance, and hold the size;
    // names come from the server's copy, never from the page (1 Dec 2026)
    const shirtSize = e.shirtSize as RegistrationRecord['shirtSize'];
    const offered = setsForCategory(shirtSets, cat.id);
    const asDefault = e.shirtSetId ? orgDefaults.find((st) => st.id === e.shirtSetId) : undefined;
    const shirtSet = asDefault
      ? offered[0]
      : e.shirtSetId
        ? offered.find((st) => st.id === e.shirtSetId)
        : offered.length === 1
          ? offered[0]
          : undefined;
    if (!shirtSet) {
      return fail(400, `${who(i)}เลือกประเภทเสื้อของระยะ ${cat.name} อีกครั้ง`, { entryIndex: i });
    }
    if (asDefault && !asDefault.sizes.some((z) => z.code === shirtSize)) {
      return fail(400, `${who(i)}ไม่มีเสื้อไซส์ ${shirtSize} ใน${asDefault.name}`, { entryIndex: i });
    }
    const shirtLabel = asDefault
      ? { id: asDefault.id, name: asDefault.name, type: sizeSetTypeLabel(asDefault) }
      : { id: shirtSet.id, name: shirtSet.name, type: sizeSetTypeLabel(shirtSet) };
    const slot = shirtSet.sizes.find((z) => z.code === shirtSize);
    if (!slot) return fail(400, `${who(i)}ไม่มีเสื้อไซส์ ${shirtSize} ใน${shirtLabel.name}`, { entryIndex: i });
    const k = usageKey(shirtSet.id, shirtSize);
    const taken = (shirtUsed.get(k) ?? 0) + (shirtsTaken.get(k) ?? 0);
    if (taken >= slot.total) {
      return fail(409, many ? `${who(i)}${shirtSet.name} ไซส์ ${shirtSize} หมดแล้ว เลือกไซส์อื่นแล้วลองอีกครั้ง` : `${shirtSet.name} ไซส์ ${shirtSize} หมดแล้ว`, {
        entryIndex: i,
        full: 'shirt',
      });
    }
    shirtsTaken.set(k, (shirtsTaken.get(k) ?? 0) + 1);
    ready.push({ e, cat, answers, ageCheck, dob, gender, shirtSize, shirtSet, shirtLabel });
  }

  if (o.kitByPost && !String(o.shippingAddressSnapshot ?? '').trim()) {
    return fail(400, 'กรุณาระบุที่อยู่สำหรับจัดส่งชุดแข่ง');
  }

  // Souvenirs bought with the order: any number of lines, each a separate merch order linked to
  // the order's first entry. Every line is checked here (size, 1–10 pieces, pre-order still open,
  // stock for the summed quantity), so the places and the souvenirs are booked together or not at all.
  if (o.addonItems.length > 20) return fail(400, 'เลือกของที่ระลึกได้ไม่เกิน 20 รายการ');
  const createdIso = nowIsoBangkok();
  const today = createdIso.slice(0, 10);
  const addonLines: { prd: EventProduct; size: string; qty: number }[] = [];
  const addonQtyByProduct = new Map<string, number>();
  for (const raw of o.addonItems) {
    const it = (raw ?? {}) as Record<string, unknown>;
    const prd = ev.products.find((x) => x.id === String(it.productId ?? ''));
    if (!prd) return fail(404, 'ไม่พบของที่ระลึกบางรายการ');
    const qty = Math.floor(Number(it.quantity ?? 1));
    if (!Number.isFinite(qty) || qty < 1 || qty > 10) return fail(400, `จำนวนของ ${prd.nameTh} ต้องอยู่ระหว่าง 1–10 ชิ้น`);
    const size = String(it.variantSize ?? '').trim();
    if (prd.availableSizes.length > 0 && !prd.availableSizes.includes(size)) return fail(400, `กรุณาเลือกไซส์ของ ${prd.nameTh}`);
    if (prd.saleMode === 'preorder' && prd.preorderCloseDate && prd.preorderCloseDate < today) {
      return fail(409, `${prd.nameTh} ปิดรับพรีออเดอร์แล้ว`);
    }
    addonQtyByProduct.set(prd.id, (addonQtyByProduct.get(prd.id) ?? 0) + qty);
    addonLines.push({ prd, size: size || '-', qty });
  }
  for (const [prdId, qty] of addonQtyByProduct) {
    const prd = ev.products.find((x) => x.id === prdId)!;
    const left = prd.stockOrCeiling - prd.soldCount;
    if (qty > left) return fail(409, left > 0 ? `${prd.nameTh} เหลือเพียง ${left} ชิ้น` : `${prd.nameTh} หมดแล้ว`);
  }

  // Codes are issued here, inside the locked transaction, so two orders made at the same moment
  // never get the same number. The order code is the first entry's.
  // The next number follows the highest one issued, not the row count (1 Dec 2026, user report: after
  // test entries were removed the count fell, the next code was already taken and booking failed
  // with "UNIQUE constraint failed: registrations.reg_code").
  const regCount = (db.prepare('SELECT COUNT(*) AS cnt FROM registrations').get() as { cnt: number }).cnt;
  const topSeq = (
    db
      .prepare(
        `SELECT MAX(CAST(SUBSTR(reg_code, 10) AS INTEGER)) AS top FROM registrations WHERE reg_code LIKE 'REG-2611-%'`
      )
      .get() as { top: number | null }
  ).top;
  const firstSeq = Math.max(regCount + 101, (topSeq ?? 0) + 1);
  const orderCode = `ORD-89${firstSeq}`;
  const holdUntil = o.immediate ? null : new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const profile = user?.runnerProfile;
  const regs: RegistrationRecord[] = ready.map((r, i) => {
    const seq = firstSeq + i;
    const regCode = `REG-2611-${seq}`;
    // Server-side fee calculation (authoritative integer satang), per person
    const quote = calculateFeeQuote(getCurrentTier(r.cat).priceSatang, ev.feeBearerPolicy);
    const reg: RegistrationRecord = {
      id: r.e.id || `reg-dyn-${Date.now()}-${i + 1}`,
      regCode,
      orderCode,
      ...(many ? { orderEntryNo: i + 1, orderEntryCount: o.entries.length } : {}),
      eventId: ev.id,
      organizationId: ev.organizationId,
      categoryId: r.cat.id,
      runnerUserId: user?.id,
      buyerName: o.buyerName,
      participantNameTh: r.e.participantNameTh,
      participantNameEn: r.e.participantNameEn,
      email: user?.contactEmail ?? 'verified.runner@demo.local',
      // a friend's entry keeps the friend's phone; only your own entry falls back to the profile
      phoneMasked: String(r.e.phone || (r.e.forFriend ? '' : profile?.phone) || '081-•••-9900'),
      emergencyContact: String(
        r.e.emergencyContact ||
          (profile?.emergencyContactName && profile?.emergencyContactPhone
            ? `${profile.emergencyContactName} (${profile.emergencyContactRelation ?? 'ฉุกเฉิน'}) ${profile.emergencyContactPhone}`
            : 'ผู้ติดต่อฉุกเฉิน 089-•••-0011')
      ),
      shirtSize: r.shirtSize,
      shirtSetId: r.shirtLabel.id,
      shirtSetName: r.shirtLabel.name,
      shirtSetTypeLabel: r.shirtLabel.type,
      kitDeliveryMethod: o.kitByPost ? 'postal_shipping' : 'pickup_at_expo',
      shippingAddressSnapshot: o.shippingAddressSnapshot,
      participantSnapshot: r.e.participantSnapshot,
      customAnswers: r.answers,
      formVersionUsed: gate.versionLabel,
      bibNumber: null,
      qrCheckInToken: `TKN-${r.cat.bibPrefix}${seq}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
      acceptedRulesVersion: ev.rulesVersion,
      acceptedPaymentTermsVersion: o.acceptedPaymentTermsVersion,
      acceptedPrivacyVersion: o.acceptedPrivacyVersion,
      marketingConsent: o.marketingConsent,
      createdAt: createdIso,
      paidAt: o.immediate ? createdIso : null,
      refundedAt: null,
      // one hold time for the whole order: its places expire together
      reservationExpiresAt: holdUntil,
      registrationStatus: o.immediate ? 'confirmed' : 'pending_payment',
      paymentStatus: o.immediate ? 'succeeded' : 'pending',
      refundStatus: 'none',
      fulfillmentStatus: o.immediate ? 'ready' : 'not_ready',
      snapshotBaseSatang: quote.baseSatang,
      snapshotPlatformFeeSatang: quote.platformFeeSatang,
      snapshotRunnerFeeSatang: quote.runnerFeeSatang,
      snapshotOrganizerFeeSatang: quote.organizerFeeSatang,
      snapshotTotalChargedSatang: quote.runnerNetPaySatang,
      snapshotRefundedSatang: 0,
    };
    // every entry the account made for itself, single or group (1 Dec 2026): the page uses it to
    // stop "yourself" twice even when the profile has no English name or date of birth
    if (!r.e.forFriend) reg.orderSelfEntry = true;
    const ageSnapshot = r.dob ? buildAgeSnapshot(r.ageCheck, r.dob, createdIso) : undefined;
    if (ageSnapshot) {
      reg.ageSnapshot = ageSnapshot;
      reg.age = ageSnapshot.ageYears;
    }
    if (r.gender === 'ชาย' || r.gender === 'หญิง' || r.gender === 'ไม่ระบุ') reg.gender = r.gender;
    return reg;
  });
  const lead = regs[0];

  // Postage: once per order (user decision A, 28 Nov 2026), on the first entry; souvenirs from
  // other sellers pay once per seller on their own order. Same rule as the forms show.
  const shipQuote = quoteRegistrationShipping(ev, o.kitByPost ? 'postal_shipping' : 'pickup_at_expo', addonLines);
  if (shipQuote.kitSatang > 0) {
    lead.snapshotKitShippingSatang = shipQuote.kitSatang;
    lead.snapshotTotalChargedSatang += shipQuote.kitSatang;
  }
  const sellerFee = new Map(shipQuote.sellers.map((x) => [x.seller, x.satang]));
  const sellerCharged = new Set<string>();
  const shipAddress = o.kitByPost ? String(o.shippingAddressSnapshot).trim() : undefined;
  let mSeqLast = lastMerchSeq();
  const addonBaseId = String(o.addonOrderId || `mord-dyn-${Date.now()}`);
  const addonOrders: MerchOrderRecord[] = addonLines.map((l, i) => {
    const mSeq = ++mSeqLast;
    const ship = sellerCharged.has(l.prd.sellerLabel) ? 0 : sellerFee.get(l.prd.sellerLabel) ?? 0;
    sellerCharged.add(l.prd.sellerLabel);
    return {
      id: addonLines.length === 1 ? addonBaseId : `${addonBaseId}-${i + 1}`,
      merchOrderCode: `SHP-2611-${mSeq}`,
      checkoutCode: `ADD-${lead.regCode}`,
      eventId: ev.id,
      organizationId: ev.organizationId,
      buyerUserId: user?.id,
      buyerName: o.buyerName,
      buyerEmail: user?.contactEmail ?? 'ติดต่อผ่านบัญชีผู้ใช้',
      productId: l.prd.id,
      productNameTh: l.prd.nameTh,
      sellerLabel: l.prd.sellerLabel,
      variantSize: l.size,
      quantity: l.qty,
      deliveredQty: 0,
      deliveryMethod: o.kitByPost ? 'postal_shipping' : 'pickup_at_expo',
      shippingAddress: shipAddress,
      unitPriceSatang: l.prd.priceSatang,
      shippingSatang: ship,
      totalPaidSatang: l.prd.priceSatang * l.qty + ship,
      paymentStatus: o.immediate ? 'succeeded' : 'pending',
      fulfillmentStatus: o.kitByPost ? 'preparing' : 'ready_or_shipped',
      pickupToken: `PICK-SHP-${mSeq}`,
      linkedRegistrationCode: lead.regCode,
      createdAt: createdIso,
    };
  });

  upsertEventRow({
    ...ev,
    products: ev.products.map((x) =>
      addonQtyByProduct.has(x.id) ? { ...x, soldCount: x.soldCount + (addonQtyByProduct.get(x.id) ?? 0) } : x
    ),
  });
  regs.forEach((r) => upsertRegistrationRow(r, 1));
  addonOrders.forEach((m) => upsertMerchOrderRow(m, 1));
  recordAudit(
    user,
    ev.organizationId,
    many
      ? `สมัครวิ่ง ${regs.length} คนในคำสั่งซื้อเดียว (${orderCode}: ${regs.map((r) => r.regCode).join(', ')})${
          addonOrders.length > 0 ? ` พร้อมซื้อสินค้าเพิ่ม (${addonOrders.map((m) => m.merchOrderCode).join(', ')})` : ''
        }`
      : `สมัครวิ่งรายการใหม่ (${lead.regCode})${
          addonOrders.length > 0 ? ` พร้อมซื้อสินค้าเพิ่ม (${addonOrders.map((m) => m.merchOrderCode).join(', ')})` : ''
        }`,
    ready.map((r) => `${r.cat.code} · เสื้อ ${r.shirtSize}`).join(' / '),
    ev.id
  );
  return { fail: false, regs, addonOrders, replayed: false };
}

/** the terms every order needs before anything is checked */
function orderTermsProblem(payload: Record<string, unknown>): string | null {
  if (payload.acceptedRules !== true || !payload.acceptedPaymentTermsVersion) {
    return 'กรุณายอมรับกติกาการแข่งขันและข้อกำหนดการชำระเงินก่อนยืนยัน';
  }
  // PDPA (27 Nov 2026): the entry's personal and health data go to the organizer only with consent
  if (!payload.acceptedPrivacyVersion) return 'กรุณายินยอมการส่งข้อมูลส่วนบุคคลให้ผู้จัดงานก่อนยืนยัน';
  return null;
}

function runBooking(req: Request, res: Response, o: OrderInput, shape: 'single' | 'order') {
  const { user } = resolveSessionUser(req);
  // The page already asks for sign-in before registering. An entry without an owner could be paid
  // for, cancelled or read back by anyone who guesses its id or sequential order code (1 Dec 2026).
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อนสมัครวิ่ง' });
  db.exec('BEGIN IMMEDIATE');
  try {
    // seats held by unpaid entries whose time is up are free again before counting
    expireStaleHolds();
    const out = bookOrderInTx(user, o);
    if (out.fail) {
      db.exec('ROLLBACK');
      return res.status(out.status).json(out.body);
    }
    if (out.replayed) db.exec('ROLLBACK');
    else db.exec('COMMIT');
    const extra =
      shape === 'single'
        ? { reg: out.regs[0], addonOrder: out.addonOrders[0], addonOrders: out.addonOrders }
        : { orderCode: out.regs[0]?.orderCode, regs: out.regs, reg: out.regs[0], addonOrders: out.addonOrders };
    return okSnapshot(res, user?.id ?? null, { ...extra, ...(out.replayed ? { replayed: true } : {}) });
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    // answer in JSON so the page shows a readable message, not a failed parse of an HTML error page
    console.error(err);
    return res.status(500).json({ ok: false, error: 'ระบบบันทึกใบสมัครไม่สำเร็จ กรุณาลองอีกครั้ง' });
  }
}

// one person (the form used before group registration): an order of one
app.post('/api/registrations', (req, res) => {
  if (!resolveSessionUser(req).user) {
    return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อนสมัครวิ่ง' });
  }
  const payload = (req.body ?? {}) as Record<string, unknown>;
  const terms = orderTermsProblem(payload);
  if (terms) return res.status(400).json({ ok: false, error: terms });
  return runBooking(req, res, orderFrom(payload, [entryFrom(payload)]), 'single');
});

// several people in one order (28 Nov 2026): `entries` holds one object per person
app.post('/api/registration-orders', (req, res) => {
  if (!resolveSessionUser(req).user) {
    return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อนสมัครวิ่ง' });
  }
  const payload = (req.body ?? {}) as Record<string, unknown>;
  const terms = orderTermsProblem(payload);
  if (terms) return res.status(400).json({ ok: false, error: terms });
  if (!Array.isArray(payload.entries) || payload.entries.length === 0) {
    return res.status(400).json({ ok: false, error: 'กรุณาเพิ่มผู้สมัครอย่างน้อย 1 คน' });
  }
  if (payload.entries.length > ORDER_ENTRY_CAP) {
    return res.status(400).json({ ok: false, error: `สมัครได้ไม่เกิน ${ORDER_ENTRY_CAP} คนต่อครั้ง` });
  }
  const entries = (payload.entries as unknown[]).map((x) => entryFrom((x ?? {}) as Record<string, unknown>));
  return runBooking(req, res, orderFrom(payload, entries), 'order');
});

app.patch('/api/registrations/:id/shirt-size', (req, res) => {
  const { user } = resolveSessionUser(req);
  const regId = req.params.id;
  const newSize = req.body?.newSize as RegistrationRecord['shirtSize'];

  db.exec('BEGIN IMMEDIATE');
  try {
    const rRow = db
      .prepare('SELECT detail_json FROM registrations WHERE id = ?')
      .get(regId) as { detail_json: string } | undefined;
    if (!rRow) {
      db.exec('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'ไม่พบใบสมัคร' });
    }
    const reg = JSON.parse(rRow.detail_json) as RegistrationRecord;
    // only the runner's own account or the event's team may change the size (1 Dec 2026)
    if (
      !user ||
      (reg.runnerUserId !== user.id &&
        !hasOrgRole(user, reg.organizationId, ['owner', 'event_manager', 'staff'], reg.eventId))
    ) {
      db.exec('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'ไม่พบใบสมัคร' });
    }
    const evRow = db
      .prepare('SELECT detail_json FROM events WHERE id = ?')
      .get(reg.eventId) as { detail_json: string };
    const ev = JSON.parse(evRow.detail_json) as RaceEvent;
    const oldSize = reg.shirtSize;
    if (oldSize !== newSize) {
      // the new size must be in the entry's own set and still have a shirt left (1 Dec 2026)
      const sets = eventShirtSets(ev);
      const setId = entrySetId(reg, sets);
      const set = sets.find((st) => st.id === setId);
      const slot = set?.sizes.find((z) => z.code === newSize);
      if (!set || !slot) {
        db.exec('ROLLBACK');
        return res.status(400).json({ ok: false, error: `ไม่มีไซส์ ${String(newSize)} ในชุดเสื้อของใบสมัครนี้` });
      }
      const used = shirtUsage(
        sets,
        (db
          .prepare(`SELECT detail_json FROM registrations WHERE event_id = ? AND registration_status IN ('confirmed', 'pending_payment')`)
          .all(ev.id) as { detail_json: string }[]).map((row) => JSON.parse(row.detail_json) as RegistrationRecord),
        ev.id
      );
      if ((used.get(usageKey(set.id, newSize)) ?? 0) >= slot.total) {
        db.exec('ROLLBACK');
        return res.status(409).json({ ok: false, error: `${set.name} ไซส์ ${newSize} หมดแล้ว` });
      }
      const updatedReg: RegistrationRecord = {
        ...reg,
        shirtSize: newSize,
        shirtSetId: set.id,
        shirtSetName: reg.shirtSetName ?? set.name,
        shirtSetTypeLabel: reg.shirtSetTypeLabel ?? sizeSetTypeLabel(set),
      };
      upsertRegistrationRow(updatedReg);
      recordAudit(
        user,
        reg.organizationId,
        `แก้ไขขนาดเสื้อตามสิทธิ์สมัคร (${reg.regCode})`,
        `${oldSize} -> ${newSize}`,
        reg.eventId
      );
    }
    db.exec('COMMIT');
    return okSnapshot(res, user?.id ?? null);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

/* ---- Held registrations (26 Nov 2026, user request) ----
   The form books the entry as "pending_payment" when the runner leaves the summary step, so
   the price, seat, shirt and souvenirs are held while they pay. A hold ends when it is paid,
   when the runner goes back to edit (cancelled), or 15 minutes after booking (expired). An
   ended hold gives its seat, shirt and souvenirs back; its rows stay, they are never deleted. */

function readRegistration(regId: string): RegistrationRecord | null {
  const row = db.prepare('SELECT detail_json FROM registrations WHERE id = ?').get(regId) as
    | { detail_json: string }
    | undefined;
  return row ? (JSON.parse(row.detail_json) as RegistrationRecord) : null;
}

function linkedPendingAddonOrders(reg: RegistrationRecord): MerchOrderRecord[] {
  const rows = db
    .prepare(
      `SELECT detail_json FROM merch_orders
       WHERE linked_registration_code = ? AND event_id = ? AND payment_status = 'pending'`
    )
    .all(reg.regCode, reg.eventId) as { detail_json: string }[];
  return rows.map((r) => JSON.parse(r.detail_json) as MerchOrderRecord);
}

/** ends one hold and gives its seat, shirt and souvenirs back; call inside a transaction */
function releaseHeldRegistration(reg: RegistrationRecord, how: 'expired' | 'cancelled'): void {
  if (reg.registrationStatus !== 'pending_payment') return;
  const addons = linkedPendingAddonOrders(reg);
  const evRow = db.prepare('SELECT detail_json FROM events WHERE id = ?').get(reg.eventId) as
    | { detail_json: string }
    | undefined;
  if (evRow) {
    const ev = JSON.parse(evRow.detail_json) as RaceEvent;
    const backByProduct = new Map<string, number>();
    for (const o of addons) backByProduct.set(o.productId, (backByProduct.get(o.productId) ?? 0) + o.quantity);
    upsertEventRow({
      ...ev,
      shirtStocks: ev.shirtStocks.map((st) =>
        st.size === reg.shirtSize ? { ...st, reservedOrConfirmed: Math.max(0, st.reservedOrConfirmed - 1) } : st
      ),
      products: ev.products.map((p) =>
        backByProduct.has(p.id) ? { ...p, soldCount: Math.max(0, p.soldCount - (backByProduct.get(p.id) ?? 0)) } : p
      ),
    });
  }
  upsertRegistrationRow({ ...reg, registrationStatus: how, paymentStatus: 'expired' });
  addons.forEach((o) => upsertMerchOrderRow({ ...o, paymentStatus: 'expired' }));
}

function holdIsOver(reg: RegistrationRecord, now = Date.now()): boolean {
  return (
    reg.registrationStatus === 'pending_payment' &&
    Boolean(reg.reservationExpiresAt) &&
    Date.parse(String(reg.reservationExpiresAt)) <= now
  );
}

/** expires every hold whose 15 minutes are up; safe to call inside or outside a transaction */
function expireStaleHolds(): number {
  const rows = db
    .prepare(`SELECT detail_json FROM registrations WHERE registration_status = 'pending_payment'`)
    .all() as { detail_json: string }[];
  const now = Date.now();
  const stale = rows.map((r) => JSON.parse(r.detail_json) as RegistrationRecord).filter((r) => holdIsOver(r, now));
  if (stale.length === 0) return 0;
  const own = !db.isTransaction;
  if (own) db.exec('BEGIN IMMEDIATE');
  try {
    for (const reg of stale) {
      // read again inside the transaction: it may have been paid a moment ago
      const fresh = readRegistration(reg.id);
      if (fresh && holdIsOver(fresh, now)) {
        releaseHeldRegistration(fresh, 'expired');
        recordAudit(null, fresh.organizationId, `หมดเวลาชำระเงิน คืนที่นั่ง (${fresh.regCode})`, `${fresh.orderCode}: expired`, fresh.eventId);
      }
    }
    if (own) db.exec('COMMIT');
  } catch (err) {
    if (own) db.exec('ROLLBACK');
    throw err;
  }
  return stale.length;
}

/** the registrations paid together with this one (a group order pays once) */
function paidTogether(reg: RegistrationRecord): RegistrationRecord[] {
  return (reg.orderEntryCount ?? 1) > 1 ? orderRegistrations(reg.orderCode) : [reg];
}

/**
 * The payment signal for an order (Local: the simulated webhook). Idempotent: a repeat after
 * success returns the same result. Every person of the order is confirmed together; a hold that
 * ran out gives every seat back first. Call inside BEGIN IMMEDIATE.
 */
function confirmOrderInTx(
  user: UserAccount | null,
  regs: RegistrationRecord[]
): { status: number; body: Record<string, unknown> } | { regs: RegistrationRecord[]; changed: boolean } {
  const lead = regs[0];
  if (regs.every((r) => r.paymentStatus === 'succeeded')) return { regs, changed: false };
  if (regs.some((r) => holdIsOver(r))) {
    for (const r of regs) if (r.registrationStatus === 'pending_payment') releaseHeldRegistration(r, 'expired');
    recordAudit(
      null,
      lead.organizationId,
      `หมดเวลาชำระเงิน คืนที่นั่ง (${regs.map((r) => r.regCode).join(', ')})`,
      `${lead.orderCode}: expired`,
      lead.eventId
    );
    return {
      status: 409,
      body: { ok: false, error: 'หมดเวลาชำระเงินแล้ว ที่นั่งถูกคืนเข้าระบบ กรุณายืนยันการสมัครใหม่', expired: true, commit: true },
    };
  }
  const pending = regs.filter((r) => r.registrationStatus === 'pending_payment');
  if (pending.length !== regs.length) {
    return { status: 409, body: { ok: false, error: 'ใบสมัครนี้ไม่ได้รอชำระเงินแล้ว กรุณายืนยันการสมัครใหม่', expired: true } };
  }
  const paidAt = nowIsoBangkok();
  const updated = regs.map((r) => {
    const next: RegistrationRecord = {
      ...r,
      registrationStatus: 'confirmed',
      paymentStatus: 'succeeded',
      fulfillmentStatus: 'ready',
      paidAt,
      reservationExpiresAt: null,
    };
    upsertRegistrationRow(next);
    // souvenirs booked with the order are paid in the same payment
    linkedPendingAddonOrders(r).forEach((o) => upsertMerchOrderRow({ ...o, paymentStatus: 'succeeded' }));
    return next;
  });
  recordAudit(
    user,
    lead.organizationId,
    `ยืนยันผล Webhook รับเงินสำเร็จ (${lead.orderCode})`,
    `${updated.map((r) => r.regCode).join(', ')}: confirmed`,
    lead.eventId
  );
  return { regs: updated, changed: true };
}

/**
 * Who may mark an order paid in this sandbox (1 Dec 2026): the runner who booked it, the
 * organization's owner / finance, or the Platform Owner console. Before this anyone could confirm
 * any order and get a free entry. An entry booked while signed out has no owner and stays open to
 * the simulated payment step (a real provider webhook will replace this).
 */
/** the entry's own account, or the organizer's owner / finance; entries without an owner (older
 * seed data) only the organizer */
function mayConfirmPayment(user: UserAccount | null, regs: RegistrationRecord[]): boolean {
  return regs.every(
    (r) =>
      (Boolean(r.runnerUserId) && r.runnerUserId === user?.id) ||
      hasOrgRole(user, r.organizationId, ['owner', 'finance'], r.eventId)
  );
}

function runConfirm(req: Request, res: Response, find: () => RegistrationRecord[] | null, pick?: string) {
  const { user } = resolveSessionUser(req);
  db.exec('BEGIN IMMEDIATE');
  try {
    const regs = find();
    if (!regs || regs.length === 0 || !mayConfirmPayment(user, regs)) {
      db.exec('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'ไม่พบใบสมัคร' });
    }
    const out = confirmOrderInTx(user, regs);
    if ('status' in out) {
      const commit = out.body.commit === true;
      delete out.body.commit;
      db.exec(commit ? 'COMMIT' : 'ROLLBACK');
      return res.status(out.status).json(out.body);
    }
    db.exec(out.changed ? 'COMMIT' : 'ROLLBACK');
    const reg = out.regs.find((r) => r.id === pick) ?? out.regs[0];
    return okSnapshot(res, user?.id ?? null, { reg, regs: out.regs, orderCode: reg.orderCode });
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

app.post('/api/registrations/:id/confirm-payment', (req, res) => {
  const regId = req.params.id;
  return runConfirm(
    req,
    res,
    () => {
      const reg = readRegistration(regId);
      return reg ? paidTogether(reg) : null;
    },
    regId
  );
});

// a group order is paid once: confirm it by its order code (28 Nov 2026)
app.post('/api/registration-orders/:orderCode/confirm-payment', (req, res) =>
  runConfirm(req, res, () => {
    const regs = orderRegistrations(String(req.params.orderCode));
    return regs.length ? regs : null;
  })
);

// The runner goes back from the payment step to edit: their own unpaid hold is cancelled and
// its seats, shirts and souvenirs are given back (every person of a group order together).
// The form keeps what they typed.
function runCancelHold(req: Request, res: Response, find: () => RegistrationRecord[] | null) {
  const { user } = resolveSessionUser(req);
  if (!user) return res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อน' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const regs = find();
    if (!regs || regs.length === 0 || regs.some((r) => r.runnerUserId !== user.id)) {
      db.exec('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'ไม่พบใบสมัคร' });
    }
    const held = regs.filter((r) => r.registrationStatus === 'pending_payment');
    if (held.length === 0) {
      // already paid, expired or cancelled: nothing to give back
      db.exec('ROLLBACK');
      return okSnapshot(res, user.id, { reg: regs[0], regs });
    }
    held.forEach((r) => releaseHeldRegistration(r, 'cancelled'));
    recordAudit(
      user,
      regs[0].organizationId,
      `ยกเลิกใบสมัครที่รอชำระเพื่อแก้ไขข้อมูล (${held.map((r) => r.regCode).join(', ')})`,
      `${regs[0].orderCode}: cancelled`,
      regs[0].eventId
    );
    db.exec('COMMIT');
    const after = regs.map((r) => readRegistration(r.id) ?? r);
    return okSnapshot(res, user.id, { reg: after[0], regs: after });
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

app.post('/api/registrations/:id/cancel-hold', (req, res) =>
  runCancelHold(req, res, () => {
    const reg = readRegistration(req.params.id);
    return reg ? paidTogether(reg) : null;
  })
);

app.post('/api/registration-orders/:orderCode/cancel-hold', (req, res) =>
  runCancelHold(req, res, () => {
    const regs = orderRegistrations(String(req.params.orderCode));
    return regs.length ? regs : null;
  })
);

app.post('/api/registrations/:id/bib', (req, res) => {
  const { user } = resolveSessionUser(req);
  const regId = req.params.id;
  const bibNumber = String(req.body?.bibNumber ?? '').trim().toUpperCase();
  if (!bibNumber) return res.status(400).json({ ok: false, error: 'กรุณาระบุเลข BIB' });
  // a BIB is letters, digits and dashes with at least one digit: the box starts with the
  // distance's prefix (e.g. "R"), and saving that prefix alone gave a runner the BIB "R" (28 Nov 2026)
  if (!/^[A-Z0-9-]{1,12}$/.test(bibNumber) || !/\d/.test(bibNumber)) {
    return res.status(400).json({ ok: false, error: 'เลข BIB ต้องมีตัวเลข ใช้ได้เฉพาะ A–Z 0–9 และ - ไม่เกิน 12 ตัว' });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const rRow = db
      .prepare('SELECT detail_json FROM registrations WHERE id = ?')
      .get(regId) as { detail_json: string } | undefined;
    if (!rRow) {
      db.exec('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'ไม่พบใบสมัคร' });
    }
    const target = JSON.parse(rRow.detail_json) as RegistrationRecord;
    if (!hasOrgRole(user, target.organizationId, ['owner', 'event_manager', 'staff'], target.eventId)) {
      db.exec('ROLLBACK');
      return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์กำหนดเลข BIB ของงานนี้' });
    }
    const dupRow = db
      .prepare(
        `SELECT detail_json FROM registrations
         WHERE event_id = ? AND id != ? AND UPPER(bib_number) = ?`
      )
      .get(target.eventId, regId, bibNumber) as { detail_json: string } | undefined;
    if (dupRow) {
      const dup = JSON.parse(dupRow.detail_json) as RegistrationRecord;
      db.exec('ROLLBACK');
      return res.status(409).json({
        ok: false,
        error: `เลข BIB "${bibNumber}" ซ้ำกับผู้สมัคร ${dup.participantNameTh} (${dup.regCode}) ในงานเดียวกัน!`,
      });
    }
    const updated: RegistrationRecord = { ...target, bibNumber };
    upsertRegistrationRow(updated);
    recordAudit(
      user,
      target.organizationId,
      `กำหนดเลข BIB ให้ ${target.regCode}`,
      `BIB -> ${bibNumber}`,
      target.eventId
    );
    db.exec('COMMIT');
    return okSnapshot(res, user?.id ?? null);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

app.post('/api/registrations/:id/pickup', (req, res) => {
  const { user } = resolveSessionUser(req);
  const regId = req.params.id;

  db.exec('BEGIN IMMEDIATE');
  try {
    const rRow = db
      .prepare('SELECT detail_json FROM registrations WHERE id = ?')
      .get(regId) as { detail_json: string } | undefined;
    if (!rRow) {
      db.exec('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'ไม่พบใบสมัคร' });
    }
    const target = JSON.parse(rRow.detail_json) as RegistrationRecord;
    if (!hasOrgRole(user, target.organizationId, ['owner', 'event_manager', 'staff'], target.eventId)) {
      db.exec('ROLLBACK');
      return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์เช็กอินส่งมอบอุปกรณ์' });
    }
    if (target.fulfillmentStatus === 'kit_picked_up') {
      db.exec('ROLLBACK');
      return res.status(409).json({
        ok: false,
        error: `ป้องกันการรับซ้ำ: ${target.participantNameTh} รับเสื้อและ BIB ไปแล้วโดย ${target.fulfillmentUpdatedBy} เมื่อ ${target.fulfillmentUpdatedAt}`,
      });
    }
    if (!target.bibNumber) {
      db.exec('ROLLBACK');
      return res.status(400).json({ ok: false, error: 'กรุณากำหนดเลข BIB ก่อนส่งมอบอุปกรณ์' });
    }
    const actor = user?.fullNameTh ?? 'เจ้าหน้าที่จุดรับอุปกรณ์';
    const updated: RegistrationRecord = {
      ...target,
      fulfillmentStatus: 'kit_picked_up',
      fulfillmentUpdatedBy: actor,
      fulfillmentUpdatedAt: nowThaiStamp(),
    };
    upsertRegistrationRow(updated);
    recordAudit(
      user,
      target.organizationId,
      `ส่งมอบเสื้อ ${target.shirtSize} และ BIB ${target.bibNumber}`,
      `${target.regCode}: kit_picked_up`,
      target.eventId
    );
    db.exec('COMMIT');
    return okSnapshot(res, user?.id ?? null);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

app.post('/api/registrations/:id/refund', (req, res) => {
  const { user } = resolveSessionUser(req);
  const regId = req.params.id;
  const decision = req.body?.decision as 'approve_succeed' | 'reject';
  const note = String(req.body?.note ?? '').trim();

  const rRow = db
    .prepare('SELECT detail_json FROM registrations WHERE id = ?')
    .get(regId) as { detail_json: string } | undefined;
  if (!rRow) return res.status(404).json({ ok: false, error: 'ไม่พบใบสมัคร' });
  const target = JSON.parse(rRow.detail_json) as RegistrationRecord;

  if (!hasOrgRole(user, target.organizationId, ['owner', 'finance'])) {
    return res.status(403).json({
      ok: false,
      error: 'เฉพาะเจ้าขององค์กร ฝ่ายการเงิน หรือ Platform Owner จึงอนุมัติ/ปฏิเสธเงินคืนได้',
    });
  }
  // a decision answers an open refund request on a paid entry, once (28 Nov 2026): before this an
  // entry nobody asked to refund, or one already refunded, could be "approved" again
  if (decision !== 'approve_succeed' && decision !== 'reject') {
    return res.status(400).json({ ok: false, error: 'ไม่รู้จักผลการตัดสินคำขอคืนเงิน' });
  }
  const openRequest = ['requested', 'approved', 'processing'].includes(String(target.refundStatus));
  if (!openRequest || target.paymentStatus !== 'succeeded') {
    return res.status(409).json({ ok: false, error: 'ใบสมัครนี้ไม่มีคำขอคืนเงินที่รอตัดสิน' });
  }
  if (decision === 'reject' && !note) {
    return res.status(400).json({ ok: false, error: 'ใส่เหตุผลที่ปฏิเสธคำขอคืนเงิน' });
  }

  const updated: RegistrationRecord =
    decision === 'approve_succeed'
      ? {
          ...target,
          registrationStatus: 'cancelled',
          refundStatus: 'succeeded',
          refundedAt: nowIsoBangkok(),
          snapshotRefundedSatang: target.snapshotBaseSatang,
          refundReason: `${target.refundReason ?? ''} (${note})`.trim(),
        }
      : {
          ...target,
          refundStatus: 'rejected',
          refundReason: `${target.refundReason ?? ''} (ปฏิเสธ: ${note})`.trim(),
        };

  upsertRegistrationRow(updated);
  recordAudit(
    user,
    target.organizationId,
    decision === 'approve_succeed'
      ? `อนุมัติคืนเงินคำสั่งซื้อ ${target.orderCode}`
      : `ปฏิเสธคำขอคืนเงิน ${target.orderCode}`,
    note,
    target.eventId
  );
  return okSnapshot(res, user?.id ?? null);
});

/** Highest SHP-2611-<n> number in use; call inside the write transaction. */
function lastMerchSeq(): number {
  const rows = db.prepare('SELECT merch_order_code AS code FROM merch_orders').all() as { code: string }[];
  return rows.reduce((max, r) => {
    const n = Number(String(r.code).split('-').pop());
    return Number.isFinite(n) && n > max ? n : max;
  }, 500);
}

app.post('/api/merch-orders', (req, res) => {
  const { user } = resolveSessionUser(req);
  const payload = req.body ?? {};
  const eventId = String(payload.eventId ?? '');

  db.exec('BEGIN IMMEDIATE');
  try {
    const evRow = db
      .prepare('SELECT detail_json FROM events WHERE id = ?')
      .get(eventId) as { detail_json: string } | undefined;
    if (!evRow) {
      db.exec('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'ไม่พบงานวิ่ง' });
    }
    const ev = JSON.parse(evRow.detail_json) as RaceEvent;
    const prdId = String(payload.productId ?? payload.product?.id ?? '');
    const prd = ev.products.find((p) => p.id === prdId);
    if (!prd) {
      db.exec('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'ไม่พบสินค้า' });
    }
    const qty = Math.max(1, Number(payload.quantity ?? 1));
    if (prd.soldCount + qty > prd.stockOrCeiling) {
      db.exec('ROLLBACK');
      return res.status(409).json({ ok: false, error: 'สต็อกสินค้าไม่เพียงพอ' });
    }
    const mSeq = lastMerchSeq() + 1;
    const deliveryMethod =
      payload.deliveryMethod === 'postal_shipping' ? 'postal_shipping' : 'pickup_at_expo';
    const shipFee = deliveryMethod === 'postal_shipping' ? prd.shippingFeeSatang : 0;

    const newOrder: MerchOrderRecord = {
      id: freshId('merch_orders', payload.id, `mord-${Date.now()}`),
      merchOrderCode: String(payload.merchOrderCode || `SHP-2611-${mSeq}`),
      eventId: ev.id,
      organizationId: ev.organizationId,
      buyerUserId: user?.id,
      buyerName: String(payload.buyerName ?? ''),
      buyerEmail: user?.contactEmail ?? 'บัญชี LINE (ไม่มีอีเมล)',
      productId: prd.id,
      productNameTh: prd.nameTh,
      sellerLabel: prd.sellerLabel,
      variantSize: String(payload.variantSize ?? 'M'),
      quantity: qty,
      deliveredQty: 0,
      deliveryMethod,
      shippingAddress: payload.shippingAddress,
      unitPriceSatang: prd.priceSatang,
      shippingSatang: shipFee,
      totalPaidSatang: prd.priceSatang * qty + shipFee,
      paymentStatus: 'succeeded',
      fulfillmentStatus: deliveryMethod === 'pickup_at_expo' ? 'ready_or_shipped' : 'preparing',
      pickupToken: String(payload.pickupToken || `PICK-SHP-${mSeq}`),
      linkedRegistrationCode: payload.linkedRegistrationCode,
      createdAt: nowIsoBangkok(),
    };

    const updatedEv: RaceEvent = {
      ...ev,
      products: ev.products.map((p) =>
        p.id === prd.id ? { ...p, soldCount: p.soldCount + qty } : p
      ),
    };
    upsertEventRow(updatedEv);
    upsertMerchOrderRow(newOrder, 1);
    recordAudit(
      user,
      ev.organizationId,
      `คำสั่งซื้อสินค้าหน้าร้าน (${newOrder.merchOrderCode})`,
      `${prd.nameTh} × ${qty} (ไม่เกิดใบสมัครวิ่ง)`,
      ev.id
    );
    db.exec('COMMIT');
    return okSnapshot(res, user?.id ?? null, { order: newOrder });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

/**
 * Cart checkout for the event storefront. One request, one transaction:
 * every line is checked against the product's remaining stock / pre-order ceiling
 * (lines for the same product are added up first), then one merch order is written per
 * line. Orders from the same cart share `checkoutCode`; shipping is charged once per
 * seller (the highest fee among that seller's lines) because each seller ships their
 * own parcel. Prices and fees come from the event record, never from the client.
 */
app.post('/api/merch-orders/checkout', (req, res) => {
  const { user } = resolveSessionUser(req);
  const payload = req.body ?? {};
  const eventId = String(payload.eventId ?? '');
  const rawItems: unknown[] = Array.isArray(payload.items) ? payload.items : [];
  if (rawItems.length === 0 || rawItems.length > 20) {
    return res.status(400).json({ ok: false, error: 'ตะกร้าว่างหรือมีรายการมากเกินไป' });
  }
  const deliveryMethod: MerchOrderRecord['deliveryMethod'] =
    payload.deliveryMethod === 'postal_shipping' ? 'postal_shipping' : 'pickup_at_expo';
  const shippingAddress =
    deliveryMethod === 'postal_shipping' ? String(payload.shippingAddress ?? '').trim() : undefined;
  if (deliveryMethod === 'postal_shipping' && !shippingAddress) {
    return res.status(400).json({ ok: false, error: 'กรุณาระบุที่อยู่สำหรับจัดส่ง' });
  }
  const buyerName = String(payload.buyerName ?? '').trim();
  if (!buyerName) {
    return res.status(400).json({ ok: false, error: 'กรุณาระบุชื่อผู้สั่งซื้อ' });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const evRow = db
      .prepare('SELECT detail_json FROM events WHERE id = ?')
      .get(eventId) as { detail_json: string } | undefined;
    if (!evRow) {
      db.exec('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'ไม่พบงานวิ่ง' });
    }
    const ev = JSON.parse(evRow.detail_json) as RaceEvent;
    const today = nowIsoBangkok().slice(0, 10);

    const lines: { prd: EventProduct; size: string; qty: number }[] = [];
    const qtyByProduct = new Map<string, number>();
    for (const raw of rawItems) {
      const it = (raw ?? {}) as Record<string, unknown>;
      const prd = ev.products.find((p) => p.id === String(it.productId ?? ''));
      if (!prd) {
        db.exec('ROLLBACK');
        return res.status(404).json({ ok: false, error: 'ไม่พบสินค้าบางรายการในตะกร้า' });
      }
      const qty = Math.floor(Number(it.quantity ?? 1));
      if (!Number.isFinite(qty) || qty < 1 || qty > 10) {
        db.exec('ROLLBACK');
        return res.status(400).json({ ok: false, error: `จำนวนของ ${prd.nameTh} ต้องอยู่ระหว่าง 1–10 ชิ้น` });
      }
      const size = String(it.variantSize ?? '').trim();
      if (prd.availableSizes.length > 0 && !prd.availableSizes.includes(size)) {
        db.exec('ROLLBACK');
        return res.status(400).json({ ok: false, error: `กรุณาเลือกไซส์ของ ${prd.nameTh}` });
      }
      if (prd.saleMode === 'preorder' && prd.preorderCloseDate && prd.preorderCloseDate < today) {
        db.exec('ROLLBACK');
        return res.status(409).json({ ok: false, error: `${prd.nameTh} ปิดรับพรีออเดอร์แล้ว` });
      }
      qtyByProduct.set(prd.id, (qtyByProduct.get(prd.id) ?? 0) + qty);
      lines.push({ prd, size: size || '-', qty });
    }
    for (const [prdId, qty] of qtyByProduct) {
      const prd = ev.products.find((p) => p.id === prdId)!;
      const left = prd.stockOrCeiling - prd.soldCount;
      if (qty > left) {
        db.exec('ROLLBACK');
        return res.status(409).json({
          ok: false,
          error: left > 0 ? `${prd.nameTh} เหลือเพียง ${left} ชิ้น` : `${prd.nameTh} หมดแล้ว`,
        });
      }
    }

    // shipping: once per seller, on that seller's first line
    const shipBySeller = new Map<string, number>();
    if (deliveryMethod === 'postal_shipping') {
      for (const l of lines) {
        shipBySeller.set(l.prd.sellerLabel, Math.max(shipBySeller.get(l.prd.sellerLabel) ?? 0, l.prd.shippingFeeSatang));
      }
    }
    const shipCharged = new Set<string>();

    let mSeqLast = lastMerchSeq();
    const stamp = Date.now();
    const checkoutCode = `CART-${stamp.toString(36).toUpperCase()}`;
    const createdAt = nowIsoBangkok();
    const orders: MerchOrderRecord[] = lines.map((l, i) => {
      const mSeq = ++mSeqLast;
      const ship = shipCharged.has(l.prd.sellerLabel) ? 0 : shipBySeller.get(l.prd.sellerLabel) ?? 0;
      shipCharged.add(l.prd.sellerLabel);
      return {
        id: `mord-${stamp}-${i}`,
        merchOrderCode: `SHP-2611-${mSeq}`,
        checkoutCode,
        eventId: ev.id,
        organizationId: ev.organizationId,
        buyerUserId: user?.id,
        buyerName,
        buyerEmail: user?.contactEmail ?? 'บัญชี LINE (ไม่มีอีเมล)',
        productId: l.prd.id,
        productNameTh: l.prd.nameTh,
        sellerLabel: l.prd.sellerLabel,
        variantSize: l.size,
        quantity: l.qty,
        deliveredQty: 0,
        deliveryMethod,
        shippingAddress,
        unitPriceSatang: l.prd.priceSatang,
        shippingSatang: ship,
        totalPaidSatang: l.prd.priceSatang * l.qty + ship,
        paymentStatus: 'succeeded',
        fulfillmentStatus: deliveryMethod === 'pickup_at_expo' ? 'ready_or_shipped' : 'preparing',
        pickupToken: `PICK-SHP-${mSeq}`,
        linkedRegistrationCode: payload.linkedRegistrationCode ? String(payload.linkedRegistrationCode) : undefined,
        createdAt,
      };
    });

    upsertEventRow({
      ...ev,
      products: ev.products.map((p) =>
        qtyByProduct.has(p.id) ? { ...p, soldCount: p.soldCount + (qtyByProduct.get(p.id) ?? 0) } : p
      ),
    });
    orders.forEach((o) => upsertMerchOrderRow(o, 1));
    recordAudit(
      user,
      ev.organizationId,
      `คำสั่งซื้อสินค้าหน้าร้านแบบตะกร้า (${checkoutCode})`,
      `${orders.map((o) => `${o.productNameTh} × ${o.quantity}`).join(', ')} (ไม่เกิดใบสมัครวิ่ง)`,
      ev.id
    );
    db.exec('COMMIT');
    return okSnapshot(res, user?.id ?? null, { orders, checkoutCode });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

app.post('/api/merch-orders/:id/handover', (req, res) => {
  const { user } = resolveSessionUser(req);
  const mRow = db
    .prepare('SELECT detail_json FROM merch_orders WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!mRow) return res.status(404).json({ ok: false, error: 'ไม่พบคำสั่งซื้อสินค้า' });
  const ord = JSON.parse(mRow.detail_json) as MerchOrderRecord;

  if (!hasOrgRole(user, ord.organizationId, ['owner', 'event_manager', 'staff'], ord.eventId)) {
    return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์บันทึกส่งมอบสินค้า' });
  }
  if (ord.deliveredQty >= ord.quantity) {
    return res.status(409).json({
      ok: false,
      error: `ป้องกันการส่งมอบสินค้าซ้ำ: คำสั่งซื้อ ${ord.merchOrderCode} รับครบ ${ord.quantity} ชิ้นไปแล้ว`,
    });
  }
  const mode = req.body?.mode === 'partial_one' ? 'partial_one' : 'complete_all';
  const nextDelivered =
    mode === 'partial_one' ? Math.min(ord.quantity, ord.deliveredQty + 1) : ord.quantity;
  const nextStatus = nextDelivered >= ord.quantity ? 'completed' : 'partial_received';
  const updated: MerchOrderRecord = {
    ...ord,
    deliveredQty: nextDelivered,
    fulfillmentStatus: nextStatus,
  };
  upsertMerchOrderRow(updated);
  recordAudit(
    user,
    ord.organizationId,
    `ส่งมอบสินค้าหน้าร้าน (${ord.merchOrderCode})`,
    `รับแล้ว ${nextDelivered}/${ord.quantity} ชิ้น`,
    ord.eventId
  );
  return okSnapshot(res, user?.id ?? null);
});

/* ==================== PRODUCTION INQUIRIES ==================== */

app.post('/api/production-inquiries', (req, res) => {
  const { user } = resolveSessionUser(req);
  const p = req.body ?? {};
  const count = (
    db.prepare('SELECT COUNT(*) AS cnt FROM production_inquiries').get() as { cnt: number }
  ).cnt;

  if (p.contextType === 'event_organizer') {
    if (!hasOrgRole(user, String(p.orgId ?? ''), ['owner', 'event_manager'])) {
      return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์ส่งคำขอใบเสนอราคาขององค์กรนี้' });
    }
    // an event named on the request must be this organization's, and one the caller looks after
    if (p.eventId) {
      const evOrg = db.prepare('SELECT organization_id FROM events WHERE id = ?').get(String(p.eventId)) as
        | { organization_id: string }
        | undefined;
      if (
        !evOrg ||
        evOrg.organization_id !== String(p.orgId) ||
        !hasOrgRole(user, String(p.orgId), ['owner', 'event_manager'], String(p.eventId))
      ) {
        return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์ส่งคำขอใบเสนอราคาของงานนี้' });
      }
    }
    const net = Math.max(
      0,
      Number(p.packageQty ?? 0) +
        Number(p.addonQty ?? 0) +
        Number(p.bufferQty ?? 0) -
        Number(p.existingStockQty ?? 0)
    );
    const rfq: ProductionInquiry = {
      id: freshId('production_inquiries', p.id, `rfq-${Date.now()}`),
      inquiryCode: String(p.inquiryCode || `RFQ-2611-0${count + 3}`),
      organizationId: p.orgId,
      requesterName: user?.fullNameTh ?? 'ผู้จัดงาน',
      requesterContact: 'ผ่านระบบผู้จัดงาน',
      eventId: p.eventId,
      contextType: 'event_organizer',
      itemType: p.itemType,
      serviceModel: 'produce_bulk',
      packageEntitlementQty: Number(p.packageQty ?? 0),
      addonStoreQty: Number(p.addonQty ?? 0),
      organizerBufferQty: Number(p.bufferQty ?? 0),
      existingStockDeductedQty: Number(p.existingStockQty ?? 0),
      netQtyToProduce: net,
      artworkVersion: 'Artwork-v1.0 (รอสรุปใบเสนอราคา)',
      targetDeliveryDate: String(p.targetDeliveryDate ?? ''),
      quoteStatus: 'submitted',
      productionStatus: 'awaiting_approval',
      createdAt: nowThaiStamp(),
    };
    upsertProductionInquiryRow(rfq, 1);
    recordAudit(
      user,
      String(p.orgId),
      `ส่งคำขอใบเสนอราคาผลิต (${rfq.inquiryCode})`,
      `ยอดสุทธิ ${net} ชิ้น`,
      p.eventId
    );
    return okSnapshot(res, user?.id ?? null, { inquiry: rfq });
  }

  const qty = Math.max(1, Number(p.estimatedQty ?? 50));
  const rfq: ProductionInquiry = {
    id: freshId('production_inquiries', p.id, `rfq-club-${Date.now()}`),
    inquiryCode: String(p.inquiryCode || `RFQ-CLB-${count + 11}`),
    requesterName: String(p.requesterName ?? ''),
    requesterContact: String(p.requesterContact ?? ''),
    contextType: 'club_or_company',
    itemType: p.itemType,
    serviceModel: 'produce_bulk',
    packageEntitlementQty: 0,
    addonStoreQty: 0,
    organizerBufferQty: qty,
    existingStockDeductedQty: 0,
    netQtyToProduce: qty,
    artworkVersion: 'รอส่งไฟล์แบบให้ทีมงานตรวจ',
    targetDeliveryDate: String(p.targetDeliveryDate ?? ''),
    quoteStatus: 'submitted',
    productionStatus: 'awaiting_approval',
    createdAt: nowThaiStamp(),
  };
  upsertProductionInquiryRow(rfq, 1);
  return okSnapshot(res, user?.id ?? null, { inquiry: rfq });
});

app.patch('/api/production-inquiries/:id', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const qRow = db
    .prepare('SELECT detail_json FROM production_inquiries WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!qRow) return res.status(404).json({ ok: false, error: 'ไม่พบใบขอราคา' });
  const target = JSON.parse(qRow.detail_json) as ProductionInquiry;
  const patch = req.body ?? {};
  const updated: ProductionInquiry = {
    ...target,
    quoteStatus: patch.quoteStatus ?? target.quoteStatus,
    productionStatus: patch.productionStatus ?? target.productionStatus,
    quotedTotalSatang:
      patch.quotedTotalSatang !== undefined ? patch.quotedTotalSatang : target.quotedTotalSatang,
    adminNote: patch.adminNote !== undefined ? patch.adminNote : target.adminNote,
  };
  upsertProductionInquiryRow(updated);
  recordAudit(
    user,
    target.organizationId ?? 'PLATFORM-HQ',
    `อัปเดตใบเสนอราคา/การผลิต ${target.inquiryCode}`,
    `quote=${updated.quoteStatus}, prod=${updated.productionStatus}`,
    target.eventId
  );
  return okSnapshot(res, user.id);
});

/* ==================== ORGANIZER EVENT MANAGEMENT ==================== */

/** the create form / "ข้อมูลงาน" body as the shared checks take it */
function setupInputOf(p: Record<string, unknown>): EventSetupInput {
  const rows = Array.isArray(p.categories) ? (p.categories as Record<string, unknown>[]) : [];
  return {
    titleTh: String(p.titleTh ?? '').trim(),
    raceType: String(p.raceType ?? '') as EventSetupInput['raceType'],
    eventDate: String(p.eventDate ?? ''),
    startTime: String(p.startTime ?? ''),
    province: String(p.province ?? '').trim(),
    venue: String(p.venue ?? '').trim(),
    categories: rows.slice(0, 50).map((c) => ({
      id: c.id ? String(c.id) : undefined,
      name: String(c.name ?? '').trim(),
      distanceKm: Number(c.distanceKm),
      priceBaht: Number(c.priceBaht),
      quota: Number(c.quota),
    })),
  };
}

/** the first problem in a set of checks, for the API's one-line error */
function firstSetupError(e: SetupErrors): string | null {
  const top = (['titleTh', 'raceType', 'eventDate', 'startTime', 'province', 'venue', 'categories'] as const)
    .map((k) => e[k])
    .find(Boolean);
  if (top) return top;
  const row = e.rows ? Object.entries(e.rows)[0] : undefined;
  return row ? `ระยะที่ ${Number(row[0]) + 1}: ${Object.values(row[1])[0]}` : null;
}

/** what a draft still lacks before it opens for registration (shared with the event home page) */
const draftChecks = (ev: RaceEvent): RaceEvent['readinessChecks'] => openRegistrationChecks(ev);

app.post('/api/events', (req, res) => {
  const { user } = resolveSessionUser(req);
  const p = req.body ?? {};
  const orgId = String(p.orgId ?? '');
  if (!hasOrgRole(user, orgId, ['owner', 'event_manager'])) {
    return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์สร้างงานวิ่งในองค์กรนี้' });
  }
  // 28 Nov 2026 (approved mockup): every fact comes from the organizer's form; the server no longer
  // fills in a 10 km distance, a ฿700 price, seats, shirt stock or a placeholder venue
  const input = setupInputOf(p);
  const today = todayIsoInTimeZone('Asia/Bangkok');
  const problem = firstSetupError(validateEventSetup(input, { today, provinces: ALL_THAI_PROVINCES }));
  if (problem) return res.status(400).json({ ok: false, error: problem });

  // creating from an earlier event of the same organization: its page, questions, age rules and
  // shirt sizes come along, never its registrations or sales
  let src: RaceEvent | null = null;
  if (p.copyFromEventId) {
    const row = db.prepare('SELECT detail_json FROM events WHERE id = ?').get(String(p.copyFromEventId)) as
      | { detail_json: string }
      | undefined;
    if (!row) return res.status(404).json({ ok: false, error: 'ไม่พบงานต้นแบบ' });
    src = JSON.parse(row.detail_json) as RaceEvent;
    if (src.organizationId !== orgId) {
      return res.status(403).json({ ok: false, error: 'คัดลอกได้เฉพาะงานขององค์กรนี้' });
    }
  }

  const stamp = Date.now();
  const id = /^evt-[a-z0-9-]{4,60}$/.test(String(p.id ?? '')) ? String(p.id) : `evt-drf-${stamp}`;
  if (db.prepare('SELECT 1 FROM events WHERE id = ?').get(id)) {
    return res.status(409).json({ ok: false, error: 'มีงานนี้อยู่แล้ว' });
  }
  const evCount = (db.prepare('SELECT COUNT(*) AS cnt FROM events').get() as { cnt: number }).cnt;
  const usedPrefixes: string[] = [];
  const categories: RaceCategory[] = input.categories.map((c, i) => {
    const from = src?.categories.find((sc) => sc.id === c.id);
    const bibPrefix = from && !usedPrefixes.includes(from.bibPrefix) ? from.bibPrefix : freeBibPrefix(c.name, usedPrefixes);
    usedPrefixes.push(bibPrefix);
    return {
      // a copied distance keeps its age rules and groups; length, price and seats are the new ones
      ...(from ?? {}),
      id: `cat-${id.slice(4)}-${i + 1}`,
      code: `${c.distanceKm} km`,
      name: c.name,
      distanceKm: c.distanceKm,
      startTimeLocal: input.startTime,
      // 0 = not set yet; the runner pages leave the cut-off out until the organizer sets it
      cutoffHours: from?.cutoffHours ?? 0,
      categoryQuota: c.quota,
      bibPrefix,
      colorTag: from?.colorTag ?? colorFor(i),
      priceTiers: [
        {
          id: `tier-${id.slice(4)}-${i + 1}`,
          label: 'ราคาปกติ',
          priceSatang: c.priceBaht * 100,
          startsAt: today,
          endsAt: input.eventDate,
          isCurrent: true,
        },
      ],
    };
  });

  const copied: Partial<RaceEvent> = src
    ? {
        ...src,
        customFields: cloneCustomFieldsSchema(src.customFields ?? []),
        verifiedPhotoAlbums: undefined,
        officialResultsUrl: undefined,
      }
    : {};
  const newEv: RaceEvent = {
    ...(copied as RaceEvent),
    id,
    code: String(p.code || `EVT-DRF-27${evCount + 10}`),
    organizationId: orgId,
    titleTh: input.titleTh,
    titleEn: input.titleTh,
    tagline: src?.tagline ?? '',
    coverMotif: src?.coverMotif ?? (input.raceType === 'Trail' ? 'trail' : 'mountain'),
    province: input.province,
    region: regionOfProvince(input.province),
    venue: input.venue,
    eventDate: input.eventDate,
    timezone: 'Asia/Bangkok',
    raceType: input.raceType,
    status: 'draft',
    statusNote: '',
    totalEventQuota: categories.reduce((sum, c) => sum + c.categoryQuota, 0),
    totalEventQuotaEnabled: false,
    feeBearerPolicy: src?.feeBearerPolicy ?? 'runner_pays',
    editDeadlineDate: input.eventDate,
    rulesVersion: 'v0.1-draft',
    kitPickupWindow: src?.kitPickupWindow ?? '',
    highlights: src?.highlights ?? [],
    categories,
    shirtStocks: src
      ? src.shirtStocks.map((st) => ({ ...st, reservedOrConfirmed: 0 }))
      : ['XS', 'S', 'M', 'L', 'XL', '2XL'].map((size) => ({ size, total: 0, reservedOrConfirmed: 0 })),
    products: src ? src.products.map((pr) => ({ ...pr, id: `prd-copy-${pr.id}-${stamp}`, soldCount: 0 })) : [],
    readinessChecks: [],
  };
  newEv.readinessChecks = draftChecks(newEv);

  upsertEventRow(newEv, 1);
  // the copied questions get new ids: they become the new event's own questions (3 Dec 2026)
  ensureEventQuestions(db, newEv, 'คัดลอกจากงานต้นทาง', newEv.customFields ?? []);
  // its own copy of the platform's starter questions (no shared set since 3 Dec 2026)
  seedStarterQuestions(db, newEv);

  if (p.requestProductionHelp) {
    const qCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM production_inquiries').get() as { cnt: number }
    ).cnt;
    const rfq: ProductionInquiry = {
      id: `rfq-ev-${Date.now()}`,
      inquiryCode: `RFQ-2611-0${qCount + 2}`,
      organizationId: orgId,
      requesterName: user?.fullNameTh ?? 'ผู้จัดงาน',
      requesterContact: 'ผ่านระบบผู้จัดงาน',
      eventId: newEv.id,
      contextType: 'event_organizer',
      itemType: 'ชุดเสื้อพร้อมเหรียญครบวงจร',
      serviceModel: 'produce_bulk',
      packageEntitlementQty: newEv.totalEventQuota,
      addonStoreQty: 0,
      organizerBufferQty: 0,
      existingStockDeductedQty: 0,
      netQtyToProduce: newEv.totalEventQuota,
      artworkVersion: 'ขอคำปรึกษาออกแบบจากทีม กระต่าย',
      targetDeliveryDate: newEv.eventDate,
      quoteStatus: 'submitted',
      productionStatus: 'awaiting_approval',
      createdAt: nowThaiStamp(),
    };
    upsertProductionInquiryRow(rfq, 1);
  }

  recordAudit(
    user,
    orgId,
    `สร้างงานแบบร่างใหม่ (${newEv.code})`,
    p.requestProductionHelp
      ? `${newEv.titleTh} + ส่งคำขอช่วยผลิตเสื้อ/เหรียญ`
      : newEv.titleTh,
    newEv.id
  );
  return okSnapshot(res, user!.id, { event: newEv });
});

/**
 * "ข้อมูลงาน" (28 Nov 2026, approved mockup): the organizer edits the name, race type, race day,
 * first start, province, venue and the distances. Once people have signed up, a distance they hold
 * cannot be removed or change length, seats cannot drop below the ones taken, and a new price only
 * applies to new sign-ups (each registration keeps its own price snapshot).
 */
/* ==================== SHIRT SIZE SETS (1 Dec 2026, docs/size-sets-plan.md) ==================== */
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};
const setFields = (raw: Record<string, unknown>) => ({
  id: String(raw.id ?? ''),
  name: String(raw.name ?? '').trim(),
  type: String(raw.type ?? '') as OrgSizeSet['type'],
  customType: raw.type === 'custom' ? String(raw.customType ?? '').trim().slice(0, 40) : undefined,
  unit: (raw.unit === 'cm' ? 'cm' : raw.unit === 'inch' ? 'inch' : String(raw.unit ?? '')) as OrgSizeSet['unit'],
});

// the organization's library: owners and event managers of that organization only
app.put('/api/organizations/:id/size-sets', (req, res) => {
  const { user } = resolveSessionUser(req);
  const oRow = db.prepare('SELECT detail_json FROM organizations WHERE id = ?').get(req.params.id) as
    | { detail_json: string }
    | undefined;
  if (!oRow) return res.status(404).json({ ok: false, error: 'ไม่พบองค์กรผู้จัด' });
  const org = JSON.parse(oRow.detail_json) as Organization;
  if (!hasOrgRole(user, org.id, ['owner', 'event_manager'])) {
    return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์แก้ชุดไซซ์ขององค์กรนี้' });
  }
  const list = Array.isArray(req.body?.sets) ? (req.body.sets as Record<string, unknown>[]) : null;
  if (!list) return res.status(400).json({ ok: false, error: 'ข้อมูลชุดไซซ์ไม่ถูกต้อง' });
  if (list.length > 50) return res.status(400).json({ ok: false, error: 'คลังมีชุดไซซ์ได้ไม่เกิน 50 ชุด' });
  const now = new Date().toISOString();
  const before = new Map((org.sizeSets ?? []).map((s) => [s.id, s]));
  const sets: OrgSizeSet[] = [];
  const ids = new Set<string>();
  for (const raw of list) {
    const base = setFields(raw ?? {});
    const sizes = (Array.isArray(raw?.sizes) ? (raw.sizes as Record<string, unknown>[]) : []).map((z) => ({
      code: String(z?.code ?? '').trim(),
      chest: num(z?.chest),
      length: num(z?.length),
    }));
    const set: OrgSizeSet = { ...base, sizes, updatedAt: now, ...(raw?.isDefault === true ? { isDefault: true } : {}) };
    const problem = sizeSetProblem(set);
    if (problem) return res.status(400).json({ ok: false, error: problem });
    if (ids.has(set.id)) return res.status(400).json({ ok: false, error: 'รหัสชุดไซซ์ซ้ำ' });
    ids.add(set.id);
    const old = before.get(set.id);
    // an unchanged set keeps its date, so "updated" means the organizer changed it
    sets.push(old && JSON.stringify({ ...old, updatedAt: '' }) === JSON.stringify({ ...set, updatedAt: '' }) ? old : set);
  }
  upsertOrganizationRow({ ...org, sizeSets: sets });
  recordAudit(user, org.id, 'อัปเดตคลังชุดไซซ์เสื้อ', sets.map((s) => `${s.name} (${s.sizes.length})`).join(', ') || 'ไม่มีชุด');
  return okSnapshot(res, user!.id);
});

// the event's sets: copies made from the library, with the shirts of each size
app.put('/api/events/:id/shirt-sets', (req, res) => {
  const { user } = resolveSessionUser(req);
  db.exec('BEGIN IMMEDIATE');
  try {
    const evRow = db.prepare('SELECT detail_json FROM events WHERE id = ?').get(req.params.id) as
      | { detail_json: string }
      | undefined;
    const fail = (status: number, error: string) => {
      db.exec('ROLLBACK');
      return res.status(status).json({ ok: false, error });
    };
    if (!evRow) return fail(404, 'ไม่พบงานวิ่ง');
    const ev = JSON.parse(evRow.detail_json) as RaceEvent;
    if (!hasOrgRole(user, ev.organizationId, ['owner', 'event_manager'], ev.id)) {
      return fail(403, 'ไม่มีสิทธิ์แก้ข้อมูลงานนี้');
    }
    if (ev.status === 'completed' || ev.status === 'cancelled') {
      return fail(409, 'งานที่จบหรือยกเลิกแล้วแก้เสื้อแข่งไม่ได้');
    }
    const list = Array.isArray(req.body?.sets) ? (req.body.sets as Record<string, unknown>[]) : null;
    if (!list || list.length === 0) return fail(400, 'งานต้องมีชุดไซซ์เสื้ออย่างน้อย 1 ชุด');
    if (list.length > 12) return fail(400, 'งานหนึ่งมีชุดไซซ์ได้ไม่เกิน 12 ชุด');

    const current = eventShirtSets(ev);
    const used = shirtUsage(
      current,
      (db
        .prepare(`SELECT detail_json FROM registrations WHERE event_id = ? AND registration_status IN ('confirmed', 'pending_payment')`)
        .all(ev.id) as { detail_json: string }[]).map((row) => JSON.parse(row.detail_json) as RegistrationRecord),
      ev.id
    );
    const catIds = new Set(ev.categories.map((c) => c.id));
    const orgRow = db.prepare('SELECT detail_json FROM organizations WHERE id = ?').get(ev.organizationId) as
      | { detail_json: string }
      | undefined;
    const library = new Set(((orgRow ? (JSON.parse(orgRow.detail_json) as Organization).sizeSets : undefined) ?? []).map((s) => s.id));
    const sets: EventShirtSet[] = [];
    const ids = new Set<string>();
    for (const raw of list) {
      const base = setFields(raw ?? {});
      const prev = current.find((s) => s.id === base.id);
      const fromSetId = raw?.fromSetId ? String(raw.fromSetId) : prev?.fromSetId;
      // a copy names only a set of this organization's own library (or keeps the one it had)
      if (fromSetId && fromSetId !== prev?.fromSetId && !library.has(fromSetId)) return fail(400, 'ชุดไซซ์ต้นทางไม่ใช่ของคลังองค์กรนี้');
      const categoryIds = (Array.isArray(raw?.categoryIds) ? (raw.categoryIds as unknown[]) : []).map(String);
      if (categoryIds.some((c) => !catIds.has(c))) return fail(400, 'ระยะที่เลือกให้ชุดไซซ์ไม่ใช่ของงานนี้');
      const sizes = (Array.isArray(raw?.sizes) ? (raw.sizes as Record<string, unknown>[]) : []).map((z) => {
        const code = String(z?.code ?? '').trim();
        return {
          code,
          chest: num(z?.chest),
          length: num(z?.length),
          total: num(z?.total) ?? 0,
          // taken is the server's count, never the page's
          reservedOrConfirmed: used.get(usageKey(base.id, code)) ?? 0,
        };
      });
      const problem = sizeSetProblem({ ...base, sizes });
      if (problem) return fail(400, problem);
      if (ids.has(base.id)) return fail(400, 'รหัสชุดไซซ์ซ้ำ');
      ids.add(base.id);
      for (const z of sizes) {
        if (!Number.isInteger(z.total) || z.total < 0 || z.total > 100000) return fail(400, `${base.name} ไซซ์ ${z.code}: จำนวนต้องเป็นจำนวนเต็ม 0 ขึ้นไป`);
        if (z.total < z.reservedOrConfirmed) return fail(409, `${base.name} ไซซ์ ${z.code}: ต้องไม่ต่ำกว่าที่จองแล้ว ${z.reservedOrConfirmed} ตัว`);
      }
      sets.push({
        ...base,
        ...(fromSetId ? { fromSetId, copiedAt: raw?.fromSetId && raw.fromSetId !== prev?.fromSetId ? new Date().toISOString() : prev?.copiedAt ?? (raw?.copiedAt ? String(raw.copiedAt) : undefined) } : {}),
        ...(categoryIds.length > 0 ? { categoryIds } : {}),
        sizes,
      });
    }
    // a set or size that holds a booking stays (its entries point at it)
    for (const s of current)
      for (const z of s.sizes) {
        const n = used.get(usageKey(s.id, z.code)) ?? 0;
        if (n === 0) continue;
        const kept = sets.find((x) => x.id === s.id);
        if (!kept) return fail(409, `ชุด ${s.name} มีคนจองแล้ว ${n} ตัว เอาออกจากงานไม่ได้`);
        if (!kept.sizes.some((x) => x.code === z.code)) return fail(409, `${s.name} ไซซ์ ${z.code} มีคนจองแล้ว ${n} ตัว ลบหรือเปลี่ยนชื่อไม่ได้`);
      }
    upsertEventRow({ ...ev, shirtSets: sets });
    db.exec('COMMIT');
    recordAudit(
      user,
      ev.organizationId,
      `อัปเดตชุดไซซ์เสื้อของงาน ${ev.code}`,
      sets.map((s) => `${s.name}: ${s.sizes.map((z) => `${z.code}:${z.total}`).join(', ')}`).join(' / '),
      ev.id
    );
    return okSnapshot(res, user!.id);
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    console.error(err);
    return res.status(500).json({ ok: false, error: 'บันทึกชุดไซซ์ไม่สำเร็จ กรุณาลองอีกครั้ง' });
  }
});

// the Finisher shirt's own sets (2 Dec 2026): copies from the library, measurement tables only, no
// stock (the Finisher shirt has no count), separate from the race shirt's sets
app.put('/api/events/:id/finisher-sets', (req, res) => {
  const { user } = resolveSessionUser(req);
  const evRow = db.prepare('SELECT detail_json FROM events WHERE id = ?').get(req.params.id) as { detail_json: string } | undefined;
  if (!evRow) return res.status(404).json({ ok: false, error: 'ไม่พบงานวิ่ง' });
  const ev = JSON.parse(evRow.detail_json) as RaceEvent;
  if (!hasOrgRole(user, ev.organizationId, ['owner', 'event_manager'], ev.id)) {
    return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์แก้ข้อมูลงานนี้' });
  }
  if (ev.status === 'completed' || ev.status === 'cancelled') {
    return res.status(409).json({ ok: false, error: 'งานที่จบหรือยกเลิกแล้วแก้เสื้อ Finisher ไม่ได้' });
  }
  const list = Array.isArray(req.body?.sets) ? (req.body.sets as Record<string, unknown>[]) : null;
  if (!list) return res.status(400).json({ ok: false, error: 'ข้อมูลชุดไซซ์ไม่ถูกต้อง' });
  if (list.length > 12) return res.status(400).json({ ok: false, error: 'เสื้อ Finisher มีชุดไซซ์ได้ไม่เกิน 12 ชุด' });
  const orgRow = db.prepare('SELECT detail_json FROM organizations WHERE id = ?').get(ev.organizationId) as { detail_json: string } | undefined;
  const library = new Set(((orgRow ? (JSON.parse(orgRow.detail_json) as Organization).sizeSets : undefined) ?? []).map((s) => s.id));
  const before = ev.finisherSets ?? [];
  const catIds = new Set(ev.categories.map((c) => c.id));
  const sets: EventShirtSet[] = [];
  const ids = new Set<string>();
  for (const raw of list) {
    const base = setFields(raw ?? {});
    const prev = before.find((s) => s.id === base.id);
    const fromSetId = raw?.fromSetId ? String(raw.fromSetId) : prev?.fromSetId;
    if (fromSetId && fromSetId !== prev?.fromSetId && !library.has(fromSetId)) {
      return res.status(400).json({ ok: false, error: 'ชุดไซซ์ต้นทางไม่ใช่ของคลังองค์กรนี้' });
    }
    const categoryIds = (Array.isArray(raw?.categoryIds) ? (raw.categoryIds as unknown[]) : []).map(String);
    if (categoryIds.some((c) => !catIds.has(c))) return res.status(400).json({ ok: false, error: 'ระยะที่เลือกให้ชุดไซซ์ไม่ใช่ของงานนี้' });
    const sizes = (Array.isArray(raw?.sizes) ? (raw.sizes as Record<string, unknown>[]) : []).map((z) => ({
      code: String(z?.code ?? '').trim(),
      chest: num(z?.chest),
      length: num(z?.length),
      total: 0,
      reservedOrConfirmed: 0,
    }));
    const problem = sizeSetProblem({ ...base, sizes });
    if (problem) return res.status(400).json({ ok: false, error: problem });
    if (ids.has(base.id)) return res.status(400).json({ ok: false, error: 'รหัสชุดไซซ์ซ้ำ' });
    ids.add(base.id);
    sets.push({
      ...base,
      ...(fromSetId ? { fromSetId, copiedAt: fromSetId !== prev?.fromSetId ? new Date().toISOString() : prev?.copiedAt } : {}),
      ...(categoryIds.length > 0 ? { categoryIds } : {}),
      sizes,
    });
  }
  upsertEventRow({ ...ev, finisherSets: sets });
  recordAudit(user, ev.organizationId, `อัปเดตชุดไซซ์เสื้อ Finisher ของงาน ${ev.code}`, sets.map((s) => `${s.name} (${s.sizes.length})`).join(', ') || 'ไม่มีชุด', ev.id);
  return okSnapshot(res, user!.id);
});

app.put('/api/events/:id/setup', (req, res) => {
  const { user } = resolveSessionUser(req);
  const evRow = db.prepare('SELECT detail_json FROM events WHERE id = ?').get(req.params.id) as
    | { detail_json: string }
    | undefined;
  if (!evRow) return res.status(404).json({ ok: false, error: 'ไม่พบงานวิ่ง' });
  const target = JSON.parse(evRow.detail_json) as RaceEvent;
  if (!hasOrgRole(user, target.organizationId, ['owner', 'event_manager'], target.id)) {
    return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์แก้ข้อมูลงานนี้' });
  }
  if (target.status === 'completed' || target.status === 'cancelled') {
    return res.status(409).json({ ok: false, error: 'งานที่จบหรือยกเลิกแล้วแก้ข้อมูลงานไม่ได้' });
  }
  const input = setupInputOf(req.body ?? {});
  const today = todayIsoInTimeZone('Asia/Bangkok');
  const problem = firstSetupError(
    validateEventSetup(input, {
      today,
      provinces: ALL_THAI_PROVINCES,
      // keeping the race day an event already has is fine; a new day must be ahead
      allowPastDate: input.eventDate === target.eventDate,
    })
  );
  if (problem) return res.status(400).json({ ok: false, error: problem });

  // seats per distance: held = confirmed or waiting for payment; any registration at all keeps a
  // distance in place (its history points at it)
  const counts = db
    .prepare(
      `SELECT category_id AS cat,
              SUM(CASE WHEN registration_status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
              SUM(CASE WHEN registration_status = 'pending_payment' THEN 1 ELSE 0 END) AS pending,
              COUNT(*) AS anyCount
         FROM registrations WHERE event_id = ? GROUP BY category_id`
    )
    .all(target.id) as { cat: string; confirmed: number; pending: number; anyCount: number }[];
  const countOf = (catId: string) => counts.find((c) => c.cat === catId) ?? { confirmed: 0, pending: 0, anyCount: 0 };

  const keptIds = new Set(input.categories.map((c) => c.id).filter(Boolean) as string[]);
  for (const id of keptIds) {
    if (!target.categories.some((c) => c.id === id)) {
      return res.status(400).json({ ok: false, error: 'ไม่พบระยะที่จะแก้ในงานนี้' });
    }
  }
  const removed = target.categories.filter((c) => !keptIds.has(c.id));
  const removedTaken = removed.find((c) => countOf(c.id).anyCount > 0);
  if (removedTaken) {
    return res.status(409).json({
      ok: false,
      error: `ลบระยะ ${removedTaken.name} ไม่ได้ เพราะมีผู้สมัครแล้ว ${countOf(removedTaken.id).anyCount} คน`,
    });
  }

  const oldStart = firstStartTime(target);
  const usedPrefixes = target.categories.filter((c) => keptIds.has(c.id)).map((c) => c.bibPrefix);
  const stamp = Date.now();
  const changes: string[] = [];
  const nextCats: RaceCategory[] = [];
  for (const [i, c] of input.categories.entries()) {
    const old = c.id ? target.categories.find((x) => x.id === c.id) : undefined;
    if (old) {
      const n = countOf(old.id);
      if (n.confirmed + n.pending > 0 && c.distanceKm !== old.distanceKm) {
        return res.status(409).json({ ok: false, error: `แก้ระยะทางของ ${old.name} ไม่ได้ เพราะมีผู้สมัครแล้ว` });
      }
      const quotaCheck = validateQuotaUpdate(c.quota, n.confirmed, n.pending);
      if (!quotaCheck.valid) {
        return res.status(400).json({ ok: false, error: `${old.name}: ${quotaCheck.message}` });
      }
      const tier = editablePriceTier(old, today);
      const priceTiers = tier
        ? old.priceTiers.map((t) => (t.id === tier.id ? { ...t, priceSatang: c.priceBaht * 100 } : t))
        : [{ id: `tier-${stamp}-${i}`, label: 'ราคาปกติ', priceSatang: c.priceBaht * 100, startsAt: today, endsAt: input.eventDate, isCurrent: true }];
      if (old.name !== c.name) changes.push(`ชื่อระยะ ${old.name} -> ${c.name}`);
      if (old.distanceKm !== c.distanceKm) changes.push(`${c.name} ระยะทาง ${old.distanceKm} -> ${c.distanceKm} กม.`);
      if (tier && tier.priceSatang !== c.priceBaht * 100) changes.push(`${c.name} ราคา ${tier.priceSatang / 100} -> ${c.priceBaht} บาท (ใบสมัครใหม่)`);
      if (old.categoryQuota !== c.quota) changes.push(`${c.name} จำนวนรับ ${old.categoryQuota} -> ${c.quota}`);
      nextCats.push({
        ...old,
        name: c.name,
        distanceKm: c.distanceKm,
        code: old.distanceKm === c.distanceKm ? old.code : `${c.distanceKm} km`,
        categoryQuota: c.quota,
        priceTiers,
        startTimeLocal: old.startTimeLocal === oldStart || !oldStart ? input.startTime : old.startTimeLocal,
      });
    } else {
      const bibPrefix = freeBibPrefix(c.name, usedPrefixes);
      usedPrefixes.push(bibPrefix);
      changes.push(`เพิ่มระยะ ${c.name} ${c.distanceKm} กม. ${c.priceBaht} บาท รับ ${c.quota} คน`);
      nextCats.push({
        id: `cat-${target.id.slice(4)}-${stamp}-${i}`,
        code: `${c.distanceKm} km`,
        name: c.name,
        distanceKm: c.distanceKm,
        startTimeLocal: input.startTime,
        cutoffHours: 0,
        categoryQuota: c.quota,
        bibPrefix,
        colorTag: colorFor(target.categories.length + i),
        priceTiers: [
          { id: `tier-${stamp}-${i}`, label: 'ราคาปกติ', priceSatang: c.priceBaht * 100, startsAt: today, endsAt: input.eventDate, isCurrent: true },
        ],
      });
    }
  }
  removed.forEach((c) => changes.push(`ลบระยะ ${c.name}`));

  if (target.titleTh !== input.titleTh) changes.push(`ชื่องาน ${target.titleTh} -> ${input.titleTh}`);
  if (target.raceType !== input.raceType) changes.push(`ประเภท ${target.raceType} -> ${input.raceType}`);
  if (target.eventDate !== input.eventDate) changes.push(`วันงาน ${target.eventDate} -> ${input.eventDate}`);
  if (oldStart !== input.startTime) changes.push(`ปล่อยตัวรอบแรก ${oldStart || '-'} -> ${input.startTime}`);
  if (target.province !== input.province) changes.push(`จังหวัด ${target.province} -> ${input.province}`);
  if (target.venue !== input.venue) changes.push(`สถานที่ ${target.venue || '-'} -> ${input.venue || '-'}`);

  const updated: RaceEvent = {
    ...target,
    titleTh: input.titleTh,
    // the English name followed the Thai one when nobody set it apart
    titleEn: target.titleEn === target.titleTh ? input.titleTh : target.titleEn,
    raceType: input.raceType,
    eventDate: input.eventDate,
    editDeadlineDate: target.editDeadlineDate === target.eventDate ? input.eventDate : target.editDeadlineDate,
    province: input.province,
    region: regionOfProvince(input.province),
    venue: input.venue,
    categories: nextCats,
    totalEventQuota: isTotalQuotaEnabled(target)
      ? target.totalEventQuota
      : nextCats.reduce((sum, c) => sum + c.categoryQuota, 0),
  };
  if (updated.status === 'draft' && updated.readinessChecks.some((c) => c.id === 'chk-venue')) {
    updated.readinessChecks = draftChecks(updated);
  }
  if (!changes.length) return okSnapshot(res, user!.id);
  upsertEventRow(updated);
  recordAudit(user, target.organizationId, `แก้ข้อมูลงาน ${target.code}`, changes.join(' · ').slice(0, 900), target.id);
  return okSnapshot(res, user!.id);
});

app.post('/api/events/:id/duplicate', (req, res) => {
  const { user } = resolveSessionUser(req);
  const evRow = db
    .prepare('SELECT detail_json FROM events WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!evRow) return res.status(404).json({ ok: false, error: 'ไม่พบงานต้นทาง' });
  const src = JSON.parse(evRow.detail_json) as RaceEvent;
  if (!hasOrgRole(user, src.organizationId, ['owner', 'event_manager'])) {
    return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์คัดลอกงานวิ่งนี้' });
  }
  const copyCode = `${src.code}-NEXT-${String(Date.now()).slice(-3)}`;
  const copyEv: RaceEvent = {
    ...src,
    id: String(req.body?.newEventId || `evt-copy-${Date.now()}`),
    code: String(req.body?.copyCode || copyCode),
    titleTh: `${src.titleTh} (สำเนาจัดครั้งถัดไป)`,
    status: 'draft',
    statusNote:
      'ทำสำเนาเฉพาะโครงสร้างระยะ ราคา และตารางไซส์เสื้อตั้งต้น — ไม่คัดลอกข้อมูลส่วนบุคคลของผู้สมัครเดิม',
    shirtStocks: src.shirtStocks.map((s) => ({ ...s, reservedOrConfirmed: 0 })),
    products: src.products.map((p) => ({
      ...p,
      id: `prd-copy-${p.id}-${Date.now()}`,
      soldCount: 0,
    })),
    verifiedPhotoAlbums: undefined,
    officialResultsUrl: undefined,
    customFields: cloneCustomFieldsSchema(src.customFields ?? []),
  };
  upsertEventRow(copyEv, 1);
  // the copied questions get new ids: they become the new event's own questions (3 Dec 2026)
  ensureEventQuestions(db, copyEv, 'คัดลอกจากงานต้นทาง', copyEv.customFields ?? []);
  // its own copy of the platform's starter questions (no shared set since 3 Dec 2026)
  seedStarterQuestions(db, copyEv);
  recordAudit(
    user,
    src.organizationId,
    'คัดลอกโครงสร้างงานโดยไม่คัดลอกข้อมูลผู้สมัครเดิม',
    `${src.code} -> ${copyEv.code}`,
    copyEv.id
  );
  return okSnapshot(res, user!.id, { event: copyEv });
});

/* The organizer opens registration (2 Dec 2026, user decision "ตัด flow ของผู้ดูแล platform ออกไป
   ก่อน ... ทุกขั้นตอน"): no platform review step. The readiness checks are worked out again from the
   event's own data and must all pass; nothing is marked passed or filled in on the organizer's
   behalf. A draft, or an event left waiting for the old review, becomes "published". */
app.post('/api/events/:id/open-registration', (req, res) => {
  const { user } = resolveSessionUser(req);
  const evRow = db
    .prepare('SELECT detail_json FROM events WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!evRow) return res.status(404).json({ ok: false, error: 'ไม่พบงานวิ่ง' });
  const target = JSON.parse(evRow.detail_json) as RaceEvent;
  if (!hasOrgRole(user, target.organizationId, ['owner', 'event_manager'], target.id)) {
    return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์เปิดรับสมัครงานวิ่งนี้' });
  }
  const now = Date.now();
  const draft = target.status === 'draft' || target.status === 'in_review';
  // a published event can still move or bring forward its opening while it is only announced
  if (!draft && !isAnnounced(target, now)) {
    return res.status(409).json({ ok: false, error: 'งานนี้เปิดรับสมัครแล้ว' });
  }
  const checks = draftChecks(target);
  if (draft) {
    const missing = checks.filter((c) => !c.passed);
    if (missing.length > 0) {
      upsertEventRow({ ...target, readinessChecks: checks });
      return res.status(400).json({
        ok: false,
        error: `ยังเปิดรับสมัครไม่ได้: ${missing.map((c) => c.label).join(', ')}`,
      });
    }
  }

  /* opens now, or announced until opensAt ("YYYY-MM-DDTHH:MM", Bangkok time; 2 Dec 2026, approved
     output/announce-follow-mockup). The first price tier moves to the opening day, so the page and
     the prices agree; a tier that would end before it is refused. */
  const today = todayIsoInTimeZone('Asia/Bangkok');
  const rawAt = typeof req.body?.opensAt === 'string' ? req.body.opensAt.trim() : '';
  let opensDay = today;
  let opensAt: string | undefined;
  if (rawAt) {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(rawAt);
    const at = m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:00+07:00`) : NaN;
    if (!m || !Number.isFinite(at)) return res.status(400).json({ ok: false, error: 'วันเวลาเปิดรับสมัครไม่ถูกต้อง' });
    if (at <= now) return res.status(400).json({ ok: false, error: 'วันเวลาเปิดรับสมัครต้องอยู่หลังตอนนี้' });
    if (m[1] > target.eventDate) return res.status(400).json({ ok: false, error: 'วันเปิดรับสมัครต้องไม่เกินวันงาน' });
    opensDay = m[1];
    opensAt = `${m[1]}T${m[2]}:${m[3]}:00+07:00`;
  }
  // the opening tier (the earliest start) moves with the opening, earlier or later; any tier that
  // would start before the opening starts on it
  const firstDay = firstTierStart(target);
  const categories = target.categories.map((c) => ({
    ...c,
    priceTiers: c.priceTiers.map((t) => {
      const day = t.startsAt.slice(0, 10);
      if (opensAt) return day < opensDay || day === firstDay ? { ...t, startsAt: opensDay } : t;
      // opens now: a first tier set to start later starts today
      return t.startsAt.slice(0, 10) === firstTierStart(target) && t.startsAt.slice(0, 10) > today
        ? { ...t, startsAt: today }
        : t;
    }),
  }));
  const ended = categories.flatMap((c) => c.priceTiers.map((t) => ({ c, t }))).find(({ t }) => t.startsAt.slice(0, 10) > t.endsAt.slice(0, 10));
  if (ended) {
    return res.status(400).json({
      ok: false,
      error: `ช่วงราคา "${ended.t.label}" ของระยะ ${ended.c.name} จบก่อนวันเปิดรับสมัคร เลือกวันที่เร็วขึ้น`,
    });
  }
  const updated: RaceEvent = {
    ...target,
    status: 'published',
    statusNote: undefined,
    readinessChecks: checks,
    categories,
  };
  if (opensAt) updated.registrationOpensAt = opensAt;
  else {
    // opened now: the moment is kept, so followers who followed before it get the "opened" notice
    const nowLocal = bangkokLocal(now);
    updated.registrationOpensAt = `${nowLocal.date}T${nowLocal.time}:00+07:00`;
  }
  upsertEventRow(updated);
  recordAudit(
    user,
    target.organizationId,
    opensAt
      ? `${draft ? 'ประกาศงาน' : 'เลื่อนวันเปิดรับสมัครงาน'} ${target.code} เปิดรับสมัคร ${opensAt}`
      : `เปิดรับสมัครงาน ${target.code}`,
    `${target.status} -> published${opensAt ? ` (opens ${opensAt})` : ''}`,
    target.id
  );
  return okSnapshot(res, user!.id);
});

/* following an event (2 Dec 2026): signed-in runners only, live events only; the row holds the
   account, the event and when, nothing else, and unfollowing deletes it */
const followTarget = (req: Request, res: Response): { userId: string; ev: RaceEvent } | null => {
  const { user } = resolveSessionUser(req);
  if (!user) {
    res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อนติดตามงาน' });
    return null;
  }
  const row = db.prepare('SELECT detail_json FROM events WHERE id = ?').get(String(req.params.id)) as { detail_json: string } | undefined;
  const ev = row ? (JSON.parse(row.detail_json) as RaceEvent) : null;
  if (!ev || ev.status === 'draft' || ev.status === 'in_review') {
    res.status(404).json({ ok: false, error: 'ไม่พบงานวิ่ง' });
    return null;
  }
  return { userId: user.id, ev };
};
app.post('/api/events/:id/follow', (req, res) => {
  const t = followTarget(req, res);
  if (!t) return;
  db.prepare('INSERT OR IGNORE INTO event_follows (user_id, event_id, created_at) VALUES (?, ?, ?)').run(
    t.userId,
    t.ev.id,
    new Date().toISOString()
  );
  return okSnapshot(res, t.userId);
});
app.delete('/api/events/:id/follow', (req, res) => {
  const t = followTarget(req, res);
  if (!t) return;
  db.prepare('DELETE FROM event_follows WHERE user_id = ? AND event_id = ?').run(t.userId, t.ev.id);
  return okSnapshot(res, t.userId);
});

app.patch('/api/events/:id', (req, res) => {
  const { user } = resolveSessionUser(req);
  const evRow = db
    .prepare('SELECT detail_json FROM events WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!evRow) return res.status(404).json({ ok: false, error: 'ไม่พบงานวิ่ง' });
  const target = JSON.parse(evRow.detail_json) as RaceEvent;

  if (!hasOrgRole(user, target.organizationId, ['owner', 'event_manager', 'finance'], target.id)) {
    return res.status(403).json({ ok: false, error: 'ไม่มีสิทธิ์แก้ไขตั้งค่างานวิ่งนี้' });
  }

  const patch = req.body ?? {};
  let nextEv: RaceEvent = { ...target };

  // Checked before any other part of the patch is applied or audited.
  if (patch.totalEventQuotaEnabled !== undefined) {
    if (typeof patch.totalEventQuotaEnabled !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'ค่าการเปิด/ปิดโควตารวมไม่ถูกต้อง' });
    }
    if (!hasOrgRole(user, target.organizationId, ['owner', 'event_manager'], target.id)) {
      return res.status(403).json({
        ok: false,
        error: 'เฉพาะเจ้าขององค์กรหรือผู้จัดการงานจึงเปิด/ปิดโควตารวมทั้งงานได้',
      });
    }
  }

  // the souvenirs' "เหลือ N ชิ้น" shown to runners or not (30 Nov 2026, user request)
  if (patch.showProductStock !== undefined) {
    if (typeof patch.showProductStock !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'ค่าการแสดงจำนวนสินค้าคงเหลือไม่ถูกต้อง' });
    }
    nextEv.showProductStock = patch.showProductStock;
    recordAudit(
      user,
      target.organizationId,
      `${patch.showProductStock ? 'แสดง' : 'ซ่อน'}จำนวนสินค้าคงเหลือ ${target.code}`,
      patch.showProductStock ? 'นักวิ่งเห็นจำนวนของที่ระลึกที่เหลือ' : 'นักวิ่งไม่เห็นจำนวนของที่ระลึกที่เหลือ',
      target.id
    );
  }

  if (patch.kitShippingFeeSatang !== undefined) {
    const fee = Number(patch.kitShippingFeeSatang);
    if (!Number.isInteger(fee) || fee < 0 || fee > 100000) {
      return res.status(400).json({ ok: false, error: 'ค่าจัดส่งชุดแข่งต้องอยู่ระหว่าง 0–1,000 บาท' });
    }
    nextEv.kitShippingFeeSatang = fee;
    recordAudit(
      user,
      target.organizationId,
      `ตั้งค่าจัดส่งชุดแข่งทางไปรษณีย์ ${target.code}`,
      `${target.kitShippingFeeSatang ?? 'ค่าเริ่มต้น'} -> ${fee} สตางค์ (ใช้กับใบสมัครใหม่)`,
      target.id
    );
  }

  if (typeof patch.totalEventQuota === 'number') {
    const confirmed = (
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM registrations WHERE event_id = ? AND registration_status = 'confirmed'`)
        .get(target.id) as { cnt: number }
    ).cnt;
    const reserved = (
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM registrations WHERE event_id = ? AND registration_status = 'pending_payment'`)
        .get(target.id) as { cnt: number }
    ).cnt;
    const check = validateQuotaUpdate(patch.totalEventQuota, confirmed, reserved);
    if (!check.valid) return res.status(400).json({ ok: false, error: check.message });
    nextEv.totalEventQuota = patch.totalEventQuota;
    recordAudit(
      user,
      target.organizationId,
      `ปรับเพดานโควตารวมงาน ${target.code}`,
      `${target.totalEventQuota} -> ${patch.totalEventQuota} คน`,
      target.id
    );
  }

  if (typeof patch.totalEventQuotaEnabled === 'boolean') {
    const wasEnabled = isTotalQuotaEnabled(target);
    const enable = patch.totalEventQuotaEnabled;
    if (enable && !wasEnabled) {
      // Switching the cap back on: it must still fit everyone already confirmed or holding a seat.
      const used = (
        db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM registrations
             WHERE event_id = ? AND registration_status IN ('confirmed', 'pending_payment')`
          )
          .get(target.id) as { cnt: number }
      ).cnt;
      if (nextEv.totalEventQuota < used) {
        return res.status(400).json({
          ok: false,
          error: `เปิดโควตารวมไม่ได้ เพดาน ${nextEv.totalEventQuota} คน ต่ำกว่ายอดที่สมัครและกันที่ไว้แล้ว ${used} คน — ตั้งเพดานอย่างน้อย ${used} คน`,
          minAllowed: used,
        });
      }
    }
    if (enable !== wasEnabled) {
      nextEv.totalEventQuotaEnabled = enable;
      recordAudit(
        user,
        target.organizationId,
        `${enable ? 'เปิด' : 'ปิด'}โควตารวมทั้งงาน ${target.code}`,
        enable
          ? `ใช้เพดานรวม ${nextEv.totalEventQuota} คน ร่วมกับโควตารายระยะ`
          : `ไม่จำกัดยอดรวม ใช้เฉพาะโควตารายระยะ (เก็บเพดานเดิม ${nextEv.totalEventQuota} คน ไว้ใช้เมื่อเปิดอีกครั้ง) · ใบสมัครเดิมไม่เปลี่ยน`,
        target.id
      );
    }
  }

  if (patch.categoryQuotaUpdate) {
    const { categoryId, newCategoryQuota } = patch.categoryQuotaUpdate as {
      categoryId: string;
      newCategoryQuota: number;
    };
    const cat = target.categories.find((c) => c.id === categoryId);
    if (cat) {
      const nextCategories = target.categories.map((c) =>
        c.id === categoryId ? { ...c, categoryQuota: newCategoryQuota } : c
      );
      const nextTotal = Math.max(
        nextEv.totalEventQuota,
        nextCategories.reduce((s, c) => s + c.categoryQuota, 0)
      );
      nextEv = { ...nextEv, categories: nextCategories, totalEventQuota: nextTotal };
      recordAudit(
        user,
        target.organizationId,
        `ปรับโควตาระยะ ${cat.code} งาน ${target.code}`,
        `${cat.categoryQuota} -> ${newCategoryQuota} คน`,
        target.id
      );
    }
  }

  if (patch.categoryAgeUpdate) {
    if (!hasOrgRole(user, target.organizationId, ['owner', 'event_manager'], target.id)) {
      return res.status(403).json({
        ok: false,
        error: 'เฉพาะเจ้าขององค์กรหรือผู้จัดการงานจึงตั้งเกณฑ์อายุและรุ่นอายุได้',
      });
    }
    const upd = patch.categoryAgeUpdate as AgeConfigInput & { categoryId?: string };
    const cat = nextEv.categories.find((c) => c.id === upd.categoryId);
    if (!cat) return res.status(400).json({ ok: false, error: 'ไม่พบระยะการแข่งขันที่เลือก' });
    const checked = validateAgeConfig(upd);
    if (!checked.ok) return res.status(400).json({ ok: false, error: checked.message });
    const v = checked.value;
    nextEv = {
      ...nextEv,
      categories: nextEv.categories.map((c) =>
        c.id === cat.id
          ? { ...c, ageBasis: v.ageBasis, minAge: v.minAge, maxAge: v.maxAge, ageGroups: v.ageGroups }
          : c
      ),
    };
    const limitText =
      v.minAge === null && v.maxAge === null
        ? 'ไม่จำกัดอายุ'
        : `อายุ ${v.minAge ?? 0}–${v.maxAge ?? 'ไม่จำกัด'} ปี`;
    recordAudit(
      user,
      target.organizationId,
      `ตั้งเกณฑ์อายุระยะ ${cat.code} งาน ${target.code}`,
      `${v.ageBasis === 'year_end' ? 'นับ ณ 31 ธ.ค.' : 'นับ ณ วันแข่ง'} · ${limitText} · ${v.ageGroups.length} รุ่น (ใบสมัครเดิมคงรุ่นเดิม)`,
      target.id
    );
  }

  // The registration form (24 Nov 2026): questions and the organizer's own steps, checked by the
  // shared rules (src/data/registrationForm.ts) against what runners already answered. Saving
  // publishes a new form version; registrations keep the version they were made with.
  // Closed 27 Nov 2026: the form is saved as a draft and published through the combined editor
  // (POST /api/events/:id/form/<action>, server/publishing.ts), which keeps the step order.
  if (patch.form !== undefined || Array.isArray(patch.customFields)) {
    return res.status(410).json({ ok: false, error: 'แก้ฟอร์มสมัครได้ที่เมนู "หน้างานและฟอร์มสมัคร"' });
  }
  // (closed, kept for reference)
  if (false as boolean) {
    if (!hasOrgRole(user, target.organizationId, ['owner', 'event_manager'], target.id)) {
      return res.status(403).json({ ok: false, error: 'เฉพาะเจ้าขององค์กรหรือผู้จัดการงานจึงแก้ฟอร์มสมัครได้' });
    }
    const raw =
      patch.form !== undefined
        ? patch.form
        : { fields: patch.customFields, steps: target.formCustomSteps ?? [] };
    const regs = (
      db.prepare('SELECT detail_json FROM registrations WHERE event_id = ?').all(target.id) as { detail_json: string }[]
    ).map((r) => JSON.parse(r.detail_json) as RegistrationRecord);
    const checked = normalizeForm(
      raw,
      { fields: target.customFields ?? [], steps: target.formCustomSteps ?? [] },
      answeredIndex(regs)
    );
    if (!checked.ok) return res.status(400).json({ ok: false, error: checked.error });
    const history = target.formVersionHistory ?? [];
    const versionLabel = `v${history.length + 2}-organizer`;
    nextEv.customFields = checked.value.fields;
    nextEv.formCustomSteps = checked.value.steps;
    // the older editor knows only the organizer's steps: the order goes back to the default one built
    // from them (27 Nov 2026; this route goes away with the combined editor, phase 4)
    delete nextEv.formFlow;
    nextEv.publishedFormVersion = versionLabel;
    nextEv.formVersionHistory = [
      ...history,
      {
        versionId: `fv-${target.id}-${history.length + 2}`,
        versionLabel,
        templateId: target.activeTemplateId ?? 'organizer',
        status: 'published' as const,
        publishedAt: new Date().toISOString(),
        changeSummary: checked.summary,
        steps: target.formSteps ?? [],
        fields: checked.value.fields,
        customSteps: checked.value.steps,
      },
    ].slice(-30);
    recordAudit(
      user,
      target.organizationId,
      `เผยแพร่ฟอร์มสมัครงาน ${target.code} (${versionLabel})`,
      checked.summary,
      target.id
    );
  }

  if (patch.feeBearerPolicy) {
    if (!hasOrgRole(user, target.organizationId, ['owner', 'finance'])) {
      return res.status(403).json({
        ok: false,
        error: 'เฉพาะเจ้าขององค์กรหรือฝ่ายการเงินจึงเปลี่ยนนโยบายผู้รับภาระค่าบริการได้',
      });
    }
    nextEv.feeBearerPolicy = patch.feeBearerPolicy as FeeBearerPolicy;
    recordAudit(
      user,
      target.organizationId,
      `เปลี่ยนนโยบายผู้รับภาระค่าบริการงาน ${target.code}`,
      `เป็น ${nextEv.feeBearerPolicy} (เฉพาะใบสมัครใหม่)`,
      target.id
    );
  }

  // The event page is one template for every event (24 Nov 2026): its text is edited in the
  // "page content" menu. The page editor's draft / publish is closed; stored pages stay unused.
  if (patch.detailPageDraft !== undefined || patch.detailPagePublish) {
    return res.status(410).json({
      ok: false,
      error: 'แก้หน้ารายละเอียดงานได้ที่เมนู "หน้างานและฟอร์มสมัคร"',
    });
  }

  // Page content (organizer): about, highlights, race pack, schedule, register card text.
  // Closed 27 Nov 2026: the page text is edited in the combined editor as a draft and published
  // there (POST /api/events/:id/page/<action>), so nothing goes live without publishing.
  if (patch.pageContent !== undefined) {
    return res.status(410).json({ ok: false, error: 'แก้หน้ารายละเอียดงานได้ที่เมนู "หน้างานและฟอร์มสมัคร"' });
  }
  if (false as boolean) {
    if (!hasOrgRole(user, target.organizationId, ['owner', 'event_manager'], target.id)) {
      return res.status(403).json({
        ok: false,
        error: 'เฉพาะเจ้าขององค์กรหรือผู้จัดการงานจึงแก้เนื้อหาหน้างานได้',
      });
    }
    const checked = normalizePageContent(patch.pageContent);
    if (!checked.ok) return res.status(400).json({ ok: false, error: checked.error });
    const { coreText, card } = checked.value;
    nextEv.overviewParagraphs = coreText.about.paragraphs;
    nextEv.highlights = coreText.about.highlights;
    nextEv.racePackItems = coreText.racepack.items;
    nextEv.scheduleItems = coreText.schedule.items;
    if (Object.keys(coreText.blockImages).length) nextEv.detailBlockImages = coreText.blockImages;
    else delete nextEv.detailBlockImages;
    if (card) nextEv.detailRegisterCard = card;
    else delete nextEv.detailRegisterCard;
    recordAudit(
      user,
      target.organizationId,
      `แก้เนื้อหาหน้างาน ${target.code}`,
      `เกี่ยวกับงาน ${coreText.about.paragraphs.length} ย่อหน้า · จุดเด่น ${coreText.about.highlights.length} ข้อ · สิ่งที่ได้รับ ${coreText.racepack.items.length} รายการ · กำหนดการ ${coreText.schedule.items.length} รายการ`,
      target.id
    );
  }

  // (closed 24 Nov 2026, kept for reference) Page editor: save the draft, and/or publish it.
  if (patch.detailPageDraft !== undefined || patch.detailPagePublish) {
    if (!hasOrgRole(user, target.organizationId, ['owner', 'event_manager'], target.id)) {
      return res.status(403).json({
        ok: false,
        error: 'เฉพาะเจ้าขององค์กรหรือผู้จัดการงานจึงแก้หน้ารายละเอียดงานได้',
      });
    }
    const by = user?.fullNameTh ?? 'ผู้จัดงาน';
    const now = new Date().toISOString();
    if (patch.detailPageDraft !== undefined) {
      const checked = normalizeDetailPage(patch.detailPageDraft);
      if (!checked.ok) return res.status(400).json({ ok: false, error: checked.error });
      nextEv.detailPageDraft = { ...checked.value, updatedAt: now, updatedBy: by };
    }
    if (patch.detailPagePublish) {
      const source = nextEv.detailPageDraft ?? {
        layout: nextEv.detailLayout ?? [],
        customBlocks: nextEv.detailCustomBlocks ?? [],
      };
      const checked = normalizeDetailPage(source);
      if (!checked.ok) return res.status(400).json({ ok: false, error: checked.error });
      // runners must see prices and the place before signing up (decision 24 Nov 2026)
      const missing = missingRequiredData(checked.value);
      if (missing.length > 0) {
        return res.status(400).json({
          ok: false,
          error: `หน้านี้ต้องแสดงชิ้นข้อมูล ${missing.map((m) => `"${m}"`).join(', ')} อย่างน้อยหนึ่งที่ก่อนเผยแพร่`,
        });
      }
      const versions = nextEv.detailPageVersions ?? [];
      const version = (versions[versions.length - 1]?.version ?? 0) + 1;
      nextEv.detailLayout = checked.value.layout;
      nextEv.detailCustomBlocks = checked.value.customBlocks;
      nextEv.detailRegisterCard = checked.value.card;
      // a page made of free blocks (24 Nov 2026) is read back as one, so deleted blocks stay deleted
      if (checked.value.v === 2) nextEv.detailPageV = 2;
      else delete nextEv.detailPageV;
      // edited text of the built-in blocks becomes the event's own text (the page reads it from there)
      const core = checked.value.coreText;
      if (core?.about) {
        nextEv.overviewParagraphs = core.about.paragraphs.filter((p) => p.trim());
        nextEv.highlights = core.about.highlights.filter((h) => h.trim());
      }
      if (core?.racepack) {
        nextEv.racePackItems = core.racepack.items.filter((i) => i.title.trim());
        if (core.racepack.showStock === true) nextEv.racePackShowStock = true;
        else delete nextEv.racePackShowStock;
      }
      if (core?.schedule) nextEv.scheduleItems = core.schedule.items.filter((i) => i.title.trim() || i.timeLabel.trim());
      nextEv.detailPageVersions = [
        ...versions,
        { ...checked.value, version, publishedAt: now, publishedBy: by },
      ].slice(-20);
      nextEv.detailPageDraft = undefined;
      recordAudit(
        user,
        target.organizationId,
        `เผยแพร่หน้ารายละเอียดงาน ${target.code} (ฉบับที่ ${version})`,
        `${checked.value.layout.filter((l) => l.visible).length} บล็อกที่แสดง · บล็อกอิสระ ${checked.value.customBlocks.length} บล็อก`,
        target.id
      );
    }
  }

  if (patch.media) {
    const m = patch.media as {
      coverImageUrl?: string;
      coverImageAlt?: string;
      galleryImageUrls?: string[];
    };
    nextEv.coverImageUrl = m.coverImageUrl;
    nextEv.coverImageAlt = m.coverImageAlt;
    nextEv.galleryImageUrls = m.galleryImageUrls ?? [];
    recordAudit(
      user,
      target.organizationId,
      `อัปเดตรูปปกงาน ${target.code}`,
      m.coverImageUrl
        ? `ตั้งรูปปก + ภาพประกอบ ${nextEv.galleryImageUrls.length} รูป`
        : 'ลบรูปปก (ใช้ภาพปกลายเส้นแทน)',
      target.id
    );
  }

  // a platform form template put on the event's live form: closed 3 Dec 2026 (questions come from the
  // Platform Owner's library through the form editor, server/questions.ts)
  if (patch.templateId) {
    return res.status(410).json({ ok: false, error: 'เลือกคำถามจากคลังได้ที่เมนู "หน้างานและฟอร์มสมัคร"' });
  }
  if (false as boolean) {
    const tplRow = db
      .prepare('SELECT detail_json FROM form_templates WHERE id = ?')
      .get(String(patch.templateId)) as { detail_json: string } | undefined;
    if (tplRow) {
      const tpl = JSON.parse(tplRow.detail_json) as FormTemplate;
      const allGlobals = (
        db.prepare('SELECT detail_json FROM global_fields').all() as { detail_json: string }[]
      ).map((g) => JSON.parse(g.detail_json) as GlobalFormFieldDef);
      const mappedFields: CustomRegistrationField[] = tpl.fieldIds
        .map((fid) => allGlobals.find((gf) => gf.id === fid))
        .filter((gf): gf is GlobalFormFieldDef => Boolean(gf))
        .map((gf) => ({
          id: gf.id,
          fieldKey: gf.fieldKey,
          label: gf.label,
          descriptionTh: gf.descriptionTh,
          placeholderTh: gf.placeholderTh,
          type: gf.type,
          stepKey: gf.stepKey,
          required: gf.required,
          options: gf.options ? [...gf.options] : undefined,
          isSensitive: gf.isSensitive,
          policy: gf.policy,
          defaultValue: gf.defaultValue,
          visibilityCondition: gf.visibilityCondition,
        }));
      const nextVer = `${tpl.versionLabel}-published`;
      nextEv = {
        ...nextEv,
        activeTemplateId: tpl.id,
        publishedFormVersion: nextVer,
        customFields: mappedFields,
      };
      recordAudit(
        user,
        target.organizationId,
        `เลือกใช้แม่แบบฟอร์ม ${tpl.code} กับงาน ${target.code}`,
        `เผยแพร่ฟอร์มงานเวอร์ชัน ${nextVer} (${mappedFields.length} ฟิลด์)`,
        target.id
      );
    }
  }

  if (patch.addProduct) {
    const ap = patch.addProduct as {
      id?: string;
      sku?: string;
      nameTh: string;
      categoryLabel: 'เสื้อที่ระลึก' | 'เหรียญที่ระลึก' | 'อุปกรณ์เสริม';
      saleMode: 'ready_stock' | 'preorder';
      serviceModel: SellerServiceModel;
      priceBaht: number;
      stockOrCeiling: number;
    };
    const newPrd: EventProduct = {
      id: ap.id || `prd-${Date.now()}`,
      sku: ap.sku || `SKU-${Date.now().toString().slice(-4)}`,
      eventId: target.id,
      nameTh: ap.nameTh,
      categoryLabel: ap.categoryLabel,
      saleMode: ap.saleMode,
      serviceModel: ap.serviceModel,
      sellerLabel:
        ap.serviceModel === 'kratai_full_service'
          ? 'ดูแลพรีออเดอร์และจัดส่งโดย กระต่าย'
          : 'ผู้ขาย: องค์กรผู้จัดงาน',
      fulfillmentOwnerLabel:
        ap.serviceModel === 'kratai_full_service'
          ? 'กระต่าย ผลิตและจัดส่ง'
          : 'ผู้จัดงานส่งมอบ',
      priceSatang: ap.priceBaht * 100,
      shippingFeeSatang: 5000,
      stockOrCeiling: ap.stockOrCeiling,
      soldCount: 0,
      preorderMinQty: ap.saleMode === 'preorder' ? 20 : undefined,
      preorderCloseDate: ap.saleMode === 'preorder' ? target.editDeadlineDate : undefined,
      estimatedDeliveryNote: 'ตามกำหนดนัดรับหน้างานหรือจัดส่งไปรษณีย์',
      refundAndMinPolicyNote:
        ap.saleMode === 'preorder'
          ? 'หากยอดไม่ถึงขั้นต่ำจะยกเลิกและคืนเงินเต็มจำนวน'
          : 'เปลี่ยนได้กรณีชำรุดจากการผลิต',
      availableSizes:
        ap.categoryLabel === 'เสื้อที่ระลึก' ? ['S', 'M', 'L', 'XL'] : ['มาตรฐาน'],
      description: 'รายการสินค้าที่ระลึกเฉพาะงาน ลูกค้าทั่วไปซื้อได้โดยไม่ต้องสมัครวิ่ง',
    };
    nextEv = { ...nextEv, products: [...nextEv.products, newPrd] };
    recordAudit(
      user,
      target.organizationId,
      `เพิ่มสินค้าหน้าร้าน ${newPrd.nameTh}`,
      `${newPrd.sku} · ฿${ap.priceBaht}`,
      target.id
    );
  }

  if (patch.customSizeChart) {
    nextEv.customSizeChart = patch.customSizeChart as Record<string, ShirtSizeMeasurement>;
    recordAudit(
      user,
      target.organizationId,
      `อัปเดตตารางไซส์เสื้อเฉพาะงาน ${target.code}`,
      `จำนวน ${Object.keys(nextEv.customSizeChart).length} ไซส์`,
      target.id
    );
  }

  if (Array.isArray(patch.shirtStocks)) {
    nextEv.shirtStocks = patch.shirtStocks as ShirtStock[];
    recordAudit(
      user,
      target.organizationId,
      `อัปเดตโควตาและรายการไซส์เสื้อของงาน ${target.code}`,
      nextEv.shirtStocks.map((s) => `${s.size}:${s.total}`).join(', '),
      target.id
    );
  }

  upsertEventRow(nextEv);
  return okSnapshot(res, user!.id);
});

/* ==================== PAGE AND FORM PUBLISHING (27 Nov 2026) ==================== */
const publishingDeps: PublishingDeps = {
  db,
  sessionUser: (req) => resolveSessionUser(req).user,
  canEdit: (user, ev) => hasOrgRole(user, ev.organizationId, ['owner', 'event_manager'], ev.id),
  audit: (user, ev, summary, detail) => {
    if (user) return recordAudit(user, ev.organizationId, summary, detail, ev.id);
    // a timed publish: done by the system on the organizer's behalf
    insertAuditLog({
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      organizationId: ev.organizationId,
      eventId: ev.id,
      timestamp: nowThaiStamp(),
      actorName: 'ระบบ (เผยแพร่ตามเวลาที่ตั้ง)',
      actorRole: 'ระบบ',
      actionSummary: summary,
      detailChange: detail,
    });
  },
  saveEvent: (ev) => upsertEventRow(ev),
  reply: (res, userId, extra) => okSnapshot(res, userId, extra),
};
registerPublishingRoutes(app, publishingDeps);
// registration questions owned by the Platform Owner (3 Dec 2026): organizer requests
registerQuestionRoutes(app, {
  db,
  sessionUser: publishingDeps.sessionUser,
  canEdit: publishingDeps.canEdit,
  audit: publishingDeps.audit,
  stamp: nowThaiStamp,
  reply: publishingDeps.reply,
});
// the shirts' and products' pictures the event page shows (3 Dec 2026)
registerPageImageRoutes(app, {
  db,
  sessionUser: publishingDeps.sessionUser,
  canEdit: publishingDeps.canEdit,
  audit: publishingDeps.audit,
  stamp: nowThaiStamp,
  reply: publishingDeps.reply,
  saveEvent: (ev) => upsertEventRow(ev),
});

app.patch('/api/admin/profile-config', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const nextConfig = req.body?.config as PlatformProfileConfig | undefined;
  if (!nextConfig || !Array.isArray(nextConfig.shirtSizes)) {
    return res.status(400).json({ ok: false, error: 'โครงสร้างข้อมูลตั้งค่าไม่ถูกต้อง' });
  }
  upsertPlatformProfileConfig(nextConfig);
  recordAudit(
    user,
    'PLATFORM-HQ',
    'อัปเดตตัวเลือกไซส์เสื้อกลางและเกณฑ์ความสมบูรณ์ Runner Profile',
    `ไซส์เปิดใช้ ${nextConfig.shirtSizes.filter((s) => s.enabled).length}/${
      nextConfig.shirtSizes.length
    } · หมวดบังคับ ${nextConfig.requiredProfileSections.length} หมวด`
  );
  return okSnapshot(res, user.id);
});

/* ==================== PLATFORM OWNER GOVERNANCE & FORM BUILDER ==================== */

app.post('/api/admin/organizations/:id/review', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const oRow = db
    .prepare('SELECT detail_json FROM organizations WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!oRow) return res.status(404).json({ ok: false, error: 'ไม่พบองค์กรผู้จัด' });
  const o = JSON.parse(oRow.detail_json) as Organization;
  const action = String(req.body?.action ?? 'approve_kyc_bank') as
    | 'approve_kyc_bank'
    | 'hold_bank'
    | 'suspend_org'
    | 'reinstate_org'
    | 'under_review'
    | 'request_more_info'
    | 'reject_org';
  const bankSummary = req.body?.bankSummary ? String(req.body.bankSummary) : undefined;

  const workflowMap: Record<typeof action, OrganizerVerificationWorkflowStatus> = {
    approve_kyc_bank: 'APPROVED',
    reinstate_org: 'APPROVED',
    hold_bank: 'MORE_INFORMATION_REQUIRED',
    suspend_org: 'SUSPENDED',
    under_review: 'UNDER_REVIEW',
    request_more_info: 'MORE_INFORMATION_REQUIRED',
    reject_org: 'REJECTED',
  };
  const nextWf = workflowMap[action];
  const historyEntry = {
    id: `vh-${Date.now()}`,
    status: nextWf,
    actorName: user.fullNameTh,
    note: bankSummary || `เปลี่ยนสถานะเป็น ${nextWf}`,
    timestamp: nowThaiStamp(),
  };
  const nextHistory = [historyEntry, ...(o.verificationHistory ?? [])];

  let updated: Organization;
  if (action === 'approve_kyc_bank' || action === 'reinstate_org') {
    updated = {
      ...o,
      nameTh: o.nameTh.replace(/\s*\(องค์กรใหม่รอตรวจ\)|\s*\(รอตรวจสอบผู้จัด\)/g, ''),
      verificationStatus: 'verified',
      workflowStatus: 'APPROVED',
      payoutReady: true,
      payoutBankSummary: bankSummary || o.payoutBankSummary,
      verificationHistory: nextHistory,
    };
  } else if (
    action === 'under_review' ||
    action === 'request_more_info' ||
    action === 'hold_bank'
  ) {
    updated = {
      ...o,
      verificationStatus: 'pending_review',
      workflowStatus: nextWf,
      payoutReady: false,
      payoutBankSummary:
        bankSummary ||
        (action === 'under_review'
          ? 'อยู่ระหว่าง Platform Owner ตรวจสอบเอกสาร (UNDER_REVIEW)'
          : 'ขอเอกสารยืนยันตัวตน/บัญชีธนาคารเพิ่มเติม (MORE_INFORMATION_REQUIRED)'),
      verificationHistory: nextHistory,
    };
  } else {
    updated = {
      ...o,
      verificationStatus: 'suspended',
      workflowStatus: nextWf,
      payoutReady: false,
      verificationHistory: nextHistory,
    };
  }

  upsertOrganizationRow(updated);
  recordAudit(
    user,
    o.id,
    `Platform Owner อัปเดตสถานะผู้จัด (${o.code} -> ${nextWf})`,
    bankSummary ?? o.nameTh
  );
  return okSnapshot(res, user.id);
});

app.post('/api/admin/events/:id/govern', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const evRow = db
    .prepare('SELECT detail_json FROM events WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!evRow) return res.status(404).json({ ok: false, error: 'ไม่พบงานวิ่ง' });
  const ev = JSON.parse(evRow.detail_json) as RaceEvent;
  const nextStatus = req.body?.nextStatus as EventStatus;
  const adminNote = req.body?.adminNote ? String(req.body.adminNote) : undefined;
  const postRaceLinks = req.body?.postRaceLinks as
    | { resultsUrl?: string; albumTitle?: string; albumUrl?: string }
    | undefined;

  const nextAlbums =
    nextStatus === 'completed' && postRaceLinks?.albumTitle
      ? [
          ...(ev.verifiedPhotoAlbums ?? []),
          {
            id: `alb-adm-${Date.now()}`,
            title: postRaceLinks.albumTitle,
            photographerCredit: 'ตรวจสอบและประกาศผ่านระบบแพลตฟอร์ม',
            photoCount: 850,
            externalUrl: postRaceLinks.albumUrl || `#verified-album-${ev.code.toLowerCase()}`,
          },
        ]
      : ev.verifiedPhotoAlbums;

  const updated: RaceEvent = {
    ...ev,
    status: nextStatus,
    statusNote: adminNote || undefined,
    officialResultsUrl:
      nextStatus === 'completed' && postRaceLinks?.resultsUrl
        ? postRaceLinks.resultsUrl
        : ev.officialResultsUrl,
    verifiedPhotoAlbums: nextAlbums,
  };
  upsertEventRow(updated);
  recordAudit(
    user,
    ev.organizationId,
    `ผู้ดูแลแพลตฟอร์มเปลี่ยนสถานะงาน ${ev.code} (${ev.status} -> ${nextStatus})`,
    adminNote || nextStatus,
    ev.id
  );
  return okSnapshot(res, user.id);
});

app.post('/api/admin/payouts', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const p = req.body ?? {};
  const code = String(p.payoutCode || `PO-2026-${Math.floor(1200 + Math.random() * 800)}`);
  const newBatch: PayoutBatch = {
    id: String(p.id || `po-dyn-${Date.now()}`),
    payoutCode: code,
    organizationId: String(p.organizationId ?? ''),
    eventId: String(p.eventId ?? ''),
    periodLabel: String(p.periodLabel ?? ''),
    scheduledDate: String(p.scheduledDate ?? ''),
    grossSucceededSatang: Number(p.netPayoutSatang ?? 0),
    deductedRefundSatang: 0,
    deductedOrganizerFeeSatang: 0,
    netPayoutSatang: Number(p.netPayoutSatang ?? 0),
    status: 'scheduled',
  };
  upsertPayoutRow(newBatch, 1);
  recordAudit(
    user,
    newBatch.organizationId,
    `สร้างรอบโอนยอดนำส่งใหม่ (${code})`,
    newBatch.periodLabel,
    newBatch.eventId
  );
  return okSnapshot(res, user.id);
});

app.patch('/api/admin/payouts/:id', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const pRow = db
    .prepare('SELECT detail_json FROM payouts WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!pRow) return res.status(404).json({ ok: false, error: 'ไม่พบรอบโอน' });
  const target = JSON.parse(pRow.detail_json) as PayoutBatch;
  const nextStatus = req.body?.nextStatus as PayoutStatus;
  const updated: PayoutBatch = { ...target, status: nextStatus };
  upsertPayoutRow(updated);
  recordAudit(
    user,
    target.organizationId,
    `อัปเดตสถานะรอบโอนยอดนำส่ง ${target.payoutCode}`,
    `${target.status} -> ${nextStatus}`,
    target.eventId
  );
  return okSnapshot(res, user.id);
});

app.post('/api/admin/registrations/:id/force-refund', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const rRow = db
    .prepare('SELECT detail_json FROM registrations WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!rRow) return res.status(404).json({ ok: false, error: 'ไม่พบใบสมัคร' });
  const target = JSON.parse(rRow.detail_json) as RegistrationRecord;
  const decision = String(req.body?.decision ?? 'admin_force_refund');
  const reason = String(req.body?.reason ?? '').trim();

  let updated: RegistrationRecord;
  if (decision === 'reject') {
    updated = {
      ...target,
      refundStatus: 'rejected',
      refundReason: `${target.refundReason ?? ''} (ปฏิเสธ: [Platform Owner] ${reason})`.trim(),
    };
  } else {
    updated = {
      ...target,
      registrationStatus: 'cancelled',
      refundStatus: 'succeeded',
      refundedAt: nowIsoBangkok(),
      snapshotRefundedSatang: target.snapshotBaseSatang,
      refundReason:
        decision === 'admin_force_refund'
          ? `[Platform Exception] ${reason}`
          : `${target.refundReason ?? ''} ([Platform Owner] ${reason})`.trim(),
    };
  }
  upsertRegistrationRow(updated);
  recordAudit(
    user,
    target.organizationId,
    `ผู้ดูแลแพลตฟอร์มสั่งคืนเงินกรณีพิเศษ (${target.regCode})`,
    reason,
    target.eventId
  );
  return okSnapshot(res, user.id);
});

app.patch('/api/admin/users/:id/access', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const targetUser = getUserById(req.params.id);
  if (!targetUser) return res.status(404).json({ ok: false, error: 'ไม่พบบัญชีผู้ใช้' });

  const action = req.body?.action as
    | { kind: 'verify_email' }
    | { kind: 'toggle_platform_admin' }
    | { kind: 'grant_org_role'; organizationId: string; role: OrgRole }
    | { kind: 'revoke_org_role'; organizationId: string };

  let updated: UserAccount = { ...targetUser };
  if (action.kind === 'verify_email') {
    updated = {
      ...targetUser,
      contactEmail: targetUser.contactEmail ?? `${targetUser.code.toLowerCase()}@verified.local`,
      emailVerified: true,
    };
  } else if (action.kind === 'toggle_platform_admin') {
    updated = { ...targetUser, isPlatformAdmin: !targetUser.isPlatformAdmin };
  } else if (action.kind === 'grant_org_role') {
    updated = {
      ...targetUser,
      memberships: [
        ...targetUser.memberships.filter((m) => m.organizationId !== action.organizationId),
        { organizationId: action.organizationId, role: action.role },
      ],
    };
  } else if (action.kind === 'revoke_org_role') {
    updated = {
      ...targetUser,
      memberships: targetUser.memberships.filter(
        (m) => m.organizationId !== action.organizationId
      ),
    };
  }

  upsertUserRow(updated, { preservePasswordHash: true });
  recordAudit(
    user,
    action.kind === 'grant_org_role' || action.kind === 'revoke_org_role'
      ? action.organizationId
      : 'PLATFORM-HQ',
    `ปรับสิทธิ์บัญชีผู้ใช้ ${targetUser.fullNameTh} (${targetUser.code})`,
    action.kind
  );
  return okSnapshot(res, user.id);
});

/* ---- Form Builder Routes ---- */

app.post('/api/form-builder/steps', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const step = req.body?.step as RegistrationStepDef;
  db.prepare(`
    INSERT INTO registration_steps (id, step_key, step_order, enabled, is_system_locked, detail_json)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      step_key = excluded.step_key,
      step_order = excluded.step_order,
      enabled = excluded.enabled,
      is_system_locked = excluded.is_system_locked,
      detail_json = excluded.detail_json
  `).run(
    step.id,
    step.key,
    step.order,
    step.enabled ? 1 : 0,
    step.isSystemLocked ? 1 : 0,
    JSON.stringify(step)
  );
  recordAudit(
    user,
    'PLATFORM-HQ',
    `อัปเดตขั้นตอนการสมัคร (${step.key})`,
    `${step.titleTh} · enabled=${step.enabled}`
  );
  return okSnapshot(res, user.id);
});

app.post('/api/form-builder/steps/reorder', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const stepId = String(req.body?.stepId ?? '');
  const direction = req.body?.direction === 'up' ? 'up' : 'down';
  const rows = (
    db
      .prepare('SELECT detail_json FROM registration_steps ORDER BY step_order ASC')
      .all() as { detail_json: string }[]
  ).map((r) => JSON.parse(r.detail_json) as RegistrationStepDef);

  const idx = rows.findIndex((s) => s.id === stepId);
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx !== -1 && swapIdx >= 0 && swapIdx < rows.length - 1) {
    const tmp = rows[idx];
    rows[idx] = rows[swapIdx];
    rows[swapIdx] = tmp;
    const upd = db.prepare(
      'UPDATE registration_steps SET step_order = ?, detail_json = ? WHERE id = ?'
    );
    rows.forEach((s, i) => {
      const next = { ...s, order: i + 1 };
      upd.run(next.order, JSON.stringify(next), next.id);
    });
  }
  return okSnapshot(res, user.id);
});

app.delete('/api/form-builder/steps/:id', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const sRow = db
    .prepare('SELECT detail_json FROM registration_steps WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!sRow) return okSnapshot(res, user.id);
  const target = JSON.parse(sRow.detail_json) as RegistrationStepDef;
  if (target.isSystemLocked) {
    return res.status(400).json({ ok: false, error: 'ห้ามลบขั้นตอนที่ล็อกโดยระบบ' });
  }
  db.prepare('DELETE FROM registration_steps WHERE id = ?').run(target.id);
  const remaining = (
    db
      .prepare('SELECT detail_json FROM registration_steps ORDER BY step_order ASC')
      .all() as { detail_json: string }[]
  ).map((r) => JSON.parse(r.detail_json) as RegistrationStepDef);
  const upd = db.prepare(
    'UPDATE registration_steps SET step_order = ?, detail_json = ? WHERE id = ?'
  );
  remaining.forEach((s, i) => {
    const next = { ...s, order: i + 1 };
    upd.run(next.order, JSON.stringify(next), next.id);
  });
  recordAudit(user, 'PLATFORM-HQ', `ลบขั้นตอนการสมัคร ${target.key}`, target.titleTh);
  return okSnapshot(res, user.id);
});

app.post('/api/form-builder/fields', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const field = req.body?.field as GlobalFormFieldDef;
  db.prepare(`
    INSERT INTO global_fields (id, sort_order, field_key, policy, input_type, detail_json)
    VALUES (?, 500, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      field_key = excluded.field_key,
      policy = excluded.policy,
      input_type = excluded.input_type,
      detail_json = excluded.detail_json
  `).run(field.id, field.fieldKey, field.policy, field.type, JSON.stringify(field));

  // Sync matching customFields across events
  const evRows = db.prepare('SELECT detail_json FROM events').all() as { detail_json: string }[];
  for (const r of evRows) {
    const ev = JSON.parse(r.detail_json) as RaceEvent;
    if ((ev.customFields ?? []).some((cf) => cf.id === field.id)) {
      const updatedEv: RaceEvent = {
        ...ev,
        customFields: (ev.customFields ?? []).map((cf) =>
          cf.id === field.id
            ? {
                ...cf,
                label: field.label,
                policy: field.policy,
                descriptionTh: field.descriptionTh,
                placeholderTh: field.placeholderTh,
                options: field.options ?? cf.options,
                visibilityCondition: field.visibilityCondition,
              }
            : cf
        ),
      };
      upsertEventRow(updatedEv);
    }
  }
  recordAudit(
    user,
    'PLATFORM-HQ',
    `อัปเดตคลังฟิลด์กลาง (${field.fieldKey})`,
    `Policy: ${field.policy} · Type: ${field.type}`
  );
  return okSnapshot(res, user.id);
});

app.post('/api/form-builder/rules', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const rule = req.body?.rule as ConditionalRule;
  db.prepare(`
    INSERT INTO conditional_rules (id, sort_order, source_field_key, target_key, detail_json)
    VALUES (?, 500, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      source_field_key = excluded.source_field_key,
      target_key = excluded.target_key,
      detail_json = excluded.detail_json
  `).run(rule.id, rule.sourceFieldKey, rule.targetKey, JSON.stringify(rule));

  if (rule.targetType === 'field') {
    const gfRow = db
      .prepare('SELECT detail_json FROM global_fields WHERE id = ?')
      .get(rule.targetKey) as { detail_json: string } | undefined;
    if (gfRow) {
      const gf = JSON.parse(gfRow.detail_json) as GlobalFormFieldDef;
      db.prepare('UPDATE global_fields SET detail_json = ? WHERE id = ?').run(
        JSON.stringify({ ...gf, visibilityCondition: rule }),
        gf.id
      );
    }
    const evRows = db.prepare('SELECT detail_json FROM events').all() as { detail_json: string }[];
    for (const r of evRows) {
      const ev = JSON.parse(r.detail_json) as RaceEvent;
      if ((ev.customFields ?? []).some((cf) => cf.id === rule.targetKey)) {
        upsertEventRow({
          ...ev,
          customFields: (ev.customFields ?? []).map((cf) =>
            cf.id === rule.targetKey ? { ...cf, visibilityCondition: rule } : cf
          ),
        });
      }
    }
  }
  recordAudit(
    user,
    'PLATFORM-HQ',
    `เพิ่มกฎ Conditional Logic (${rule.id})`,
    `IF ${rule.sourceFieldKey} ${rule.operator} "${rule.value}" -> SHOW ${rule.targetKey}`
  );
  return okSnapshot(res, user.id);
});

app.delete('/api/form-builder/rules/:id', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  db.prepare('DELETE FROM conditional_rules WHERE id = ?').run(req.params.id);
  return okSnapshot(res, user.id);
});

app.post('/api/form-builder/templates', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const steps = (
    db
      .prepare('SELECT detail_json FROM registration_steps ORDER BY step_order ASC')
      .all() as { detail_json: string }[]
  ).map((r) => JSON.parse(r.detail_json) as RegistrationStepDef);
  const rules = (
    db.prepare('SELECT detail_json FROM conditional_rules').all() as { detail_json: string }[]
  ).map((r) => JSON.parse(r.detail_json) as ConditionalRule);

  const newTpl: FormTemplate = {
    id: String(req.body?.id || `tpl-${Date.now()}`),
    code: String(req.body?.code ?? ''),
    nameTh: String(req.body?.nameTh ?? ''),
    descriptionTh: String(req.body?.descriptionTh ?? ''),
    status: 'published',
    versionLabel: 'v1.0',
    updatedAt: nowThaiStamp(),
    steps,
    fieldIds: ['cf_blood', 'cf_has_medical', 'cf_medical', 'cf_club'],
    conditionalRules: rules,
  };
  db.prepare(`
    INSERT INTO form_templates (id, sort_order, code, status, version_label, updated_at, detail_json)
    VALUES (?, 500, ?, ?, ?, ?, ?)
  `).run(
    newTpl.id,
    newTpl.code,
    newTpl.status,
    newTpl.versionLabel,
    newTpl.updatedAt,
    JSON.stringify(newTpl)
  );
  recordAudit(user, 'PLATFORM-HQ', `สร้างแม่แบบฟอร์มใหม่ (${newTpl.code})`, newTpl.nameTh);
  return okSnapshot(res, user.id);
});

app.post('/api/form-builder/templates/:id/publish', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const tRow = db
    .prepare('SELECT detail_json FROM form_templates WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!tRow) return res.status(404).json({ ok: false, error: 'ไม่พบแม่แบบ' });
  const tpl = JSON.parse(tRow.detail_json) as FormTemplate;
  const nextVerNum = Number(tpl.versionLabel.replace(/[^0-9.]/g, '')) + 0.1;
  const updated: FormTemplate = {
    ...tpl,
    status: 'published',
    versionLabel: `v${nextVerNum.toFixed(1)}`,
    updatedAt: nowThaiStamp(),
  };
  db.prepare(`
    UPDATE form_templates SET status = ?, version_label = ?, updated_at = ?, detail_json = ? WHERE id = ?
  `).run(updated.status, updated.versionLabel, updated.updatedAt, JSON.stringify(updated), tpl.id);
  recordAudit(user, 'PLATFORM-HQ', `Publish แม่แบบฟอร์ม ${tpl.id}`, String(req.body?.summary ?? ''));
  return okSnapshot(res, user.id);
});

// the organizer's older request route took any payload and ignored event assignment: closed 3 Dec 2026,
// requests go through POST /api/events/:id/question-requests (server/questions.ts)
app.post('/api/form-builder/field-requests', (_req, res) => {
  return res.status(410).json({ ok: false, error: 'ส่งคำขอคำถามได้ในตัวแก้ไขฟอร์มสมัครของงาน' });
});
app.post('/api/form-builder/field-requests/:id/resolve', (req, res) => {
  const { user } = resolveSessionUser(req);
  if (!isPlatformActor(user)) {
    return res.status(403).json({ ok: false, error: 'สงวนสิทธิ์เฉพาะ Platform Owner' });
  }
  const fRow = db
    .prepare('SELECT detail_json FROM field_requests WHERE id = ?')
    .get(req.params.id) as { detail_json: string } | undefined;
  if (!fRow) return res.status(404).json({ ok: false, error: 'ไม่พบคำขอฟิลด์' });
  const freq = JSON.parse(fRow.detail_json) as OrganizerFieldRequest;
  const decision = req.body?.decision === 'approved' ? 'approved' : 'rejected';
  const policy = (req.body?.policy ?? 'CONFIGURABLE') as FormFieldPolicy;
  const adminNote = String(req.body?.adminNote ?? '');

  const updatedFreq: OrganizerFieldRequest = {
    ...freq,
    status: decision,
    adminNote,
    resolvedAt: nowThaiStamp(),
  };
  db.prepare('UPDATE field_requests SET status = ?, detail_json = ? WHERE id = ?').run(
    decision,
    JSON.stringify(updatedFreq),
    freq.id
  );

  if (decision === 'approved') {
    const newFieldId = `cf_${freq.requestedFieldKey}`;
    const newGlobalField: GlobalFormFieldDef = {
      id: newFieldId,
      fieldKey: freq.requestedFieldKey,
      label: freq.requestedLabelTh,
      type: freq.inputType,
      stepKey: freq.targetStepKey,
      required: freq.required,
      isSensitive: freq.isSensitive,
      policy,
      options: freq.options,
      categoryTag: 'custom_library',
    };
    // no shared set since 3 Dec 2026 (user decision "ใช้เฉพาะงานใครงานมัน"): the new question is the
    // requesting event's own, never a starter question copied into other events
    if (freq.eventId) {
      const at = new Date().toISOString();
      const own: LibraryQuestion = {
        ...contentOf(newGlobalField),
        id: newFieldId,
        scope: 'event',
        eventId: freq.eventId,
        organizationId: freq.organizationId,
        createdAt: at,
        createdBy: user.fullNameTh || 'Platform Owner',
        fromRequestId: freq.id,
      };
      db.prepare(
        'INSERT OR IGNORE INTO event_questions (event_id, id, sort_order, detail_json, created_at) VALUES (?, ?, 900, ?, ?)'
      ).run(freq.eventId, newFieldId, JSON.stringify(own), at);
      updatedFreq.resultQuestionId = newFieldId;
      updatedFreq.resultScope = 'event';
      db.prepare('UPDATE field_requests SET detail_json = ? WHERE id = ?').run(JSON.stringify(updatedFreq), freq.id);
    }

    const evRow = db
      .prepare('SELECT detail_json FROM events WHERE id = ?')
      .get(freq.eventId) as { detail_json: string } | undefined;
    if (evRow) {
      const ev = JSON.parse(evRow.detail_json) as RaceEvent;
      const curFields = ev.customFields ?? [];
      if (!curFields.some((f) => f.id === newFieldId)) {
        upsertEventRow({
          ...ev,
          publishedFormVersion: 'v1.3-published',
          customFields: [...curFields, newGlobalField],
        });
      }
    }
  }

  recordAudit(
    user,
    freq.organizationId,
    `Platform Owner ${decision === 'approved' ? 'อนุมัติ' : 'ปฏิเสธ'}คำขอฟิลด์ ${freq.requestCode}`,
    `${freq.requestedLabelTh} · สิทธิ์: ${policy} · ${adminNote}`,
    freq.eventId
  );
  return okSnapshot(res, user.id);
});

/* ==================== DEV RESET TO INITIAL TEST SEED ==================== */

app.post('/api/dev/reset', requireSandboxTools, (_req, res) => {
  seedDatabase(true);
  migrateEventQuestions(db);
  clearSessionCookie(res);
  return okSnapshot(res, null);
});

/* ==================== STATIC SPA HOSTING (PRODUCTION / DOCKER) ==================== */

const __serverDir = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__serverDir, '..', 'dist');
const INDEX_HTML_PATH = path.join(DIST_DIR, 'index.html');

if (process.env.SERVE_STATIC === '1' || process.env.NODE_ENV === 'production') {
  if (fs.existsSync(INDEX_HTML_PATH)) {
    // public pages carry their text in the first response (server/prerender.ts, 3 Dec 2026)
    const indexHtml = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
    const originOf = (req: Request) => siteOrigin(req.get('host'), req.get('x-forwarded-proto'));
    const visitorView = () => scopeSnapshot(readSystemState(), { user: null, adminScope: false, sandbox: false });
    app.get('/robots.txt', (req, res) => {
      res.type('text/plain').send(robotsTxt(originOf(req)));
    });
    app.get('/sitemap.xml', (req, res) => {
      res.type('application/xml').send(sitemapXml(originOf(req), visitorView().events));
    });
    // index: false, so "/" goes through the pre-render too instead of the bare index.html
    app.use(express.static(DIST_DIR, { index: false }));
    app.use((req, res, next) => {
      if ((req.method === 'GET' || req.method === 'HEAD') && !req.path.startsWith('/api/')) {
        // a request for a missing file (an old hashed asset) is not a page
        if (path.extname(req.path) && !req.path.startsWith('/events/')) {
          res.status(404).end();
          return;
        }
        let page: { html: string; status: number };
        try {
          page = renderPage(indexHtml, req.path, visitorView(), originOf(req), Date.now(), pageLang(req.query.lang));
        } catch (err) {
          console.error('[prerender] fell back to the plain page:', err);
          page = { html: indexHtml, status: 200 };
        }
        res.status(page.status).type('html').set('Cache-Control', 'no-cache').send(page.html);
        return;
      }
      next();
    });
  }
}

const PORT = Number(process.env.API_PORT || 3001);
const HOST = process.env.API_HOST || '127.0.0.1';
// timed publishes: once at start (anything that fell due while the server was down), then every 30 s
runDuePublishes(publishingDeps);
setInterval(() => runDuePublishes(publishingDeps), 30 * 1000).unref();

app.listen(PORT, HOST, () => {
  console.log(`[Kratai API] SQLite server listening on http://${HOST}:${PORT} (DB: ${DB_FILE_PATH})`);
  console.log(`[Kratai API] sandbox tools: ${SANDBOX_TOOLS ? 'ON (dev switcher, reset, simulated social sign-in)' : 'OFF'}`);
});
