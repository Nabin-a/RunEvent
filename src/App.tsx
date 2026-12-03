import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FaIcon } from './components/FaIcon';
import { AdminLogin } from './admin/AdminLogin';
import Swal from 'sweetalert2';
import {
  DEMO_CUSTOM_FIELDS,
  DEMO_ORGANIZATIONS,
  INITIAL_AUDIT_LOGS,
  INITIAL_EVENTS,
  INITIAL_INVITATIONS,
  INITIAL_MERCH_ORDERS,
  INITIAL_PAYOUTS,
  INITIAL_PRODUCTION_INQUIRIES,
  INITIAL_REGISTRATIONS,
  INITIAL_USERS,
} from './data/mockData';
import {
  INITIAL_CONDITIONAL_RULES,
  INITIAL_FIELD_REQUESTS,
  INITIAL_FORM_TEMPLATES,
  INITIAL_GLOBAL_FIELDS,
  INITIAL_REGISTRATION_STEPS,
} from './data/formBuilderData';
import {
  DEFAULT_PLATFORM_PROFILE_CONFIG,
  deriveProviderSocialHandle,
  enrichSocialLinksFromIdentities,
  evaluatePersonalInfoCompletion,
} from './data/runnerProfileDefaults';
import { ProfileCompletionStatusText } from './components/ProfileCompletionMeter';
import { FEATURES } from './config/features';
import { PrivacyNoticeModal } from './components/PrivacyNoticeModal';
import { PRIVACY_NOTICE_VERSION } from './data/privacyNotice';
import {
  AuditLogEntry,
  AuthProviderType,
  ConditionalRule,
  EventProduct,
  EventShirtSet,
  EventStatus,
  FeeBearerPolicy,
  FormFieldPolicy,
  FormTemplate,
  GlobalFormFieldDef,
  MerchOrderRecord,
  Organization,
  OrganizationType,
  OrganizerDocumentItem,
  OrganizerFieldRequest,
  LibraryQuestion,
  OrganizerVerificationWorkflowStatus,
  OrgRole,
  OrgSizeSet,
  PayoutBatch,
  PayoutStatus,
  PlatformProfileConfig,
  ProductionInquiry,
  RaceEvent,
  RegistrationRecord,
  RegistrationStepDef,
  ReturnIntent,
  RunnerProfileData,
  SellerServiceModel,
  ShirtSizeCode,
  SimulatedUiState,
  TeamInvitation,
  UserAccount,
} from './types';
import { type AgeConfigValid } from './utils/age';
import { installInvalidFieldHighlight } from './utils/formValidation';
import { MascotLoader } from './components/MascotRunner';
import { isPagePreviewUrl } from './components/pagePreview';
import { isFormPreviewUrl } from './components/formPreview';
import { cloneCustomFieldsSchema } from './utils/eventConfig';
import { AuthScreen } from './components/AuthViews';
import {
  RunnerProfileTab,
  RunnerProfileView,
} from './components/RunnerProfileView';
import { EmailOtpVerifyView } from './components/EmailOtpVerifyView';
import {
  CustomerPortalView,
  CustomerSubView,
  type GroupEntryPayload,
} from './components/CustomerPortalView';
import { useDismiss } from './utils/useDismiss';
import {
  IconAlert,
  IconArrowRight,
  IconCalendar,
  IconSearch,
  IconBuilding,
  IconCheckCircle,
  IconChevronDown,
  IconClose,
  IconEye,
  IconFlag,
  IconLedger,
  IconLineMark,
  IconQr,
  IconRunner,
  IconLock,
  IconMenu,
  IconShield,
  IconHistory,
  IconSunMoon,
  IconHeart,
  IconSliders,
  IconSwitch,
  IconUsers,
} from './components/Icons';
import { useTheme } from './theme';
import {
  OrganizerDashboardView,
  OrgSection,
} from './components/OrganizerDashboardView';
import { EventStudio } from './components/EventStudio';
import type { EventFollow } from './types';
import type { EventSetupPayload } from './components/EventSetupForm';
import {
  PlatformAdminView,
  PlatformSection,
} from './components/PlatformAdminView';

import { addEnTerms, tx, txf, useI18n } from './i18n';
import { apiRequest } from './api/client';
import { LangSwitch } from './components/LangSwitch';
import { DefaultAvatarImg } from './components/DefaultAvatar';
import { NotificationBell } from './components/NotificationBell';
import { ROLE_LABEL, roleDuties } from './data/orgRoles';
import { libraryFor } from './data/questionLibrary';

type RootSurface =
  | 'customer'
  | 'organizer'
  | 'platform_admin'
  | 'auth'
  | 'runner_profile'
  | 'account_security'
  | 'verify_email';

const STORAGE_KEY = 'kratai_v2_mock_system';
const SESSION_USER_KEY = 'kratai_v2_session_user_id';

interface PersistedSystemState {
  users: UserAccount[];
  organizations: Organization[];
  invitations: TeamInvitation[];
  events: RaceEvent[];
  registrations: RegistrationRecord[];
  merchOrders: MerchOrderRecord[];
  productionInquiries: ProductionInquiry[];
  payouts: PayoutBatch[];
  auditLogs: AuditLogEntry[];
  formTemplates: FormTemplate[];
  registrationSteps: RegistrationStepDef[];
  globalFields: GlobalFormFieldDef[];
  conditionalRules: ConditionalRule[];
  fieldRequests: OrganizerFieldRequest[];
  /** questions the platform made for one event (3 Dec 2026) */
  eventQuestions?: LibraryQuestion[];
  platformProfileConfig?: PlatformProfileConfig;
  /** the viewer's own follows (2 Dec 2026) */
  eventFollows?: EventFollow[];
}

function createDefaultState(): PersistedSystemState {
  return {
    users: INITIAL_USERS,
    organizations: DEMO_ORGANIZATIONS,
    invitations: INITIAL_INVITATIONS,
    events: INITIAL_EVENTS,
    registrations: INITIAL_REGISTRATIONS,
    merchOrders: INITIAL_MERCH_ORDERS,
    productionInquiries: INITIAL_PRODUCTION_INQUIRIES,
    payouts: INITIAL_PAYOUTS,
    auditLogs: INITIAL_AUDIT_LOGS,
    formTemplates: INITIAL_FORM_TEMPLATES,
    registrationSteps: INITIAL_REGISTRATION_STEPS,
    globalFields: INITIAL_GLOBAL_FIELDS,
    conditionalRules: INITIAL_CONDITIONAL_RULES,
    fieldRequests: INITIAL_FIELD_REQUESTS,
    platformProfileConfig: DEFAULT_PLATFORM_PROFILE_CONFIG,
  };
}

function normalizeCategoryDistanceCode(code: string, distanceKm: number): string {
  if (/km/i.test(code)) return code;
  const replaced = code.replace(/(\d+(?:\.\d+)?)K\b/i, '$1 km').replace(/\s+Trail$/i, '').trim();
  if (/km/i.test(replaced)) return replaced;
  return `${distanceKm} km`;
}

function loadSystemState(): PersistedSystemState {
  // Initial render seed while /api/bootstrap loads authoritative SQLite state
  return {
    ...createDefaultState(),
    events: INITIAL_EVENTS.map((ev) => ({
      ...ev,
      activeTemplateId: ev.activeTemplateId ?? 'tpl-halfmarathon',
      publishedFormVersion: ev.publishedFormVersion ?? 'v1.2-published',
      customFields:
        ev.customFields === undefined &&
          (ev.id === 'evt-doisuthep-2026' ||
            ev.id === 'evt-promthep-2026' ||
            ev.id === 'evt-oldmoat-2026')
          ? DEMO_CUSTOM_FIELDS
          : ev.customFields,
      categories: ev.categories.map((cat) => ({
        ...cat,
        code: normalizeCategoryDistanceCode(cat.code, cat.distanceKm),
      })),
    })),
  };
}

function loadInitialSessionUserId(): string | null {
  return null;
}

interface ParsedUrlRoute {
  surface: RootSurface;
  customerSubView: CustomerSubView;
  eventSlug: string | null;
  eventTab: 'register' | 'storefront' | 'info_results';
  authTab: 'signin' | 'signup' | 'forgot';
  verifyEmailParam?: string | null;
  /** the full-window editor of an event's page and registration form (27 Nov 2026) */
  editor?: { eventId: string; part: 'page' | 'form' } | null;
}

const PDPA_SESSION_KEY = 'kratai_pdpa_ack';
/** The privacy notice version accepted at the navbar sign-in pop-up in this browser session. */
function hasSessionPdpaAck(): boolean {
  try {
    return window.sessionStorage.getItem(PDPA_SESSION_KEY) === PRIVACY_NOTICE_VERSION;
  } catch {
    return false;
  }
}
function rememberPdpaAck(): void {
  try {
    window.sessionStorage.setItem(PDPA_SESSION_KEY, PRIVACY_NOTICE_VERSION);
  } catch {
    // storage blocked: the pop-up simply shows again next time
  }
}

function parseUrlRoute(pathname: string, search: string): ParsedUrlRoute {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  const modeParam = params.get('mode');
  const authTab: 'signin' | 'signup' | 'forgot' =
    modeParam === 'signup'
      ? 'signup'
      : modeParam === 'forgot'
        ? 'forgot'
        : 'signin';

  if (cleanPath === '/login') {
    return {
      surface: 'auth',
      customerSubView: 'directory',
      eventSlug: null,
      eventTab: 'register',
      authTab,
    };
  }
  if (cleanPath === '/profile') {
    return {
      surface: 'runner_profile',
      customerSubView: 'directory',
      eventSlug: null,
      eventTab: 'register',
      authTab: 'signin',
    };
  }
  if (
    cleanPath === '/account/security' ||
    // Email verification is shelved: old /verify-email links land on account security.
    (cleanPath === '/verify-email' && !FEATURES.emailVerification)
  ) {
    return {
      surface: 'account_security',
      customerSubView: 'directory',
      eventSlug: null,
      eventTab: 'register',
      authTab: 'signin',
    };
  }
  if (cleanPath === '/verify-email') {
    return {
      surface: 'verify_email',
      customerSubView: 'directory',
      eventSlug: null,
      eventTab: 'register',
      authTab: 'signin',
      verifyEmailParam: params.get('email'),
    };
  }
  if (
    cleanPath === '/platform-admin' ||
    cleanPath.startsWith('/platform-admin/')
  ) {
    return {
      surface: 'platform_admin',
      customerSubView: 'directory',
      eventSlug: null,
      eventTab: 'register',
      authTab: 'signin',
    };
  }
  if (cleanPath === '/organizer' || cleanPath.startsWith('/organizer/')) {
    // /organizer/events/<id>/editor[?part=form]: the page and form editor on its own page
    const m = cleanPath.match(/^\/organizer\/events\/([^/]+)\/editor$/);
    return {
      editor: m ? { eventId: decodeURIComponent(m[1]), part: params.get('part') === 'form' ? 'form' : 'page' } : null,
      surface: 'organizer',
      customerSubView: 'directory',
      eventSlug: null,
      eventTab: 'register',
      authTab: 'signin',
    };
  }
  if (cleanPath === '/my-orders') {
    return {
      surface: 'customer',
      customerSubView: 'my_orders',
      eventSlug: null,
      eventTab: 'register',
      authTab: 'signin',
    };
  }
  if (cleanPath === '/calendar') {
    return {
      surface: 'customer',
      customerSubView: 'calendar',
      eventSlug: null,
      eventTab: 'register',
      authTab: 'signin',
    };
  }
  if (cleanPath.startsWith('/events/')) {
    const parts = cleanPath.split('/').filter(Boolean);
    const slug = parts[1] ?? null;
    const sub = parts[2] ?? '';
    // register-b: old address of the one-time layout B review, now the same form
    if ((sub === 'register' || sub === 'register-b') && slug) {
      return {
        surface: 'customer',
        customerSubView: 'event_register',
        eventSlug: slug,
        eventTab: 'register',
        authTab: 'signin',
      };
    }
    const tab: 'register' | 'storefront' | 'info_results' =
      sub === 'shop'
        ? 'storefront'
        : sub === 'results'
          ? 'info_results'
          : 'register';
    return {
      surface: 'customer',
      customerSubView: slug ? 'event_detail' : 'directory',
      eventSlug: slug,
      eventTab: tab,
      authTab: 'signin',
    };
  }

  return {
    surface: 'customer',
    customerSubView: 'directory',
    eventSlug: null,
    eventTab: 'register',
    authTab: 'signin',
  };
}


/** Public site address used by the Platform Owner console (VITE_PUBLIC_SITE_URL, else :5173 on this host). */
function publicSiteOrigin(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return env?.VITE_PUBLIC_SITE_URL || `${window.location.protocol}//${window.location.hostname}:5173`;
}

const DEV_SCREEN_KEY = 'kratai.dev.screen';

/** organizer menus that now open the page and form editor directly (30 Nov 2026) */
const STUDIO_SECTIONS: OrgSection[] = ['evt_studio', 'evt_page_editor', 'evt_form_editor'];

/** the role shown in the account menu on organizer pages (one-bar header, 30 Nov 2026) */
const ORG_ROLE_SHORT: Record<OrgRole, string> = {
  owner: 'เจ้าขององค์กร',
  event_manager: 'ผู้จัดการงาน',
  finance: 'ฝ่ายการเงิน',
  staff: 'เจ้าหน้าที่หน้างาน',
};

function findEventBySlug(events: RaceEvent[], slug: string | null): RaceEvent | null {
  if (!slug) return null;
  const lower = slug.toLowerCase();
  return (
    events.find(
      (e) => e.code.toLowerCase() === lower || e.id.toLowerCase() === lower
    ) ?? null
  );
}

