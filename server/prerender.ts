import type { Organization, RaceEvent } from '../src/types';
import { getCurrentTier } from '../src/utils/pricing';
import { runnerEventPhase, type RunnerEventPhaseId } from '../src/utils/eventPhase';

/*
 * Public pages in the first HTML response (3 Dec 2026, user request "ทำ pre-render หรือ SSR ให้หน้าสาธารณะ").
 *
 * The site is a React app that builds every page in the browser, so a reader that does not run
 * JavaScript (AI agents' fetch tools, link previews, simple crawlers) saw only the page title.
 * The server now writes the public pages' text into index.html before sending it: the event list
 * on / and /events, and an event's own page on /events/<code>[/register|/shop|/results].
 *
 * This is plain HTML inside <div id="root">, not the React tree: main.tsx mounts with createRoot,
 * which replaces it on the first render, so the app never hydrates against it and the two can
 * never disagree in a way that breaks the page. The text comes from the same visitor-scoped
 * snapshot /api/bootstrap gives a signed-out visitor, so nothing private reaches it.
 */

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

const SITE_NAME = 'กระต่าย';
const SITE_DESCRIPTION = 'รวมงานวิ่งทั่วประเทศไทย ดูรายละเอียดงาน ระยะ ราคา และสมัครวิ่งออนไลน์';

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

const THAI_DATE = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** "2026-12-13" as "13 ธ.ค. 2569", the way formatBasisDate() in src/utils/age.ts writes it in Thai */
export function thaiDate(iso: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return '';
  return THAI_DATE.format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))));
}

const baht = (satang: number) => `${(satang / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} บาท`;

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

function placeLine(e: RaceEvent): string {
  return [e.venue, e.province].filter((s) => s && s.trim()).join(', ');
}

function priceLine(e: RaceEvent): string {
  const prices = e.categories.map((c) => getCurrentTier(c)?.priceSatang).filter((n): n is number => typeof n === 'number');
  if (prices.length === 0) return '';
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  return lo === hi ? baht(lo) : `${baht(lo)} – ${baht(hi)}`;
}

function distancesLine(e: RaceEvent): string {
  return e.categories.map((c) => `${c.distanceKm} กม.`).join(' / ');
}

function phaseText(e: RaceEvent, today: string): string {
  const p = runnerEventPhase(e, today);
  return p ? PHASE_LABEL[p.id] : '';
}

const STYLE = `<style id="prerender-style">
.pr{max-width:960px;margin:0 auto;padding:1.35rem 1rem 1.85rem;font-family:Anuphan,system-ui,sans-serif;font-size:1rem;line-height:1.6;color:#34495f;background:#f7f8fa}
.pr a{color:#34495f;text-decoration:underline}.pr h1{font-size:1.75rem;line-height:1.3;margin:0 0 0.6rem}.pr h2{font-size:1.375rem;margin:1.85rem 0 0.6rem}
.pr ul{padding-left:1.35rem}.pr li{margin:0.35rem 0}.pr .pr-meta{color:#475569;font-size:0.9375rem;margin:0 0 0.35rem}
.pr .pr-list{list-style:none;padding:0;display:grid;gap:1rem}.pr .pr-list li{background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:1rem}
.pr .pr-list h2{margin:0 0 0.35rem;font-size:1.125rem}.pr img{max-width:100%;height:auto;border-radius:12px}
.pr table{border-collapse:collapse;width:100%;background:#ffffff}.pr th,.pr td{text-align:left;padding:0.35rem 0.6rem;border-bottom:1px solid #e2e8f0}
</style>`;

function listBody(events: RaceEvent[], today: string): string {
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
      const lines = [
        `<p class="pr-meta">${esc(thaiDate(e.eventDate))}${placeLine(e) ? ` · ${esc(placeLine(e))}` : ''}</p>`,
        distancesLine(e) ? `<p class="pr-meta">ระยะ: ${esc(distancesLine(e))}${priceLine(e) ? ` · ค่าสมัคร ${esc(priceLine(e))}` : ''}</p>` : '',
        phaseText(e, today) ? `<p class="pr-meta">สถานะ: ${esc(phaseText(e, today))}</p>` : '',
        e.tagline ? `<p>${esc(e.tagline)}</p>` : '',
      ].join('');
      return `<li><h2><a href="${esc(eventPath(e))}">${esc(e.titleTh)}</a></h2>${lines}</li>`;
    })
    .join('');
  return `<main class="pr"><h1>งานวิ่งทั้งหมด</h1><p>${esc(SITE_DESCRIPTION)}</p>${
    shown.length ? `<ul class="pr-list">${items}</ul>` : '<p>ยังไม่มีงานวิ่งที่เปิดให้ดูในตอนนี้</p>'
  }</main>`;
}

