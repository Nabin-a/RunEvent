/**
 * Organizer navigation (redesign approved by the user on 24 Nov 2026).
 *
 * - Top bar = organization scope: org switcher, search (press "/"), role, org tabs.
 * - Left rail = the selected event: context card + menus in 4 groups.
 *   With no event selected the rail lists the events to pick from.
 * - Mobile (< 48rem): event context bar, bottom bar with 4 buttons, full menu sheet.
 *
 * Menus a role cannot use are hidden here, but every read and write is still
 * checked by the server; hiding a menu is not access control.
 */
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EventStatus } from '../types';
import type { OrgSection } from './OrganizerDashboardView';
import { EventStatusBadge } from './StatusBadges';
import { FaIcon } from './FaIcon';
import { SelectMenu } from './SelectMenu';
import { tx, txf } from '../i18n';
import '../organizer-nav.css';

export interface OrgNavEvent {
  id: string;
  title: string;
  code: string;
  province: string;
  status: EventStatus;
}

export interface OrgNavProps {
  orgName: string;
  orgId: string;
  orgOptions: { id: string; name: string }[];
  onSelectOrg: (orgId: string) => void;
  roleLabel: string;
  isStaff: boolean;
  canViewFinance: boolean;
  canCheckIn: boolean;
  events: OrgNavEvent[];
  selectedEvent: OrgNavEvent | null;
  activeSection: OrgSection;
  /** go to a section; pass eventId to switch event, null to leave the event */
  onNavigate: (section: OrgSection, eventId?: string | null) => void;
  /** refund requests waiting for this event (finance roles only) */
  refundRequestCount: number;
  /** jump to the registrant list with this search text */
  onSearchRegistrants: (query: string) => void;
  /**
   * The event's left bar shows only the page and form editor's layers (30 Nov 2026, user request
   * "ซ่อนเมนู sidebar ทั้งหมดยกเว้นเมนูจัดการ form สมัคร & จัดการหน้ารายละเอียดงาน", as two layer
   * groups like the editor's own left panel). The other event pages still open from their links.
   */
  layers?: { page: StudioLayer[]; form: StudioLayer[] };
  /** open the editor at this part, on this block / step */
  onOpenLayer?: (part: 'page' | 'form', key?: string) => void;
  /** the editor is open: the left bar holds its live layer menu (drag, add block / step) here */
  layerSlot?: (el: HTMLElement | null) => void;
  /**
   * One bar (option A approved 30 Nov 2026, "navbar เยอะเกินไป"): the organization / event pickers,
   * organization tabs and search are drawn into this box in the site header instead of their own rows
   */
  barHost?: HTMLElement | null;
  /** phones: the event name in the bar opens the full menu (pickers, layers, organization pages) */
  onOpenMenu?: () => void;
}

export interface StudioLayer {
  key: string;
  label: string;
  icon: string;
  /** form steps are numbered like in the editor */
  num?: number;
  hidden?: boolean;
}

interface NavItem {
  section: OrgSection;
  label: string;
  desc: string;
  icon: string;
  badge?: string;
  /** a layer of the editor: its own key and what a click does (instead of going to `section`) */
  key?: string;
  pick?: () => void;
  num?: number;
  hidden?: boolean;
}

interface NavGroup {
  id: string;
  label: string;
  icon: string;
  items: NavItem[];
}

const ORG_SECTIONS: OrgSection[] = [
  'org_overview',
  'org_events',
  'org_merch_production',
  'org_finance',
  'org_team_settings',
  'org_size_sets',
];

export const isOrgSection = (s: OrgSection) => ORG_SECTIONS.includes(s);

/** the menu entry a section belongs to: the shirt stock is a tab of "เสื้อและของที่ได้รับ" (2 Dec 2026) */
const menuOf = (s: OrgSection): OrgSection => (s === 'evt_stock' ? 'evt_kit' : s);

/** page name for breadcrumbs, in the same words as the menu */
export const ORG_SECTION_LABEL: Record<OrgSection, string> = {
  org_overview: 'งานทั้งหมด',
  org_events: 'งานทั้งหมด',
  org_merch_production: 'คำขอผลิตเสื้อ/เหรียญขององค์กร',
  org_finance: 'การเงินและรอบโอน',
  org_team_settings: 'ทีมและข้อมูลองค์กร',
  org_size_sets: 'ชุดไซซ์เสื้อ',
  evt_overview: 'หน้าหลักของงาน',
  evt_info: 'ข้อมูลงาน',
  evt_page_editor: 'เนื้อหาหน้างาน',
  evt_form_editor: 'ฟอร์มสมัคร',
  evt_studio: 'หน้างานและฟอร์มสมัคร',
  evt_pricing_quota: 'ระยะ ราคา และการรับสมัคร',
  evt_kit: 'เสื้อและของที่ได้รับ',
  evt_stock: 'เสื้อและของที่ได้รับ',
  evt_participants: 'ผู้สมัคร',
  evt_storefront: 'ร้านค้าของงาน',
  evt_checkin_bib: 'เช็กอินหน้างาน',
  evt_finance: 'รายรับและคืนเงิน',
};

