/*
 * Public pages in the first HTML response (server/prerender.ts, 3 Dec 2026): readers that do not
 * run JavaScript must see the event list and an event's page, and nothing the public may not see.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Organization, RaceEvent } from '../src/types';
import { pageLang, renderPage, robotsTxt, sitemapXml, siteOrigin, thaiDate } from './prerender';
import { toEnglish } from '../src/i18n';

const INDEX = `<!doctype html>
<html lang="th">
  <head>
    <title>กระต่าย</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;
const ORIGIN = 'https://kratai.example.test';
const NOW = Date.parse('2026-12-03T03:00:00Z');

const cast = <T>(v: unknown) => v as T;

function event(over: Partial<RaceEvent>): RaceEvent {
  return cast<RaceEvent>({
    id: 'evt-a',
    code: 'EVT-AAA-2601',
    organizationId: 'org-a',
    titleTh: 'งานวิ่งทดสอบ',
    titleEn: 'Test Run',
    tagline: 'วิ่งรับลมหนาว',
    province: 'เชียงใหม่',
    venue: 'สนามกีฬากลาง',
    eventDate: '2026-12-20',
    timezone: 'Asia/Bangkok',
    status: 'published',
    highlights: ['ปิดถนนตลอดเส้นทาง'],
    overviewParagraphs: ['เส้นทางเลียบคูเมือง'],
    scheduleItems: [{ timeLabel: '20 ธ.ค. 2026 · 05:00 น.', title: 'ปล่อยตัว', detail: '' }],
    racePackItems: [{ title: 'เสื้อแข่งขัน', detail: 'ผ้าแห้งไว', scope: 'ทุกระยะ' }],
    categories: [
      {
        id: 'c1',
        code: '10K',
        name: 'Mini Marathon 10 กม.',
        distanceKm: 10,
        startTimeLocal: '05:00',
        cutoffHours: 2,
        categoryQuota: 100,
        bibPrefix: 'A',
        colorTag: 'navy',
        priceTiers: [{ id: 't1', label: 'Regular', priceSatang: 90000, startsAt: '2026-11-01', endsAt: '2026-12-15', isCurrent: true }],
      },
    ],
    ...over,
  });
}

const ORG = cast<Organization>({ id: 'org-a', nameTh: 'ชมรมวิ่งทดสอบ', nameEn: 'Test Club' });

const data = (events: RaceEvent[]) => ({ events, organizations: [ORG] });

test('the event list carries every public event, not drafts or hidden pages', () => {
  const r = renderPage(
    INDEX,
    '/',
    data([
      event({}),
      event({ id: 'evt-d', code: 'EVT-DRF-2601', titleTh: 'งานร่างลับ', status: 'draft' }),
      event({ id: 'evt-r', code: 'EVT-REV-2601', titleTh: 'งานรอตรวจ', status: 'in_review' }),
      event({ id: 'evt-h', code: 'EVT-HID-2601', titleTh: 'งานซ่อนหน้า', detailPageHidden: cast({ at: '2026-12-01' }) }),
    ]),
    ORIGIN,
    NOW
  );
  assert.equal(r.status, 200);
  assert.match(r.html, /<div id="root"><main class="pr" lang="th">/);
  assert.match(r.html, /งานวิ่งทดสอบ/);
  assert.match(r.html, /href="\/events\/EVT-AAA-2601"/);
  assert.match(r.html, /900 บาท/);
  assert.match(r.html, /เปิดรับสมัคร/);
  assert.doesNotMatch(r.html, /งานร่างลับ|งานรอตรวจ|งานซ่อนหน้า/);
  assert.match(r.html, /<link rel="canonical" href="https:\/\/kratai.example.test\/">/);
});

test("an event's page carries its details, prices and structured data", () => {
  const r = renderPage(INDEX, '/events/evt-aaa-2601', data([event({})]), ORIGIN, NOW);
  assert.equal(r.status, 200);
  assert.match(r.html, /<title>งานวิ่งทดสอบ — กระต่าย<\/title>/);
  for (const text of ['20 ธ.ค. 2569', 'สนามกีฬากลาง, เชียงใหม่', 'ชมรมวิ่งทดสอบ', 'Mini Marathon 10 กม.', '05:00 น.', '900 บาท (Regular)', 'เส้นทางเลียบคูเมือง', 'ปิดถนนตลอดเส้นทาง', 'ปล่อยตัว', 'เสื้อแข่งขัน']) {
    assert.ok(r.html.includes(text), text);
  }
  assert.match(r.html, /href="\/events\/EVT-AAA-2601\/register"/);
  const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(r.html);
  assert.ok(ld);
  const json = JSON.parse(ld![1]);
  assert.equal(json['@type'], 'SportsEvent');
  assert.equal(json.startDate, '2026-12-20');
  assert.equal(json.offers[0].price, '900.00');
  assert.equal(json.offers[0].priceCurrency, 'THB');

  // sub pages of the event show the same text
  for (const sub of ['register', 'shop', 'results']) {
    const s = renderPage(INDEX, `/events/EVT-AAA-2601/${sub}`, data([event({})]), ORIGIN, NOW);
    assert.equal(s.status, 200, sub);
    assert.match(s.html, /Mini Marathon 10 กม\./, sub);
  }
});

test('a draft, an event in review, a hidden page or an unknown code gives 404 and no text', () => {
  const events = [
    event({ id: 'evt-d', code: 'EVT-DRF-2601', titleTh: 'งานร่างลับ', status: 'draft' }),
    event({ id: 'evt-r', code: 'EVT-REV-2601', titleTh: 'งานรอตรวจ', status: 'in_review' }),
    event({ id: 'evt-h', code: 'EVT-HID-2601', titleTh: 'งานซ่อนหน้า', detailPageHidden: cast({ at: '2026-12-01' }) }),
  ];
  for (const code of ['EVT-DRF-2601', 'evt-r', 'EVT-HID-2601', 'EVT-NOPE-0000']) {
    const r = renderPage(INDEX, `/events/${code}`, data(events), ORIGIN, NOW);
    assert.equal(r.status, 404, code);
    assert.match(r.html, /<div id="root"><\/div>/, code);
    assert.match(r.html, /<meta name="robots" content="noindex">/, code);
    assert.doesNotMatch(r.html, /งานร่างลับ|งานรอตรวจ|งานซ่อนหน้า/, code);
  }
});

test('text from the organizer cannot become markup or end the structured-data script', () => {
  const nasty = '</script><script>alert(1)</script><img src=x onerror=alert(2)>';
  const r = renderPage(INDEX, '/events/EVT-AAA-2601', data([event({ titleTh: nasty, tagline: nasty })]), ORIGIN, NOW);
  assert.doesNotMatch(r.html, /<script>alert/);
  assert.doesNotMatch(r.html, /<img src=x/);
  const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(r.html);
  assert.equal(JSON.parse(ld![1]).name, nasty);
});

test('account and team pages are marked noindex and carry no page text', () => {
  for (const p of ['/organizer', '/organizer/events/x/editor', '/profile', '/my-orders', '/platform-admin']) {
    const r = renderPage(INDEX, p, data([event({})]), ORIGIN, NOW);
    assert.equal(r.status, 200, p);
    assert.match(r.html, /<meta name="robots" content="noindex">/, p);
    assert.match(r.html, /<div id="root"><\/div>/, p);
  }
});

test('robots.txt and sitemap.xml', () => {
  const robots = robotsTxt(ORIGIN);
  assert.match(robots, /^User-agent: \*/);
  assert.match(robots, /Disallow: \/organizer/);
  assert.doesNotMatch(robots, /Disallow: \/events/);
  assert.match(robots, /Sitemap: https:\/\/kratai.example.test\/sitemap.xml/);
  const map = sitemapXml(ORIGIN, [event({}), event({ id: 'evt-d', code: 'EVT-DRF-2601', status: 'draft' })]);
  assert.match(map, /<loc>https:\/\/kratai.example.test\/events\/EVT-AAA-2601<\/loc>/);
  assert.doesNotMatch(map, /EVT-DRF-2601/);
});