function detailBody(e: RaceEvent, org: Organization | undefined, today: string): string {
  const parts: string[] = [];
  parts.push(`<p><a href="/events">← งานวิ่งทั้งหมด</a></p>`);
  if (e.coverImageUrl && !e.coverImageUrl.startsWith('data:')) {
    parts.push(`<img src="${esc(e.coverImageUrl)}" alt="${esc(e.coverImageAlt || e.titleTh)}" width="960" height="400">`);
  }
  parts.push(`<h1>${esc(e.titleTh)}</h1>`);
  if (e.tagline) parts.push(`<p>${esc(e.tagline)}</p>`);
  const facts: string[] = [];
  facts.push(`<li>วันแข่ง: ${esc(thaiDate(e.eventDate))}</li>`);
  if (placeLine(e)) facts.push(`<li>สถานที่: ${esc(placeLine(e))}</li>`);
  if (org) facts.push(`<li>ผู้จัดงาน: ${esc(org.nameTh)}</li>`);
  if (phaseText(e, today)) facts.push(`<li>สถานะ: ${esc(phaseText(e, today))}</li>`);
  if (e.registrationPeriodLabel) facts.push(`<li>ช่วงรับสมัคร: ${esc(e.registrationPeriodLabel)}</li>`);
  if (e.kitPickupWindow) facts.push(`<li>รับอุปกรณ์: ${esc(e.kitPickupWindow)}</li>`);
  parts.push(`<ul>${facts.join('')}</ul>`);

  if (e.categories.length) {
    const rows = e.categories
      .map((c) => {
        const tier = getCurrentTier(c);
        return `<tr><td>${esc(c.name)}</td><td>${esc(c.distanceKm)} กม.</td><td>${esc(c.startTimeLocal)} น.</td><td>${
          tier ? `${esc(baht(tier.priceSatang))}${tier.label ? ` (${esc(tier.label)})` : ''}` : ''
        }</td></tr>`;
      })
      .join('');
    parts.push(
      `<h2>ระยะและค่าสมัคร</h2><table><thead><tr><th>ประเภท</th><th>ระยะ</th><th>เวลาปล่อยตัว</th><th>ค่าสมัคร</th></tr></thead><tbody>${rows}</tbody></table>`
    );
  }
  const about = (e.overviewParagraphs ?? []).filter((p) => p.trim());
  if (about.length) parts.push(`<h2>เกี่ยวกับงาน</h2>${about.map((p) => `<p>${esc(p)}</p>`).join('')}`);
  const highlights = (e.highlights ?? []).filter((h) => h.trim());
  if (highlights.length) parts.push(`<h2>ไฮไลต์</h2><ul>${highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>`);
  const schedule = (e.scheduleItems ?? []).filter((s) => s.title?.trim() || s.timeLabel?.trim());
  if (schedule.length) {
    parts.push(
      `<h2>กำหนดการ</h2><ul>${schedule
        .map((s) => `<li><strong>${esc(s.timeLabel)}</strong> ${esc(s.title)}${s.detail ? ` — ${esc(s.detail)}` : ''}</li>`)
        .join('')}</ul>`
    );
  }
  const pack = (e.racePackItems ?? []).filter((i) => i.title?.trim());
  if (pack.length) {
    parts.push(
      `<h2>สิ่งที่ได้รับ</h2><ul>${pack
        .map((i) => `<li><strong>${esc(i.title)}</strong>${i.detail ? ` — ${esc(i.detail)}` : ''}${i.scope ? ` (${esc(i.scope)})` : ''}</li>`)
        .join('')}</ul>`
    );
  }
  const phase = runnerEventPhase(e, today);
  if (phase?.canRegister) parts.push(`<p><a href="${esc(eventPath(e))}/register">สมัครวิ่งงานนี้</a></p>`);
  return `<main class="pr">${parts.join('')}</main>`;
}

function eventJsonLd(e: RaceEvent, org: Organization | undefined, origin: string) {
  const statusMap: Partial<Record<RaceEvent['status'], string>> = {
    cancelled: 'https://schema.org/EventCancelled',
    suspended: 'https://schema.org/EventPostponed',
  };
  const image = absolute(origin, e.coverImageUrl);
  return {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name: e.titleTh,
    alternateName: e.titleEn || undefined,
    description: e.tagline || undefined,
    startDate: e.eventDate,
    eventStatus: statusMap[e.status] ?? 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: { '@type': 'Place', name: e.venue || e.province, address: { '@type': 'PostalAddress', addressRegion: e.province, addressCountry: 'TH' } },
    image: image ? [image] : undefined,
    url: origin + eventPath(e),
    organizer: org ? { '@type': 'Organization', name: org.nameTh } : undefined,
    offers: e.categories
      .map((c) => {
        const tier = getCurrentTier(c);
        return tier
          ? { '@type': 'Offer', name: c.name, price: (tier.priceSatang / 100).toFixed(2), priceCurrency: 'THB', url: `${origin}${eventPath(e)}/register` }
          : null;
      })
      .filter(Boolean),
  };
}