function useEventGroups(p: OrgNavProps): { home: NavItem | null; groups: NavGroup[] } {
  return useMemo(() => {
    const finance: NavItem = {
      section: 'evt_finance',
      label: 'รายรับและคืนเงิน',
      desc: 'ยอดชำระ คำขอคืนเงิน',
      icon: 'receipt',
      badge:
        p.refundRequestCount > 0
          ? txf('{0} รอตรวจ', p.refundRequestCount)
          : undefined,
    };
    const checkin: NavItem = {
      section: 'evt_checkin_bib',
      label: 'เช็กอินหน้างาน',
      desc: 'มอบ BIB และจ่ายของที่ซื้อ',
      icon: 'qrcode',
    };
    if (p.isStaff) {
      // kit staff only work on race day
      return {
        home: null,
        groups: [{ id: 'raceday', label: 'วันงาน', icon: 'flag-checkered', items: [checkin] }],
      };
    }
    if (p.layers) {
      const open = p.onOpenLayer ?? (() => undefined);
      const layerItem = (part: 'page' | 'form', l: StudioLayer): NavItem => ({
        section: 'evt_studio',
        key: `${part}:${l.key}`,
        label: l.label,
        desc: '',
        icon: l.icon,
        num: l.num,
        hidden: l.hidden,
        pick: () => open(part, l.key),
      });
      return {
        // the event's home stays reachable from the side bar (2 Dec 2026, user request "นำหน้า
        // overview ของงานนั้นๆ กลับมาใส่ใน navbar menu"): open registration, to-dos, numbers
        home: {
          section: 'evt_overview',
          label: 'หน้าหลักของงาน',
          desc: 'สิ่งที่ต้องทำ เปิดรับสมัคร และภาพรวม',
          icon: 'house',
        },
        groups: [
          // every menu of the event as a plain button again (2 Dec 2026, user picked option A of
          // output/event-rail-menu-mockup): no more faded "ข้อมูลที่แก้ในเมนูอื่น" links
          {
            id: 'manage',
            label: 'จัดการงาน',
            icon: 'list-check',
            items: [
              { section: 'evt_info', label: 'ข้อมูลงาน', desc: 'ชื่อ วัน สถานที่ ระยะ', icon: 'circle-info' },
              { section: 'evt_pricing_quota', label: 'ระยะ ราคา และการรับสมัคร', desc: 'ราคา ค่าส่ง จำนวนรับ อายุ', icon: 'route' },
              { section: 'evt_kit', label: 'เสื้อและของที่ได้รับ', desc: 'ตั้งค่าเสื้อ ของในชุดแข่ง และสต็อก', icon: 'shirt' },
              { section: 'evt_participants', label: 'ผู้สมัคร', desc: 'ค้นหา ตรวจสถานะ แก้ข้อมูล', icon: 'users' },
              { section: 'evt_storefront', label: 'ร้านค้าของงาน', desc: 'สินค้า คำสั่งซื้อ พรีออเดอร์', icon: 'store' },
              ...(p.canCheckIn ? [checkin] : []),
              ...(p.canViewFinance ? [finance] : []),
            ],
          },
          {
            id: 'layer-page',
            label: 'หน้ารายละเอียดงาน',
            icon: 'file-lines',
            items: p.layers.page.map((l) => layerItem('page', l)),
          },
          {
            id: 'layer-form',
            label: 'ขั้นตอนสมัคร',
            icon: 'list-check',
            items: p.layers.form.map((l) => layerItem('form', l)),
          },
        ],
      };
    }
    const groups: NavGroup[] = [
      {
        id: 'setup',
        label: 'เตรียมงาน',
        icon: 'screwdriver-wrench',
        items: [
          // the event's own facts come first (28 Nov 2026): name, race day, place, distances
          {
            section: 'evt_info',
            label: 'ข้อมูลงาน',
            desc: 'ชื่อ วัน สถานที่ ระยะ',
            icon: 'circle-info',
          },
          // one menu for the event page and the registration form (27 Nov 2026, user request);
          // it replaces "เนื้อหาหน้างาน" and "ฟอร์มสมัคร"
          {
            section: 'evt_studio',
            label: 'หน้างานและฟอร์มสมัคร',
            desc: 'หน้ารายละเอียด ขั้นตอนสมัคร และการเผยแพร่',
            icon: 'pen-ruler',
          },
          {
            section: 'evt_pricing_quota',
            label: 'ระยะ ราคา และการรับสมัคร',
            desc: 'ราคา จำนวนรับ อายุ คำถาม',
            icon: 'route',
          },
          {
            section: 'evt_kit',
            label: 'เสื้อและของที่ได้รับ',
            desc: 'ตั้งค่าเสื้อ ของในชุดแข่ง และสต็อกต่อไซซ์',
            icon: 'shirt',
          },
        ],
      },
      {
        id: 'sales',
        label: 'รับสมัครและขาย',
        icon: 'users',
        items: [
          {
            section: 'evt_participants',
            label: 'ผู้สมัคร',
            desc: 'ค้นหา ตรวจสถานะ แก้ข้อมูล',
            icon: 'list-check',
          },
          {
            section: 'evt_storefront',
            label: 'ร้านค้าของงาน',
            desc: 'สินค้า คำสั่งซื้อ พรีออเดอร์',
            icon: 'store',
          },
        ],
      },
    ];
    if (p.canCheckIn) {
      groups.push({ id: 'raceday', label: 'วันงาน', icon: 'flag-checkered', items: [checkin] });
    }
    if (p.canViewFinance) {
      groups.push({ id: 'money', label: 'การเงิน', icon: 'coins', items: [finance] });
    }
    return {
      home: {
        section: 'evt_overview',
        label: 'หน้าหลักของงาน',
        desc: 'สิ่งที่ต้องทำ และภาพรวม',
        icon: 'house',
      },
      groups,
    };
  }, [p.isStaff, p.canCheckIn, p.canViewFinance, p.refundRequestCount, p.layers, p.onOpenLayer]);
}

