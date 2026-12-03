import type { Organization, RaceEvent } from '../src/types';
import { getCurrentTier } from '../src/utils/pricing';
import { runnerEventPhase, type RunnerEventPhaseId } from '../src/utils/eventPhase';
import { toEnglish } from '../src/i18n';

/*
 * Public pages in the first HTML response (3 Dec 2026, user request "ทำ pre-render หรือ SSR ให้หน้าสาธารณะ").
 *
 * The site is a React app that builds every page in the browser, so a reader that does not run
 * JavaScript (AI agents' fetch tools, link previews, simple crawlers) saw only the page title.
 * The server now writes the public pages' text into index.html before sending it: the event list
 * on / and /events, and an event's own page on /events/<code>[/register|/shop|/results].
 *
 * Thai by default; English at the same address with ?lang=en (3 Dec 2026, user request "ทำ
 * pre-render ภาษาอังกฤษด้วย"). The English text is the app's own: event titles and organization
 * names from their English fields, everything else through the app's dictionary (toEnglish), so
 * a text the dictionary does not know stays Thai exactly as it does in the app. The app opens in
 * English at a ?lang=en address too (src/i18n/index.tsx).
 *
 * This is plain HTML inside <div id="root">, not the React tree: main.tsx mounts with createRoot,
 * which replaces it on the first render, so the app never hydrates against it and the two can
 * never disagree in a way that breaks the page. The text comes from the same visitor-scoped
 * snapshot /api/bootstrap gives a signed-out visitor, so nothing private reaches it.
 */

export type PageLang = 'th' | 'en';

/** Thai words for each runner-facing state; the same words as PHASE_LABEL in src/components/EventPhaseParts.tsx */
const PHASE_LABEL: Record<RunnerEventPhaseId, string> = {
  announced: 'เร็ว ๆ นี้',
  open: 'เปิดรับสมัคร',
  closing_soon: 'ใกล้ปิดรับ',
  almost_full: 'ใกล้เต็ม',
  partly_full: 'บางระยะเต็ม',
  full: 'เต็มแล้ว',
  paused: 'หยุดรับสมัครทางเว็บชั่วคราว',
  closed: 'ปิดรับสมัคร',
  kit_pickup: 'ช่วงรับอุปกรณ์',
  raceday: 'วันแข่ง',
  results_pending: 'รอประกาศผล',
  results: 'ประกาศผลแล้ว',
  suspended: 'ระงับชั่วคราว',
  cancelled: 'ยกเลิกงาน',
};

/** this page's own words */
const WORDS = {
  th: {
    siteName: 'กระต่าย',
    homeTitle: 'กระต่าย — แพลตฟอร์มงานวิ่งและระบบบริหารผู้จัดงาน',
    siteDescription: 'รวมงานวิ่งทั่วประเทศไทย ดูรายละเอียดงาน ระยะ ราคา และสมัครวิ่งออนไลน์',
    allEvents: 'งานวิ่งทั้งหมด',
    backToAll: '← งานวิ่งทั้งหมด',
    noEvents: 'ยังไม่มีงานวิ่งที่เปิดให้ดูในตอนนี้',
    notFound: 'ไม่พบงานวิ่งนี้',
    distances: 'ระยะ',
    fee: 'ค่าสมัคร',
    status: 'สถานะ',
    raceDay: 'วันแข่ง',
    venue: 'สถานที่',
    organizer: 'ผู้จัดงาน',
    registration: 'ช่วงรับสมัคร',
    kitPickup: 'รับอุปกรณ์',
    distancesAndFees: 'ระยะและค่าสมัคร',
    category: 'ประเภท',
    distance: 'ระยะ',
    startTime: 'เวลาปล่อยตัว',
    about: 'เกี่ยวกับงาน',
    highlights: 'ไฮไลต์',
    schedule: 'กำหนดการ',
    racePack: 'สิ่งที่ได้รับ',
    register: 'สมัครวิ่งงานนี้',
    otherLang: 'English',
    km: (n: number) => `${n} กม.`,
    clock: (t: string) => `${t} น.`,
    baht: (n: string) => `${n} บาท`,
    locale: 'th_TH',
  },
  en: {
    siteName: 'Kratai',
    homeTitle: 'Kratai — Running event platform and organizer management',
    siteDescription: 'Running events across Thailand: event details, distances, prices and online registration.',
    allEvents: 'All running events',
    backToAll: '← All running events',
    noEvents: 'There are no running events to show right now.',
    notFound: 'Event not found',
    distances: 'Distances',
    fee: 'Entry fee',
    status: 'Status',
    raceDay: 'Race day',
    venue: 'Venue',
    organizer: 'Organizer',
    registration: 'Registration',
    kitPickup: 'Kit pickup',
    distancesAndFees: 'Distances and entry fees',
    category: 'Category',
    distance: 'Distance',
    startTime: 'Start time',
    about: 'About the event',
    highlights: 'Highlights',
    schedule: 'Schedule',
    racePack: 'Race pack',
    register: 'Register for this event',
    otherLang: 'ภาษาไทย',
    km: (n: number) => `${n} km`,
    clock: (t: string) => t,
    baht: (n: string) => `THB ${n}`,
    locale: 'en_US',
  },
} as const;

