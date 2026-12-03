/*
 * Who-sees-what tests for scopeSnapshot() (1 Dec 2026).
 * Run: npm test
 * Fixtures are small hand-made records (cast to the full types) with two organizations so every
 * case checks both what a viewer gets and what they must not get from the other organization.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scopeSnapshot, seatsUsedByEvent, type Viewer } from './scope';
import type { SystemStatePayload } from './db';
import type { OrganizationMembership, RegistrationRecord, UserAccount } from '../src/types';

const cast = <T>(v: unknown) => v as T;

function user(id: string, opts: Partial<UserAccount> & { memberships?: OrganizationMembership[] } = {}): UserAccount {
  return cast<UserAccount>({
    id,
    code: id.toUpperCase(),
    fullNameTh: `ชื่อ ${id}`,
    fullNameEn: `Name ${id}`,
    contactEmail: `${id}@example.test`,
    emailVerified: true,
    hasPassword: true,
    demoPasswordHint: 'secret-hint',
    identities: [{ provider: 'google', providerSubject: `g-${id}`, providerEmail: `${id}@example.test` }],
    sessions: [{ id: `s-${id}`, deviceLabel: 'Chrome', locationHint: 'BKK' }],
    memberships: [],
    runnerProfile: { phone: '0800000000', savedParticipants: [{ id: 'p1', fullNameEn: 'Friend' }] },
    loginHistory: [{ id: 'lh1' }],
    lastLoginAt: '2026-11-30T10:00:00Z',
    demoRoleSummary: '',
    isDemoPreset: false,
    ...opts,
  });
}

const org = (id: string) => ({
  id,
  code: id.toUpperCase(),
  nameTh: `องค์กร ${id}`,
  nameEn: `Org ${id}`,
  province: 'กรุงเทพมหานคร',
  verificationStatus: 'verified',
  businessRegNumber: '0105555000000',
  orgPhone: '021234567',
  mainContact: { name: 'Contact', position: 'CEO', phone: '0811111111', email: 'c@x.test' },
  documents: [{ fileName: 'id.pdf', privateStorageKey: 'k' }],
  payoutBankSummary: 'KBank ••1234',
  payoutReady: true,
  contactEmail: `${id}@org.test`,
});

const event = (id: string, orgId: string, status: string) => ({
  id,
  organizationId: orgId,
  status,
  statusNote: 'internal note',
  totalEventQuota: 100,
  categories: [{ id: `${id}-c1`, categoryQuota: 50 }],
  detailPageDraft: { blocks: [], updatedAt: 'x', updatedBy: 'y' },
  detailPageVersions: [{ v: 1 }],
  detailPageSchedule: { at: 'later' },
  formDraft: { fields: [] },
  formSchedule: { at: 'later' },
  formVersionHistory: [{ v: 1 }],
  formHidden: { reason: 'paused' },
  detailPage: { coreText: { schedule: 'race day timetable' } },
});

const reg = (id: string, eventId: string, orgId: string, status: string, runnerUserId?: string, email = 'someone@example.test') => ({
  id,
  eventId,
  organizationId: orgId,
  categoryId: `${eventId}-c1`,
  registrationStatus: status,
  runnerUserId,
  email,
  participantSnapshot: { phone: '0899999999', dateOfBirth: '1990-01-01' },
});

// org A owns events eA1 (published) and eA2 (draft); org B owns eB1 (published) and eB2 (in_review)
const owner = user('owner', { memberships: [{ organizationId: 'A', role: 'owner' }] });
const staff = user('staff', { memberships: [{ organizationId: 'A', role: 'staff', assignedEventIds: ['eA1'] }] });
const finance = user('finance', { memberships: [{ organizationId: 'A', role: 'finance' }] });
const runner = user('runner', { contactEmail: 'Runner@Example.test' });
const bOwner = user('bowner', { memberships: [{ organizationId: 'B', role: 'owner' }] });
const platform = user('platform', { isPlatformAdmin: true });
const preset = user('preset', {
  isDemoPreset: true,
  demoRoleSummary: 'Demo organizer',
  isPlatformAdmin: true,
  memberships: [{ organizationId: 'B', role: 'owner' }],
});

const full = cast<SystemStatePayload>({
  users: [owner, staff, finance, runner, bOwner, platform, preset],
  organizations: [org('A'), org('B')],
  invitations: [
    { id: 'invA', inviteCode: 'INV-A', organizationId: 'A', role: 'staff', expiresAt: 'x' },
    { id: 'invB', inviteCode: 'INV-B', organizationId: 'B', role: 'staff', expiresAt: 'x' },
  ],
  events: [event('eA1', 'A', 'published'), event('eA2', 'A', 'draft'), event('eB1', 'B', 'published'), event('eB2', 'B', 'in_review')],
  registrations: [
    reg('r1', 'eA1', 'A', 'confirmed', 'runner', 'runner@example.test'),
    reg('r2', 'eA1', 'A', 'pending_payment', undefined, 'RUNNER@example.test'), // by email only
    reg('r3', 'eA1', 'A', 'cancelled', 'someone-else'),
    reg('r4', 'eB1', 'B', 'confirmed', 'someone-else'),
    reg('r5', 'eA2', 'A', 'confirmed', 'someone-else'),
  ],
  merchOrders: [
    { id: 'm1', eventId: 'eA1', organizationId: 'A', buyerUserId: 'runner' },
    { id: 'm2', eventId: 'eB1', organizationId: 'B', buyerUserId: 'someone-else' },
  ],
  productionInquiries: [
    { id: 'pq1', organizationId: 'A', eventId: 'eA1' },
    { id: 'pq2', organizationId: 'B' },
    { id: 'pq3' },
  ],
  payouts: [
    { id: 'po1', organizationId: 'A', eventId: 'eA1', status: 'pending' },
    { id: 'po2', organizationId: 'B', eventId: 'eB1', status: 'pending' },
  ],
  auditLogs: [
    { id: 'a1', organizationId: 'A', eventId: 'eA1' },
    { id: 'a2', organizationId: 'A', eventId: 'eA2' },
    { id: 'a3', organizationId: 'B' },
    { id: 'a4', organizationId: 'PLATFORM-HQ' },
  ],
  formTemplates: [{ id: 'ft1' }],
  registrationSteps: [{ id: 'st1' }],
  globalFields: [{ id: 'gf1' }],
  conditionalRules: [{ id: 'cr1' }],
  fieldRequests: [
    { id: 'fr1', organizationId: 'A', eventId: 'eA1' },
    { id: 'fr2', organizationId: 'B', eventId: 'eB1' },
  ],
  platformProfileConfig: { sections: [] },
  eventFollows: [
    { userId: 'runner', eventId: 'eA1', createdAt: '2026-12-01T00:00:00.000Z' },
    { userId: 'ownerA', eventId: 'eB1', createdAt: '2026-12-01T00:00:00.000Z' },
  ],
});

const view = (u: UserAccount | null, extra: Partial<Viewer> = {}) =>
  scopeSnapshot(full, { user: u, adminScope: false, sandbox: false, ...extra });
const ids = (list: { id: string }[]) => list.map((x) => x.id).sort();

test('seatsUsed counts confirmed and pending entries, not cancelled ones', () => {
  const s = seatsUsedByEvent(full.registrations);
  assert.deepEqual(s.get('eA1'), { total: 2, byCategory: { 'eA1-c1': 2 } });
  assert.deepEqual(s.get('eB1'), { total: 1, byCategory: { 'eB1-c1': 1 } });
});

test('follows: a runner gets only their own, a visitor none (2 Dec 2026)', () => {
  assert.deepEqual(view(runner).eventFollows.map((f) => f.eventId), ['eA1']);
  assert.deepEqual(view(null).eventFollows, []);
});

test('visitor: live events only, no drafts, no records of anyone', () => {
  const s = view(null);
  assert.deepEqual(ids(s.events), ['eA1', 'eB1']);
  for (const e of s.events) {
    assert.equal(e.detailPageDraft, undefined);
    assert.equal(e.formDraft, undefined);
    assert.equal(e.detailPageVersions, undefined);
    assert.equal(e.detailPageSchedule, undefined);
    assert.equal(e.formSchedule, undefined);
    assert.equal(e.formVersionHistory, undefined);
    assert.equal(e.statusNote, undefined);
    // what the public page needs stays
    assert.ok(e.formHidden);
    assert.equal((e as unknown as { detailPage: { coreText: { schedule: string } } }).detailPage.coreText.schedule, 'race day timetable');
  }
  assert.deepEqual(s.events.find((e) => e.id === 'eA1')!.seatsUsed, { total: 2, byCategory: { 'eA1-c1': 2 } });
  assert.deepEqual(s.users, []);
  assert.deepEqual(s.registrations, []);
  assert.deepEqual(s.merchOrders, []);
  assert.deepEqual(s.invitations, []);
  assert.deepEqual(s.payouts, []);
  assert.deepEqual(s.auditLogs, []);
  assert.deepEqual(s.productionInquiries, []);
  assert.deepEqual(s.fieldRequests, []);
  // organizers in public form only
  assert.deepEqual(ids(s.organizations), ['A', 'B']);
  for (const o of s.organizations) {
    assert.equal(o.payoutBankSummary, '');
    assert.equal(o.contactEmail, '');
    assert.equal(o.mainContact, undefined);
    assert.equal(o.documents, undefined);
    assert.equal(o.businessRegNumber, undefined);
    assert.equal(o.orgPhone, undefined);
  }
  // form setup is shared
  assert.equal(s.formTemplates.length, 1);
  assert.equal(s.globalFields.length, 1);
});

test('runner: own entries (by account or contact email) and own orders, self without password hint', () => {
  const s = view(runner);
  assert.deepEqual(ids(s.registrations), ['r1', 'r2']);
  assert.deepEqual(ids(s.merchOrders), ['m1']);
  assert.deepEqual(ids(s.users), ['runner']);
  const me = s.users[0];
  assert.equal(me.demoPasswordHint, undefined);
  assert.ok(me.runnerProfile, 'own profile kept in full');
  assert.equal(me.sessions.length, 1);
  assert.ok(s.registrations[0].participantSnapshot, 'participant snapshot kept on own entries');
  assert.deepEqual(ids(s.events), ['eA1', 'eB1']);
  assert.deepEqual(s.invitations, []);
  assert.deepEqual(s.payouts, []);
  assert.deepEqual(s.auditLogs, []);
});

test("a contact email does not open another account's entries", () => {
  // r6 belongs to another account but carries the runner's email (an email can be typed into a
  // profile without proof); only entries without an owner are matched by email
  const withOther = {
    ...full,
    registrations: [
      ...full.registrations,
      cast<RegistrationRecord>(reg('r6', 'eA1', 'A', 'cancelled', 'someone-else', 'runner@example.test')),
    ],
  };
  const s = scopeSnapshot(withOther, { user: runner, adminScope: false, sandbox: false });
  assert.deepEqual(ids(s.registrations), ['r1', 'r2']);
});

test('organization owner: everything of A including drafts, nothing private of B', () => {
  const s = view(owner);
  assert.deepEqual(ids(s.events), ['eA1', 'eA2', 'eB1']);
  assert.ok(s.events.find((e) => e.id === 'eA2')!.detailPageDraft, 'own draft kept');
  assert.equal(s.events.find((e) => e.id === 'eB1')!.detailPageDraft, undefined, 'other org draft removed');
  assert.deepEqual(ids(s.registrations), ['r1', 'r2', 'r3', 'r5']);
  assert.deepEqual(ids(s.merchOrders), ['m1']);
  assert.deepEqual(ids(s.invitations), ['invA']);
  assert.deepEqual(ids(s.payouts), ['po1']);
  assert.deepEqual(ids(s.auditLogs), ['a1', 'a2']);
  assert.deepEqual(ids(s.productionInquiries), ['pq1']);
  assert.deepEqual(ids(s.fieldRequests), ['fr1']);
  const a = s.organizations.find((o) => o.id === 'A')!;
  const b = s.organizations.find((o) => o.id === 'B')!;
  assert.equal(a.payoutBankSummary, 'KBank ••1234');
  assert.equal(b.payoutBankSummary, '');
  // team mates in short form: no profile, sessions, identities, history or hint; owner sees email
  assert.deepEqual(ids(s.users), ['finance', 'owner', 'staff']);
  const mate = s.users.find((u) => u.id === 'staff')!;
  assert.equal(mate.runnerProfile, undefined);
  assert.deepEqual(mate.sessions, []);
  assert.deepEqual(mate.identities, []);
  assert.equal(mate.loginHistory, undefined);
  assert.equal(mate.demoPasswordHint, undefined);
  assert.equal(mate.contactEmail, 'staff@example.test');
  assert.deepEqual(mate.memberships, [{ organizationId: 'A', role: 'staff', assignedEventIds: ['eA1'] }]);
});

test('staff with assigned events: only those events, no payouts or invitations', () => {
  const s = view(staff);
  assert.deepEqual(ids(s.registrations), ['r1', 'r2', 'r3']);
  assert.deepEqual(ids(s.events), ['eA1', 'eB1'], 'unassigned draft event of own org hidden');
  assert.deepEqual(s.payouts, []);
  assert.deepEqual(s.invitations, []);
  assert.deepEqual(ids(s.auditLogs), ['a1']);
  const mate = s.users.find((u) => u.id === 'owner')!;
  assert.equal(mate.contactEmail, null, 'non-owner does not get team mates contact email');
});

test('finance member: payouts of own org', () => {
  const s = view(finance);
  assert.deepEqual(ids(s.payouts), ['po1']);
  assert.deepEqual(s.invitations, []);
});

test('other organization owner sees B, not A', () => {
  const s = view(bOwner);
  assert.deepEqual(ids(s.registrations), ['r4']);
  assert.deepEqual(ids(s.invitations), ['invB']);
  assert.deepEqual(ids(s.payouts), ['po2']);
  assert.deepEqual(ids(s.events), ['eA1', 'eB1', 'eB2']);
  assert.ok(!s.users.some((u) => u.id === 'owner'));
});

test('Platform Owner on the public site is an ordinary account', () => {
  const s = view(platform);
  assert.deepEqual(s.registrations, []);
  assert.deepEqual(ids(s.users), ['platform']);
  assert.deepEqual(ids(s.events), ['eA1', 'eB1']);
});

test('Platform Owner console: everything, still without password hints', () => {
  const s = view(platform, { adminScope: true });
  assert.equal(s.users.length, full.users.length);
  assert.ok(s.users.every((u) => u.demoPasswordHint === undefined));
  assert.equal(s.registrations.length, full.registrations.length);
  assert.equal(s.events.length, full.events.length);
  assert.ok(s.events.every((e) => e.seatsUsed));
  assert.equal(s.auditLogs.length, full.auditLogs.length);
});

test('admin scope without Platform Owner rights gets nothing extra', () => {
  const s = view(owner, { adminScope: true });
  assert.deepEqual(ids(s.registrations), ['r1', 'r2', 'r3', 'r5']);
  assert.deepEqual(ids(s.payouts), ['po1']);
});

test('sandbox build lists demo preset accounts in short form; production does not', () => {
  const sb = view(null, { sandbox: true });
  assert.deepEqual(ids(sb.users), ['preset']);
  assert.equal(sb.users[0].runnerProfile, undefined);
  assert.equal(sb.users[0].demoPasswordHint, undefined);
  assert.equal(sb.users[0].demoRoleSummary, 'Demo organizer');
  // the switcher labels accounts by these two
  assert.equal(sb.users[0].isPlatformAdmin, true);
  assert.deepEqual(sb.users[0].memberships, [{ organizationId: 'B', role: 'owner' }]);
  assert.deepEqual(view(null).users, []);
});
