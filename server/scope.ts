/*
 * Viewer-scoped system snapshot (1 Dec 2026).
 *
 * The server used to send the whole system state to every caller, signed-out visitors included:
 * every user's contact details, ID numbers and (for seeded accounts) password hints, every
 * registration, payout and audit entry. scopeSnapshot() cuts the full state down to what one
 * viewer may see. It is a pure function (no database access) so it can be tested per role.
 *
 * Who sees what:
 *  - Platform Owner inside the admin console: everything (minus password hints).
 *  - Everyone else (signed out, runner, organizer member; a Platform Owner on the public site is
 *    an ordinary user here):
 *      events          live events (not draft / in_review) without the organizer's drafts,
 *                      plus every event of an organization they belong to (by role / assigned events)
 *      users           themselves in full; team mates of their organizations in short form
 *      organizations   their own in full; organizers of visible events in public fields only
 *      registrations   their own (by user id; by contact email only when no account owns it) + their org's
 *      merchOrders     their own (buyer) + their org's
 *      invitations     only for organizations they own
 *      payouts, auditLogs, productionInquiries, fieldRequests   only their organization's
 *      form setup + profile config   everyone (needed to fill in a registration form)
 *  Every visible event carries seatsUsed, counted on the full state before cutting, so
 *  availability stays right without sending other people's entries.
 */
import type { SystemStatePayload } from './db';
import type {
  Organization,
  OrganizationMembership,
  OrgRole,
  RaceEvent,
  RegistrationRecord,
  UserAccount,
} from '../src/types';

export interface Viewer {
  /** the signed-in account, or null for a visitor */
  user: UserAccount | null;
  /** the request came through the Platform Owner console (/admin-api) */
  adminScope: boolean;
  /** sandbox tools are on (team demo build): the Dev / Demo switcher needs the demo accounts */
  sandbox: boolean;
}

/** statuses that hold a seat; the same set the booking code counts against the quota */
const SEAT_HOLDING = new Set(['confirmed', 'pending_payment']);
/** event statuses that are not open to the public yet */
const NOT_LIVE = new Set(['draft', 'in_review']);

export function seatsUsedByEvent(
  registrations: RegistrationRecord[]
): Map<string, NonNullable<RaceEvent['seatsUsed']>> {
  const out = new Map<string, NonNullable<RaceEvent['seatsUsed']>>();
  for (const r of registrations) {
    if (!SEAT_HOLDING.has(r.registrationStatus)) continue;
    let s = out.get(r.eventId);
    if (!s) {
      s = { total: 0, byCategory: {} };
      out.set(r.eventId, s);
    }
    s.total += 1;
    s.byCategory[r.categoryId] = (s.byCategory[r.categoryId] ?? 0) + 1;
  }
  return out;
}

/** never leaves the server: for seeded accounts the hint is the real password */
export function withoutSecrets(u: UserAccount): UserAccount {
  const { demoPasswordHint: _hint, ...rest } = u;
  return rest;
}

/** what a team mate or the dev switcher may see of another account */
function shortUser(u: UserAccount, memberships: OrganizationMembership[], withContact: boolean): UserAccount {
  return {
    id: u.id,
    code: u.code,
    fullNameTh: u.fullNameTh,
    fullNameEn: u.fullNameEn,
    contactEmail: withContact ? u.contactEmail : null,
    emailVerified: false,
    hasPassword: false,
    identities: [],
    sessions: [],
    memberships,
    lastLoginAt: withContact ? u.lastLoginAt : undefined,
    accountStatus: u.accountStatus,
    demoRoleSummary: u.demoRoleSummary,
    isDemoPreset: u.isDemoPreset,
  };
}

/** organizer facts a runner needs on an event page; no documents, bank or contact person */
function publicOrganization(o: Organization): Organization {
  return {
    id: o.id,
    code: o.code,
    nameTh: o.nameTh,
    nameEn: o.nameEn,
    province: o.province,
    verificationStatus: o.verificationStatus,
    orgType: o.orgType,
    website: o.website,
    facebookPage: o.facebookPage,
    descriptionTh: o.descriptionTh,
    payoutBankSummary: '',
    payoutReady: false,
    contactEmail: '',
  };
}

/** a live event as the public sees it: the organizer's unpublished work stays out */
function publicEvent(e: RaceEvent): RaceEvent {
  const {
    detailPageDraft: _a,
    detailPageVersions: _b,
    detailPageSchedule: _c,
    detailPageScheduleFailed: _d,
    formDraft: _e,
    formSchedule: _f,
    formScheduleFailed: _g,
    formVersionHistory: _h,
    statusNote: _i,
    ...rest
  } = e;
  return rest;
}