/** pages of the app that belong to one account or one team: never indexed */
const PRIVATE_PREFIXES = [
  '/organizer',
  '/platform-admin',
  '/profile',
  '/my-orders',
  '/account',
  '/verify-email',
  '/login',
  '/signin',
  '/signup',
  '/register',
];

export interface PublicData {
  events: RaceEvent[];
  organizations: Organization[];
}

export interface Rendered {
  html: string;
  status: number;
}

const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** JSON for a <script> element: "</script" and friends cannot end it early */
const jsonForScript = (v: unknown): string =>
  JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const isPublic = (e: RaceEvent) => e.status !== 'draft' && e.status !== 'in_review';
const pageShown = (e: RaceEvent) => isPublic(e) && !e.detailPageHidden;

export function bangkokToday(now = Date.now()): string {
  return new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
}

const DATE_FORMAT: Record<PageLang, Intl.DateTimeFormat> = {
  th: new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
  en: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
};
/** "2026-12-13" as "13 ธ.ค. 2569" / "13 Dec 2026", the way formatBasisDate() in src/utils/age.ts writes it */
export function thaiDate(iso: string | undefined, lang: PageLang = 'th'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return '';
  return DATE_FORMAT[lang].format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))));
}

/** everything a page needs to write itself in one language */
function speaker(lang: PageLang) {
  const w = WORDS[lang];
  const t = (s: string | undefined): string => (!s ? '' : lang === 'en' ? toEnglish(s) : s);
  const title = (e: RaceEvent) => (lang === 'en' && e.titleEn?.trim() ? e.titleEn : t(e.titleTh));
  const orgName = (o: Organization) => (lang === 'en' && o.nameEn?.trim() ? o.nameEn : t(o.nameTh));
  const money = (satang: number) => w.baht((satang / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }));
  /** an address on this site in this language */
  const href = (p: string) => (lang === 'en' ? `${p}?lang=en` : p);
  return { lang, w, t, title, orgName, money, href, date: (iso: string | undefined) => thaiDate(iso, lang) };
}
type Speaker = ReturnType<typeof speaker>;

const eventPath = (e: RaceEvent) => `/events/${encodeURIComponent(e.code)}`;

function findEvent(events: RaceEvent[], slug: string): RaceEvent | undefined {
  const lower = slug.toLowerCase();
  return events.find((e) => e.code.toLowerCase() === lower || e.id.toLowerCase() === lower);
}

function absolute(origin: string, url: string | undefined): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/')) return origin + url;
  return undefined; // data: URLs and the like are not worth a preview
}

function placeLine(e: RaceEvent, s: Speaker): string {
  return [e.venue, e.province].filter((x) => x && x.trim()).map((x) => s.t(x)).join(', ');
}

function priceLine(e: RaceEvent, s: Speaker): string {
  const prices = e.categories.map((c) => getCurrentTier(c)?.priceSatang).filter((n): n is number => typeof n === 'number');
  if (prices.length === 0) return '';
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  return lo === hi ? s.money(lo) : `${s.money(lo)} – ${s.money(hi)}`;
}