interface Head {
  title: string;
  description: string;
  canonical?: string;
  image?: string;
  noindex?: boolean;
  jsonLd?: unknown;
  ogType?: string;
}

function headTags(h: Head): string {
  const tags = [
    `<meta name="description" content="${esc(h.description)}">`,
    `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
    `<meta property="og:title" content="${esc(h.title)}">`,
    `<meta property="og:description" content="${esc(h.description)}">`,
    `<meta property="og:type" content="${esc(h.ogType ?? 'website')}">`,
    `<meta property="og:locale" content="th_TH">`,
    `<meta name="twitter:card" content="${h.image ? 'summary_large_image' : 'summary'}">`,
  ];
  if (h.canonical) tags.push(`<link rel="canonical" href="${esc(h.canonical)}">`, `<meta property="og:url" content="${esc(h.canonical)}">`);
  if (h.image) tags.push(`<meta property="og:image" content="${esc(h.image)}">`);
  if (h.noindex) tags.push('<meta name="robots" content="noindex">');
  if (h.jsonLd) tags.push(`<script type="application/ld+json">${jsonForScript(h.jsonLd)}</script>`);
  return tags.join('\n    ');
}

/** index.html with the page's own title, head tags and (for public pages) text in #root */
function fill(indexHtml: string, head: Head, body: string | null): string {
  let out = indexHtml.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(head.title)}</title>`);
  out = out.replace('</head>', `    ${headTags(head)}\n    ${body ? STYLE : ''}\n  </head>`);
  if (body) out = out.replace(/<div id="root"><\/div>/, `<div id="root">${body}</div>`);
  return out;
}

/**
 * The HTML to send for a GET of `pathname`.
 * @param origin the site's own address, e.g. https://kratai.hybrid.run (no trailing slash)
 */
export function renderPage(indexHtml: string, pathname: string, data: PublicData, origin: string, now = Date.now()): Rendered {
  const today = bangkokToday(now);
  const clean = (pathname.replace(/\/+$/, '') || '/').toLowerCase();
  const homeTitle = `${SITE_NAME} — แพลตฟอร์มงานวิ่งและระบบบริหารผู้จัดงาน`;

  if (clean === '/' || clean === '/events' || clean === '/calendar') {
    return {
      status: 200,
      html: fill(
        indexHtml,
        { title: clean === '/' ? homeTitle : `งานวิ่งทั้งหมด — ${SITE_NAME}`, description: SITE_DESCRIPTION, canonical: `${origin}${clean === '/calendar' ? '/' : clean}` },
        listBody(data.events, today)
      ),
    };
  }

  const m = /^\/events\/([^/]+)(?:\/(register|register-b|shop|results))?$/.exec(pathname.replace(/\/+$/, ''));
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
        html: fill(indexHtml, { title: `ไม่พบงานวิ่งนี้ — ${SITE_NAME}`, description: SITE_DESCRIPTION, noindex: true }, null),
      };
    }
    const org = data.organizations.find((o) => o.id === ev.organizationId);
    const desc = [ev.tagline, `${thaiDate(ev.eventDate)}${placeLine(ev) ? ` · ${placeLine(ev)}` : ''}`, distancesLine(ev) && `ระยะ ${distancesLine(ev)}`]
      .filter(Boolean)
      .join(' · ');
    return {
      status: 200,
      html: fill(
        indexHtml,
        {
          title: `${ev.titleTh} — ${SITE_NAME}`,
          description: desc.slice(0, 300),
          canonical: origin + eventPath(ev),
          image: absolute(origin, ev.coverImageUrl),
          jsonLd: eventJsonLd(ev, org, origin),
          ogType: 'article',
        },
        detailBody(ev, org, today)
      ),
    };
  }

  const isPrivate = PRIVATE_PREFIXES.some((p) => clean === p || clean.startsWith(`${p}/`));
  return {
    status: 200,
    html: fill(indexHtml, { title: homeTitle, description: SITE_DESCRIPTION, noindex: isPrivate }, null),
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

export function sitemapXml(origin: string, events: RaceEvent[]): string {
  const urls = [`${origin}/`, ...events.filter(pageShown).map((e) => origin + eventPath(e))];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${esc(u)}</loc></url>`)
    .join('\n')}\n</urlset>\n`;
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