export const App: React.FC<{ mode?: 'public' | 'admin' }> = ({ mode = 'public' }) => {
  // 'admin' = the separate Platform Owner console (its own entry, port, sign-in and session)
  const isAdminApp = mode === 'admin';
  // ใช้ context ภาษาเพื่อให้ทั้ง tree re-render เมื่อสลับ TH/EN
  const { lang, setLang } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [sys, setSys] = useState<PersistedSystemState>(loadSystemState);
  // event titles and organization names show in English in EN mode wherever they pass through tx
  // (2 Dec 2026, "ห้ามข้ามภาษา ทั้งระบบ"); runs during render so the first EN paint has them
  addEnTerms([
    ...sys.events.map((ev): [string, string] => [ev.titleTh, ev.titleEn]),
    ...sys.organizations.map((o): [string, string] => [o.nameTh, o.nameEn]),
  ]);
  // Off until the server says otherwise, so production never flashes the dev tools.
  const [sandboxTools, setSandboxTools] = useState(false);

  // Highlight required / invalid fields in every form (see utils/formValidation.ts)
  useEffect(() => installInvalidFieldHighlight(), []);

  // วัดความสูง header จริงให้ sidebar sticky ของผู้จัด/Platform Owner วางตำแหน่งพอดี
  useEffect(() => {
    const header = document.querySelector<HTMLElement>('.global-topbar');
    if (!header) return;
    const apply = () => {
      const isSticky = getComputedStyle(header).position === 'sticky';
      document.documentElement.style.setProperty(
        '--topbar-height',
        isSticky ? `${header.offsetHeight}px` : '0px'
      );
      // always the real header height (used by full-height layouts such as the registration form)
      document.documentElement.style.setProperty('--app-header-height', `${header.offsetHeight}px`);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(header);
    window.addEventListener('resize', apply);
    // while developing, a hot update can swap the stylesheets after the header was measured (its
    // size unchanged, so the observer stays quiet): measure again after each update (2 Dec 2026)
    const afterUpdate = () => requestAnimationFrame(apply);
    const hot = (import.meta as ImportMeta & { hot?: { on: (e: string, cb: () => void) => void; off?: (e: string, cb: () => void) => void } }).hot;
    hot?.on('vite:afterUpdate', afterUpdate);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', apply);
      hot?.off?.('vite:afterUpdate', afterUpdate);
    };
  }, []);

  const initialParsed = (() => {
    const parsed = parseUrlRoute(window.location.pathname, window.location.search);
    // the console only has the platform section and the organizer workspace it inspects
    if (isAdminApp && parsed.surface !== 'organizer') {
      return { ...parsed, surface: 'platform_admin' as RootSurface };
    }
    return parsed;
  })();
  const initialMatchedEvent = findEventBySlug(
    sys.events,
    initialParsed.eventSlug
  );

  const [surface, setSurface] = useState<RootSurface>(initialParsed.surface);
  const [customerSubView, setCustomerSubView] = useState<CustomerSubView>(
    initialParsed.eventSlug && !initialMatchedEvent
      ? 'directory'
      : initialParsed.customerSubView
  );
  const [selectedPublicEventId, setSelectedPublicEventId] = useState<
    string | null
  >(initialMatchedEvent?.id ?? null);
  const [initialEventTab, setInitialEventTab] = useState<
    'register' | 'storefront' | 'info_results'
  >(initialParsed.eventTab);
  const [authInitialTab, setAuthInitialTab] = useState<
    'signin' | 'signup' | 'forgot'
  >(initialParsed.authTab);
  const [profileInitialTab, setProfileInitialTab] = useState<RunnerProfileTab>(
    initialParsed.surface === 'account_security' ? 'security' : 'personal'
  );
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string>(
    initialParsed.verifyEmailParam ?? ''
  );
  const [verifiedEmailNotice, setVerifiedEmailNotice] = useState<string | null>(
    null
  );

  // Default first-time visitor is Guest (null), persisted across refreshes
  const [currentUserId, setCurrentUserId] = useState<string | null>(
    loadInitialSessionUserId
  );
  const [returnIntent, setReturnIntent] = useState<ReturnIntent | null>(null);
  // PDPA (21 Nov 2026, user decision): the notice is acknowledged in one place only, a
  // pop-up after the navbar "เข้าสู่ระบบ" button. The acknowledgement is kept for this
  // browser session and written to the account once the user is signed in.
  const [pdpaGateOpen, setPdpaGateOpen] = useState(false);

  const [activeOrgId, setActiveOrgId] = useState<string>('org-lanna');
  const [activeEventId, setActiveEventId] = useState<string | null>(initialParsed.editor?.eventId ?? null);
  /** the full-window page and form editor that is open, if any (WordPress-style, 27 Nov 2026) */
  // the box in the site header the organizer's own bar is drawn into (one bar, 30 Nov 2026)
  const [orgBarHost, setOrgBarHost] = useState<HTMLElement | null>(null);
  // focus: the block / step picked in the organizer's event menu (30 Nov 2026)
  const [editor, setEditor] = useState<{ eventId: string; part: 'page' | 'form'; focus?: string; n?: number } | null>(initialParsed.editor ?? null);
  const [activeOrgSection, setActiveOrgSection] =
    useState<OrgSection>('org_overview');
  const [activePlatformSection, setActivePlatformSection] =
    useState<PlatformSection>('plat_overview');
  const [simulatedState, setSimulatedState] =
    useState<SimulatedUiState>('normal');
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [showDemoTools, setShowDemoTools] = useState(false);
  // Dev / Demo: see the site as a phone (28 Nov 2026, user request). The page is shown in a
  // phone-wide frame of the same address, so the phone layout's media queries really apply.
  // Kept in this browser only; the copy inside the frame shows no Dev / Demo of its own.
  const inDevFrame = typeof window !== 'undefined' && window.self !== window.top;
  const [devScreen, setDevScreen] = useState<'desktop' | 'mobile'>(() => {
    try {
      return window.localStorage.getItem(DEV_SCREEN_KEY) === 'mobile' ? 'mobile' : 'desktop';
    } catch {
      return 'desktop';
    }
  });
  const [devFrameSrc, setDevFrameSrc] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/'
  );
  const pickDevScreen = (next: 'desktop' | 'mobile') => {
    // the frame opens on the page you are on now
    if (next === 'mobile') setDevFrameSrc(window.location.pathname + window.location.search);
    setDevScreen(next);
    try {
      window.localStorage.setItem(DEV_SCREEN_KEY, next);
    } catch {
      /* storage blocked: the choice lasts until reload */
    }
  };
  // testers' review comments (sandbox only): drop-a-pin mode, list panel, open count
  // floating menus close on a press outside them or Escape (27 Nov 2026, user request)
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const devDockRef = useRef<HTMLElement | null>(null);
  useDismiss(showProfileMenu, [profileMenuRef], () => setShowProfileMenu(false));
  useDismiss(showDemoTools, [devDockRef], () => setShowDemoTools(false));
  const personalDirtyRef = useRef(false);
  const [personalDiscardSeq, setPersonalDiscardSeq] = useState(0);
  const handlePersonalDirtyChange = useCallback((dirty: boolean) => {
    personalDirtyRef.current = dirty;
  }, []);

  const guardUnsavedProfileNavigation = (proceed: () => void) => {
    if (
      (surface === 'runner_profile' || surface === 'account_security') &&
      personalDirtyRef.current
    ) {
      setShowProfileMenu(false);
      setShowMobileMenu(false);
      void Swal.fire({
        icon: 'warning',
        title: tx('ยังไม่ได้บันทึกข้อมูลส่วนตัว'),
        text: tx(
          'คุณมีการแก้ไขข้อมูลส่วนตัวค้างอยู่ กรุณาบันทึกข้อมูลก่อน หรือกดยืนยันเพื่อละทิ้งข้อมูลที่กำลังแก้ไขและเปลี่ยนหน้า'
        ),
        showCancelButton: true,
        confirmButtonText: tx('ละทิ้งการแก้ไขและเปลี่ยนหน้า'),
        cancelButtonText: tx('กลับไปบันทึกข้อมูล'),
        reverseButtons: true,
        buttonsStyling: false,
        heightAuto: false,
        scrollbarPadding: false,
        customClass: {
          container: 'kratai-swal-top',
          popup: 'kratai-swal-popup',
          actions: 'kratai-swal-actions',
          confirmButton: 'btn-primary kratai-swal-discard-btn',
          cancelButton: 'btn-secondary',
        },
      }).then((result) => {
        if (result.isConfirmed) {
          personalDirtyRef.current = false;
          setPersonalDiscardSeq((s) => s + 1);
          proceed();
        }
      });
      return;
    }
    proceed();
  };
  // Dev / Demo: which souvenir step layout the registration form shows (27 Nov 2026, user
  // request "สร้าง template แบบเดิม แยกในเมนู dev / demo"); kept in this browser only
  // Dev / Demo: what each demo account is, by role (27 Nov 2026, user request)
  const devRoleOf = (u: UserAccount) => {
    if (u.isPlatformAdmin) {
      return { order: 4, Icon: IconShield, title: 'ผู้ดูแลระบบ', sub: tx('อนุมัติผู้จัด งาน และรอบโอน') };
    }
    if (u.memberships.some((m) => m.role === 'owner')) {
      return {
        order: 2,
        Icon: IconBuilding,
        title: 'ผู้จัด',
        sub: txf('เจ้าขององค์กร · {0} องค์กร', u.memberships.length),
      };
    }
    const team = u.memberships[0];
    if (team) {
      const assigned = team.assignedEventIds?.length ?? 0;
      return {
        order: 3,
        // the icon follows the duty: event setup, money, kit check-in
        Icon: team.role === 'finance' ? IconLedger : team.role === 'staff' ? IconQr : IconCalendar,
        title: `ทีมงานผู้จัด · ${ROLE_LABEL[team.role]}`,
        sub: [
          // the duty the role is known for, so the line matches its icon and stays short
          ...[(() => {
            const all = roleDuties(team.role);
            const key = team.role === 'event_manager' ? all[0] : all[all.length - 1];
            return tx((key ?? '').replace(/\s*\(.*\)$/, ''));
          })()],
          ...(assigned > 0 ? [txf('เฉพาะ {0} งานที่ได้รับมอบหมาย', assigned)] : []),
        ].join(' · '),
      };
    }
    const viaLine = u.identities.some((i) => i.provider === 'line');
    return {
      order: 1,
      // a runner; the one who signed in with LINE shows the LINE mark
      Icon: viaLine ? IconLineMark : IconRunner,
      title: 'นักวิ่ง',
      sub: viaLine ? tx('ลูกค้าทั่วไปผ่าน LINE ซื้อของได้โดยไม่สมัครวิ่ง') : tx('สมาชิก มีโปรไฟล์ เพื่อน และประวัติสมัคร'),
    };
  };

  const pushUrl = (url: string, replace = false) => {
    // the console keeps its own address (it may live under a sub-path such as /admin/ next to the
    // public site's files); public-site URLs pushed here would reload into the public app
    if (isAdminApp) return;
    // the page editor's preview never leaves its event page (it would lose ?preview=page and
    // turn into the whole app inside the editor)
    if (isPagePreviewUrl() || isFormPreviewUrl()) return;
    const currentFull = `${window.location.pathname}${window.location.search}`;
    if (currentFull === url) return;
    if (replace) {
      window.history.replaceState({}, '', url);
    } else {
      window.history.pushState({}, '', url);
    }
  };

  const applyRouteStateFromUrl = (pathname: string, search: string) => {
    const parsed = parseUrlRoute(pathname, search);
    const matchedEv = findEventBySlug(sys.events, parsed.eventSlug);
    setSurface(parsed.surface);
    setCustomerSubView(
      parsed.eventSlug && !matchedEv ? 'directory' : parsed.customerSubView
    );
    setSelectedPublicEventId(matchedEv?.id ?? null);
    setInitialEventTab(parsed.eventTab);
    setAuthInitialTab(parsed.authTab);
    if (parsed.verifyEmailParam !== undefined) {
      setPendingVerifyEmail(parsed.verifyEmailParam ?? '');
    }
    setEditor(parsed.editor ?? null);
    if (parsed.editor) setActiveEventId(parsed.editor.eventId);
  };

  useEffect(() => {
    const onPopState = () => {
      const targetPath = window.location.pathname;
      const targetSearch = window.location.search;
      if (
        (surface === 'runner_profile' || surface === 'account_security') &&
        personalDirtyRef.current &&
        targetPath !== '/profile'
      ) {
        window.history.pushState({}, '', '/profile');
        guardUnsavedProfileNavigation(() => {
          window.history.replaceState(
            {},
            '',
            `${targetPath}${targetSearch}`
          );
          applyRouteStateFromUrl(targetPath, targetSearch);
          setShowProfileMenu(false);
          setShowMobileMenu(false);
        });
        return;
      }
      applyRouteStateFromUrl(targetPath, targetSearch);
      setShowProfileMenu(false);
      setShowMobileMenu(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sys.events, surface]);

  // Prevent background page scrolling when any modal or SweetAlert2 dialog is open
  // without setting overflow: hidden/clip on html/body (preserving position: sticky)
  useEffect(() => {
    const canScrollInsideModal = (
      target: EventTarget | null,
      deltaY?: number
    ): boolean => {
      if (!(target instanceof Element)) return false;
      const scroller = target.closest(
        '.runner-modal-body, .swal2-html-container'
      ) as HTMLElement | null;
      if (!scroller) return false;
      if (scroller.scrollHeight <= scroller.clientHeight) return false;
      if (deltaY !== undefined) {
        if (deltaY < 0 && scroller.scrollTop <= 0) return false;
        if (
          deltaY > 0 &&
          scroller.scrollTop + scroller.clientHeight >=
          scroller.scrollHeight - 1
        ) {
          return false;
        }
      }
      return true;
    };

    const hasOpenModalOverlay = () =>
      Boolean(
        document.querySelector(
          '.swal2-container:not(.swal2-toast-shown), .runner-modal-backdrop'
        )
      );

    const onWheel = (e: WheelEvent) => {
      if (!hasOpenModalOverlay()) return;
      if (canScrollInsideModal(e.target, e.deltaY)) return;
      e.preventDefault();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!hasOpenModalOverlay()) return;
      if (canScrollInsideModal(e.target)) return;
      e.preventDefault();
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  // Session & business data are backed by Node.js + SQLite API (/api/bootstrap + HttpOnly cookie)
  const [apiBootstrapped, setApiBootstrapped] = useState(false);
  // Only show the loader when the first load is slow, so fast loads do not flash it.
  const [bootIsSlow, setBootIsSlow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setBootIsSlow(true), 350);
    return () => window.clearTimeout(t);
  }, []);

  const syncApi = async (
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown
  ) => {
    const res = await apiRequest(method, path, body);
    if (res.ok && res.state) {
      setSys(res.state);
      if (res.currentUserId !== undefined) {
        setCurrentUserId(res.currentUserId);
      }
    }
    return res;
  };

  useEffect(() => {
    // Clean up legacy client-side mockup storage keys so SQLite is the single source of truth
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(SESSION_USER_KEY);
    } catch {
      // ignore
    }
    let active = true;
    apiRequest('GET', '/api/bootstrap').then((res) => {
      if (!active) return;
      if (res.ok && res.state) {
        setSys(res.state);
        setCurrentUserId(res.currentUserId ?? null);
        setSandboxTools(Boolean(res.config?.sandboxTools));
        const parsed = parseUrlRoute(window.location.pathname, window.location.search);
        if (parsed.eventSlug) {
          const matched = findEventBySlug(res.state.events, parsed.eventSlug);
          if (matched) {
            setSelectedPublicEventId(matched.id);
            setCustomerSubView(parsed.customerSubView);
          }
        }
      }
      setApiBootstrapped(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const currentUser =
    sys.users.find((u) => u.id === currentUserId) ?? null;

  // Sync activeOrgId when switching to an organizer user whose memberships don't include activeOrgId
  useEffect(() => {
    if (currentUser && currentUser.memberships.length > 0) {
      const hasCurrent = currentUser.memberships.some(
        (m) => m.organizationId === activeOrgId
      );
      if (!hasCurrent) {
        const firstMem = currentUser.memberships[0];
        setActiveOrgId(firstMem.organizationId);
        if (firstMem.role === 'staff') {
          const evId = firstMem.assignedEventIds?.[0] ?? null;
          setActiveEventId(evId);
          setActiveOrgSection(evId ? 'evt_checkin_bib' : 'org_overview');
        } else {
          setActiveEventId(null);
          setActiveOrgSection('org_overview');
        }
      }
    }
  }, [currentUser, activeOrgId]);

  // Production Route Guard: redirect unauthenticated visitors from protected routes to /login with ReturnIntent
  useEffect(() => {
    if (!apiBootstrapped) return;
    // the console has its own sign-in gate; sending it to the public sign-in page here made the
    // two fight over the surface every render (the sign-in page flickered)
    if (isAdminApp) return;
    if (!currentUser) {
      if (surface === 'platform_admin') {
        setReturnIntent({
          surface: 'platform_admin',
          label: 'เข้าใช้งานศูนย์ควบคุม Platform Owner',
        });
        setAuthInitialTab('signin');
        setSurface('auth');
        pushUrl('/login', true);
      } else if (surface === 'organizer') {
        setReturnIntent({
          surface: 'organizer',
          label: 'เข้าใช้งานระบบผู้จัดงาน (Organizer Dashboard)',
        });
        setAuthInitialTab('signin');
        setSurface('auth');
        pushUrl('/login', true);
      } else if (surface === 'runner_profile') {
        setReturnIntent({
          surface: 'runner_profile',
          label: 'จัดการโปรไฟล์นักวิ่ง (Runner Profile)',
        });
        setAuthInitialTab('signin');
        setSurface('auth');
        pushUrl('/login', true);
      } else if (surface === 'account_security') {
        setReturnIntent({
          surface: 'account_security',
          label: 'จัดการบัญชีและความปลอดภัย',
        });
        setAuthInitialTab('signin');
        setSurface('auth');
        pushUrl('/login', true);
      } else if (surface === 'customer' && customerSubView === 'my_orders') {
        setReturnIntent({
          surface: 'my_orders',
          label: 'ดูประวัติการสมัคร & การสั่งซื้อ',
        });
        setAuthInitialTab('signin');
        setSurface('auth');
        pushUrl('/login', true);
      } else if (
        surface === 'customer' &&
        customerSubView === 'event_register' &&
        selectedPublicEventId &&
        !isFormPreviewUrl()
      ) {
        // the sign-up form needs an account first (user request 24 Nov 2026); after signing in
        // the runner lands back on this event's form
        const ev = sys.events.find((e) => e.id === selectedPublicEventId);
        setReturnIntent({
          surface: 'events',
          eventId: selectedPublicEventId,
          eventTab: 'register',
          label: ev ? `สมัครวิ่งงาน ${ev.titleTh}` : 'สมัครวิ่ง',
        });
        setAuthInitialTab('signin');
        setSurface('auth');
        pushUrl('/login', true);
      }
    } else if (surface === 'auth') {
      // Signed-in visitors never see the sign-in / sign-up / forgot-password forms
      // (/login, /login?mode=signup|forgot). Every successful auth path already
      // navigates away inside handleAuthenticated, so this only catches direct
      // visits, stale links, and Back-button returns. Replace history so Back
      // cannot land on the form again.
      setReturnIntent(null);
      setCustomerSubView('directory');
      setSurface('customer');
      pushUrl('/', true);
    }
  }, [apiBootstrapped, currentUser, surface, customerSubView, selectedPublicEventId]);

  const navigateCustomer = (
    view: CustomerSubView,
    evId?: string | null,
    tab?: 'register' | 'storefront' | 'info_results'
  ) => {
    guardUnsavedProfileNavigation(() => {
      setShowProfileMenu(false);
      setShowMobileMenu(false);
      if (view === 'my_orders' && !currentUser) {
        setReturnIntent({
          surface: 'my_orders',
          label: 'ดูประวัติการสมัคร & การสั่งซื้อ',
        });
        setAuthInitialTab('signin');
        setSurface('auth');
        pushUrl('/login');
        return;
      }

      setSurface('customer');
      setCustomerSubView(view);
      const resolvedId = evId !== undefined ? evId : selectedPublicEventId;
      if (evId !== undefined) setSelectedPublicEventId(evId);
      const resolvedTab = tab ?? 'register';
      if (tab) setInitialEventTab(tab);

      if (view === 'directory') {
        pushUrl('/');
      } else if (view === 'calendar') {
        pushUrl('/calendar');
      } else if (view === 'my_orders') {
        pushUrl('/my-orders');
      } else if (view === 'event_register' && resolvedId) {
        const ev = sys.events.find((e) => e.id === resolvedId);
        const codeSlug = (ev?.code ?? resolvedId).toLowerCase();
        pushUrl(`/events/${codeSlug}/register`);
      } else if (view === 'event_detail' && resolvedId) {
        const ev = sys.events.find((e) => e.id === resolvedId);
        const codeSlug = (ev?.code ?? resolvedId).toLowerCase();
        const suffix =
          resolvedTab === 'storefront'
            ? '/shop'
            : resolvedTab === 'info_results'
              ? '/results'
              : '';
        pushUrl(`/events/${codeSlug}${suffix}`);
      }
    });
  };

  const navigateLogin = (mode: 'signin' | 'signup' | 'forgot' = 'signin') => {
    guardUnsavedProfileNavigation(() => {
      setShowProfileMenu(false);
      setShowMobileMenu(false);
      setAuthInitialTab(mode);
      setSurface('auth');
      pushUrl(mode === 'signin' ? '/login' : `/login?mode=${mode}`);
    });
  };

  const navigateRunnerProfile = (tab: RunnerProfileTab = 'personal') => {
    const run = () => {
      setShowProfileMenu(false);
      setShowMobileMenu(false);
      setProfileInitialTab(tab);
      if (!currentUser) {
        setReturnIntent({
          surface: 'runner_profile',
          label: 'จัดการโปรไฟล์นักวิ่ง (Runner Profile)',
        });
        navigateLogin('signin');
        return;
      }
      setSurface('runner_profile');
      pushUrl('/profile');
    };
    if (tab !== 'personal') {
      guardUnsavedProfileNavigation(run);
    } else {
      run();
    }
  };

  const navigateAccountSecurity = () => {
    guardUnsavedProfileNavigation(() => {
      setShowProfileMenu(false);
      setShowMobileMenu(false);
      setProfileInitialTab('security');
      if (!currentUser) {
        setReturnIntent({
          surface: 'account_security',
          label: 'จัดการบัญชีและความปลอดภัย / ขอเปิดองค์กรผู้จัดงาน',
        });
        navigateLogin('signin');
        return;
      }
      setSurface('account_security');
      pushUrl('/account/security');
    });
  };

  const navigateOrganizer = (orgId?: string, evId?: string | null) => {
    guardUnsavedProfileNavigation(() => {
      setShowProfileMenu(false);
      setShowMobileMenu(false);
      if (orgId) {
        setActiveOrgId(orgId);
        setActiveEventId(evId ?? null);
        setActiveOrgSection(evId ? 'evt_overview' : 'org_overview');
      }
      if (!currentUser) {
        setReturnIntent({
          surface: 'organizer',
          label: 'เข้าใช้งานระบบผู้จัดงาน (Organizer Dashboard)',
        });
        navigateLogin('signin');
        return;
      }
      setSurface('organizer');
      pushUrl('/organizer');
    });
  };

  const navigatePlatformAdmin = (sec?: PlatformSection) => {
    guardUnsavedProfileNavigation(() => {
      setShowProfileMenu(false);
      setShowMobileMenu(false);
      if (sec) setActivePlatformSection(sec);
      if (!currentUser) {
        setReturnIntent({
          surface: 'platform_admin',
          label: 'เข้าใช้งานศูนย์ควบคุม Platform Owner',
        });
        navigateLogin('signin');
        return;
      }
      setSurface('platform_admin');
      pushUrl('/platform-admin');
    });
  };

  const handleLogout = () => {
    guardUnsavedProfileNavigation(() => {
      void syncApi('POST', '/api/auth/logout');
      setCurrentUserId(null);
      setShowProfileMenu(false);
      setShowMobileMenu(false);
      setReturnIntent(null);
      if (
        surface === 'platform_admin' ||
        surface === 'organizer' ||
        surface === 'runner_profile' ||
        surface === 'account_security' ||
        (surface === 'customer' && customerSubView === 'my_orders')
      ) {
        setSurface('customer');
        setCustomerSubView('directory');
        pushUrl('/');
      }
    });
  };

  const handlePasswordLogin = async (
    email: string,
    password: string
  ): Promise<{ ok: boolean; error?: string; user?: UserAccount }> => {
    const res = await syncApi('POST', '/api/auth/login', { email, password });
    return { ok: res.ok, error: res.error, user: res.user };
  };

  const appendAudit = (
    orgId: string,
    actionSummary: string,
    detailChange: string,
    eventId?: string
  ) => {
    const entry: AuditLogEntry = {
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      organizationId: orgId,
      eventId,
      timestamp: '2026-11-17 13:40',
      actorName: currentUser?.fullNameTh ?? 'ผู้ใช้งานระบบ',
      actorRole: currentUser?.isPlatformAdmin
        ? 'Platform Owner'
        : currentUser && currentUser.memberships.length > 0
          ? 'ทีมผู้จัดงาน'
          : 'ลูกค้า / นักวิ่ง',
      actionSummary,
      detailChange,
    };
    setSys((prev) => ({
      ...prev,
      auditLogs: [entry, ...prev.auditLogs],
    }));
  };

  const handleAuthenticated = (
    incomingUser: UserAccount,
    preferredOrgId?: string
  ) => {
    const user =
      sys.users.find((u) => u.id === incomingUser.id) ??
      (incomingUser.contactEmail
        ? sys.users.find(
          (u) =>
            (u.contactEmail ?? '').toLowerCase() ===
            incomingUser.contactEmail!.toLowerCase()
        )
        : undefined) ??
      (currentUser && currentUser.fullNameTh === incomingUser.fullNameTh
        ? currentUser
        : incomingUser);
    const autoSocial = enrichSocialLinksFromIdentities(user);
    const prevSocial = user.runnerProfile?.socialLinks ?? {};
    const socialChanged =
      autoSocial.facebook !== prevSocial.facebook ||
      autoSocial.line !== prevSocial.line;

    if (socialChanged) {
      const nextProf: RunnerProfileData = {
        ...(user.runnerProfile ?? {}),
        socialLinks: autoSocial,
      };
      setSys((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === user.id ? { ...u, runnerProfile: nextProf } : u
        ),
      }));
    }

    const existsInUsers = sys.users.some((u) => u.id === user.id);
    if (sandboxTools && currentUserId !== user.id && existsInUsers) {
      void syncApi('POST', '/api/auth/dev-switch', { userId: user.id }).then(
        () => {
          if (socialChanged) {
            void syncApi('PATCH', '/api/profile', {
              runnerProfile: {
                ...(user.runnerProfile ?? {}),
                socialLinks: autoSocial,
              },
            });
          }
        }
      );
    } else if (socialChanged) {
      void syncApi('PATCH', '/api/profile', {
        runnerProfile: {
          ...(user.runnerProfile ?? {}),
          socialLinks: autoSocial,
        },
      });
    }
    setCurrentUserId(user.id);
    setSimulatedState('normal');
    setShowProfileMenu(false);

    // Honor validated internal ReturnIntent first (Section 16.1 & 16.2)
    if (returnIntent) {
      const intent = returnIntent;
      setReturnIntent(null);
      if (intent.surface === 'events' && intent.eventId) {
        const ev = sys.events.find((e) => e.id === intent.eventId);
        const slug = (ev?.code ?? intent.eventId).toLowerCase();
        const tab = intent.eventTab ?? 'register';
        setSelectedPublicEventId(intent.eventId);
        setInitialEventTab(tab);
        if (tab === 'register') {
          setCustomerSubView('event_register');
          setSurface('customer');
          pushUrl(`/events/${slug}/register`);
          return;
        }
        const suffix =
          tab === 'storefront'
            ? '/shop'
            : tab === 'info_results'
              ? '/results'
              : '';
        setCustomerSubView('event_detail');
        setSurface('customer');
        pushUrl(`/events/${slug}${suffix}`);
        return;
      }
      if (intent.surface === 'my_orders') {
        setCustomerSubView('my_orders');
        setSurface('customer');
        pushUrl('/my-orders');
        return;
      }
      if (intent.surface === 'runner_profile') {
        setProfileInitialTab('personal');
        setSurface('runner_profile');
        pushUrl('/profile');
        return;
      }
      if (intent.surface === 'account_security') {
        setProfileInitialTab('security');
        setSurface('account_security');
        pushUrl('/account/security');
        return;
      }
      if (intent.surface === 'platform_admin') {
        setSurface('platform_admin');
        pushUrl('/platform-admin');
        return;
      }
      if (intent.surface === 'organizer') {
        if (user.memberships.length > 0) {
          const targetOrg =
            preferredOrgId ?? user.memberships[0].organizationId;
          setActiveOrgId(targetOrg);
        }
        setSurface('organizer');
        pushUrl('/organizer');
        return;
      }
    }

    if (user.isPlatformAdmin && !preferredOrgId) {
      setActivePlatformSection('plat_overview');
      setSurface('platform_admin');
      pushUrl('/platform-admin');
      return;
    }

    if (preferredOrgId || user.memberships.length > 0) {
      const targetOrg =
        preferredOrgId ?? user.memberships[0]?.organizationId ?? 'org-lanna';
      const mem = user.memberships.find((m) => m.organizationId === targetOrg);
      setActiveOrgId(targetOrg);
      if (mem?.role === 'staff') {
        const firstEv = mem.assignedEventIds?.[0] ?? null;
        setActiveEventId(firstEv);
        setActiveOrgSection(firstEv ? 'evt_checkin_bib' : 'org_overview');
      } else {
        setActiveEventId(null);
        setActiveOrgSection('org_overview');
      }
      setSurface('organizer');
      pushUrl('/organizer');
    } else {
      setSurface('customer');
      setCustomerSubView('directory');
      pushUrl('/');
    }
  };

  const handleResetAllDemoData = () => {
    void syncApi('POST', '/api/dev/reset');
    setSys(loadSystemState());
    setCurrentUserId(null);
    setActiveOrgId('org-lanna');
    setActiveEventId(null);
    setSimulatedState('normal');
    setShowDemoTools(false);
    setShowProfileMenu(false);
    setSurface('customer');
    setCustomerSubView('directory');
    pushUrl('/');
  };

  /* ---- Auth & Account Security Handlers ---- */
  const handleRegisterEmailUser = (payload: {
    fullNameTh: string;
    fullNameEn?: string;
    email: string;
    password?: string;
    marketingConsent: boolean;
    runnerProfile?: RunnerProfileData;
  }) => {
    const exists = sys.users.some(
      (u) =>
        (u.contactEmail ?? '').toLowerCase() === payload.email.toLowerCase()
    );
    if (exists) {
      return {
        ok: false,
        error:
          tx("ไม่สามารถใช้ช่องทางนี้สร้างบัญชีซ้ำได้ กรุณาเข้าสู่ระบบด้วยบัญชีเดิมหรือกดลืมรหัสผ่าน"),
      };
    }
    const newUser: UserAccount = {
      id: `usr-${Date.now()}`,
      code: `USR-${sys.users.length + 910}`,
      fullNameTh: payload.fullNameTh,
      fullNameEn: payload.fullNameEn ?? payload.fullNameTh,
      contactEmail: payload.email,
      emailVerified: true,
      hasPassword: true,
      runnerProfile: payload.runnerProfile,
      identities: [
        {
          id: `id-pw-${Date.now()}`,
          provider: 'password',
          providerSubject: payload.email.toLowerCase(),
          providerEmail: payload.email.toLowerCase(),
          linkedAt: '2026-11-18 09:30',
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
    };
    setSys((prev) => ({ ...prev, users: [...prev.users, newUser] }));
    setCurrentUserId(newUser.id);
    void syncApi('POST', '/api/auth/register-runner', {
      ...payload,
      password: payload.password || 'demo1234',
    });
    return { ok: true, user: newUser };
  };

  const handleRegisterSocialUser = (payload: {
    provider: 'google' | 'line' | 'facebook';
    fullNameTh: string;
    fullNameEn?: string;
    email: string | null;
    marketingConsent: boolean;
    runnerProfile?: RunnerProfileData;
  }): UserAccount => {
    const providerSubject = `${payload.provider}-uid-${Date.now()}`;
    const existingSocial = payload.runnerProfile?.socialLinks ?? {};
    const enrichedSocial = {
      ...existingSocial,
      ...(payload.provider === 'facebook' && !existingSocial.facebook
        ? {
          facebook: deriveProviderSocialHandle('facebook', {
            fullNameTh: payload.fullNameTh,
            fullNameEn: payload.fullNameEn,
            email: payload.email,
            providerSubject,
          }),
        }
        : {}),
      ...(payload.provider === 'line' && !existingSocial.line
        ? {
          line: deriveProviderSocialHandle('line', {
            fullNameTh: payload.fullNameTh,
            fullNameEn: payload.fullNameEn,
            email: payload.email,
            providerSubject,
          }),
        }
        : {}),
    };
    const enrichedProfile: RunnerProfileData = {
      ...(payload.runnerProfile ?? {}),
      socialLinks: enrichedSocial,
    };
    const enrichedPayload = {
      ...payload,
      runnerProfile: enrichedProfile,
    };

    const newUser: UserAccount = {
      id: `usr-soc-${Date.now()}`,
      code: `USR-${sys.users.length + 920}`,
      fullNameTh: payload.fullNameTh,
      fullNameEn: payload.fullNameEn ?? payload.fullNameTh,
      contactEmail: payload.email,
      emailVerified: Boolean(payload.email),
      hasPassword: false,
      runnerProfile: enrichedProfile,
      identities: [
        {
          id: `id-soc-${Date.now()}`,
          provider: payload.provider,
          providerSubject,
          providerEmail: payload.email ?? undefined,
          linkedAt: '2026-11-18 09:30',
        },
      ],
      sessions: [
        {
          id: `ses-soc-${Date.now()}`,
          deviceLabel: `เข้าผ่าน ${payload.provider.toUpperCase()} (เครื่องปัจจุบัน)`,
          locationHint: 'ไทย',
          lastActiveAt: 'เมื่อสักครู่',
          isCurrentDevice: true,
        },
      ],
      memberships: [],
      demoRoleSummary: `สมาชิกใหม่ผ่าน ${payload.provider.toUpperCase()}`,
      isDemoPreset: false,
    };
    setSys((prev) => ({ ...prev, users: [...prev.users, newUser] }));
    setCurrentUserId(newUser.id);
    void syncApi('POST', '/api/auth/register-social', enrichedPayload);
    return newUser;
  };

  const handleSaveRunnerProfile = async (
    patch: Partial<RunnerProfileData>,
    opts?: { fullNameTh?: string; fullNameEn?: string }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: tx("กรุณาเข้าสู่ระบบก่อน") };
    const mergedProfile: RunnerProfileData = {
      ...(currentUser.runnerProfile ?? {}),
      ...patch,
    };
    setSys((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === currentUser.id
          ? {
            ...u,
            fullNameTh: opts?.fullNameTh ?? u.fullNameTh,
            fullNameEn: opts?.fullNameEn ?? u.fullNameEn,
            runnerProfile: mergedProfile,
          }
          : u
      ),
    }));
    const res = await syncApi('PATCH', '/api/account/profile', {
      profile: patch,
      fullNameTh: opts?.fullNameTh,
      fullNameEn: opts?.fullNameEn,
    });
    return { ok: res.ok, error: res.error };
  };

  const handleVerifyEmailWithOtp = async (
    email: string,
    otp: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: tx("กรุณาเข้าสู่ระบบก่อน") };
    const res = await syncApi('POST', '/api/account/verify-email', {
      email,
      otp,
    });
    return { ok: res.ok, error: res.error };
  };

  // Email verification is shelved (FEATURES.emailVerification = false). The local API
  // has no unverified-email endpoint, so this reuses /verify-email without an OTP,
  // which stores the address and flags it verified in the sandbox DB.
  const handleSaveContactEmail = async (
    email: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: tx("กรุณาเข้าสู่ระบบก่อน") };
    const res = await syncApi('POST', '/api/account/verify-email', { email });
    return { ok: res.ok, error: res.error };
  };

  const handleManageAccountStatus = async (
    action: 'deactivate' | 'request_deletion' | 'cancel_deletion',
    reason?: string,
    confirmCode?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: tx("กรุณาเข้าสู่ระบบก่อน") };
    const res = await syncApi('POST', '/api/account/status', {
      action,
      reason,
      confirmCode,
    });
    if (res.ok && action === 'deactivate') {
      setCurrentUserId(null);
      setSurface('customer');
      setCustomerSubView('directory');
      pushUrl('/');
    }
    return { ok: res.ok, error: res.error };
  };

  const handleUpdatePlatformProfileConfig = (next: PlatformProfileConfig) => {
    setSys((prev) => ({
      ...prev,
      platformProfileConfig: next,
    }));
    void syncApi('PATCH', '/api/admin/profile-config', { config: next });
  };

  const handleUpdateEventShirtConfig = (
    eventId: string,
    patch: {
      shirtStocks?: RaceEvent['shirtStocks'];
      customSizeChart?: RaceEvent['customSizeChart'];
    }
  ) => {
    setSys((prev) => ({
      ...prev,
      events: prev.events.map((ev) =>
        ev.id === eventId
          ? {
            ...ev,
            shirtStocks: patch.shirtStocks ?? ev.shirtStocks,
            customSizeChart: patch.customSizeChart ?? ev.customSizeChart,
          }
          : ev
      ),
    }));
    void syncApi('PATCH', `/api/events/${eventId}`, patch);
  };

  // shirt size sets (1 Dec 2026): the server checks the role and answers with the new state
  const handleSaveOrgSizeSets = async (orgId: string, sets: OrgSizeSet[]) => {
    const res = await syncApi('PUT', `/api/organizations/${encodeURIComponent(orgId)}/size-sets`, { sets });
    return { ok: Boolean(res.ok), error: res.error as string | undefined };
  };
  const handleSaveFinisherSets = async (eventId: string, sets: EventShirtSet[]) => {
    const res = await syncApi('PUT', `/api/events/${encodeURIComponent(eventId)}/finisher-sets`, { sets });
    return { ok: Boolean(res.ok), error: res.error as string | undefined };
  };
  const handleSaveEventShirtSets = async (eventId: string, sets: EventShirtSet[]) => {
    const res = await syncApi('PUT', `/api/events/${encodeURIComponent(eventId)}/shirt-sets`, { sets });
    return { ok: Boolean(res.ok), error: res.error as string | undefined };
  };
  // pictures the event page draws (3 Dec 2026): saved on their own so stock counts are never sent along
  const handleSaveShirtImage = async (eventId: string, setId: string, side: 'front' | 'back', url: string) => {
    const res = await syncApi('PUT', `/api/events/${encodeURIComponent(eventId)}/shirt-sets/${encodeURIComponent(setId)}/images`, { [side]: url });
    return { ok: Boolean(res.ok), error: res.error as string | undefined };
  };
  const handleSaveProductImage = async (eventId: string, productId: string, url: string) => {
    const res = await syncApi('PUT', `/api/events/${encodeURIComponent(eventId)}/products/${encodeURIComponent(productId)}/image`, { imageUrl: url });
    return { ok: Boolean(res.ok), error: res.error as string | undefined };
  };

  const handleSubmitOrganizerOnboarding = async (payload: {
    firstName: string;
    lastName: string;
    email: string;
    password?: string;
    phone: string;
    position: string;
    orgNameTh: string;
    orgNameEn: string;
    orgType: OrganizationType;
    businessRegNumber: string;
    website: string;
    orgEmail: string;
    orgPhone: string;
    address: string;
    province: string;
    district: string;
    subdistrict: string;
    postalCode: string;
    descriptionTh: string;
    previousEvents: string;
    facebookPage: string;
    mainContactName: string;
    mainContactPosition: string;
    mainContactPhone: string;
    mainContactEmail: string;
    documents: OrganizerDocumentItem[];
    marketingConsent: boolean;
  }): Promise<
    { ok: true; user: UserAccount; organization: Organization } | { ok: false; error: string }
  > => {
    // The server decides who the organization belongs to (the signed-in account, or a new account
    // for an email that has none) and answers with the saved state, so the page waits for it
    // instead of showing an organization the server may refuse (1 Dec 2026).
    const res = await syncApi('POST', '/api/auth/register-organizer', {
      ...payload,
      clientOrgId: `org-onb-${Date.now()}`,
    });
    if (!res.ok || !res.user || !res.organization) {
      return { ok: false, error: res.error || tx('ส่งคำขอขึ้นทะเบียนผู้จัดงานไม่สำเร็จ กรุณาลองใหม่') };
    }
    return { ok: true, user: res.user, organization: res.organization };
  };

  // Sends the typed password; the server hashes it and stamps passwordChangedAt.
  const handleSetOrChangePassword = async (
    newPassword: string,
    grant: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: tx("กรุณาเข้าสู่ระบบก่อน") };
    const res = await syncApi('POST', '/api/account/password', { newPassword, grant });
    return { ok: res.ok, error: res.error };
  };

  // Password change step 1: ask the API to "send" a code to the contact email (sandbox, no real email).
  const handleRequestPasswordCode = async (): Promise<{
    ok: boolean;
    error?: string;
    sentTo?: string;
  }> => {
    if (!currentUser) return { ok: false, error: tx("กรุณาเข้าสู่ระบบก่อน") };
    const res = await apiRequest('POST', '/api/account/password/request-code', {});
    const data = res.data as { sentTo?: string } | undefined;
    return { ok: res.ok, error: res.error, sentTo: data?.sentTo };
  };

  // Password change step 2: verify the code; the API returns a one-time grant for step 3.
  const handleVerifyPasswordCode = async (
    otp: string
  ): Promise<{ ok: boolean; error?: string; grant?: string }> => {
    if (!currentUser) return { ok: false, error: tx("กรุณาเข้าสู่ระบบก่อน") };
    const res = await apiRequest('POST', '/api/account/password/verify-code', { otp });
    const data = res.data as { grant?: string } | undefined;
    return { ok: res.ok, error: res.error, grant: data?.grant };
  };

  const handleRevokeSession = async (
    sessionId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: tx("กรุณาเข้าสู่ระบบก่อน") };
    const res = await syncApi('DELETE', `/api/account/sessions/${encodeURIComponent(sessionId)}`);
    return { ok: res.ok, error: res.error };
  };

  const handleSetMarketingConsent = async (
    granted: boolean
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentUser) return { ok: false, error: tx("กรุณาเข้าสู่ระบบก่อน") };
    const res = await syncApi('POST', '/api/account/consents', {
      type: 'marketing',
      granted,
    });
    return { ok: res.ok, error: res.error };
  };

  const handleLinkProvider = (provider: 'google' | 'line' | 'facebook') => {
    if (!currentUser) return;
    const newSubject = `${provider}-linked-${Date.now()}`;
    const nextSocial =
      provider === 'facebook' || provider === 'line'
        ? enrichSocialLinksFromIdentities(
          {
            ...currentUser,
            identities: [
              ...currentUser.identities,
              {
                id: `id-${provider}-tmp`,
                provider,
                providerSubject: newSubject,
                linkedAt: '2026-11-17 09:46',
              },
            ],
          },
          provider
        )
        : currentUser.runnerProfile?.socialLinks;

    const nextRunnerProfile: RunnerProfileData = {
      ...(currentUser.runnerProfile ?? {}),
      ...(nextSocial ? { socialLinks: nextSocial } : {}),
    };

    setSys((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === currentUser.id
          ? {
            ...u,
            runnerProfile: nextRunnerProfile,
            identities: [
              ...u.identities,
              {
                id: `id-${provider}-${Date.now()}`,
                provider,
                providerSubject: newSubject,
                linkedAt: '2026-11-17 09:46',
              },
            ],
          }
          : u
      ),
    }));
    void syncApi('POST', '/api/account/providers', { provider }).then(() => {
      if (provider === 'facebook' || provider === 'line') {
        void syncApi('PATCH', '/api/profile', {
          runnerProfile: nextRunnerProfile,
        });
      }
    });
  };

  const handleUnlinkProvider = (
    provider: AuthProviderType
  ): { ok: boolean; error?: string } => {
    if (!currentUser) return { ok: false, error: tx("ไม่พบบัญชีผู้ใช้") };
    if (currentUser.identities.length <= 1) {
      return {
        ok: false,
        error:
          tx("ไม่อนุญาตให้ถอดช่องทางเข้าสู่ระบบช่องทางสุดท้าย กรุณาเพิ่มรหัสผ่านหรือเชื่อมช่องทางอื่นทดแทนก่อน"),
      };
    }
    setSys((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === currentUser.id
          ? {
            ...u,
            identities: u.identities.filter((i) => i.provider !== provider),
          }
          : u
      ),
    }));
    void syncApi('DELETE', `/api/account/providers/${provider}`);
    return { ok: true };
  };

  const handleRevokeOtherSessions = () => {
    if (!currentUser) return;
    setSys((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === currentUser.id
          ? {
            ...u,
            sessions: u.sessions.filter((s) => s.isCurrentDevice),
          }
          : u
      ),
    }));
    void syncApi('POST', '/api/account/revoke-sessions');
  };

  // The code is checked by the server (1 Dec 2026): visitors and runners no longer receive the
  // invitation list, so there is nothing to look it up in on this side.
  const handleAcceptTeamInvitation = async (
    code: string
  ): Promise<{ ok: boolean; message: string }> => {
    if (!currentUser) return { ok: false, message: tx("กรุณาเข้าสู่ระบบก่อน") };
    const before = new Set(currentUser.memberships.map((m) => m.organizationId));
    const res = await syncApi('POST', '/api/invitations/accept', { code });
    if (!res.ok) {
      return { ok: false, message: res.error ? tx(res.error) : tx("ไม่พบรหัสคำเชิญนี้ในระบบ") };
    }
    const me = res.state?.users.find((u) => u.id === currentUser.id);
    const joined = me?.memberships.find((m) => !before.has(m.organizationId));
    const org = res.state?.organizations.find((o) => o.id === joined?.organizationId);
    const roleTh =
      joined?.role === 'owner'
        ? 'เจ้าขององค์กร'
        : joined?.role === 'event_manager'
          ? 'ผู้จัดการงานวิ่ง'
          : joined?.role === 'finance'
            ? 'ฝ่ายการเงิน'
            : 'เจ้าหน้าที่หน้างาน';
    return {
      ok: true,
      message: txf("เข้าร่วมทีม {0} ในบทบาท {1} สำเร็จ!", org?.nameTh ?? joined?.organizationId ?? '', roleTh),
    };
  };

  const handleApplyNewOrganizerOrg = (
    orgNameTh: string,
    province: string
  ): Organization => {
    const newOrg: Organization = {
      id: `org-custom-${Date.now()}`,
      code: `ORG-NEW-0${sys.organizations.length + 1}`,
      // no platform review of new organizers for now (2 Dec 2026, user decision)
      nameTh: orgNameTh,
      nameEn: orgNameTh,
      province,
      verificationStatus: 'verified',
      workflowStatus: 'APPROVED',
      payoutBankSummary: 'ยังไม่ได้ยืนยันบัญชีรับเงิน',
      payoutReady: false,
      contactEmail: currentUser?.contactEmail ?? 'pending@demo.local',
    };
    setSys((prev) => ({
      ...prev,
      organizations: [...prev.organizations, newOrg],
      users: prev.users.map((u) =>
        u.id === currentUser?.id
          ? {
            ...u,
            memberships: [
              ...u.memberships,
              { organizationId: newOrg.id, role: 'owner' },
            ],
          }
          : u
      ),
    }));
    void syncApi('POST', '/api/organizations', {
      id: newOrg.id,
      orgNameTh,
      province,
    });
    return newOrg;
  };

  /* ---- Customer & Runner Operations ---- */
  const handleCreateRegistrationAndAddon = async (payload: {
    eventId: string;
    categoryId: string;
    buyerName: string;
    participantNameTh: string;
    participantNameEn: string;
    phone?: string;
    /** registering someone else: the server checks the friend's own email and phone */
    forFriend?: boolean;
    emergencyContact?: string;
    shirtSize: ShirtSizeCode;
    shirtSetId?: string;
    kitDeliveryMethod?: 'pickup_at_expo' | 'postal_shipping';
    shippingAddressSnapshot?: string;
    participantSnapshot?: RegistrationRecord['participantSnapshot'];
    marketingConsent: boolean;
    simulateImmediateWebhook: boolean;
    addonItems?: { productId: string; size: string; qty: number }[];
    customAnswers?: Record<string, string | boolean>;
    /** one id per checkout attempt; the same id on a retry so the server never books twice */
    requestId: string;
    /** a group order (28 Nov 2026): the people filed before this one, each with its own id */
    others?: GroupEntryPayload[];
  }): Promise<
    | { ok: true; reg: RegistrationRecord; addonOrders?: MerchOrderRecord[]; regs?: RegistrationRecord[] }
    | { ok: false; error: string; entryIndex?: number }
  > => {
    // The seat, shirt and price are decided by the server inside one locked transaction, so
    // the page waits for its answer instead of showing a booking the server might refuse.
    const { requestId, addonItems, others, ...rest } = payload;
    const orderLevel = (r: typeof rest) => {
      const {
        categoryId: _c,
        participantNameTh: _t,
        participantNameEn: _e,
        phone: _p,
        forFriend: _f,
        emergencyContact: _ec,
        shirtSize: _s,
        shirtSetId: _ss,
        participantSnapshot: _ps,
        customAnswers: _a,
        ...order
      } = r;
      return order;
    };
    const addons = {
      addonItems: addonItems?.map((l) => ({ productId: l.productId, variantSize: l.size, quantity: l.qty })),
      addonOrderId: addonItems && addonItems.length > 0 ? `${requestId}-addon` : undefined,
    };
    const res =
      others && others.length > 0
        ? await syncApi('POST', '/api/registration-orders', {
            // the order's own fields (terms, delivery, form version…); the people go in `entries`
            ...orderLevel(rest),
            ...addons,
            // card order: the people filed first, then the card being sent
            entries: [
              ...others,
              {
                id: requestId,
                categoryId: rest.categoryId,
                participantNameTh: rest.participantNameTh,
                participantNameEn: rest.participantNameEn,
                phone: rest.phone,
                forFriend: rest.forFriend,
                emergencyContact: rest.emergencyContact,
                shirtSize: rest.shirtSize,
                shirtSetId: rest.shirtSetId,
                participantSnapshot: rest.participantSnapshot,
                customAnswers: rest.customAnswers,
              },
            ],
          })
        : await syncApi('POST', '/api/registrations', { ...rest, id: requestId, ...addons });
    if (!res.ok || !res.reg) {
      return {
        ok: false,
        error: res.error ?? tx('ระบบยืนยันคำสั่งซื้อไม่สำเร็จ กรุณาลองอีกครั้ง'),
        // a group order: which person (0-based, card order) the server refused
        entryIndex: typeof res.entryIndex === 'number' ? res.entryIndex : undefined,
      };
    }
    return { ok: true, reg: res.reg, regs: res.regs, addonOrders: res.addonOrders ?? (res.addonOrder ? [res.addonOrder] : []) };
  };

  // A registration held at the summary step (pending_payment): pay it, or give it back so the
  // runner can edit (26 Nov 2026). The server re-checks the 15-minute hold on both.
  const handlePayHeldRegistration = async (
    regId: string
  ): Promise<{ ok: true; reg: RegistrationRecord; regs?: RegistrationRecord[] } | { ok: false; error: string; expired: boolean }> => {
    // a group order is paid as a whole: the server confirms everyone of the order
    const res = await syncApi('POST', `/api/registrations/${regId}/confirm-payment`);
    if (!res.ok || !res.reg) {
      // the hold may have run out: fetch the state that shows it released
      if (res.expired) await syncApi('GET', '/api/bootstrap');
      return { ok: false, error: res.error ?? tx('ชำระเงินไม่สำเร็จ กรุณาลองอีกครั้ง'), expired: Boolean(res.expired) };
    }
    return { ok: true, reg: res.reg, regs: res.regs };
  };
  const handleCancelHeldRegistration = async (regId: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await syncApi('POST', `/api/registrations/${regId}/cancel-hold`);
    return { ok: res.ok, error: res.error };
  };

  // Storefront cart: the server prices every line, checks stock for the whole cart in one
  // transaction and returns the orders it wrote; nothing is added locally before it answers.
  const handleCheckoutMerchCart = async (payload: {
    eventId: string;
    items: { productId: string; size: string; qty: number }[];
    buyerName: string;
    deliveryMethod: 'pickup_at_expo' | 'postal_shipping';
    shippingAddress?: string;
    linkedRegistrationCode?: string;
  }) => {
    const res = await syncApi('POST', '/api/merch-orders/checkout', {
      ...payload,
      items: payload.items.map((l) => ({ productId: l.productId, variantSize: l.size, quantity: l.qty })),
    });
    return { ok: res.ok, error: res.error, orders: res.orders, checkoutCode: res.checkoutCode };
  };

  const handleUpdateEventTotalQuota = (
    eventId: string,
    newTotalQuota: number
  ) => {
    const target = sys.events.find((e) => e.id === eventId);
    if (!target) return;

    setSys((prev) => ({
      ...prev,
      events: prev.events.map((ev) =>
        ev.id === eventId ? { ...ev, totalEventQuota: newTotalQuota } : ev
      ),
    }));

    appendAudit(
      target.organizationId,
      `ปรับเพดานโควตารวมงาน ${target.code}`,
      `${target.totalEventQuota} -> ${newTotalQuota} คน`,
      target.id
    );
    void syncApi('PATCH', `/api/events/${eventId}`, { totalEventQuota: newTotalQuota });
  };

  // Whole-event cap on/off. The server checks the role and the cap against seats already used;
  // the returned snapshot replaces local state (no optimistic update).
  const handleToggleEventTotalQuota = async (
    eventId: string,
    enabled: boolean,
    newTotalQuota?: number
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await syncApi('PATCH', `/api/events/${eventId}`, {
      totalEventQuotaEnabled: enabled,
      ...(newTotalQuota !== undefined ? { totalEventQuota: newTotalQuota } : {}),
    });
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  };

  // Server validates and stores the age rules; the returned snapshot replaces local state.
  const handleUpdateCategoryAgeRules = async (
    eventId: string,
    categoryId: string,
    config: AgeConfigValid
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await syncApi('PATCH', `/api/events/${eventId}`, {
      categoryAgeUpdate: { categoryId, ...config },
    });
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  };

  const handleUpdateCategoryQuota = (
    eventId: string,
    categoryId: string,
    newCategoryQuota: number
  ) => {
    const target = sys.events.find((e) => e.id === eventId);
    const targetCat = target?.categories.find((c) => c.id === categoryId);
    if (!target || !targetCat) return;

    setSys((prev) => ({
      ...prev,
      events: prev.events.map((ev) => {
        if (ev.id !== eventId) return ev;
        const nextCategories = ev.categories.map((cat) =>
          cat.id === categoryId
            ? { ...cat, categoryQuota: newCategoryQuota }
            : cat
        );
        const nextTotalQuota = nextCategories.reduce(
          (sum, cat) => sum + cat.categoryQuota,
          0
        );
        return {
          ...ev,
          categories: nextCategories,
          totalEventQuota: Math.max(ev.totalEventQuota, nextTotalQuota),
        };
      }),
    }));

    appendAudit(
      target.organizationId,
      `ปรับโควตาระยะ ${targetCat.code} งาน ${target.code}`,
      `${targetCat.categoryQuota} -> ${newCategoryQuota} คน`,
      target.id
    );
    void syncApi('PATCH', `/api/events/${eventId}`, {
      categoryQuotaUpdate: { categoryId, newCategoryQuota },
    });
  };

  /** the page and form editor on its own page (WordPress-style, 27 Nov 2026, user request) */
  const openEditor = (eventId: string, part: 'page' | 'form', focus?: string) => {
    setActiveEventId(eventId);
    // n: a new request each time, so the editor already on the page selects the row again
    setEditor({ eventId, part, focus, n: Date.now() });
    pushUrl(`/organizer/events/${encodeURIComponent(eventId)}/editor${part === 'form' ? '?part=form' : ''}`);
  };
  /** the editor sits in the organizer page: another organizer menu closes it (its drafts autosave) */
  const leaveEditor = () => {
    setEditor(null);
    pushUrl('/organizer');
  };
  // closing the editor goes to the event's home page: the old "หน้างานและฟอร์มสมัคร" card page is gone
  // (30 Nov 2026, user request "หน้านี้เอาออก")
  const closeEditor = (section: OrgSection = 'evt_overview') => {
    setEditor(null);
    setActiveOrgSection(section);
    pushUrl('/organizer');
  };

  /** the combined editor (27 Nov 2026): draft / publish / schedule / hide / restore of the page or the form */
  const handleStudioCall = async (
    eventId: string,
    part: 'page' | 'form',
    action: string,
    body?: Record<string, unknown>
  ) => {
    const res = await syncApi('POST', `/api/events/${eventId}/${part}/${action}`, body ?? {});
    return {
      ok: Boolean(res.ok),
      error: res.ok ? undefined : String(res.error ?? '') || undefined,
      warnings: Array.isArray((res as { warnings?: unknown }).warnings) ? ((res as { warnings?: string[] }).warnings ?? []) : [],
      event: res.state?.events?.find((e: RaceEvent) => e.id === eventId),
    };
  };

  /* ---- Dynamic Registration Form Builder (Platform Owner & Organizer) ---- */
  const handleUpdateEventMedia = (
    eventId: string,
    patch: {
      coverImageUrl?: string;
      coverImageAlt?: string;
      galleryImageUrls?: string[];
    }
  ) => {
    const target = sys.events.find((e) => e.id === eventId);
    if (!target) return;
    setSys((prev) => ({
      ...prev,
      events: prev.events.map((ev) =>
        ev.id === eventId
          ? {
            ...ev,
            coverImageUrl: patch.coverImageUrl,
            coverImageAlt: patch.coverImageAlt,
            galleryImageUrls: patch.galleryImageUrls ?? [],
          }
          : ev
      ),
    }));
    appendAudit(
      target.organizationId,
      `อัปเดตรูปปกงาน ${target.code}`,
      patch.coverImageUrl
        ? `ตั้งรูปปก + ภาพประกอบ ${patch.galleryImageUrls?.length ?? 0} รูป`
        : 'ลบรูปปก (ใช้ภาพปกลายเส้นแทน)',
      target.id
    );
    void syncApi('PATCH', `/api/events/${eventId}`, { media: patch });
  };
  const handleUpsertStep = (step: RegistrationStepDef) => {
    setSys((prev) => {
      const exists = prev.registrationSteps.some((s) => s.id === step.id);
      const nextSteps = exists
        ? prev.registrationSteps.map((s) => (s.id === step.id ? step : s))
        : [...prev.registrationSteps, step];
      return { ...prev, registrationSteps: nextSteps };
    });
    appendAudit(
      'PLATFORM-HQ',
      `อัปเดตขั้นตอนการสมัคร (${step.key})`,
      `${step.titleTh} · enabled=${step.enabled}`
    );
    void syncApi('POST', '/api/form-builder/steps', { step });
  };

  const handleReorderStep = (stepId: string, direction: 'up' | 'down') => {
    setSys((prev) => {
      const sorted = [...prev.registrationSteps].sort(
        (a, b) => a.order - b.order
      );
      const idx = sorted.findIndex((s) => s.id === stepId);
      if (idx === -1) return prev;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      // ห้ามเลื่อนข้ามขั้นตอนสุดท้าย (Review & Payment)
      if (swapIdx < 0 || swapIdx >= sorted.length - 1) return prev;
      const temp = sorted[idx];
      sorted[idx] = sorted[swapIdx];
      sorted[swapIdx] = temp;
      const reindexed = sorted.map((s, i) => ({ ...s, order: i + 1 }));
      return { ...prev, registrationSteps: reindexed };
    });
    void syncApi('POST', '/api/form-builder/steps/reorder', { stepId, direction });
  };

  const handleDeleteStep = (stepId: string) => {
    const target = sys.registrationSteps.find((s) => s.id === stepId);
    if (!target || target.isSystemLocked) return;
    setSys((prev) => ({
      ...prev,
      registrationSteps: prev.registrationSteps
        .filter((s) => s.id !== stepId)
        .map((s, i) => ({ ...s, order: i + 1 })),
    }));
    appendAudit(
      'PLATFORM-HQ',
      `ลบขั้นตอนการสมัคร ${target.key}`,
      target.titleTh
    );
    void syncApi('DELETE', `/api/form-builder/steps/${stepId}`);
  };

  const handleUpsertGlobalField = (field: GlobalFormFieldDef) => {
    setSys((prev) => {
      const exists = prev.globalFields.some((f) => f.id === field.id);
      const nextGlobal = exists
        ? prev.globalFields.map((f) => (f.id === field.id ? field : f))
        : [...prev.globalFields, field];

      // ซิงก์นโยบายและคุณสมบัติไปยังฟิลด์ที่มี id เดียวกันในงานวิ่งด้วย
      const nextEvents = prev.events.map((ev) => ({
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
      }));
      return { ...prev, globalFields: nextGlobal, events: nextEvents };
    });
    appendAudit(
      'PLATFORM-HQ',
      `อัปเดตคลังฟิลด์กลาง (${field.fieldKey})`,
      `Policy: ${field.policy} · Type: ${field.type}`
    );
    void syncApi('POST', '/api/form-builder/fields', { field });
  };

  const handleAddConditionalRule = (rule: ConditionalRule) => {
    setSys((prev) => ({
      ...prev,
      conditionalRules: [...prev.conditionalRules, rule],
      globalFields: prev.globalFields.map((gf) =>
        rule.targetType === 'field' && gf.id === rule.targetKey
          ? { ...gf, visibilityCondition: rule }
          : gf
      ),
      events: prev.events.map((ev) => ({
        ...ev,
        customFields: (ev.customFields ?? []).map((cf) =>
          rule.targetType === 'field' && cf.id === rule.targetKey
            ? { ...cf, visibilityCondition: rule }
            : cf
        ),
      })),
    }));
    appendAudit(
      'PLATFORM-HQ',
      `เพิ่มกฎ Conditional Logic (${rule.id})`,
      `IF ${rule.sourceFieldKey} ${rule.operator} "${rule.value}" -> SHOW ${rule.targetKey}`
    );
    void syncApi('POST', '/api/form-builder/rules', { rule });
  };

  const handleDeleteConditionalRule = (ruleId: string) => {
    setSys((prev) => ({
      ...prev,
      conditionalRules: prev.conditionalRules.filter((r) => r.id !== ruleId),
    }));
    void syncApi('DELETE', `/api/form-builder/rules/${ruleId}`);
  };

  const handlePublishTemplateVersion = (templateId: string, summary: string) => {
    setSys((prev) => ({
      ...prev,
      formTemplates: prev.formTemplates.map((tpl) => {
        if (tpl.id !== templateId) return tpl;
        const nextVerNum =
          Number(tpl.versionLabel.replace(/[^0-9.]/g, '')) + 0.1;
        return {
          ...tpl,
          status: 'published',
          versionLabel: `v${nextVerNum.toFixed(1)}`,
          updatedAt: '2026-11-18 09:05',
        };
      }),
    }));
    appendAudit('PLATFORM-HQ', `Publish แม่แบบฟอร์ม ${templateId}`, summary);
    void syncApi('POST', `/api/form-builder/templates/${templateId}/publish`, { summary });
  };

  const handleCreateTemplate = (
    nameTh: string,
    code: string,
    descriptionTh: string
  ) => {
    const newTpl: FormTemplate = {
      id: `tpl-${Date.now()}`,
      code,
      nameTh,
      descriptionTh,
      status: 'published',
      versionLabel: 'v1.0',
      updatedAt: '2026-11-18 09:05',
      steps: sys.registrationSteps,
      fieldIds: ['cf_blood', 'cf_has_medical', 'cf_medical', 'cf_club'],
      conditionalRules: sys.conditionalRules,
    };
    setSys((prev) => ({
      ...prev,
      formTemplates: [...prev.formTemplates, newTpl],
    }));
    appendAudit('PLATFORM-HQ', `สร้างแม่แบบฟอร์มใหม่ (${code})`, nameTh);
    void syncApi('POST', '/api/form-builder/templates', {
      id: newTpl.id,
      nameTh,
      code,
      descriptionTh,
    });
  };

  const handleResolveFieldRequest = (
    requestId: string,
    decision: 'approved' | 'rejected',
    policy: FormFieldPolicy,
    adminNote: string
  ) => {
    const req = sys.fieldRequests.find((r) => r.id === requestId);
    if (!req) return;

    const newFieldId = `cf_${req.requestedFieldKey}`;
    const newGlobalField: GlobalFormFieldDef = {
      id: newFieldId,
      fieldKey: req.requestedFieldKey,
      label: req.requestedLabelTh,
      type: req.inputType,
      stepKey: req.targetStepKey,
      required: req.required,
      isSensitive: req.isSensitive,
      policy,
      options: req.options,
      categoryTag: 'custom_library',
    };

    setSys((prev) => {
      const nextRequests = prev.fieldRequests.map((r) =>
        r.id === requestId
          ? {
            ...r,
            status: decision,
            adminNote,
            resolvedAt: '2026-11-18 09:10',
          }
          : r
      );

      if (decision === 'rejected') {
        return { ...prev, fieldRequests: nextRequests };
      }

      const existsInGlobal = prev.globalFields.some(
        (gf) => gf.id === newFieldId
      );
      const nextGlobals = existsInGlobal
        ? prev.globalFields
        : [...prev.globalFields, newGlobalField];

      const nextEvents = prev.events.map((ev) => {
        if (ev.id !== req.eventId) return ev;
        const currentFields = ev.customFields ?? [];
        const alreadyHas = currentFields.some((f) => f.id === newFieldId);
        return {
          ...ev,
          publishedFormVersion: 'v1.3-published',
          customFields: alreadyHas
            ? currentFields
            : [...currentFields, newGlobalField],
        };
      });

      return {
        ...prev,
        fieldRequests: nextRequests,
        globalFields: nextGlobals,
        events: nextEvents,
      };
    });

    appendAudit(
      req.organizationId,
      `Platform Owner ${decision === 'approved' ? 'อนุมัติ' : 'ปฏิเสธ'
      }คำขอฟิลด์ ${req.requestCode}`,
      `${req.requestedLabelTh} · สิทธิ์: ${policy} · ${adminNote}`,
      req.eventId
    );
    void syncApi('POST', `/api/form-builder/field-requests/${requestId}/resolve`, {
      decision,
      policy,
      adminNote,
    });
  };



  /* ---- Organizer Operations ---- */
  /**
   * New event from the create form (28 Nov 2026, approved mockup): the server checks the form and
   * builds the event from what the organizer typed, so the screen waits for its answer instead of
   * drawing a guessed event first.
   */
  const handleCreateDraftEvent = async (
    payload: EventSetupPayload & { orgId: string }
  ): Promise<{ ok: boolean; error?: string }> => {
    const id = `evt-drf-${Date.now()}`;
    const res = await syncApi('POST', '/api/events', { ...payload, id });
    if (!res.ok) return { ok: false, error: res.error ?? tx('สร้างงานไม่สำเร็จ ลองอีกครั้ง') };
    setActiveEventId(id);
    setActiveOrgSection('evt_overview');
    window.scrollTo({ top: 0 });
    return { ok: true };
  };

  /** "ข้อมูลงาน": the server applies the sign-up locks and answers with the new state */
  const handleSaveEventSetup = async (
    eventId: string,
    payload: EventSetupPayload
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await syncApi('PUT', `/api/events/${encodeURIComponent(eventId)}/setup`, payload);
    return res.ok ? { ok: true } : { ok: false, error: res.error ?? tx('บันทึกไม่สำเร็จ ลองอีกครั้ง') };
  };

  const handleDuplicateEventWithoutPii = (sourceEventId: string) => {
    const src = sys.events.find((e) => e.id === sourceEventId);
    if (!src) return;
    const copyCode = `${src.code}-NEXT`;
    const copyEv: RaceEvent = {
      ...src,
      id: `evt-copy-${Date.now()}`,
      code: copyCode,
      titleTh: `${src.titleTh} (สำเนาจัดครั้งถัดไป)`,
      status: 'draft',
      statusNote:
        'ทำสำเนาเฉพาะโครงสร้างระยะ ราคา และตารางไซส์เสื้อตั้งต้น — ไม่คัดลอกข้อมูลส่วนบุคคลของผู้สมัครเดิม',
      shirtStocks: src.shirtStocks.map((s) => ({
        ...s,
        reservedOrConfirmed: 0,
      })),
      products: src.products.map((p) => ({
        ...p,
        id: `prd-copy-${p.id}-${Date.now()}`,
        soldCount: 0,
      })),
      verifiedPhotoAlbums: undefined,
      officialResultsUrl: undefined,
      customFields: cloneCustomFieldsSchema(src.customFields ?? []),
    };
    setSys((prev) => ({ ...prev, events: [copyEv, ...prev.events] }));
    appendAudit(
      src.organizationId,
      `คัดลอกโครงสร้างงานโดยไม่คัดลอกข้อมูลผู้สมัครเดิม`,
      `${src.code} -> ${copyCode}`,
      copyEv.id
    );
    setActiveEventId(copyEv.id);
    setActiveOrgSection('evt_overview');
    void syncApi('POST', `/api/events/${sourceEventId}/duplicate`, {
      newEventId: copyEv.id,
      copyCode: copyEv.code,
    });
  };

  /* the organizer opens registration; no platform review (2 Dec 2026, user decision). The server
     checks readiness again and refuses with the missing parts, which the home page shows. */
  const handleOpenRegistration = async (eventId: string, opensAt?: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await syncApi('POST', `/api/events/${eventId}/open-registration`, opensAt ? { opensAt } : {});
    if (!res.ok) return { ok: false, error: res.error ? tx(res.error) : tx('เปิดรับสมัครไม่สำเร็จ ลองอีกครั้ง') };
    return { ok: true };
  };

  /* a runner follows an event before registration opens (2 Dec 2026, approved announce-follow mockup) */
  const handleToggleFollow = async (eventId: string, follow: boolean): Promise<{ ok: boolean; error?: string }> => {
    const res = await syncApi(follow ? 'POST' : 'DELETE', `/api/events/${eventId}/follow`);
    if (!res.ok) return { ok: false, error: res.error ? tx(res.error) : tx('บันทึกไม่สำเร็จ ลองอีกครั้ง') };
    return { ok: true };
  };

  const handleUpdateFeeBearerPolicy = (
    eventId: string,
    policy: FeeBearerPolicy
  ) => {
    const target = sys.events.find((e) => e.id === eventId);
    if (!target) return;
    setSys((prev) => ({
      ...prev,
      events: prev.events.map((ev) =>
        ev.id === eventId ? { ...ev, feeBearerPolicy: policy } : ev
      ),
    }));
    appendAudit(
      target.organizationId,
      `เปลี่ยนนโยบายผู้รับภาระค่าบริการงาน ${target.code}`,
      `เป็น ${policy} (เฉพาะใบสมัครใหม่)`,
      target.id
    );
    void syncApi('PATCH', `/api/events/${eventId}`, { feeBearerPolicy: policy });
  };

  const handleAddEventProduct = (payload: {
    eventId: string;
    nameTh: string;
    categoryLabel: 'เสื้อที่ระลึก' | 'เหรียญที่ระลึก' | 'อุปกรณ์เสริม';
    saleMode: 'ready_stock' | 'preorder';
    serviceModel: SellerServiceModel;
    priceBaht: number;
    stockOrCeiling: number;
  }) => {
    const target = sys.events.find((e) => e.id === payload.eventId);
    if (!target) return;
    const newPrd: EventProduct = {
      id: `prd-${Date.now()}`,
      sku: `SKU-${Date.now().toString().slice(-4)}`,
      eventId: payload.eventId,
      nameTh: payload.nameTh,
      categoryLabel: payload.categoryLabel,
      saleMode: payload.saleMode,
      serviceModel: payload.serviceModel,
      sellerLabel:
        payload.serviceModel === 'kratai_full_service'
          ? 'ดูแลพรีออเดอร์และจัดส่งโดย กระต่าย'
          : 'ผู้ขาย: องค์กรผู้จัดงาน',
      fulfillmentOwnerLabel:
        payload.serviceModel === 'kratai_full_service'
          ? 'กระต่าย ผลิตและจัดส่ง'
          : 'ผู้จัดงานส่งมอบ',
      priceSatang: payload.priceBaht * 100,
      shippingFeeSatang: 5000,
      stockOrCeiling: payload.stockOrCeiling,
      soldCount: 0,
      preorderMinQty: payload.saleMode === 'preorder' ? 20 : undefined,
      preorderCloseDate:
        payload.saleMode === 'preorder' ? target.editDeadlineDate : undefined,
      estimatedDeliveryNote: 'ตามกำหนดนัดรับหน้างานหรือจัดส่งไปรษณีย์',
      refundAndMinPolicyNote:
        payload.saleMode === 'preorder'
          ? 'หากยอดไม่ถึงขั้นต่ำจะยกเลิกและคืนเงินเต็มจำนวน'
          : 'เปลี่ยนได้กรณีชำรุดจากการผลิต',
      availableSizes:
        payload.categoryLabel === 'เสื้อที่ระลึก'
          ? ['S', 'M', 'L', 'XL']
          : ['มาตรฐาน'],
      description: 'รายการสินค้าที่ระลึกเฉพาะงาน ลูกค้าทั่วไปซื้อได้โดยไม่ต้องสมัครวิ่ง',
    };
    setSys((prev) => ({
      ...prev,
      events: prev.events.map((e) =>
        e.id === payload.eventId
          ? { ...e, products: [...e.products, newPrd] }
          : e
      ),
    }));
    appendAudit(
      target.organizationId,
      `เพิ่มสินค้าหน้าร้าน ${newPrd.nameTh}`,
      `${newPrd.sku} · ฿${payload.priceBaht}`,
      target.id
    );
    void syncApi('PATCH', `/api/events/${payload.eventId}`, {
      addProduct: { ...payload, id: newPrd.id, sku: newPrd.sku },
    });
  };

  const handleCreateEventProductionQuote = (payload: {
    orgId: string;
    eventId?: string;
    itemType: ProductionInquiry['itemType'];
    packageQty: number;
    addonQty: number;
    bufferQty: number;
    existingStockQty: number;
    targetDeliveryDate: string;
  }) => {
    const net = Math.max(
      0,
      payload.packageQty +
      payload.addonQty +
      payload.bufferQty -
      payload.existingStockQty
    );
    const rfq: ProductionInquiry = {
      id: `rfq-${Date.now()}`,
      inquiryCode: `RFQ-2611-0${sys.productionInquiries.length + 3}`,
      organizationId: payload.orgId,
      requesterName: currentUser?.fullNameTh ?? 'ผู้จัดงาน',
      requesterContact: 'ผ่านระบบผู้จัดงาน',
      eventId: payload.eventId,
      contextType: 'event_organizer',
      itemType: payload.itemType,
      serviceModel: 'produce_bulk',
      packageEntitlementQty: payload.packageQty,
      addonStoreQty: payload.addonQty,
      organizerBufferQty: payload.bufferQty,
      existingStockDeductedQty: payload.existingStockQty,
      netQtyToProduce: net,
      artworkVersion: 'Artwork-v1.0 (รอสรุปใบเสนอราคา)',
      targetDeliveryDate: payload.targetDeliveryDate,
      quoteStatus: 'submitted',
      productionStatus: 'awaiting_approval',
      createdAt: '2026-11-17 09:50',
    };
    setSys((prev) => ({
      ...prev,
      productionInquiries: [rfq, ...prev.productionInquiries],
    }));
    appendAudit(
      payload.orgId,
      `ส่งคำขอใบเสนอราคาผลิต (${rfq.inquiryCode})`,
      `ยอดสุทธิ ${net} ชิ้น`,
      payload.eventId
    );
    void syncApi('POST', '/api/production-inquiries', {
      ...payload,
      contextType: 'event_organizer',
      id: rfq.id,
      inquiryCode: rfq.inquiryCode,
    });
  };

  const handleAssignBibNumber = (
    regId: string,
    bibNumber: string
  ): { ok: boolean; error?: string } => {
    const trimmed = bibNumber.trim().toUpperCase();
    if (!trimmed) return { ok: false, error: tx("กรุณาระบุเลข BIB") };
    // same rule as the server: the distance prefix on its own ("R") is not a BIB
    if (!/^[A-Z0-9-]{1,12}$/.test(trimmed) || !/\d/.test(trimmed)) {
      return { ok: false, error: tx("เลข BIB ต้องมีตัวเลข ใช้ได้เฉพาะ A–Z 0–9 และ - ไม่เกิน 12 ตัว") };
    }
    const target = sys.registrations.find((r) => r.id === regId);
    if (!target) return { ok: false, error: tx("ไม่พบใบสมัคร") };

    const dup = sys.registrations.find(
      (r) =>
        r.eventId === target.eventId &&
        r.id !== regId &&
        (r.bibNumber ?? '').toUpperCase() === trimmed
    );
    if (dup) {
      return {
        ok: false,
        error: txf("เลข BIB \"{0}\" ซ้ำกับผู้สมัคร {1} ({2}) ในงานเดียวกัน!", trimmed, dup.participantNameTh, dup.regCode),
      };
    }

    setSys((prev) => ({
      ...prev,
      registrations: prev.registrations.map((r) =>
        r.id === regId ? { ...r, bibNumber: trimmed } : r
      ),
    }));
    appendAudit(
      target.organizationId,
      `กำหนดเลข BIB ให้ ${target.regCode}`,
      `BIB -> ${trimmed}`,
      target.eventId
    );
    void syncApi('POST', `/api/registrations/${regId}/bib`, { bibNumber: trimmed });
    return { ok: true };
  };

  const handleConfirmKitPickup = (
    regId: string
  ): { ok: boolean; error?: string } => {
    const target = sys.registrations.find((r) => r.id === regId);
    if (!target) return { ok: false, error: tx("ไม่พบใบสมัคร") };
    if (target.fulfillmentStatus === 'kit_picked_up') {
      return {
        ok: false,
        error: txf("ป้องกันการรับซ้ำ: {0} รับเสื้อและ BIB ไปแล้วโดย {1} เมื่อ {2}", target.participantNameTh, target.fulfillmentUpdatedBy, target.fulfillmentUpdatedAt),
      };
    }
    if (!target.bibNumber) {
      return { ok: false, error: tx("กรุณากำหนดเลข BIB ก่อนส่งมอบอุปกรณ์") };
    }
    const actor = currentUser?.fullNameTh ?? 'เจ้าหน้าที่จุดรับอุปกรณ์';
    setSys((prev) => ({
      ...prev,
      registrations: prev.registrations.map((r) =>
        r.id === regId
          ? {
            ...r,
            fulfillmentStatus: 'kit_picked_up',
            fulfillmentUpdatedBy: actor,
            fulfillmentUpdatedAt: '2026-11-17 09:50',
          }
          : r
      ),
    }));
    appendAudit(
      target.organizationId,
      `ส่งมอบเสื้อ ${target.shirtSize} และ BIB ${target.bibNumber}`,
      `${target.regCode}: kit_picked_up`,
      target.eventId
    );
    void syncApi('POST', `/api/registrations/${regId}/pickup`);
    return { ok: true };
  };

  const handleConfirmMerchHandover = (
    merchOrderId: string,
    mode: 'partial_one' | 'complete_all'
  ): { ok: boolean; message: string } => {
    const ord = sys.merchOrders.find((m) => m.id === merchOrderId);
    if (!ord) return { ok: false, message: tx("ไม่พบคำสั่งซื้อสินค้า") };
    if (ord.deliveredQty >= ord.quantity) {
      return {
        ok: false,
        message: txf("ป้องกันการส่งมอบสินค้าซ้ำ: คำสั่งซื้อ {0} รับครบ {1} ชิ้นไปแล้ว", ord.merchOrderCode, ord.quantity),
      };
    }
    const nextDelivered =
      mode === 'partial_one'
        ? Math.min(ord.quantity, ord.deliveredQty + 1)
        : ord.quantity;
    const nextStatus =
      nextDelivered >= ord.quantity ? 'completed' : 'partial_received';

    setSys((prev) => ({
      ...prev,
      merchOrders: prev.merchOrders.map((m) =>
        m.id === merchOrderId
          ? {
            ...m,
            deliveredQty: nextDelivered,
            fulfillmentStatus: nextStatus,
          }
          : m
      ),
    }));
    appendAudit(
      ord.organizationId,
      `ส่งมอบสินค้าหน้าร้าน (${ord.merchOrderCode})`,
      `รับแล้ว ${nextDelivered}/${ord.quantity} ชิ้น`,
      ord.eventId
    );
    void syncApi('POST', `/api/merch-orders/${merchOrderId}/handover`, { mode });
    return {
      ok: true,
      message: txf("บันทึกส่งมอบสินค้า {0} สำเร็จ ({1}/{2} ชิ้น)", ord.merchOrderCode, nextDelivered, ord.quantity),
    };
  };

  const handleResolveRefundRequest = (
    regId: string,
    decision: 'approve_succeed' | 'reject',
    note: string
  ) => {
    const target = sys.registrations.find((r) => r.id === regId);
    if (!target) return;
    // same rule as the server: only an open request on a paid entry is decided
    if (!['requested', 'approved', 'processing'].includes(target.refundStatus) || target.paymentStatus !== 'succeeded') return;
    setSys((prev) => ({
      ...prev,
      registrations: prev.registrations.map((r) =>
        r.id === regId
          ? decision === 'approve_succeed'
            ? {
              ...r,
              registrationStatus: 'cancelled',
              refundStatus: 'succeeded',
              refundedAt: '2026-11-17T09:52:00+07:00',
              snapshotRefundedSatang: r.snapshotBaseSatang,
              refundReason: `${r.refundReason ?? ''} (${note})`,
            }
            : {
              ...r,
              refundStatus: 'rejected',
              refundReason: `${r.refundReason ?? ''} (ปฏิเสธ: ${note})`,
            }
          : r
      ),
    }));
    appendAudit(
      target.organizationId,
      decision === 'approve_succeed'
        ? `อนุมัติคืนเงินคำสั่งซื้อ ${target.orderCode}`
        : `ปฏิเสธคำขอคืนเงิน ${target.orderCode}`,
      note,
      target.eventId
    );
    void syncApi('POST', `/api/registrations/${regId}/refund`, { decision, note });
  };

  const handleCreateSingleUseInvite = (
    orgId: string,
    role: OrgRole
  ): TeamInvitation => {
    // long and random: the code alone lets a signed-in person join the team (the server replaces
    // a code that is too short or already in use)
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    const tail = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    const inv: TeamInvitation = {
      id: `inv-${Date.now()}`,
      inviteCode: `INV-${role.toUpperCase().slice(0, 4)}-${tail}`,
      organizationId: orgId,
      role,
      expiresAt: '2026-12-15',
    };
    setSys((prev) => ({
      ...prev,
      invitations: [inv, ...prev.invitations],
    }));
    void syncApi('POST', '/api/invitations', {
      orgId,
      role,
      id: inv.id,
      inviteCode: inv.inviteCode,
    });
    return inv;
  };

  /* ---- Platform Owner Governance Operations ---- */
  const handleReviewOrganization = (
    orgId: string,
    action:
      | 'approve_kyc_bank'
      | 'hold_bank'
      | 'suspend_org'
      | 'reinstate_org'
      | 'under_review'
      | 'request_more_info'
      | 'reject_org',
    bankSummary?: string
  ) => {
    const target = sys.organizations.find((o) => o.id === orgId);
    if (!target) return;

    const workflowMap: Record<
      typeof action,
      OrganizerVerificationWorkflowStatus
    > = {
      approve_kyc_bank: 'APPROVED',
      reinstate_org: 'APPROVED',
      hold_bank: 'MORE_INFORMATION_REQUIRED',
      suspend_org: 'SUSPENDED',
      under_review: 'UNDER_REVIEW',
      request_more_info: 'MORE_INFORMATION_REQUIRED',
      reject_org: 'REJECTED',
    };
    const nextWf = workflowMap[action];

    setSys((prev) => ({
      ...prev,
      organizations: prev.organizations.map((o) => {
        if (o.id !== orgId) return o;
        const historyEntry = {
          id: `vh-${Date.now()}`,
          status: nextWf,
          actorName: currentUser?.fullNameTh ?? 'Platform Owner',
          note: bankSummary || `เปลี่ยนสถานะเป็น ${nextWf}`,
          timestamp: '2026-11-18 09:35',
        };
        const nextHistory = [historyEntry, ...(o.verificationHistory ?? [])];

        if (action === 'approve_kyc_bank' || action === 'reinstate_org') {
          return {
            ...o,
            nameTh: o.nameTh.replace(
              /\s*\(องค์กรใหม่รอตรวจ\)|\s*\(รอตรวจสอบผู้จัด\)/g,
              ''
            ),
            verificationStatus: 'verified',
            workflowStatus: 'APPROVED',
            payoutReady: true,
            payoutBankSummary: bankSummary || o.payoutBankSummary,
            verificationHistory: nextHistory,
          };
        }
        if (
          action === 'under_review' ||
          action === 'request_more_info' ||
          action === 'hold_bank'
        ) {
          return {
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
        }
        return {
          ...o,
          verificationStatus: 'suspended',
          workflowStatus: nextWf,
          payoutReady: false,
          verificationHistory: nextHistory,
        };
      }),
    }));

    appendAudit(
      orgId,
      `Platform Owner อัปเดตสถานะผู้จัด (${target.code} -> ${nextWf})`,
      bankSummary ?? target.nameTh
    );
    void syncApi('POST', `/api/admin/organizations/${orgId}/review`, {
      action,
      bankSummary,
    });
  };

  const handleGovernEventStatus = (
    eventId: string,
    nextStatus: EventStatus,
    adminNote?: string,
    postRaceLinks?: {
      resultsUrl?: string;
      albumTitle?: string;
      albumUrl?: string;
    }
  ) => {
    const target = sys.events.find((e) => e.id === eventId);
    if (!target) return;

    setSys((prev) => ({
      ...prev,
      events: prev.events.map((ev) => {
        if (ev.id !== eventId) return ev;
        const nextAlbums =
          nextStatus === 'completed' && postRaceLinks?.albumTitle
            ? [
              ...(ev.verifiedPhotoAlbums ?? []),
              {
                id: `alb-adm-${Date.now()}`,
                title: postRaceLinks.albumTitle,
                photographerCredit: 'ตรวจสอบและประกาศผ่านระบบแพลตฟอร์ม',
                photoCount: 850,
                externalUrl:
                  postRaceLinks.albumUrl ??
                  `#verified-album-${ev.code.toLowerCase()}`,
              },
            ]
            : ev.verifiedPhotoAlbums;

        return {
          ...ev,
          status: nextStatus,
          statusNote: adminNote || undefined,
          officialResultsUrl:
            nextStatus === 'completed' && postRaceLinks?.resultsUrl
              ? postRaceLinks.resultsUrl
              : ev.officialResultsUrl,
          verifiedPhotoAlbums: nextAlbums,
        };
      }),
    }));

    appendAudit(
      target.organizationId,
      `ผู้ดูแลแพลตฟอร์มเปลี่ยนสถานะงาน ${target.code} (${target.status} -> ${nextStatus})`,
      adminNote || nextStatus,
      target.id
    );
    void syncApi('POST', `/api/admin/events/${eventId}/govern`, {
      nextStatus,
      adminNote,
      postRaceLinks,
    });
  };

  const handleUpdateProductionInquiry = (
    inquiryId: string,
    patch: {
      quoteStatus?: ProductionInquiry['quoteStatus'];
      productionStatus?: ProductionInquiry['productionStatus'];
      quotedTotalSatang?: number;
      adminNote?: string;
    }
  ) => {
    const target = sys.productionInquiries.find((q) => q.id === inquiryId);
    if (!target) return;

    setSys((prev) => ({
      ...prev,
      productionInquiries: prev.productionInquiries.map((q) =>
        q.id === inquiryId
          ? {
            ...q,
            quoteStatus: patch.quoteStatus ?? q.quoteStatus,
            productionStatus: patch.productionStatus ?? q.productionStatus,
            quotedTotalSatang:
              patch.quotedTotalSatang !== undefined
                ? patch.quotedTotalSatang
                : q.quotedTotalSatang,
            adminNote:
              patch.adminNote !== undefined ? patch.adminNote : q.adminNote,
          }
          : q
      ),
    }));

    appendAudit(
      target.organizationId ?? 'PLATFORM-HQ',
      `อัปเดตใบเสนอราคา/การผลิต ${target.inquiryCode}`,
      `quote=${patch.quoteStatus ?? target.quoteStatus}, prod=${patch.productionStatus ?? target.productionStatus
      }`,
      target.eventId
    );
    void syncApi('PATCH', `/api/production-inquiries/${inquiryId}`, patch);
  };

  const handleUpdatePayoutBatchStatus = (
    payoutId: string,
    nextStatus: PayoutStatus
  ) => {
    const target = sys.payouts.find((p) => p.id === payoutId);
    if (!target) return;

    setSys((prev) => ({
      ...prev,
      payouts: prev.payouts.map((p) =>
        p.id === payoutId ? { ...p, status: nextStatus } : p
      ),
    }));

    appendAudit(
      target.organizationId,
      `อัปเดตสถานะรอบโอนยอดนำส่ง ${target.payoutCode}`,
      `${target.status} -> ${nextStatus}`,
      target.eventId
    );
    void syncApi('PATCH', `/api/admin/payouts/${payoutId}`, { nextStatus });
  };

  const handleCreatePayoutBatch = (payload: {
    organizationId: string;
    eventId: string;
    periodLabel: string;
    scheduledDate: string;
    netPayoutSatang: number;
  }) => {
    const code = `PO-2026-${Math.floor(1200 + Math.random() * 800)}`;
    const newBatch: PayoutBatch = {
      id: `po-dyn-${Date.now()}`,
      payoutCode: code,
      organizationId: payload.organizationId,
      eventId: payload.eventId,
      periodLabel: payload.periodLabel,
      scheduledDate: payload.scheduledDate,
      grossSucceededSatang: payload.netPayoutSatang,
      deductedRefundSatang: 0,
      deductedOrganizerFeeSatang: 0,
      netPayoutSatang: payload.netPayoutSatang,
      status: 'scheduled',
    };

    setSys((prev) => ({
      ...prev,
      payouts: [newBatch, ...prev.payouts],
    }));

    appendAudit(
      payload.organizationId,
      `สร้างรอบโอนยอดนำส่งใหม่ (${code})`,
      payload.periodLabel,
      payload.eventId
    );
    void syncApi('POST', '/api/admin/payouts', {
      ...payload,
      id: newBatch.id,
      payoutCode: code,
    });
  };

  const handleAdminResolveOrForceRefund = (
    regId: string,
    decision: 'approve_succeed' | 'reject' | 'admin_force_refund',
    reason: string
  ) => {
    if (decision === 'approve_succeed' || decision === 'reject') {
      handleResolveRefundRequest(regId, decision, `[Platform Owner] ${reason}`);
      return;
    }
    const target = sys.registrations.find((r) => r.id === regId);
    if (!target) return;

    setSys((prev) => ({
      ...prev,
      registrations: prev.registrations.map((r) =>
        r.id === regId
          ? {
            ...r,
            registrationStatus: 'cancelled',
            refundStatus: 'succeeded',
            refundedAt: '2026-11-17T13:45:00+07:00',
            snapshotRefundedSatang: r.snapshotBaseSatang,
            refundReason: `[Platform Exception] ${reason}`,
          }
          : r
      ),
    }));

    appendAudit(
      target.organizationId,
      `ผู้ดูแลแพลตฟอร์มสั่งคืนเงินกรณีพิเศษ (${target.regCode})`,
      reason,
      target.eventId
    );
    void syncApi('POST', `/api/admin/registrations/${regId}/force-refund`, {
      decision,
      reason,
    });
  };

  const handleAdminUpdateUserAccess = (
    targetUserId: string,
    action:
      | { kind: 'verify_email' }
      | { kind: 'toggle_platform_admin' }
      | { kind: 'grant_org_role'; organizationId: string; role: OrgRole }
      | { kind: 'revoke_org_role'; organizationId: string }
  ) => {
    const targetUser = sys.users.find((u) => u.id === targetUserId);
    if (!targetUser) return;

    setSys((prev) => ({
      ...prev,
      users: prev.users.map((u) => {
        if (u.id !== targetUserId) return u;
        if (action.kind === 'verify_email') {
          return {
            ...u,
            contactEmail: u.contactEmail ?? `${u.code.toLowerCase()}@verified.local`,
            emailVerified: true,
          };
        }
        if (action.kind === 'toggle_platform_admin') {
          return {
            ...u,
            isPlatformAdmin: !u.isPlatformAdmin,
          };
        }
        if (action.kind === 'grant_org_role') {
          const rest = u.memberships.filter(
            (m) => m.organizationId !== action.organizationId
          );
          return {
            ...u,
            memberships: [
              ...rest,
              { organizationId: action.organizationId, role: action.role },
            ],
          };
        }
        return {
          ...u,
          memberships: u.memberships.filter(
            (m) => m.organizationId !== action.organizationId
          ),
        };
      }),
    }));

    appendAudit(
      action.kind === 'grant_org_role' || action.kind === 'revoke_org_role'
        ? action.organizationId
        : 'PLATFORM-HQ',
      `ปรับสิทธิ์บัญชีผู้ใช้ ${targetUser.fullNameTh} (${targetUser.code})`,
      action.kind
    );
    void syncApi('PATCH', `/api/admin/users/${targetUserId}/access`, { action });
  };

  // Platform Owner tools live only in the separate console; on the public site the same account
  // is an ordinary runner / organizer member (the server enforces the same split)
  const isPlatformOwner = isAdminApp && Boolean(currentUser?.isPlatformAdmin);
  const orgRoleMembership = currentUser?.memberships.find((m) => m.organizationId === activeOrgId);
  const orgRoleLabel = isPlatformOwner ? 'Platform Owner' : orgRoleMembership ? ORG_ROLE_SHORT[orgRoleMembership.role] : '';
  const hasOrganizerAccess = Boolean(
    currentUser && (currentUser.memberships.length > 0 || isPlatformOwner)
  );
  // the editor page: an event of one of this account's organizations (or the Platform Owner console);
  // editing needs the owner / event manager role for that event, the server checks it again
  const editorEvent = editor ? sys.events.find((e) => e.id === editor.eventId) : undefined;
  const editorMembership = editorEvent ? currentUser?.memberships.find((m) => m.organizationId === editorEvent.organizationId) : undefined;
  const editorOpen = surface === 'organizer' && !!editor && !!editorEvent && hasOrganizerAccess && (!!editorMembership || isPlatformOwner);
  const editorPartToUrl = useCallback(
    (part: 'page' | 'form') => {
      if (!editor) return;
      pushUrl(`/organizer/events/${encodeURIComponent(editor.eventId)}/editor${part === 'form' ? '?part=form' : ''}`, true);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor?.eventId]
  );

  useEffect(() => {
    if (isAdminApp && surface !== 'platform_admin' && surface !== 'organizer') {
      setSurface('platform_admin');
    }
    if (!isAdminApp && surface === 'platform_admin') {
      setSurface('customer');
      setCustomerSubView('directory');
      pushUrl('/', true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdminApp, surface]);

  const handleAdminLogin = async (email: string, password: string): Promise<string | null> => {
    const res = await syncApi('POST', '/api/auth/login', { email, password });
    return res.ok ? null : res.error ?? tx('เข้าสู่ระบบไม่สำเร็จ กรุณาลองอีกครั้ง');
  };
  // the name in the top bar and the account menu: English first + last name from the runner
  // profile in both languages (user request 24 Nov 2026), then the account's English name,
  // then the Thai name
  const currentUserNameEn = currentUser
    ? [currentUser.runnerProfile?.firstNameEn, currentUser.runnerProfile?.lastNameEn]
      .map((x) => (x ?? '').trim())
      .filter(Boolean)
      .join(' ') ||
    currentUser.fullNameEn ||
    currentUser.fullNameTh
    : '';
  const currentUserDisplayName = currentUserNameEn;
  const currentUserAvatarUrl = currentUser?.runnerProfile?.avatarDataUrl ?? '';
  const currentUserCompletion = currentUser
    ? evaluatePersonalInfoCompletion(currentUser)
    : null;

  const latestPrivacyAck = currentUser
    ? [...(currentUser.consents ?? [])].reverse().find((c) => c.type === 'privacy')
    : undefined;
  const accountNeedsPrivacyAck = Boolean(
    currentUser && latestPrivacyAck?.version !== PRIVACY_NOTICE_VERSION
  );
  // signed in after accepting at the navbar: store it on the account (once per version)
  const pdpaRecording = useRef(false);
  useEffect(() => {
    if (!accountNeedsPrivacyAck || !hasSessionPdpaAck() || pdpaRecording.current) return;
    pdpaRecording.current = true;
    // the sign-in request may still be on its way (no session cookie yet): retry a few times
    let cancelled = false;
    void (async () => {
      for (let attempt = 0; attempt < 5 && !cancelled; attempt += 1) {
        const res = await syncApi('POST', '/api/account/consents', {
          type: 'privacy',
          version: PRIVACY_NOTICE_VERSION,
        });
        if (res.ok) break;
        await new Promise((r) => window.setTimeout(r, 800 * (attempt + 1)));
      }
      pdpaRecording.current = false;
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountNeedsPrivacyAck, currentUser?.id]);

  return (
    <div
      className={`app-root ${surface === 'organizer' || surface === 'platform_admin' ? 'is-backoffice' : 'is-public'
        } ${isPagePreviewUrl() || isFormPreviewUrl() ? 'is-embed' : ''}`}
    >
      <PrivacyNoticeModal
        open={pdpaGateOpen}
        mode="signin"
        onAccept={() => {
          rememberPdpaAck();
          setPdpaGateOpen(false);
          navigateLogin('signin');
        }}
        onCancel={() => setPdpaGateOpen(false)}
      />
      {isAdminApp && (
        <header className="global-topbar admin-topbar">
          <div className="brand-lockup">
            <span className="brand-home-btn">
              <span className="brand-rabbit-mark" aria-hidden="true" />
              <strong className="brand-name">{tx('กระต่าย')}</strong>
            </span>
            <span className="admin-topbar-tag">{tx('ศูนย์ควบคุมผู้ดูแลแพลตฟอร์ม')}</span>
          </div>
          {currentUser && (
            <>
              <nav className="global-surface-nav" aria-label={tx('เมนูศูนย์ควบคุม')}>
                <button
                  type="button"
                  className={`surface-switch-btn ${surface === 'platform_admin' ? 'active' : ''}`}
                  aria-current={surface === 'platform_admin' ? 'page' : undefined}
                  onClick={() => navigatePlatformAdmin()}
                >
                  <IconShield size={15} />
                  <span>{tx('ศูนย์ควบคุม')}</span>
                </button>
                {surface === 'organizer' && (
                  <span className="surface-switch-btn active" aria-current="page">
                    <IconBuilding size={15} />
                    <span>{tx('ตรวจพื้นที่ผู้จัด')}</span>
                  </span>
                )}
              </nav>
            </>
          )}
          <div className="topbar-user-actions">
            <button
              type="button"
              className="theme-switch admin-theme-switch"
              aria-pressed={theme === 'line'}
              onClick={toggleTheme}
              title={tx('ธีม LINE (โหมดมืด สีเขียว)')}
              aria-label={tx('ธีม LINE')}
            >
              <IconSunMoon size={15} />
            </button>
            {currentUser && (
              <>
                <span className="admin-topbar-user">{currentUser.fullNameTh}</span>
                <button type="button" className="btn-ghost-sm admin-topbar-logout" onClick={handleLogout}>
                  {tx('ออกจากระบบ')}
                </button>
              </>
            )}
          </div>
        </header>
      )}

      {/* PRODUCTION ROLE-BASED TOP HEADER */}
      {!isAdminApp && (
        <header
          className={`global-topbar${surface === 'organizer' ? ' is-organizer' : ''}`}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setShowMobileMenu(false);
              setShowProfileMenu(false);
            }
          }}
        >
          <div className="brand-lockup">
            {/* in the organizer pages the logo goes to the organization's event list, not the
                runners' home page (2 Dec 2026, user request) */}
            <button
              type="button"
              className="brand-home-btn"
              title={surface === 'organizer' && currentUser ? tx('งานทั้งหมด') : undefined}
              onClick={() => {
                if (surface === 'organizer' && currentUser) {
                  if (editor) leaveEditor();
                  setShowMobileMenu(false);
                  setActiveEventId(null);
                  setActiveOrgSection('org_events');
                  return;
                }
                navigateCustomer('directory', null);
              }}
            >
              <span className="brand-rabbit-mark" aria-hidden="true" />
              <strong className="brand-name">{tx('กระต่าย')}</strong>
            </button>
            {/* which side this is, in words (2 Dec 2026, user picked option B: a badge, plus a mint
                line under the organizer bar in organizer-nav.css) */}
            {surface === 'organizer' && currentUser && <span className="topbar-side-badge">{tx('ระบบผู้จัด')}</span>}
          </div>

          {/* organizer pages: organization / event / tabs / search sit here instead of the runner
              links (one bar, option A approved 30 Nov 2026); the runner links are in the account menu */}
          {surface === 'organizer' && currentUser ? (
            <div className="orgbar-slot" ref={setOrgBarHost} />
          ) : (
            <nav className="global-surface-nav" aria-label={tx("เมนูหลักของแพลตฟอร์ม")}>
              <button
                type="button"
                className={`surface-switch-btn ${surface === 'customer' &&
                  (customerSubView === 'directory' ||
                    customerSubView === 'event_detail')
                  ? 'active'
                  : ''
                  }`}
                onClick={() => navigateCustomer('directory', null)}
              >
                <IconFlag size={15} />
                <span>{tx("ค้นหางานวิ่ง")}</span>
              </button>

              <button
                type="button"
                className={`surface-switch-btn ${surface === 'customer' && customerSubView === 'calendar'
                  ? 'active'
                  : ''
                  }`}
                onClick={() => navigateCustomer('calendar')}
              >
                <IconCalendar size={15} />
                <span>{tx("ปฏิทินงานวิ่ง")}</span>
              </button>

              {/* members of an organizer team switch to their side from here (2 Dec 2026, option B) */}
              {currentUser && currentUser.memberships.length > 0 && (
                <button type="button" className="surface-switch-btn" onClick={() => navigateOrganizer()}>
                  <IconBuilding size={15} />
                  <span>{tx('ระบบผู้จัด')}</span>
                </button>
              )}

              {/* VISIBLE ONLY WHEN LOGGED IN AS PLATFORM OWNER */}
              {isPlatformOwner && (
                <button
                  type="button"
                  className={`surface-switch-btn ${surface === 'platform_admin' ? 'active' : ''
                    }`}
                  onClick={() => navigatePlatformAdmin()}
                >
                  <IconShield size={15} />
                  <span>{tx("จัดการแพลตฟอร์ม")}</span>
                </button>
              )}
            </nav>
          )}

          <div className="topbar-user-actions">
            {/* back to the runners' site, in sight on wide screens (it is in the account menu too) */}
            {surface === 'organizer' && currentUser && (
              <button type="button" className="topbar-site-link" onClick={() => navigateCustomer('directory', null)}>
                {tx('ดูหน้าเว็บนักวิ่ง')}
              </button>
            )}
            {surface !== 'organizer' && (
              <>
                <LangSwitch lang={lang} setLang={setLang} />
                <button
                  type="button"
                  className="theme-switch"
                  aria-pressed={theme === 'line'}
                  onClick={toggleTheme}
                  title={tx('ธีม LINE (โหมดมืด สีเขียว)')}
                  aria-label={tx('ธีม LINE')}
                >
                  <IconSunMoon size={15} />
                </button>
                {currentUser && (
                  <NotificationBell
                    userId={currentUser.id}
                    events={sys.events}
                    follows={sys.eventFollows ?? []}
                    onOpenEvent={(eventId) => navigateCustomer('event_detail', eventId, 'info_results')}
                  />
                )}
              </>
            )}
            {!currentUser ? (
              // on the sign-in page the button would only point at the page itself (1 Dec 2026, user
              // request "ซ่อนปุ่มเข้าสู่ระบบตอนอยู่หน้า login"); the form's own button is the one to press
              surface === 'auth' ? null : (
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  if (hasSessionPdpaAck()) navigateLogin('signin');
                  else setPdpaGateOpen(true);
                }}
              >
                <IconLock size={14} />
                <span>{tx("เข้าสู่ระบบ")}</span>
              </button>
              )
            ) : (
              <div className="profile-menu-wrap" ref={profileMenuRef}>
                <button
                  type="button"
                  className={`btn-account-pill ${showProfileMenu || surface === 'account_security' || surface === 'runner_profile'
                    ? 'active'
                    : ''
                    }`}
                  aria-expanded={showProfileMenu}
                  aria-label={txf('บัญชีของ {0}', currentUserDisplayName)}
                  onClick={() => {
                    // phones and tablets (where the menu button shows and this button is just
                    // the avatar): it opens the profile page; the menu button holds the rest
                    // (27 Nov 2026, user request)
                    if (window.matchMedia('(max-width: 67.5rem)').matches) {
                      setShowProfileMenu(false);
                      setShowMobileMenu(false);
                      navigateRunnerProfile('personal');
                      return;
                    }
                    setShowMobileMenu(false);
                    setShowProfileMenu((v) => !v);
                  }}
                >
                  <span className="runner-avatar-frame xs" aria-hidden="true">
                    {currentUserAvatarUrl ? (
                      <img
                        src={currentUserAvatarUrl}
                        alt=""
                        className="runner-avatar-img"
                      />
                    ) : (
                      <DefaultAvatarImg />
                    )}
                  </span>
                  <span className="btn-account-pill-name">
                    {currentUserDisplayName}
                  </span>
                  <IconChevronDown size={14} className="btn-account-pill-chevron" />
                </button>

                {showProfileMenu && (
                  <div
                    className="profile-dropdown"
                    role="menu"
                    aria-label={tx("เมนูบัญชีผู้ใช้งาน")}
                  >
                    <div className="profile-dropdown-head">
                      <div className="runner-avatar-frame sm" aria-hidden="true">
                        {currentUserAvatarUrl ? (
                          <img
                            src={currentUserAvatarUrl}
                            alt=""
                            className="runner-avatar-img"
                          />
                        ) : (
                          <DefaultAvatarImg />
                        )}
                      </div>
                      <div className="profile-dropdown-identity">
                        <strong>{currentUserNameEn}</strong>
                        <div className="muted-inline profile-dropdown-email">
                          {currentUser.contactEmail ??
                            tx("เข้าใช้งานผ่าน LINE (ยังไม่ได้ผูกอีเมล)")}
                        </div>
                      </div>
                    </div>

                    {/* two groups: the runner's own account, then the organizer system
                        (26 Nov 2026, user request: keep them apart) */}
                    {surface === 'organizer' && (
                      <>
                        {orgRoleLabel && (
                          <div className="profile-menu-role">
                            <IconShield size={14} />
                            <span>{tx(orgRoleLabel)}</span>
                          </div>
                        )}
                        <div className="profile-menu-group" role="group" aria-labelledby="pm-view-h">
                          <span id="pm-view-h" className="profile-menu-group-label">{tx("การแสดงผล")}</span>
                          {/* language and theme on one row, the same pair as the runner site's top
                              bar (30 Nov 2026, user request "ย้าย layout ให้อยู่ใน row เดียวกัน") */}
                          {/* no words: the language on the left, the theme on the right (30 Nov 2026,
                              user request "เอา text ออก และย้ายภาษาไปอยู่ใน column ซ้าย") */}
                          <div className="profile-menu-item profile-menu-setting">
                            <LangSwitch lang={lang} setLang={setLang} />
                            <button
                              type="button"
                              className="theme-switch"
                              aria-pressed={theme === 'line'}
                              onClick={toggleTheme}
                              title={tx('ธีม LINE (โหมดมืด สีเขียว)')}
                              aria-label={tx('ธีม LINE')}
                            >
                              <IconSunMoon size={15} />
                            </button>
                          </div>
                        </div>
                        <div className="profile-menu-group" role="group" aria-labelledby="pm-site-h">
                          <span id="pm-site-h" className="profile-menu-group-label">{tx("หน้าเว็บนักวิ่ง")}</span>
                          <button type="button" role="menuitem" className="profile-menu-item" onClick={() => navigateCustomer('directory', null)}>
                            <IconSearch size={16} />
                            <span>{tx("ค้นหางานวิ่ง")}</span>
                          </button>
                          <button type="button" role="menuitem" className="profile-menu-item" onClick={() => navigateCustomer('calendar')}>
                            <IconCalendar size={16} />
                            <span>{tx("ปฏิทินงานวิ่ง")}</span>
                          </button>
                        </div>
                      </>
                    )}
                    <div className="profile-menu-group" role="group" aria-labelledby="pm-runner-h">
                      <span id="pm-runner-h" className="profile-menu-group-label">{tx("บัญชีนักวิ่ง")}</span>
                      {currentUserCompletion && (
                        <button
                          type="button"
                          className={`profile-completion-status ${currentUserCompletion.isComplete
                            ? 'is-complete'
                            : 'is-warning'
                            }`}
                          onClick={() => navigateRunnerProfile('personal')}
                        >
                          <ProfileCompletionStatusText
                            isComplete={currentUserCompletion.isComplete}
                            pct={currentUserCompletion.pct}
                          />
                          <span className="profile-completion-status-meter" aria-hidden="true">
                            <span
                              style={{ width: `${currentUserCompletion.pct}%` }}
                            />
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        className="profile-menu-item"
                        onClick={() => navigateRunnerProfile('personal')}
                      >
                        <IconUsers size={15} />
                        <span>{tx("บัญชีของฉัน")}</span>
                      </button>

                      <button
                        type="button"
                        className="profile-menu-item"
                        onClick={() => navigateRunnerProfile('following')}
                      >
                        <IconHeart size={15} />
                        <span>{tx("งานที่ติดตาม")}</span>
                      </button>

                      <button
                        type="button"
                        className="profile-menu-item"
                        onClick={() => navigateCustomer('my_orders')}
                      >
                        <IconHistory size={15} />
                        <span>{tx("ประวัติการสมัคร & การสั่งซื้อ")}</span>
                      </button>
                    </div>

                    {/* organizer members (and the platform owner) reach the organizer system from here;
                        hidden while already in it (30 Nov 2026, user request) */}
                    {hasOrganizerAccess && surface !== 'organizer' && (
                      <div className="profile-menu-group" role="group" aria-labelledby="pm-org-h">
                        <span id="pm-org-h" className="profile-menu-group-label">{tx("ระบบผู้จัดงาน")}</span>
                        <button
                          type="button"
                          className="profile-menu-item"
                          onClick={() => navigateOrganizer()}
                        >
                          <IconSwitch size={15} />
                          <span>{tx("เข้าสู่ระบบผู้จัดงาน")}</span>
                        </button>
                        {/* the organization list was dropped (26 Nov 2026, user request); orgs are picked inside the organizer system */}
                      </div>
                    )}

                    {isPlatformOwner && (
                      <div className="profile-menu-group" role="group" aria-labelledby="pm-platform-h">
                        <span id="pm-platform-h" className="profile-menu-group-label">{tx("แพลตฟอร์ม")}</span>
                        <button
                          type="button"
                          className="profile-menu-item"
                          onClick={() => navigatePlatformAdmin()}
                        >
                          <IconShield size={15} />
                          <span>{tx("ศูนย์ควบคุมผู้ดูแลแพลตฟอร์ม")}</span>
                        </button>
                      </div>
                    )}

                    <div className="profile-menu-divider" />

                    <button
                      type="button"
                      className="profile-menu-item profile-logout-btn"
                      onClick={handleLogout}
                    >
                      <IconLock size={15} />
                      <span>{tx("ออกจากระบบ")}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* MOBILE HAMBURGER BUTTON (Option 1 — visible only on <= 67.5rem) */}
            <button
              type="button"
              className={`mobile-hamburger-btn ${showMobileMenu ? 'is-open' : ''}`}
              aria-expanded={showMobileMenu}
              aria-controls="mobile-primary-drawer"
              aria-label={
                showMobileMenu ? tx("ปิดเมนูนำทาง") : tx("เปิดเมนูนำทาง")
              }
              onClick={() => {
                setShowProfileMenu(false);
                setShowMobileMenu((v) => !v);
              }}
            >
              {showMobileMenu ? <IconClose size={18} /> : <IconMenu size={18} />}
            </button>
          </div>

          {/* MOBILE SLIDE-DOWN DRAWER + BACKDROP (Option 1) */}
          {showMobileMenu && (
            <>
              <button
                type="button"
                className="mobile-nav-backdrop"
                aria-label={tx("ปิดเมนูนำทาง")}
                tabIndex={-1}
                onClick={() => setShowMobileMenu(false)}
              />
              <div
                id="mobile-primary-drawer"
                className="mobile-nav-drawer"
                role="dialog"
                aria-label={tx("เมนูหลักของแพลตฟอร์ม")}
              >
                {/* who is signed in, with the profile meter (the account menu's head, which
                    phones no longer open separately) */}
                {currentUser && (
                  <div className="mobile-drawer-account">
                    <div className="profile-dropdown-head">
                      <div className="runner-avatar-frame sm" aria-hidden="true">
                        {currentUserAvatarUrl ? (
                          <img src={currentUserAvatarUrl} alt="" className="runner-avatar-img" />
                        ) : (
                          <DefaultAvatarImg />
                        )}
                      </div>
                      <div className="profile-dropdown-identity">
                        <strong>{currentUserNameEn}</strong>
                        <div className="muted-inline profile-dropdown-email">
                          {currentUser.contactEmail ?? tx("เข้าใช้งานผ่าน LINE (ยังไม่ได้ผูกอีเมล)")}
                        </div>
                      </div>
                    </div>
                    {currentUserCompletion && (
                      <button
                        type="button"
                        className={`profile-completion-status ${currentUserCompletion.isComplete ? 'is-complete' : 'is-warning'}`}
                        onClick={() => navigateRunnerProfile('personal')}
                      >
                        <ProfileCompletionStatusText
                          isComplete={currentUserCompletion.isComplete}
                          pct={currentUserCompletion.pct}
                        />
                        <span className="profile-completion-status-meter" aria-hidden="true">
                          <span style={{ width: `${currentUserCompletion.pct}%` }} />
                        </span>
                      </button>
                    )}
                  </div>
                )}
                <nav className="mobile-drawer-links" aria-label={tx("เมนูหลักของแพลตฟอร์ม")}>
                  <button
                    type="button"
                    className={`mobile-drawer-link ${surface === 'customer' &&
                        (customerSubView === 'directory' ||
                          customerSubView === 'event_detail')
                        ? 'active'
                        : ''
                      }`}
                    onClick={() => navigateCustomer('directory', null)}
                  >
                    <span className="mobile-drawer-link-label">
                      <IconFlag size={16} />
                      <span>{tx("ค้นหางานวิ่ง")}</span>
                    </span>
                    {surface === 'customer' &&
                      (customerSubView === 'directory' ||
                        customerSubView === 'event_detail') && (
                        <span className="mobile-drawer-dot" aria-hidden="true" />
                      )}
                  </button>

                  <button
                    type="button"
                    className={`mobile-drawer-link ${surface === 'customer' && customerSubView === 'calendar'
                        ? 'active'
                        : ''
                      }`}
                    onClick={() => navigateCustomer('calendar')}
                  >
                    <span className="mobile-drawer-link-label">
                      <IconCalendar size={16} />
                      <span>{tx("ปฏิทินงานวิ่ง")}</span>
                    </span>
                    {surface === 'customer' && customerSubView === 'calendar' && (
                      <span className="mobile-drawer-dot" aria-hidden="true" />
                    )}
                  </button>

                  {currentUser && (
                    <>
                      <span className="mobile-drawer-group-label">{tx("บัญชีนักวิ่ง")}</span>
                      <button
                        type="button"
                        className={`mobile-drawer-link ${surface === 'runner_profile' ? 'active' : ''
                          }`}
                        onClick={() => navigateRunnerProfile('personal')}
                      >
                        <span className="mobile-drawer-link-label">
                          <IconUsers size={16} />
                          <span>{tx("บัญชีของฉัน")}</span>
                        </span>
                        {surface === 'runner_profile' && (
                          <span className="mobile-drawer-dot" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        className={`mobile-drawer-link ${surface === 'customer' && customerSubView === 'my_orders' ? 'active' : ''
                          }`}
                        onClick={() => navigateCustomer('my_orders')}
                      >
                        <span className="mobile-drawer-link-label">
                          <IconHistory size={16} />
                          <span>{tx("ประวัติการสมัคร & การสั่งซื้อ")}</span>
                        </span>
                        {surface === 'customer' && customerSubView === 'my_orders' && (
                          <span className="mobile-drawer-dot" aria-hidden="true" />
                        )}
                      </button>

                      {/* "ตั้งค่าบัญชี" removed here too, as in the desktop account menu (25 Nov 2026) */}
                    </>
                  )}

                  {/* hidden while already in the organizer system (30 Nov 2026, user request) */}
                  {hasOrganizerAccess && surface !== 'organizer' && (
                    <>
                    <span className="mobile-drawer-group-label">{tx("ระบบผู้จัดงาน")}</span>
                    <button
                      type="button"
                      className="mobile-drawer-link"
                      onClick={() => navigateOrganizer()}
                    >
                      <span className="mobile-drawer-link-label">
                        <IconSwitch size={16} />
                        <span>{tx("เข้าสู่ระบบผู้จัดงาน")}</span>
                      </span>
                    </button>
                    </>
                  )}

                  {isPlatformOwner && (
                    <>
                    <span className="mobile-drawer-group-label">{tx("แพลตฟอร์ม")}</span>
                    <button
                      type="button"
                      className={`mobile-drawer-link ${surface === 'platform_admin' ? 'active' : ''
                        }`}
                      onClick={() => navigatePlatformAdmin()}
                    >
                      <span className="mobile-drawer-link-label">
                        <IconShield size={16} />
                        <span>{tx("จัดการแพลตฟอร์ม")}</span>
                      </span>
                      {surface === 'platform_admin' && (
                        <span className="mobile-drawer-dot" aria-hidden="true" />
                      )}
                    </button>
                    </>
                  )}
                </nav>

                <div className="mobile-drawer-footer">
                  <LangSwitch lang={lang} setLang={setLang} />
                  {/* same round switch as the desktop bar (26 Nov 2026, user request) */}
                  <button
                    type="button"
                    className="theme-switch"
                    aria-pressed={theme === 'line'}
                    onClick={toggleTheme}
                    title={tx('ธีม LINE (โหมดมืด สีเขียว)')}
                    aria-label={tx('ธีม LINE')}
                  >
                    <IconSunMoon size={15} />
                  </button>

                  {/* "สมัครสมาชิกใหม่ (Register)" removed from the drawer (1 Dec 2026, user request);
                      signing up stays on the sign-in page */}
                  {currentUser && (
                    <button
                      type="button"
                      className="mobile-drawer-logout-btn"
                      onClick={handleLogout}
                    >
                      <IconLock size={14} />
                      <span>{tx("ออกจากระบบ")}</span>
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </header>
      )}

      {/* console: sign in first */}
      {isAdminApp && !currentUser ? (
        apiBootstrapped ? <AdminLogin onSubmit={handleAdminLogin} /> : null
      ) : (
        <>
          {/* ACTIVE SURFACE */}
          {surface === 'customer' && (
            <CustomerPortalView
              subView={customerSubView}
              selectedEventId={selectedPublicEventId}
              initialEventTab={initialEventTab}
              events={sys.events}
              organizations={sys.organizations}
              registrations={sys.registrations}
              merchOrders={sys.merchOrders}
              platformProfileConfig={
                sys.platformProfileConfig ?? DEFAULT_PLATFORM_PROFILE_CONFIG
              }
              currentUser={currentUser}
              onNavigate={navigateCustomer}
              onRequireLoginWithIntent={(intent) => {
                setReturnIntent(intent);
                navigateLogin('signin');
              }}
              onOpenAccountSecurity={navigateAccountSecurity}
              onOpenRunnerProfile={() => navigateRunnerProfile('personal')}
              onSaveProfilePatch={(patch) => handleSaveRunnerProfile(patch)}
              onOpenOrganizerDashboard={(orgId, evId) =>
                navigateOrganizer(orgId, evId)
              }
              onCreateRegistrationAndOptionalAddon={
                handleCreateRegistrationAndAddon
              }
              onCheckoutMerchCart={handleCheckoutMerchCart}
              onPayHeldRegistration={handlePayHeldRegistration}
              onCancelHeldRegistration={handleCancelHeldRegistration}
              followedEventIds={(sys.eventFollows ?? []).map((f) => f.eventId)}
              onToggleFollow={handleToggleFollow}
            />
          )}

          {surface === 'auth' && (
            <AuthScreen
              users={sys.users}
              returnIntent={returnIntent}
              initialTab={authInitialTab}
              onAuthenticated={handleAuthenticated}
              sandboxAuthEnabled={sandboxTools}
              onPasswordLogin={handlePasswordLogin}
              onRegisterEmailUser={handleRegisterEmailUser}
              onRegisterSocialUser={handleRegisterSocialUser}
              onSubmitOrganizerOnboarding={handleSubmitOrganizerOnboarding}
              onNavigateExploreEvents={() => navigateCustomer('directory', null)}
              onNavigateRunnerDashboard={() => navigateRunnerProfile('personal')}
              onNavigateOrganizerWorkspace={(orgId) =>
                navigateOrganizer(orgId, null)
              }
            />
          )}

          {(surface === 'runner_profile' || surface === 'account_security') &&
            currentUser && (
              <RunnerProfileView
                user={currentUser}
                events={sys.events}
                registrations={sys.registrations}
                organizations={sys.organizations}
                invitations={sys.invitations}
                platformProfileConfig={
                  sys.platformProfileConfig ?? DEFAULT_PLATFORM_PROFILE_CONFIG
                }
                initialTab={
                  surface === 'account_security' ? 'security' : profileInitialTab
                }
                onSaveProfile={handleSaveRunnerProfile}
                onOpenEmailVerifyPage={(email) => {
                  setPendingVerifyEmail(email);
                  setProfileInitialTab('security');
                  setSurface('verify_email');
                  pushUrl(`/verify-email?email=${encodeURIComponent(email)}`);
                }}
                onSaveContactEmail={handleSaveContactEmail}
                verifiedEmailNotice={verifiedEmailNotice}
                onClearVerifiedEmailNotice={() => setVerifiedEmailNotice(null)}
                onSetOrChangePassword={handleSetOrChangePassword}
                onRequestPasswordCode={handleRequestPasswordCode}
                onVerifyPasswordCode={handleVerifyPasswordCode}
                onLinkProvider={handleLinkProvider}
                onUnlinkProvider={handleUnlinkProvider}
                onRevokeOtherSessions={handleRevokeOtherSessions}
                onRevokeSession={handleRevokeSession}
                onSetMarketingConsent={handleSetMarketingConsent}
                onAcceptTeamInvitation={handleAcceptTeamInvitation}
                onApplyNewOrganizerOrg={handleApplyNewOrganizerOrg}
                onEnterOrganizerOrg={(orgId) => navigateOrganizer(orgId, null)}
                onManageAccountStatus={handleManageAccountStatus}
                onNavigateDiscoverEvents={() => navigateCustomer('directory', null)}
                onNavigateEventDetail={(eventId) =>
                  navigateCustomer('event_detail', eventId, 'info_results')
                }
                onPersonalDirtyChange={handlePersonalDirtyChange}
                discardSignal={personalDiscardSeq}
                followedEventIds={(sys.eventFollows ?? []).map((f) => f.eventId)}
                onToggleFollow={handleToggleFollow}
              />
            )}

          {FEATURES.emailVerification && surface === 'verify_email' && currentUser && (
            <EmailOtpVerifyView
              targetEmail={pendingVerifyEmail || currentUser.contactEmail || ''}
              onVerifyEmailWithOtp={handleVerifyEmailWithOtp}
              onVerifiedSuccess={(verifiedEmail) => {
                setVerifiedEmailNotice(verifiedEmail);
                setProfileInitialTab('security');
                setSurface('runner_profile');
                pushUrl('/profile');
              }}
              onBackToSecurity={() => {
                setProfileInitialTab('security');
                setSurface('runner_profile');
                pushUrl('/profile');
              }}
            />
          )}

          {surface === 'organizer' &&
            currentUser &&
            (hasOrganizerAccess ? (
              <OrganizerDashboardView
                topBarHost={orgBarHost}
                // one editor per selected event: its layer menu is the left bar on every page of the
                // event, and it fills the main area while open (30 Nov 2026, user request "รวมเป็นตัวเดียว")
                editorOpen={editorOpen}
                studioView={(eventId, treeHost) => {
                  const ev = sys.events.find((e) => e.id === eventId);
                  if (!ev) return null;
                  const m = currentUser.memberships.find((x) => x.organizationId === ev.organizationId);
                  const assigned = !m?.assignedEventIds?.length || m.assignedEventIds.includes(ev.id);
                  if (!isPlatformOwner && (!m || m.role === 'staff' || !assigned)) return null;
                  const canEditEv = !!m && (m.role === 'owner' || m.role === 'event_manager') && assigned;
                  const open = editorOpen && editor?.eventId === ev.id;
                  return (
                    <EventStudio
                      key={ev.id}
                      event={ev}
                      canEdit={canEditEv}
                      view={open ? 'full' : 'tree'}
                      startPart={editor?.eventId === ev.id ? editor.part : 'page'}
                      startSel={editor?.eventId === ev.id ? editor.focus : undefined}
                      focus={editor?.eventId === ev.id && editor.n ? { part: editor.part, key: editor.focus, n: editor.n } : null}
                      onRequestOpen={(part) => openEditor(ev.id, part)}
                      dataActions={{
                        saveSetup: (payload) => handleSaveEventSetup(ev.id, payload),
                        saveShippingFee: async (satang) => {
                          const res = await syncApi('PATCH', `/api/events/${ev.id}`, { kitShippingFeeSatang: satang });
                          return res.ok ? { ok: true } : { ok: false, error: res.error ?? tx('บันทึกไม่สำเร็จ') };
                        },
                        saveFeeBearer: (policy) => handleUpdateFeeBearerPolicy(ev.id, policy),
                        librarySets: sys.organizations.find((o) => o.id === ev.organizationId)?.sizeSets ?? [],
                        saveShirtSets: (sets) => handleSaveEventShirtSets(ev.id, sets),
                        saveFinisherSets: (sets) => handleSaveFinisherSets(ev.id, sets),
                        manageLibrary: {
                          orgName: sys.organizations.find((o) => o.id === ev.organizationId)?.nameTh ?? '',
                          events: sys.events.filter((e) => e.organizationId === ev.organizationId),
                          platformSizes: (sys.platformProfileConfig ?? DEFAULT_PLATFORM_PROFILE_CONFIG).shirtSizes,
                          canEdit: canEditEv,
                          onSave: (sets) => handleSaveOrgSizeSets(ev.organizationId, sets),
                        },
                      }}
                      embedded
                      treeHost={treeHost}
                      answerCounts={(() => {
                        const counts: Record<string, number> = {};
                        for (const r of sys.registrations) {
                          if (r.eventId !== ev.id) continue;
                          for (const [id, v] of Object.entries(r.customAnswers ?? {})) {
                            if (v !== '' && v !== false && v !== undefined && v !== null) counts[id] = (counts[id] ?? 0) + 1;
                          }
                        }
                        return counts;
                      })()}
                      call={(part, action, body) => handleStudioCall(ev.id, part, action, body)}
                      library={libraryFor(ev.id, sys.eventQuestions ?? [])}
                      fieldRequests={(sys.fieldRequests ?? []).filter((r) => r.eventId === ev.id)}
                      requestActions={
                        canEditEv
                          ? {
                              send: async (input) => {
                                const res = await syncApi('POST', `/api/events/${ev.id}/question-requests`, input);
                                return res.ok ? { ok: true } : { ok: false, error: res.error ?? tx('ส่งคำขอไม่สำเร็จ') };
                              },
                              cancel: async (rid) => {
                                const res = await syncApi('POST', `/api/events/${ev.id}/question-requests/${encodeURIComponent(rid)}/cancel`);
                                return res.ok ? { ok: true } : { ok: false, error: res.error ?? tx('ยกเลิกคำขอไม่สำเร็จ') };
                              },
                            }
                          : undefined
                      }
                      onOpenSection={(section) => closeEditor(section as OrgSection)}
                      onExit={() => closeEditor()}
                      onPart={editorPartToUrl}
                    />
                  );
                }}
                currentUser={currentUser}
                organizations={sys.organizations}
                invitations={sys.invitations}
                teamMembers={sys.users
                  .filter((u) => u.memberships.some((m) => m.organizationId === activeOrgId))
                  .map((u) => {
                    const m = u.memberships.find((x) => x.organizationId === activeOrgId)!;
                    return { id: u.id, name: u.fullNameTh, role: m.role, assignedEventIds: m.assignedEventIds, lastLoginAt: u.lastLoginAt };
                  })}
                activeOrgId={activeOrgId}
                activeEventId={activeEventId}
                activeSection={activeOrgSection}
                events={sys.events}
                registrations={sys.registrations}
                merchOrders={sys.merchOrders}
                productionInquiries={sys.productionInquiries}
                payouts={sys.payouts}
                auditLogs={sys.auditLogs}
                simulatedState={simulatedState}
                onClearSimulatedState={() => setSimulatedState('normal')}
                onSelectOrg={(orgId) => {
                  if (editor) leaveEditor();
                  setActiveOrgId(orgId);
                  setActiveEventId(null);
                  setActiveOrgSection('org_overview');
                }}
                onSelectEvent={(evId, targetSec) => {
                  // the page / form menus open the editor itself (the card page in between is gone)
                  if (evId && targetSec && STUDIO_SECTIONS.includes(targetSec)) {
                    openEditor(evId, targetSec === 'evt_form_editor' ? 'form' : 'page');
                    return;
                  }
                  // going anywhere else in the organizer page closes the editor that opened there
                  if (editor) leaveEditor();
                  setActiveEventId(evId);
                  if (targetSec) {
                    setActiveOrgSection(targetSec);
                  } else if (!evId) {
                    setActiveOrgSection('org_overview');
                  }
                }}
                onSelectSection={(sec) => {
                  if (STUDIO_SECTIONS.includes(sec) && activeEventId) {
                    openEditor(activeEventId, sec === 'evt_form_editor' ? 'form' : 'page');
                    return;
                  }
                  if (editor) leaveEditor();
                  setActiveOrgSection(sec);
                }}
                onCreateDraftEvent={handleCreateDraftEvent}
                onSaveEventSetup={handleSaveEventSetup}
                onDuplicateEventWithoutPii={handleDuplicateEventWithoutPii}
                onOpenRegistration={
                  handleOpenRegistration
                }
                onUpdateFeeBearerPolicy={handleUpdateFeeBearerPolicy}
                onAddEventProduct={handleAddEventProduct}
                onSetShowStock={async (eventId, on) => {
                  const res = await syncApi('PATCH', `/api/events/${eventId}`, { showProductStock: on });
                  return res.ok ? { ok: true } : { ok: false, error: res.error ?? tx('บันทึกไม่สำเร็จ') };
                }}
                onCreateEventProductionQuote={handleCreateEventProductionQuote}
                onAssignBibNumber={handleAssignBibNumber}
                onConfirmKitPickup={handleConfirmKitPickup}
                onConfirmMerchHandover={handleConfirmMerchHandover}
                onResolveRefundRequest={handleResolveRefundRequest}
                onCreateSingleUseInvite={handleCreateSingleUseInvite}
                onOpenPublicPreview={(evId) => {
                  if (evId) {
                    navigateCustomer('event_detail', evId, 'register');
                  } else {
                    navigateCustomer('directory', null);
                  }
                }}
                onUpdateEventTotalQuota={handleUpdateEventTotalQuota}
                onToggleEventTotalQuota={handleToggleEventTotalQuota}
                onUpdateEventKitShipping={async (eventId, feeSatang) => {
                  const res = await syncApi('PATCH', `/api/events/${eventId}`, { kitShippingFeeSatang: feeSatang });
                  return { ok: res.ok, error: res.error };
                }}
                onUpdateCategoryQuota={handleUpdateCategoryQuota}
                onUpdateCategoryAgeRules={handleUpdateCategoryAgeRules}
                onOpenEditor={openEditor}
                onUpdateEventMedia={handleUpdateEventMedia}
                platformProfileConfig={
                  sys.platformProfileConfig ?? DEFAULT_PLATFORM_PROFILE_CONFIG
                }
                onUpdateEventShirtConfig={handleUpdateEventShirtConfig}
                onSaveOrgSizeSets={handleSaveOrgSizeSets}
                onSaveEventShirtSets={handleSaveEventShirtSets}
                onSaveShirtImage={handleSaveShirtImage}
                onSaveProductImage={handleSaveProductImage}
                onSaveFinisherSets={handleSaveFinisherSets}
              />
            ) : (
              <main className="customer-container">
                <div className="empty-state-box">
                  <div className="cta-inline-row" style={{ marginBottom: '0.45rem' }}>
                    <span className="status-pill badge-danger">
                      <IconAlert size={14} />
                      <span>{tx("ไม่มีสิทธิ์เข้าถึง")}</span>
                    </span>
                  </div>
                  <h1>{tx("บัญชีนี้ยังไม่ได้สังกัดองค์กรผู้จัดงานวิ่ง")}</h1>
                  <p>
                    {tx("ระบบผู้จัดงานจำกัดเฉพาะสมาชิกที่ได้รับสิทธิ์ในองค์กรผู้จัดเท่านั้น หากคุณได้รับรหัสคำเชิญเข้าทีม หรือต้องการยื่นขอเปิดองค์กรผู้จัดงานใหม่ ดำเนินการต่อได้ที่หน้าบัญชีและความปลอดภัย")}
                  </p>
                  <div className="cta-inline-row">
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => navigateRunnerProfile('organizer')}
                    >
                      <IconBuilding size={15} />
                      <span>{tx("ขอเปิดองค์กรผู้จัดใหม่ / กรอกรหัสคำเชิญ")}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => navigateCustomer('directory', null)}
                    >
                      <span>{tx("กลับหน้าค้นหางานวิ่ง")}</span>
                    </button>
                  </div>
                </div>
              </main>
            ))}

          {surface === 'platform_admin' &&
            currentUser &&
            (isPlatformOwner ? (
              <PlatformAdminView
                currentUser={currentUser}
                activeSection={activePlatformSection}
                onSelectSection={setActivePlatformSection}
                organizations={sys.organizations}
                events={sys.events}
                registrations={sys.registrations}
                merchOrders={sys.merchOrders}
                productionInquiries={sys.productionInquiries}
                payouts={sys.payouts}
                users={sys.users}
                auditLogs={sys.auditLogs}
                formTemplates={sys.formTemplates}
                registrationSteps={sys.registrationSteps}
                globalFields={sys.globalFields}
                conditionalRules={sys.conditionalRules}
                fieldRequests={sys.fieldRequests}
                platformProfileConfig={
                  sys.platformProfileConfig ?? DEFAULT_PLATFORM_PROFILE_CONFIG
                }
                onUpdatePlatformProfileConfig={handleUpdatePlatformProfileConfig}
                onUpsertStep={handleUpsertStep}
                onReorderStep={handleReorderStep}
                onDeleteStep={handleDeleteStep}
                onUpsertGlobalField={handleUpsertGlobalField}
                onAddConditionalRule={handleAddConditionalRule}
                onDeleteConditionalRule={handleDeleteConditionalRule}
                onPublishTemplateVersion={handlePublishTemplateVersion}
                onCreateTemplate={handleCreateTemplate}
                onResolveFieldRequest={handleResolveFieldRequest}
                onReviewOrganization={handleReviewOrganization}
                onGovernEventStatus={handleGovernEventStatus}
                onUpdateProductionInquiry={handleUpdateProductionInquiry}
                onUpdatePayoutBatchStatus={handleUpdatePayoutBatchStatus}
                onCreatePayoutBatch={handleCreatePayoutBatch}
                onAdminResolveOrForceRefund={handleAdminResolveOrForceRefund}
                onAdminUpdateUserAccess={handleAdminUpdateUserAccess}
                onOpenPublicEvent={(evId) =>
                  isAdminApp
                    ? window.open(`${publicSiteOrigin()}/events/${evId}`, '_blank', 'noopener')
                    : navigateCustomer('event_detail', evId, 'register')
                }
                onInspectOrganizerWorkspace={(orgId, evId) =>
                  navigateOrganizer(orgId, evId)
                }
              />
            ) : (
              <main className="customer-container">
                <div className="empty-state-box">
                  <div className="cta-inline-row" style={{ marginBottom: '0.45rem' }}>
                    <span className="status-pill badge-danger">
                      <IconAlert size={14} />
                      <span>{tx("ไม่มีสิทธิ์เข้าถึงส่วนกลางแพลตฟอร์ม")}</span>
                    </span>
                  </div>
                  <h1>{tx("หน้านี้จำกัดเฉพาะผู้ดูแลระบบสูงสุดของแพลตฟอร์ม")}</h1>
                  <p>
                    {tx("บัญชีผู้จัดงานและลูกค้าทั่วไปไม่สามารถเข้าถึงศูนย์อนุมัติกลางของ กระต่าย ได้")}
                  </p>
                  <div className="cta-inline-row">
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => navigateCustomer('directory', null)}
                    >
                      <span>{tx("กลับหน้าค้นหางานวิ่ง")}</span>
                    </button>
                  </div>
                </div>
              </main>
            ))}

        </>
      )}

      {/* Production Minimal Footer with Organizer Onboarding Link + Honest Prototype Notice */}
      {/* not on organizer pages: the work area takes the whole height (30 Nov 2026, user request) */}
      {surface !== 'organizer' && (
        <footer className="minimal-footer">
          <div className="footer-links-group">
            <span>
              <strong>{tx('กระต่าย')}</strong> {tx(" · แพลตฟอร์มงานวิ่งและร้านค้าที่ระลึกประจำงาน")}
            </span>
            {hasOrganizerAccess && !isAdminApp && (
              <button
                type="button"
                className="footer-text-link"
                onClick={() => navigateOrganizer()}
              >
                {tx("เข้าสู่ระบบบริหารผู้จัดงาน")}
              </button>
            )}
          </div>
        </footer>
      )}

      {!apiBootstrapped && bootIsSlow && (
        <MascotLoader fullscreen message={tx('กำลังเตรียมข้อมูลงานวิ่ง…')} />
      )}

      {/* COLLAPSIBLE FLOATING DEV / DEMO SWITCHER BAR (SEPARATED FROM PRODUCTION UI) */}
      {/* Hidden when the server runs without sandbox tools (production) and in the console */}
      {/* Dev / Demo phone view: the same page in a phone-wide frame over the site */}
      {sandboxTools && !isAdminApp && !inDevFrame && devScreen === 'mobile' && (
        <div className="dev-phone-stage" role="region" aria-label={tx("มุมมองมือถือ")}>
          <iframe
            // a new sign-in (another test user) reloads the phone page
            key={currentUserId ?? 'guest'}
            className="dev-phone-frame"
            src={devFrameSrc}
            title={tx("มุมมองมือถือ")}
          />
        </div>
      )}

      {sandboxTools && !isAdminApp && !inDevFrame && (
        <aside
          ref={devDockRef}
          className="dev-demo-dock"
          aria-label={tx("แถบเครื่องมือสำหรับผู้พัฒนาและสลับบัญชีสาธิต")}
        >
          {showDemoTools && (
            /* Dev / Demo tools redesign (27 Nov 2026, user request): plain wording, who you are
               now on top, then four numbered parts: switch user, this page's layout, try a
               situation, reset data */
            <div className="dev-demo-drawer" role="dialog" aria-labelledby="dev-tools-title">
              <div className="dev-drawer-head">
                <div>
                  <strong id="dev-tools-title" className="dev-drawer-title">Dev / Demo</strong>
                  <div className="dev-drawer-sub">{tx("ใช้ตอนพัฒนาเท่านั้น เว็บจริงไม่มีแถบนี้")}</div>
                </div>
                <button
                  type="button"
                  className="dev-icon-btn"
                  aria-label={tx("ปิด Dev / Demo")}
                  onClick={() => setShowDemoTools(false)}
                >
                  <IconClose size={16} />
                </button>
              </div>

              {(() => {
                const now = currentUser ? devRoleOf(currentUser) : null;
                return (
                  <div className="dev-now">
                    {now ? <now.Icon size={20} /> : <IconEye size={20} />}
                    <div>
                      <span className="dev-now-label">{tx("ตอนนี้ใช้งานเป็น")}</span>
                      <strong>
                        {now ? `${tx(now.title)} · ${tx(currentUser!.fullNameTh.split(' ')[0])}` : tx("ผู้เยี่ยมชม (ยังไม่เข้าสู่ระบบ)")}
                      </strong>
                    </div>
                  </div>
                );
              })()}

              <section className="dev-drawer-section" aria-labelledby="dev-sec-user">
                <h3 id="dev-sec-user" className="dev-sec-title">
                  <IconUsers size={15} /> {tx("เปลี่ยนคนที่ใช้งาน")}
                </h3>
                <p className="dev-sec-help">{tx("กดแล้วเข้าระบบเป็นคนนั้นทันที ไม่ต้องใส่รหัส")}</p>
                <button
                  type="button"
                  className={`dev-row ${!currentUser ? 'active' : ''}`}
                  aria-current={!currentUser ? 'true' : undefined}
                  onClick={() => {
                    handleLogout();
                    setShowDemoTools(false);
                  }}
                >
                  <IconEye size={18} />
                  <span className="dev-row-copy">
                    <strong>{tx("ผู้เยี่ยมชม")}</strong>
                    <span>{tx("ยังไม่เข้าสู่ระบบ")}</span>
                  </span>
                  {!currentUser && <IconCheckCircle size={16} />}
                </button>
                {sys.users
                  // no platform admin in the switcher (2 Dec 2026, user request)
                  .filter((u) => u.isDemoPreset && !u.isPlatformAdmin)
                  .map((u) => ({ u, r: devRoleOf(u) }))
                  .sort((x, y) => x.r.order - y.r.order)
                  .map(({ u, r }) => {
                    const isCur = currentUser?.id === u.id;
                    return (
                      <button
                        key={u.id}
                        type="button"
                        className={`dev-row ${isCur ? 'active' : ''}`}
                        aria-current={isCur ? 'true' : undefined}
                        onClick={() => {
                          handleAuthenticated(u, u.memberships[0]?.organizationId);
                          setShowDemoTools(false);
                        }}
                      >
                        <r.Icon size={18} />
                        <span className="dev-row-copy">
                          <strong>{tx(r.title)}</strong>
                          <span>{r.sub}</span>
                        </span>
                        {isCur ? <IconCheckCircle size={16} /> : <IconArrowRight size={14} />}
                      </button>
                    );
                  })}
              </section>

              {/* screen size: the whole window, or the page in a phone-wide frame (28 Nov 2026) */}
              <section className="dev-drawer-section" aria-labelledby="dev-sec-screen">
                <h3 id="dev-sec-screen" className="dev-sec-title">
                  <IconSliders size={15} /> {tx("ขนาดหน้าจอ")}
                </h3>
                <div className="dev-seg" role="radiogroup" aria-labelledby="dev-sec-screen">
                  {(
                    [
                      ['desktop', 'จอคอม', 'desktop'],
                      ['mobile', 'มือถือ', 'mobile-screen'],
                    ] as const
                  ).map(([v, label, icon]) => (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={devScreen === v}
                      className={devScreen === v ? 'is-on' : ''}
                      onClick={() => pickDevScreen(v)}
                    >
                      <FaIcon name={icon} />
                      <span>{tx(label)}</span>
                    </button>
                  ))}
                </div>
              </section>

              {/* Dev / Demo keeps three parts (27 Nov 2026, user request; the souvenir-step template
                  switch went on 28 Nov 2026, the screen size came in the same day): test users,
                  screen size, reset */}
              <section className="dev-drawer-section is-danger" aria-labelledby="dev-sec-reset">
                <h3 id="dev-sec-reset" className="dev-sec-title">
                  <IconAlert size={15} /> {tx("ล้างข้อมูล")}
                </h3>
                <p className="dev-sec-help">{tx("ล้างข้อมูลทดสอบของทุกคนกลับเป็นค่าเริ่มต้น ย้อนกลับไม่ได้")}</p>
                <button
                  type="button"
                  className="dev-reset-btn"
                  onClick={() => {
                    if (window.confirm(tx("ล้างข้อมูลทดสอบของทุกคนกลับเป็นค่าเริ่มต้น? ย้อนกลับไม่ได้"))) {
                      handleResetAllDemoData();
                    }
                  }}
                >
                  {tx("รีเซ็ตข้อมูลทั้งหมด…")}
                </button>
              </section>
            </div>
          )}
          <button
            type="button"
            className="dev-dock-pill"
            aria-expanded={showDemoTools}
            onClick={() => setShowDemoTools((v) => !v)}
          >
            <IconSliders size={15} />
            {/* just the name (27 Nov 2026, user request: "Dev / Demo"); who you are is inside */}
            <span>Dev / Demo</span>
          </button>
        </aside>
      )}
    </div>
  );
};