test('the site address and Thai dates', () => {
  delete process.env.PUBLIC_SITE_URL;
  assert.equal(siteOrigin('kratai.hybrid.run', undefined), 'https://kratai.hybrid.run');
  assert.equal(siteOrigin('192.168.22.125:3002', undefined), 'http://192.168.22.125:3002');
  assert.equal(siteOrigin('localhost:3001', undefined), 'http://localhost:3001');
  assert.equal(siteOrigin('kratai.hybrid.run', 'https'), 'https://kratai.hybrid.run');
  assert.equal(thaiDate('2026-12-13'), '13 ธ.ค. 2569');
});

// English at ?lang=en (3 Dec 2026, user request "ทำ pre-render ภาษาอังกฤษด้วย")
const KNOWN = 'ปล่อยตัวเช้ามืดอากาศเย็น ปิดการจราจรช่วงขาขึ้นดอย 04:00–08:30 น.';

test('?lang=en writes the event list and the event page in English', () => {
  assert.equal(pageLang('en'), 'en');
  assert.equal(pageLang(undefined), 'th');
  assert.equal(pageLang(['en', 'th']), 'th');
  assert.notEqual(toEnglish(KNOWN), KNOWN, 'the dictionary knows this text');
  const ev = event({ highlights: [KNOWN] });
  const list = renderPage(INDEX, '/events', data([ev]), ORIGIN, NOW, 'en');
  assert.equal(list.status, 200);
  assert.match(list.html, /<html lang="en"/);
  assert.match(list.html, /<h1>All running events<\/h1>/);
  assert.match(list.html, /href="\/events\/EVT-AAA-2601\?lang=en">Test Run<\/a>/);
  assert.match(list.html, /THB 900/);
  assert.ok(list.html.includes(`Status: ${toEnglish('เปิดรับสมัคร')}`));
  assert.match(list.html, /<link rel="canonical" href="https:\/\/kratai.example.test\/events\?lang=en">/);

  const page = renderPage(INDEX, '/events/EVT-AAA-2601', data([ev]), ORIGIN, NOW, 'en');
  assert.equal(page.status, 200);
  assert.match(page.html, /<title>Test Run — Kratai<\/title>/);
  for (const text of ['Race day: 20 Dec 2026', 'Organizer: Test Club', 'Distances and entry fees', '10 km', 'THB 900 (Regular)', toEnglish(KNOWN)]) {
    assert.ok(page.html.includes(text), text);
  }
  // a text the dictionary does not know stays as the organizer wrote it, as in the app
  assert.ok(page.html.includes('วิ่งรับลมหนาว'));
  assert.match(page.html, /<link rel="alternate" hreflang="th" href="https:\/\/kratai.example.test\/events\/EVT-AAA-2601">/);
  assert.match(page.html, /<link rel="alternate" hreflang="en" href="https:\/\/kratai.example.test\/events\/EVT-AAA-2601\?lang=en">/);
  assert.match(page.html, /href="\/events\/EVT-AAA-2601\/register\?lang=en"/);
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page.html)![1]);
  assert.equal(ld.name, 'Test Run');
  assert.equal(ld.alternateName, 'งานวิ่งทดสอบ');
  assert.equal(ld.inLanguage, 'en');
  assert.equal(ld.organizer.name, 'Test Club');

  const missing = renderPage(INDEX, '/events/EVT-NOPE-0000', data([ev]), ORIGIN, NOW, 'en');
  assert.equal(missing.status, 404);
  assert.match(missing.html, /<title>Event not found — Kratai<\/title>/);
});