function useOrgTabs(p: OrgNavProps) {
  return useMemo(() => {
    // `short`: the name the bar shows when it is narrow (3 Dec 2026); the full name stays for screen readers
    const tabs: { section: OrgSection; label: string; short: string; match: OrgSection[] }[] = [
      {
        section: 'org_events',
        label: 'งานทั้งหมด',
        short: 'งาน',
        match: ['org_events', 'org_overview', 'org_merch_production'],
      },
    ];
    if (p.canViewFinance) {
      tabs.push({ section: 'org_finance', label: 'การเงินและรอบโอน', short: 'การเงิน', match: ['org_finance'] });
    }
    if (!p.isStaff) {
      tabs.push({
        section: 'org_team_settings',
        label: 'ทีมและข้อมูลองค์กร',
        short: 'ทีม',
        match: ['org_team_settings'],
      });
      // the organization's own size tables, reused by its events (1 Dec 2026)
      tabs.push({ section: 'org_size_sets', label: 'ชุดไซซ์เสื้อ', short: 'ไซซ์เสื้อ', match: ['org_size_sets'] });
    }
    return tabs;
  }, [p.canViewFinance, p.isStaff]);
}

/* ------------------------------------------------------------------ */
/* Top bar                                                             */
/* ------------------------------------------------------------------ */

interface SearchHit {
  key: string;
  label: string;
  hint: string;
  icon: string;
  run: () => void;
}