function distancesLine(e: RaceEvent, s: Speaker): string {
  return e.categories.map((c) => s.w.km(c.distanceKm)).join(' / ');
}

function phaseText(e: RaceEvent, today: string, s: Speaker): string {
  const p = runnerEventPhase(e, today);
  return p ? s.t(PHASE_LABEL[p.id]) : '';
}

const STYLE = `<style id="prerender-style">
.pr{max-width:960px;margin:0 auto;padding:1.35rem 1rem 1.85rem;font-family:Anuphan,system-ui,sans-serif;font-size:1rem;line-height:1.6;color:#34495f;background:#f7f8fa}
.pr a{color:#34495f;text-decoration:underline}.pr h1{font-size:1.75rem;line-height:1.3;margin:0 0 0.6rem}.pr h2{font-size:1.375rem;margin:1.85rem 0 0.6rem}
.pr ul{padding-left:1.35rem}.pr li{margin:0.35rem 0}.pr .pr-meta{color:#475569;font-size:0.9375rem;margin:0 0 0.35rem}
.pr .pr-list{list-style:none;padding:0;display:grid;gap:1rem}.pr .pr-list li{background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:1rem}
.pr .pr-list h2{margin:0 0 0.35rem;font-size:1.125rem}.pr img{max-width:100%;height:auto;border-radius:12px}
.pr table{border-collapse:collapse;width:100%;background:#ffffff}.pr th,.pr td{text-align:left;padding:0.35rem 0.6rem;border-bottom:1px solid #e2e8f0}
</style>`;

/** link to the same page in the other language */
function langSwitch(pathname: string, s: Speaker): string {
  const other = s.lang === 'en' ? pathname : `${pathname}?lang=en`;
  const hreflang = s.lang === 'en' ? 'th' : 'en';
  return `<p><a href="${esc(other)}" hreflang="${hreflang}" lang="${hreflang}">${esc(s.w.otherLang)}</a></p>`;
}

function listBody(events: RaceEvent[], today: string, s: Speaker, pathname: string): string {
  const shown = events
    .filter(pageShown)
    .slice()
    .sort((a, b) => {
      // upcoming first (soonest on top), then past events (latest on top)
      const ua = a.eventDate >= today;
      const ub = b.eventDate >= today;
      if (ua !== ub) return ua ? -1 : 1;
      return ua ? a.eventDate.localeCompare(b.eventDate) : b.eventDate.localeCompare(a.eventDate);
    });
  const items = shown
    .map((e) => {
      const place = placeLine(e, s);
      const dist = distancesLine(e, s);
      const price = priceLine(e, s);
      const phase = phaseText(e, today, s);
      const lines = [
        `<p class="pr-meta">${esc(s.date(e.eventDate))}${place ? ` · ${esc(place)}` : ''}</p>`,
        dist ? `<p class="pr-meta">${esc(s.w.distances)}: ${esc(dist)}${price ? ` · ${esc(s.w.fee)} ${esc(price)}` : ''}</p>` : '',
        phase ? `<p class="pr-meta">${esc(s.w.status)}: ${esc(phase)}</p>` : '',
        e.tagline ? `<p>${esc(s.t(e.tagline))}</p>` : '',
      ].join('');
      return `<li><h2><a href="${esc(s.href(eventPath(e)))}">${esc(s.title(e))}</a></h2>${lines}</li>`;
    })
    .join('');
  return `<main class="pr" lang="${s.lang}">${langSwitch(pathname, s)}<h1>${esc(s.w.allEvents)}</h1><p>${esc(s.w.siteDescription)}</p>${
    shown.length ? `<ul class="pr-list">${items}</ul>` : `<p>${esc(s.w.noEvents)}</p>`
  }</main>`;
}