test('each language links to the other, and the sitemap lists both', () => {
  const th = renderPage(INDEX, '/events/EVT-AAA-2601', data([event({})]), ORIGIN, NOW);
  assert.match(th.html, /<a href="\/events\/EVT-AAA-2601\?lang=en" hreflang="en" lang="en">English<\/a>/);
  const en = renderPage(INDEX, '/events/EVT-AAA-2601', data([event({})]), ORIGIN, NOW, 'en');
  assert.match(en.html, /<a href="\/events\/EVT-AAA-2601" hreflang="th" lang="th">ภาษาไทย<\/a>/);
  const map = sitemapXml(ORIGIN, [event({})]);
  assert.match(map, /<loc>https:\/\/kratai.example.test\/events\/EVT-AAA-2601\?lang=en<\/loc>/);
  assert.match(map, /hreflang="en" href="https:\/\/kratai.example.test\/\?lang=en"/);
});

test('an English page never shows a Thai cover description', () => {
  const ev = event({ coverImageUrl: '/event-covers/a.webp', coverImageAlt: 'ภาพแบนเนอร์ที่ไม่มีคำแปล' });
  const en = renderPage(INDEX, '/events/EVT-AAA-2601', data([ev]), ORIGIN, NOW, 'en');
  assert.match(en.html, /<img src="\/event-covers\/a.webp" alt="Test Run"/);
  const th = renderPage(INDEX, '/events/EVT-AAA-2601', data([ev]), ORIGIN, NOW);
  assert.match(th.html, /alt="ภาพแบนเนอร์ที่ไม่มีคำแปล"/);
  const plain = renderPage(INDEX, '/events/EVT-AAA-2601', data([event({ coverImageUrl: '/event-covers/a.webp', coverImageAlt: 'Runners at dawn' })]), ORIGIN, NOW, 'en');
  assert.match(plain.html, /alt="Runners at dawn"/);
});