export function scopeSnapshot(full: SystemStatePayload, viewer: Viewer): SystemStatePayload {
  const seats = seatsUsedByEvent(full.registrations);
  const withSeats = (e: RaceEvent): RaceEvent => ({
    ...e,
    seatsUsed: seats.get(e.id) ?? { total: 0, byCategory: {} },
  });

  const me = viewer.user;

  // Platform Owner console: the whole system
  if (viewer.adminScope && me?.isPlatformAdmin) {
    return {
      ...full,
      users: full.users.map(withoutSecrets),
      events: full.events.map(withSeats),
    };
  }

  const memberships = me?.memberships ?? [];
  const memOf = (orgId: string | undefined) =>
    orgId ? memberships.find((m) => m.organizationId === orgId) : undefined;
  /** same rule as hasOrgRole(): event managers and staff with an assigned list see only those events */
  const memberSeesEvent = (m: OrganizationMembership, eventId: string | undefined) =>
    !eventId ||
    !(m.role === 'event_manager' || m.role === 'staff') ||
    !Array.isArray(m.assignedEventIds) ||
    m.assignedEventIds.length === 0 ||
    m.assignedEventIds.includes(eventId);
  const canSee = (orgId: string | undefined, eventId: string | undefined, roles?: OrgRole[]) => {
    const m = memOf(orgId);
    if (!m) return false;
    if (roles && !roles.includes(m.role)) return false;
    return memberSeesEvent(m, eventId);
  };

  const myEmail = me?.contactEmail?.trim().toLowerCase() || null;
  // by contact email only for entries no account owns (older seed data): an email can be typed
  // into a profile without proof, so it must not open another account's entries
  const isMine = (r: RegistrationRecord) =>
    Boolean(me) &&
    (r.runnerUserId === me!.id ||
      (!r.runnerUserId && myEmail !== null && r.email?.trim().toLowerCase() === myEmail));

  const events = full.events
    .filter((e) => canSee(e.organizationId, e.id) || !NOT_LIVE.has(e.status))
    .map((e) => (canSee(e.organizationId, e.id) ? withSeats(e) : withSeats(publicEvent(e))));
  const visibleEventIds = new Set(events.map((e) => e.id));

  const registrations = full.registrations.filter(
    (r) => isMine(r) || canSee(r.organizationId, r.eventId)
  );
  const merchOrders = full.merchOrders.filter(
    (o) => (me && o.buyerUserId === me.id) || canSee(o.organizationId, o.eventId)
  );

  const organizerIds = new Set(
    full.events.filter((e) => visibleEventIds.has(e.id)).map((e) => e.organizationId)
  );
  const organizations = full.organizations
    .filter((o) => memOf(o.id) || organizerIds.has(o.id))
    .map((o) => (memOf(o.id) ? o : publicOrganization(o)));

  // accounts: me in full, team mates of my organizations in short form
  const ownerOf = new Set(memberships.filter((m) => m.role === 'owner').map((m) => m.organizationId));
  const myOrgIds = new Set(memberships.map((m) => m.organizationId));
  const users: UserAccount[] = [];
  for (const u of full.users) {
    if (me && u.id === me.id) {
      users.push(withoutSecrets(u));
      continue;
    }
    const shared = u.memberships.filter((m) => myOrgIds.has(m.organizationId));
    if (shared.length > 0) {
      const ownsShared = shared.some((m) => ownerOf.has(m.organizationId));
      users.push(shortUser(u, shared, ownsShared));
    } else if (viewer.sandbox && u.isDemoPreset) {
      // the team demo build lists the preset accounts in the Dev / Demo switcher (it labels each
      // one by Platform Owner flag and memberships) and its simulated social sign-in picks them
      // by linked provider
      users.push({
        ...shortUser(u, u.memberships, false),
        identities: u.identities,
        isPlatformAdmin: u.isPlatformAdmin,
      });
    }
  }

  return {
    users,
    organizations,
    invitations: full.invitations.filter((i) => ownerOf.has(i.organizationId)),
    events,
    registrations,
    merchOrders,
    productionInquiries: full.productionInquiries.filter((p) => canSee(p.organizationId, p.eventId)),
    payouts: full.payouts.filter((p) =>
      canSee(p.organizationId, p.eventId, ['owner', 'finance', 'event_manager'])
    ),
    auditLogs: full.auditLogs.filter((a) => canSee(a.organizationId, a.eventId)),
    formTemplates: full.formTemplates,
    registrationSteps: full.registrationSteps,
    globalFields: full.globalFields,
    conditionalRules: full.conditionalRules,
    fieldRequests: full.fieldRequests.filter((f) => canSee(f.organizationId, f.eventId)),
    // an event's own questions: its organization's team only (the form carries what runners need)
    eventQuestions: (full.eventQuestions ?? []).filter((q) => canSee(q.organizationId, q.eventId)),
    platformProfileConfig: full.platformProfileConfig,
    // only the viewer's own follows; others see a count on the event, never who (2 Dec 2026)
    eventFollows: me ? (full.eventFollows ?? []).filter((f) => f.userId === me.id) : [],
  };
}