function detailBody(e: RaceEvent, org: Organization | undefined, today: string, s: Speaker, pathname: string): string {
  const { w } = s;
  const parts: string[] = [];
  parts.push(langSwitch(pathname, s));
  parts.push(`<p><a href="${esc(s.href('/events'))}">${esc(w.backToAll)}</a></p>`);
  if (e.coverImageUrl && !e.coverImageUrl.startsWith('data:')) {
    // an alt text the dictionary cannot translate would put Thai on an English page: the title says it instead
    const alt = e.coverImageAlt ? s.t(e.coverImageAlt) : '';
    const altFits = alt && !(s.lang === 'en' && /[฀-๿]/.test(alt));
    parts.push(`<img src="${esc(e.coverImageUrl)}" alt="${esc(altFits ? alt : s.title(e))}" width="960" height="400">`);
  }
  parts.push(`<h1>${esc(s.title(e))}</h1>`);
  if (e.tagline) parts.push(`<p>${esc(s.t(e.tagline))}</p>`);
  const facts: string[] = [];
  facts.push(`<li>${esc(w.raceDay)}: ${esc(s.date(e.eventDate))}</li>`);
  const place = placeLine(e, s);
  if (place) facts.push(`<li>${esc(w.venue)}: ${esc(place)}</li>`);
  if (org) facts.push(`<li>${esc(w.organizer)}: ${esc(s.orgName(org))}</li>`);
  const phase = phaseText(e, today, s);
  if (phase) facts.push(`<li>${esc(w.status)}: ${esc(phase)}</li>`);
  if (e.registrationPeriodLabel) facts.push(`<li>${esc(w.registration)}: ${esc(s.t(e.registrationPeriodLabel))}</li>`);
  if (e.kitPickupWindow) facts.push(`<li>${esc(w.kitPickup)}: ${esc(s.t(e.kitPickupWindow))}</li>`);
  parts.push(`<ul>${facts.join('')}</ul>`);

  if (e.categories.length) {
    const rows = e.categories
      .map((c) => {
        const tier = getCurrentTier(c);
        return `<tr><td>${esc(s.t(c.name))}</td><td>${esc(w.km(c.distanceKm))}</td><td>${esc(w.clock(c.startTimeLocal))}</td><td>${
          tier ? `${esc(s.money(tier.priceSatang))}${tier.label ? ` (${esc(s.t(tier.label))})` : ''}` : ''
        }</td></tr>`;
      })
      .join('');
    parts.push(
      `<h2>${esc(w.distancesAndFees)}</h2><table><thead><tr><th>${esc(w.category)}</th><th>${esc(w.distance)}</th><th>${esc(w.startTime)}</th><th>${esc(w.fee)}</th></tr></thead><tbody>${rows}</tbody></table>`
    );
  }
  const about = (e.overviewParagraphs ?? []).filter((p) => p.trim());
  if (about.length) parts.push(`<h2>${esc(w.about)}</h2>${about.map((p) => `<p>${esc(s.t(p))}</p>`).join('')}`);
  const highlights = (e.highlights ?? []).filter((h) => h.trim());
  if (highlights.length) parts.push(`<h2>${esc(w.highlights)}</h2><ul>${highlights.map((h) => `<li>${esc(s.t(h))}</li>`).join('')}</ul>`);
  const schedule = (e.scheduleItems ?? []).filter((i) => i.title?.trim() || i.timeLabel?.trim());
  if (schedule.length) {
    parts.push(
      `<h2>${esc(w.schedule)}</h2><ul>${schedule
        .map((i) => `<li><strong>${esc(s.t(i.timeLabel))}</strong> ${esc(s.t(i.title))}${i.detail ? ` — ${esc(s.t(i.detail))}` : ''}</li>`)
        .join('')}</ul>`
    );
  }
  const pack = (e.racePackItems ?? []).filter((i) => i.title?.trim());
  if (pack.length) {
    parts.push(
      `<h2>${esc(w.racePack)}</h2><ul>${pack
        .map((i) => `<li><strong>${esc(s.t(i.title))}</strong>${i.detail ? ` — ${esc(s.t(i.detail))}` : ''}${i.scope ? ` (${esc(s.t(i.scope))})` : ''}</li>`)
        .join('')}</ul>`
    );
  }
  if (runnerEventPhase(e, today)?.canRegister) parts.push(`<p><a href="${esc(s.href(`${eventPath(e)}/register`))}">${esc(w.register)}</a></p>`);
  return `<main class="pr" lang="${s.lang}">${parts.join('')}</main>`;
}