export const OrganizerTopBar: React.FC<OrgNavProps> = (p) => {
  const tabs = useOrgTabs(p);
  const { home, groups } = useEventGroups(p);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const orgSelId = useId();
  const eventSelId = useId();

  // "/" focuses search unless the user is typing somewhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const hits: SearchHit[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const out: SearchHit[] = [];
    if (p.selectedEvent && !p.isStaff) {
      out.push({
        key: 'reg',
        label: txf('ค้นหาผู้สมัคร “{0}”', query.trim()),
        hint: tx(p.selectedEvent.title),
        icon: 'magnifying-glass',
        run: () => p.onSearchRegistrants(query.trim()),
      });
    }
    if (p.selectedEvent) {
      const items = [...(home ? [home] : []), ...groups.flatMap((g) => g.items)];
      items
        .filter((it) => `${tx(it.label)} ${tx(it.desc)} ${it.label} ${it.desc}`.toLowerCase().includes(q))
        .forEach((it) =>
          out.push({
            key: `m-${it.key ?? it.section}`,
            label: tx(it.label),
            hint: tx(it.pick ? 'เปิดในตัวแก้ไข' : 'เมนูของงานนี้'),
            icon: it.icon,
            run: () => (it.pick ? it.pick() : p.onNavigate(it.section)),
          })
        );
    }
    tabs
      .filter((t) => `${tx(t.label)} ${t.label}`.toLowerCase().includes(q))
      .forEach((t) =>
        out.push({
          key: `t-${t.section}`,
          label: tx(t.label),
          hint: tx('เรื่องขององค์กร'),
          icon: 'building',
          run: () => p.onNavigate(t.section, null),
        })
      );
    p.events
      .filter((ev) => `${tx(ev.title)} ${ev.title} ${ev.code}`.toLowerCase().includes(q))
      .forEach((ev) =>
        out.push({
          key: `e-${ev.id}`,
          label: tx(ev.title),
          hint: txf('เปิดงาน · {0}', ev.code),
          icon: 'flag',
          run: () => p.onNavigate(p.isStaff ? 'evt_checkin_bib' : 'evt_overview', ev.id),
        })
      );
    return out.slice(0, 8);
  }, [query, p, home, groups, tabs]);

  const choose = (hit: SearchHit | undefined) => {
    if (!hit) return;
    hit.run();
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const showList = open && query.trim().length > 0;

  // the bar sticks under the site header; publish its height so the event rail sticks below it
  // (when the bar is drawn into the site header there is nothing to publish)
  const topRef = useRef<HTMLDivElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchBtnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = topRef.current;
    const root = document.documentElement;
    if (!el || p.barHost) {
      root.style.removeProperty('--orgnav-top-h');
      return;
    }
    // on phones the bar scrolls away (not sticky), so sticky parts below it start at the header
    const publish = () =>
      root.style.setProperty(
        '--orgnav-top-h',
        `${getComputedStyle(el).position === 'sticky' ? el.offsetHeight : 0}px`
      );
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--orgnav-top-h');
    };
  }, [p.barHost]);

  const orgPick = (
    <div className="orgnav-org">
      <FaIcon name="building" />
      <label htmlFor={orgSelId} className="orgnav-org-label">
        {tx('องค์กร')}
      </label>
      {p.orgOptions.length > 1 ? (
        <SelectMenu
          id={orgSelId}
          value={p.orgId}
          onChange={(v) => p.onSelectOrg(v)}
          options={p.orgOptions.map((o) => ({ value: o.id, label: tx(o.name) }))}
        />
      ) : (
        <strong id={orgSelId}>{tx(p.orgName)}</strong>
      )}
    </div>
  );
  const eventPick = p.events.length > 0 ? (
    <div className="orgnav-org orgnav-event-pick">
      <FaIcon name="flag" />
      <label htmlFor={eventSelId} className="orgnav-org-label">
        {tx('งาน')}
      </label>
      <SelectMenu
        id={eventSelId}
        value={p.selectedEvent?.id ?? ''}
        placeholder={tx('เลือกงานที่จะจัดการ')}
        onChange={(v) => {
          if (v) {
            p.onNavigate(p.selectedEvent ? p.activeSection : p.isStaff ? 'evt_checkin_bib' : 'evt_overview', v);
          }
        }}
        options={p.events.map((ev) => ({ value: ev.id, label: tx(ev.title) }))}
      />
    </div>
  ) : null;
  const searchBox = (
    <div className="orgnav-search" role="search">
      <FaIcon name="magnifying-glass" />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && hits[activeIdx] ? `${listId}-${activeIdx}` : undefined}
        aria-label={tx(
          p.selectedEvent && !p.isStaff ? 'ค้นหาผู้สมัคร งาน หรือเมนู' : 'ค้นหางานหรือเมนู'
        )}
        placeholder={tx(
          p.selectedEvent && !p.isStaff ? 'ค้นหาผู้สมัคร งาน หรือเมนู' : 'ค้นหางานหรือเมนู'
        )}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActiveIdx(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIdx((i) => Math.min(i + 1, Math.max(hits.length - 1, 0)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(hits[activeIdx]);
          } else if (e.key === 'Escape') {
            // first Escape clears the words; on an empty box it closes the folded search row
            if (!query && searchOpen) {
              setSearchOpen(false);
              searchBtnRef.current?.focus();
            }
            setQuery('');
            setOpen(false);
          }
        }}
      />
      <kbd aria-hidden="true">/</kbd>
      {showList && (
        <ul id={listId} role="listbox" className="orgnav-search-list">
          {hits.length === 0 ? (
            <li className="orgnav-search-empty" role="option" aria-selected="false" aria-disabled="true">
              {tx('ไม่พบเมนูหรืองานที่ตรงกับคำค้น')}
            </li>
          ) : (
            hits.map((h, i) => (
              <li
                key={h.key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === activeIdx}
                className={i === activeIdx ? 'is-active' : ''}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(h);
                }}
                onMouseEnter={() => setActiveIdx(i)}
              >
                <FaIcon name={h.icon} />
                <span className="orgnav-hit-label">{h.label}</span>
                <span className="orgnav-hit-hint">{h.hint}</span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
  const tabsNav = (
    <nav className="orgnav-tabs" aria-label={tx('เรื่องขององค์กร')}>
      <span className="orgnav-tabs-caption" aria-hidden="true">
        {tx('เรื่องขององค์กร')}
      </span>
      {tabs.map((t) => {
        const active = !p.selectedEvent && t.match.includes(p.activeSection);
        return (
          <button
            key={t.section}
            type="button"
            className={`orgnav-tab${active ? ' is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
            onClick={() => p.onNavigate(t.section, null)}
          >
            <span className="orgnav-tab-long">{tx(t.label)}</span>
            <span className="orgnav-tab-short" aria-hidden="true">
              {tx(t.short)}
            </span>
            {t.section === 'org_events' && (
              <span className="orgnav-tab-count">{p.events.length}</span>
            )}
          </button>
        );
      })}
    </nav>
  );

  // one bar in the site header (desktop: pickers, tabs on organization pages, search;
  // phones: the event / organization name opening the full menu, and a search button)
  if (p.barHost) {
    return createPortal(
      <div className={`orgbar${searchOpen ? ' is-search-open' : ''}`} ref={topRef}>
        <div className="orgbar-picks">
          {orgPick}
          {eventPick && <span className="orgbar-sep" aria-hidden="true">/</span>}
          {eventPick}
        </div>
        <button type="button" className="orgbar-phone-pick" onClick={p.onOpenMenu} aria-haspopup="dialog">
          <span>{tx(p.selectedEvent ? p.selectedEvent.title : p.orgName)}</span>
          <FaIcon name="chevron-down" />
        </button>
        {!p.selectedEvent && tabsNav}
        {searchBox}
        <button
          ref={searchBtnRef}
          type="button"
          className="orgbar-search-btn"
          aria-label={tx(searchOpen ? 'ปิดช่องค้นหา' : 'ค้นหา')}
          aria-expanded={searchOpen}
          onClick={() => {
            setSearchOpen(!searchOpen);
            if (!searchOpen) window.setTimeout(() => inputRef.current?.focus(), 0);
          }}
        >
          <FaIcon name={searchOpen ? 'xmark' : 'magnifying-glass'} />
        </button>
      </div>,
      p.barHost
    );
  }

  return (
    <div className="orgnav-top" ref={topRef}>
      <div className="orgnav-top-row">
        {orgPick}

        {eventPick}

        {searchBox}

        <span className="orgnav-role">
          <FaIcon name="shield-halved" />
          {tx(p.roleLabel)}
        </span>
      </div>

      {tabsNav}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Left rail                                                           */
/* ------------------------------------------------------------------ */

const NavButton: React.FC<{
  item: NavItem;
  active: boolean;
  onClick: () => void;
  compact?: boolean;
  /** the rail is folded to icons: the name shows as a tooltip and stays the accessible name */
  mini?: boolean;
}> = ({ item, active, onClick, compact, mini }) => (
  <button
    type="button"
    className={`orgnav-item${active ? ' is-active' : ''}${item.pick ? ' is-layer' : ''}${item.hidden ? ' is-hidden-layer' : ''}`}
    aria-current={active ? 'page' : undefined}
    onClick={onClick}
    title={mini ? tx(item.label) : undefined}
  >
    {item.num !== undefined ? (
      <span className="orgnav-layer-num" aria-hidden="true">
        {item.num}
      </span>
    ) : (
      <FaIcon name={item.icon} />
    )}
    <span className="orgnav-item-text">
      <span className="orgnav-item-label">
        {tx(item.label)}
        {item.hidden && <span className="orgnav-sr">{tx(' (ซ่อนอยู่)')}</span>}
      </span>
      {!compact && !item.pick && <span className="orgnav-item-desc">{tx(item.desc)}</span>}
    </span>
    {item.hidden && <FaIcon name="eye-slash" className="orgnav-layer-hidden" />}
    {item.badge && (
      <span className="orgnav-badge">
        <FaIcon name="triangle-exclamation" />
        {item.badge}
      </span>
    )}
  </button>
);

const COLLAPSE_KEY = 'kratai_orgnav_collapsed_groups';
/** the whole rail folded to a strip of icons (27 Nov 2026, user request "ทำให้ sidebar สามารถซ่อนได้") */
const MINI_KEY = 'kratai_orgnav_rail_mini';
const readMini = () => {
  try {
    return window.localStorage.getItem(MINI_KEY) === '1';
  } catch {
    return false;
  }
};

function readCollapsed(groupIds: string[], openId: string | undefined): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(COLLAPSE_KEY);
    if (raw) return JSON.parse(raw) as Record<string, boolean>;
  } catch {
    // fall through to the default
  }
  // first visit: fold every group except the one holding the open page, so the rail fits the screen
  return Object.fromEntries(groupIds.map((id) => [id, id !== openId && id !== 'manage']));
}

export const OrganizerRail: React.FC<OrgNavProps> = (p) => {
  const { home, groups } = useEventGroups(p);
  const pickId = useId();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() =>
    readCollapsed(
      groups.map((g) => g.id),
      groups.find((g) => g.items.some((it) => it.section === menuOf(p.activeSection)))?.id
    )
  );

  // opening a page inside a folded group unfolds that group, so the current page is always visible
  useEffect(() => {
    const owner = groups.find((g) => g.items.some((it) => it.section === menuOf(p.activeSection)));
    if (owner && collapsed[owner.id]) {
      setCollapsed((c) => ({ ...c, [owner.id]: false }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.activeSection]);

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsed));
    } catch {
      // private mode or blocked storage: folding still works for this visit
    }
  }, [collapsed]);

  const toggle = (id: string) => setCollapsed((c) => ({ ...c, [id]: !c[id] }));
  const [mini, setMini] = useState(readMini);
  useEffect(() => {
    try {
      window.localStorage.setItem(MINI_KEY, mini ? '1' : '0');
    } catch {
      // blocked storage: folding still works for this visit
    }
  }, [mini]);

  // organization pages have no left bar (layout A, chosen by the user 24 Nov 2026);
  // events are picked from the top bar or the all-events page
  if (!p.selectedEvent) return null;

  // the editor's live layer menu, drawn like the bar's own menu (with the same fold button)
  if (p.layerSlot) {
    return (
      <aside className={`orgnav-rail is-layers${mini ? ' is-mini' : ''}`} aria-label={tx('เมนูของงานที่เลือก')}>
        <button
          type="button"
          className="orgnav-rail-fold"
          aria-pressed={mini}
          aria-label={tx(mini ? 'ขยายเมนูด้านซ้าย' : 'ย่อเมนูด้านซ้าย')}
          title={tx(mini ? 'ขยายเมนูด้านซ้าย' : 'ย่อเมนูด้านซ้าย')}
          onClick={() => setMini(!mini)}
        >
          <FaIcon name={mini ? 'angles-right' : 'angles-left'} />
          {!mini && <span>{tx('ย่อเมนู')}</span>}
        </button>
        <div className="orgnav-event-card">
          <span className="orgnav-event-caption">{tx('งานที่กำลังจัดการ')}</span>
          <strong className="orgnav-event-title">{tx(p.selectedEvent.title)}</strong>
          <span className="orgnav-event-meta">
            {tx(p.selectedEvent.province)} · {p.selectedEvent.code}
          </span>
          <div className="orgnav-event-status">
            <EventStatusBadge status={p.selectedEvent.status} />
          </div>
        </div>
        {/* the event's home and every event menu above the editor's layers (2 Dec 2026, option A) */}
        <nav className="orgnav-groups orgnav-layer-home" aria-label={tx('เมนูของงาน')}>
          {home && (
            <NavButton
              item={home}
              active={p.activeSection === home.section}
              onClick={() => p.onNavigate(home.section)}
              mini={mini}
            />
          )}
          {groups
            .filter((g) => g.id === 'manage')
            .map((g) => {
              const open = mini || !collapsed[g.id];
              const listId = `${pickId}-${g.id}-list`;
              const badges = g.items.filter((it) => it.badge).length;
              return (
                <div key={g.id} className={`orgnav-group${open ? '' : ' is-collapsed'}`}>
                  <button
                    type="button"
                    className="orgnav-group-toggle"
                    id={`${pickId}-${g.id}`}
                    aria-expanded={open}
                    aria-controls={listId}
                    onClick={() => toggle(g.id)}
                  >
                    <FaIcon name={g.icon} />
                    <span className="orgnav-group-label">{tx(g.label)}</span>
                    {!open && badges > 0 && (
                      <span className="orgnav-group-count">
                        <span className="orgnav-group-alert">
                          <FaIcon name="triangle-exclamation" />
                          {txf('{0} เรื่อง', badges)}
                        </span>
                      </span>
                    )}
                    <FaIcon name="chevron-down" className="orgnav-group-chevron" />
                  </button>
                  <div id={listId} role="group" aria-labelledby={`${pickId}-${g.id}`} hidden={!open} className="orgnav-group-items">
                    {g.items.map((it) => (
                      <NavButton
                        key={it.key ?? it.section}
                        item={it}
                        active={menuOf(p.activeSection) === it.section}
                        onClick={() => p.onNavigate(it.section)}
                        mini={mini}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
        </nav>
        <div className="orgnav-layer-slot" ref={p.layerSlot} />
      </aside>
    );
  }

  return (
    <aside className={`orgnav-rail${mini ? ' is-mini' : ''}`} aria-label={tx('เมนูของงานที่เลือก')}>
      <button
        type="button"
        className="orgnav-rail-fold"
        aria-pressed={mini}
        aria-label={tx(mini ? 'ขยายเมนูด้านซ้าย' : 'ย่อเมนูด้านซ้าย')}
        title={tx(mini ? 'ขยายเมนูด้านซ้าย' : 'ย่อเมนูด้านซ้าย')}
        onClick={() => setMini(!mini)}
      >
        <FaIcon name={mini ? 'angles-right' : 'angles-left'} />
        {!mini && <span>{tx('ย่อเมนู')}</span>}
      </button>
      {p.selectedEvent ? (
        <>
          <div className="orgnav-event-card">
            <span className="orgnav-event-caption">{tx('งานที่กำลังจัดการ')}</span>
            <strong className="orgnav-event-title">{tx(p.selectedEvent.title)}</strong>
            <span className="orgnav-event-meta">
              {tx(p.selectedEvent.province)} · {p.selectedEvent.code}
            </span>
            <div className="orgnav-event-status">
              <EventStatusBadge status={p.selectedEvent.status} />
            </div>
          </div>

          <nav className="orgnav-groups" aria-label={tx('เมนูของงานที่เลือก')}>
            {home && (
              <NavButton
                item={home}
                active={p.activeSection === home.section}
                onClick={() => p.onNavigate(home.section)}
                mini={mini}
              />
            )}
            {groups.map((g) => {
              // folded to icons: every menu shows, without the group headings
              const open = mini || !collapsed[g.id];
              const listId = `${pickId}-${g.id}-list`;
              const badges = g.items.filter((it) => it.badge).length;
              return (
                <div key={g.id} className={`orgnav-group${open ? '' : ' is-collapsed'}`}>
                  <button
                    type="button"
                    className="orgnav-group-toggle"
                    id={`${pickId}-${g.id}`}
                    aria-expanded={open}
                    aria-controls={listId}
                    onClick={() => toggle(g.id)}
                  >
                    <FaIcon name={g.icon} />
                    <span className="orgnav-group-label">{tx(g.label)}</span>
                    {!open && badges > 0 && (
                      <span className="orgnav-group-count">
                        <span className="orgnav-group-alert">
                          <FaIcon name="triangle-exclamation" />
                          {txf('{0} เรื่อง', badges)}
                        </span>
                      </span>
                    )}
                    <FaIcon name="chevron-down" className="orgnav-group-chevron" />
                  </button>
                  <div id={listId} role="group" aria-labelledby={`${pickId}-${g.id}`} hidden={!open} className="orgnav-group-items">
                    {g.items.map((it) => (
                      <NavButton
                        key={it.key ?? it.section}
                        item={it}
                        active={!it.pick && menuOf(p.activeSection) === it.section}
                        onClick={() => (it.pick ? it.pick() : p.onNavigate(it.section))}
                        mini={mini}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </nav>
        </>
      ) : null}
    </aside>
  );
};

/* ------------------------------------------------------------------ */
/* Mobile: context bar, bottom bar, menu sheet                          */
/* ------------------------------------------------------------------ */

export const OrganizerMobileContext: React.FC<OrgNavProps & { onOpenMenu: () => void }> = (p) => (
  <div className="orgnav-mobile-context">
    <span className="orgnav-mobile-org">
      <FaIcon name="building" />
      {tx(p.orgName)}
    </span>
    {p.selectedEvent ? (
      <button type="button" className="orgnav-mobile-event" onClick={p.onOpenMenu}>
        <strong>{tx(p.selectedEvent.title)}</strong>
        <FaIcon name="chevron-down" />
      </button>
    ) : (
      <strong className="orgnav-mobile-event-none">{tx('เรื่องขององค์กร')}</strong>
    )}
    {p.selectedEvent && <EventStatusBadge status={p.selectedEvent.status} />}
  </div>
);

export const OrganizerMobileNav: React.FC<
  OrgNavProps & { menuOpen: boolean; onMenuOpenChange: (open: boolean) => void }
> = (p) => {
  const { home, groups } = useEventGroups(p);
  /* phones (1 Dec 2026, user report: registrants, check-in and money could not be reached from a
     phone while the event menu holds only the page and form layers): the sheet adds the event's
     daily work under its own heading; the desktop side bar is unchanged */
  // the event's daily menus now sit in the "จัดการงาน" group of the event menu (2 Dec 2026, option A
  // of output/event-rail-menu-mockup), the same list as the desktop side bar
  const ops: NavItem[] = [];
  const tabs = useOrgTabs(p);
  const sheetRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const pickId = useId();
  const { menuOpen, onMenuOpenChange } = p;
  const landing: OrgSection = p.isStaff ? 'evt_checkin_bib' : 'evt_overview';

  useEffect(() => {
    if (!menuOpen) return;
    const sheet = sheetRef.current;
    sheet?.querySelector<HTMLElement>('button, select')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onMenuOpenChange(false);
      if (e.key === 'Tab' && sheet) {
        const els = Array.from(sheet.querySelectorAll<HTMLElement>('button, select'));
        if (els.length === 0) return;
        const first = els[0];
        const last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      openerRef.current?.focus();
    };
  }, [menuOpen, onMenuOpenChange]);

  const go = (section: OrgSection, eventId?: string | null) => {
    p.onNavigate(section, eventId);
    onMenuOpenChange(false);
  };

  const bar: { key: string; label: string; icon: string; section?: OrgSection; pick?: () => void; active: boolean }[] =
    p.selectedEvent
      ? [
          ...(p.isStaff
            ? []
            : p.layers
            ? [
                {
                  key: 'page',
                  label: 'หน้างาน',
                  icon: 'file-lines',
                  pick: () => p.onOpenLayer?.('page'),
                  active: false,
                },
                {
                  key: 'form',
                  label: 'ฟอร์มสมัคร',
                  icon: 'list-check',
                  pick: () => p.onOpenLayer?.('form'),
                  active: false,
                },
              ]
            : [
                {
                  key: 'home',
                  label: 'หน้าหลัก',
                  icon: 'house',
                  section: 'evt_overview' as OrgSection,
                  active: p.activeSection === 'evt_overview',
                },
                {
                  key: 'regs',
                  label: 'ผู้สมัคร',
                  icon: 'list-check',
                  section: 'evt_participants' as OrgSection,
                  active: p.activeSection === 'evt_participants',
                },
              ]),
          ...(p.canCheckIn && (p.isStaff || !p.layers)
            ? [
                {
                  key: 'checkin',
                  label: 'เช็กอิน',
                  icon: 'qrcode',
                  section: 'evt_checkin_bib' as OrgSection,
                  active: p.activeSection === 'evt_checkin_bib',
                },
              ]
            : []),
        ]
      : [
          {
            key: 'events',
            label: 'งานทั้งหมด',
            icon: 'flag',
            section: 'org_events' as OrgSection,
            active: isOrgSection(p.activeSection),
          },
        ];

  return (
    <>
      <nav className="orgnav-bottom" aria-label={tx('เมนูหลักบนมือถือ')}>
        {bar.map((b) => (
          <button
            key={b.key}
            type="button"
            className={b.active ? 'is-active' : ''}
            aria-current={b.active ? 'page' : undefined}
            onClick={() => {
              if (b.pick) b.pick();
              else if (b.section) go(b.section);
            }}
          >
            <span className="orgnav-bottom-icon">
              <FaIcon name={b.icon} />
            </span>
            {tx(b.label)}
          </button>
        ))}
        <button
          ref={openerRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          onClick={() => onMenuOpenChange(true)}
        >
          <span className="orgnav-bottom-icon">
            <FaIcon name="bars" />
            {p.refundRequestCount > 0 && p.canViewFinance && (
              <span className="orgnav-bottom-dot">{p.refundRequestCount}</span>
            )}
          </span>
          {tx('เมนูทั้งหมด')}
        </button>
      </nav>

      {menuOpen && (
        <div className="orgnav-sheet-backdrop" onClick={() => onMenuOpenChange(false)}>
          <div
            ref={sheetRef}
            className="orgnav-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="orgnav-sheet-head">
              <h2 id={titleId}>{tx('เมนูทั้งหมด')}</h2>
              <button
                type="button"
                className="orgnav-sheet-close"
                aria-label={tx('ปิดเมนู')}
                onClick={() => onMenuOpenChange(false)}
              >
                <FaIcon name="xmark" />
              </button>
            </div>

            {p.events.length > 0 && (
              <div className="orgnav-sheet-picker">
                <label htmlFor={pickId}>{tx('งานที่กำลังจัดการ')}</label>
                <SelectMenu
                  id={pickId}
                  value={p.selectedEvent?.id ?? ''}
                  placeholder={tx('เลือกงาน')}
                  onChange={(v) => go(p.selectedEvent ? p.activeSection : landing, v)}
                  options={p.events.map((ev) => ({ value: ev.id, label: tx(ev.title) }))}
                />
              </div>
            )}

            {p.selectedEvent && (
              <>
                {home && (
                  <NavButton
                    item={home}
                    compact
                    active={p.activeSection === home.section}
                    onClick={() => go(home.section)}
                  />
                )}
                {ops.length > 0 && (
                  <div className="orgnav-sheet-group">
                    <div className="orgnav-sheet-heading">{tx('จัดการงาน')}</div>
                    {ops.map((it) => (
                      <NavButton key={it.section} item={it} compact active={p.activeSection === it.section} onClick={() => go(it.section)} />
                    ))}
                  </div>
                )}
                {groups.map((g) => (
                  <div key={g.id} className="orgnav-sheet-group">
                    <div className="orgnav-sheet-heading">{tx(g.label)}</div>
                    {g.items.map((it) => (
                      <NavButton
                        key={it.key ?? it.section}
                        item={it}
                        compact
                        active={!it.pick && menuOf(p.activeSection) === it.section}
                        onClick={() => {
                          if (it.pick) {
                            onMenuOpenChange(false);
                            it.pick();
                          } else go(it.section);
                        }}
                      />
                    ))}
                  </div>
                ))}
              </>
            )}

            <div className="orgnav-sheet-group">
              <div className="orgnav-sheet-heading">{tx('เรื่องขององค์กร')}</div>
              {tabs.map((t) => (
                <NavButton
                  key={t.section}
                  compact
                  item={{ section: t.section, label: t.label, desc: '', icon: 'building' }}
                  active={!p.selectedEvent && t.match.includes(p.activeSection)}
                  onClick={() => go(t.section, null)}
                />
              ))}
              {p.orgOptions.length > 1 && (
                <div className="orgnav-sheet-picker">
                  <label htmlFor={`${pickId}-org`}>{tx('เปลี่ยนองค์กร')}</label>
                  <SelectMenu
                    id={`${pickId}-org`}
                    value={p.orgId}
                    onChange={(v) => {
                      p.onSelectOrg(v);
                      onMenuOpenChange(false);
                    }}
                    options={p.orgOptions.map((o) => ({ value: o.id, label: tx(o.name) }))}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