function eventJsonLd(e: RaceEvent, org: Organization | undefined, origin: string, s: Speaker) {
  const statusMap: Partial<Record<RaceEvent['status'], string>> = {
    cancelled: 'https://schema.org/EventCancelled',
    suspended: 'https://schema.org/EventPostponed',
  };
  const image = absolute(origin, e.coverImageUrl);
  const other = s.lang === 'en' ? e.titleTh : e.titleEn;
  return {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name: s.title(e),
    alternateName: other && other !== s.title(e) ? other : undefined,
    description: e.tagline ? s.t(e.tagline) : undefined,
    inLanguage: s.lang,
    startDate: e.eventDate,
    eventStatus: statusMap[e.status] ?? 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place',
      name: s.t(e.venue || e.province),
      address: { '@type': 'PostalAddress', addressRegion: s.t(e.province), addressCountry: 'TH' },
    },
    image: image ? [image] : undefined,
    url: origin + s.href(eventPath(e)),
    organizer: org ? { '@type': 'Organization', name: s.orgName(org) } : undefined,
    offers: e.categories
      .map((c) => {
        const tier = getCurrentTier(c);
        return tier
          ? {
              '@type': 'Offer',
              name: s.t(c.name),
              price: (tier.priceSatang / 100).toFixed(2),
              priceCurrency: 'THB',
              url: origin + s.href(`${eventPath(e)}/register`),
            }
          : null;
      })
      .filter(Boolean),
  };
}

interface Head {
  title: string;
  description: string;
  /** the page's address without ?lang, for canonical and the language alternates */
  path?: string;
  image?: string;
  noindex?: boolean;
  jsonLd?: unknown;
  ogType?: string;
}

function headTags(h: Head, origin: string, s: Speaker): string {
  const tags = [
    `<meta name="description" content="${esc(h.description)}">`,
    `<meta property="og:site_name" content="${esc(s.w.siteName)}">`,
    `<meta property="og:title" content="${esc(h.title)}">`,
    `<meta property="og:description" content="${esc(h.description)}">`,
    `<meta property="og:type" content="${esc(h.ogType ?? 'website')}">`,
    `<meta property="og:locale" content="${s.w.locale}">`,
    `<meta name="twitter:card" content="${h.image ? 'summary_large_image' : 'summary'}">`,
  ];
  if (h.path) {
    const canonical = origin + s.href(h.path);
    tags.push(
      `<link rel="canonical" href="${esc(canonical)}">`,
      `<meta property="og:url" content="${esc(canonical)}">`,
      `<link rel="alternate" hreflang="th" href="${esc(origin + h.path)}">`,
      `<link rel="alternate" hreflang="en" href="${esc(`${origin}${h.path}?lang=en`)}">`,
      `<link rel="alternate" hreflang="x-default" href="${esc(origin + h.path)}">`
    );
  }
  if (h.image) tags.push(`<meta property="og:image" content="${esc(h.image)}">`);
  if (h.noindex) tags.push('<meta name="robots" content="noindex">');
  if (h.jsonLd) tags.push(`<script type="application/ld+json">${jsonForScript(h.jsonLd)}</script>`);
  return tags.join('\n    ');
}

/** index.html with the page's language, title, head tags and (for public pages) text in #root */
function fill(indexHtml: string, head: Head, body: string | null, origin: string, s: Speaker): string {
  let out = indexHtml.replace(/<html lang="[^"]*"/, `<html lang="${s.lang}"`);
  out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(head.title)}</title>`);
  out = out.replace('</head>', `    ${headTags(head, origin, s)}\n    ${body ? STYLE : ''}\n  </head>`);
  if (body) out = out.replace(/<div id="root"><\/div>/, `<div id="root">${body}</div>`);
  return out;
}

/** the language a request asks for: ?lang=en, else Thai */
export function pageLang(query: unknown): PageLang {
  return query === 'en' ? 'en' : 'th';
}

/**
 * The HTML to send for a GET of `pathname`.
 * @param origin the site's own address, e.g. https://kratai.hybrid.run (no trailing slash)
 */
export function renderPage(
  indexHtml: string,
  pathname: string,
  data: PublicData,
  origin: string,
  now = Date.now(),
  lang: PageLang = 'th'
): Rendered {
  const s = speaker(lang);
  const { w } = s;
  const today = bangkokToday(now);
  const trimmed = pathname.replace(/\/+$/, '') || '/';
  const clean = trimmed.toLowerCase();

  if (clean === '/' || clean === '/events' || clean === '/calendar') {
    const path = clean === '/calendar' ? '/' : clean;
    return {
      status: 200,
      html: fill(
        indexHtml,
        { title: clean === '/' ? w.homeTitle : `${w.allEvents} — ${w.siteName}`, description: w.siteDescription, path },
        listBody(data.events, today, s, path),
        origin,
        s
      ),
    };
  }

  const m = /^\/events\/([^/]+)(?:\/(register|register-b|shop|results))?$/.exec(trimmed);
  if (m) {
    let slug = m[1];
    try {
      slug = decodeURIComponent(slug);
    } catch {
      // keep it as sent
    }
    const ev = findEvent(data.events, slug);
    if (!ev || !pageShown(ev)) {
      return {
        status: 404,
        html: fill(indexHtml, { title: `${w.notFound} — ${w.siteName}`, description: w.siteDescription, noindex: true }, null, origin, s),
      };
    }
    const org = data.organizations.find((o) => o.id === ev.organizationId);
    const place = placeLine(ev, s);
    const dist = distancesLine(ev, s);
    const desc = [ev.tagline ? s.t(ev.tagline) : '', `${s.date(ev.eventDate)}${place ? ` · ${place}` : ''}`, dist && `${w.distances} ${dist}`]
      .filter(Boolean)
      .join(' · ');
    const path = eventPath(ev);
    return {
      status: 200,
      html: fill(
        indexHtml,
        {
          title: `${s.title(ev)} — ${w.siteName}`,
          description: desc.slice(0, 300),
          path,
          image: absolute(origin, ev.coverImageUrl),
          jsonLd: eventJsonLd(ev, org, origin, s),
          ogType: 'article',
        },
        detailBody(ev, org, today, s, path),
        origin,
        s
      ),
    };
  }

  const isPrivate = PRIVATE_PREFIXES.some((p) => clean === p || clean.startsWith(`${p}/`));
  return {
    status: 200,
    html: fill(indexHtml, { title: w.homeTitle, description: w.siteDescription, noindex: isPrivate }, null, origin, s),
  };
}

export function robotsTxt(origin: string): string {
  return [
    'User-agent: *',
    ...PRIVATE_PREFIXES.map((p) => `Disallow: ${p}`),
    'Allow: /',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

/** every public page in both languages, each entry naming its other-language twin */
export function sitemapXml(origin: string, events: RaceEvent[]): string {
  const paths = ['/', ...events.filter(pageShown).map(eventPath)];
  const entry = (loc: string, path: string) =>
    `  <url><loc>${esc(loc)}</loc>` +
    `<xhtml:link rel="alternate" hreflang="th" href="${esc(origin + path)}"/>` +
    `<xhtml:link rel="alternate" hreflang="en" href="${esc(`${origin}${path}?lang=en`)}"/></url>`;
  const urls = paths.flatMap((p) => [entry(origin + p, p), entry(`${origin}${p}?lang=en`, p)]);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}

/**
 * The site's own address for absolute links: PUBLIC_SITE_URL when set, else the request's host,
 * on https unless it is this computer or a bare IP address (the LAN test site on :3002 is http).
 */
export function siteOrigin(host: string | undefined, forwardedProto: string | undefined): string {
  const fixed = (process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  if (fixed) return fixed;
  const h = (host || 'localhost').trim();
  const bare = h.replace(/:\d+$/, '');
  const local = bare === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(bare) || bare.startsWith('[');
  const proto = forwardedProto?.split(',')[0]?.trim() || (local ? 'http' : 'https');
  return `${local && proto === 'https' && !forwardedProto ? 'http' : proto}://${h}`;
}
