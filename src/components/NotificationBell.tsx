import { useEffect, useMemo, useRef, useState } from 'react';
import { tx, txf } from '../i18n';
import type { EventFollow, RaceEvent } from '../types';
import { registrationOpensAtMs } from '../utils/registrationOpen';
import { useDismiss } from '../utils/useDismiss';
import { opensAtLabel } from './FollowParts';
import { IconBell } from './Icons';

/**
 * Bell in the top bar (2 Dec 2026, user approved output/announce-follow-mockup "ใช้ตามนี้").
 * Notices come only from events the runner follows: one when registration opens and one a day
 * before. They are worked out in the browser from the opening time; email and LINE wait for a
 * real messaging service. Which notices were seen is kept per account in this browser only.
 */

const DAY = 86_400_000;
/** an "opened" notice stays this long */
const OPEN_NOTICE_DAYS = 14;

interface Notice {
  id: string;
  eventId: string;
  at: number;
  title: string;
  sub: string;
  opened: boolean;
}

const seenKey = (userId: string) => `kratai.notice-seen.${userId}`;
const readSeen = (userId: string): string[] => {
  try {
    const raw = window.localStorage.getItem(seenKey(userId));
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const writeSeen = (userId: string, ids: string[]) => {
  try {
    window.localStorage.setItem(seenKey(userId), JSON.stringify(ids.slice(-200)));
  } catch {
    /* private mode: the badge simply comes back next visit */
  }
};

function ago(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return txf('{0} นาทีที่แล้ว', min);
  const h = Math.round(min / 60);
  if (h < 24) return txf('{0} ชั่วโมงที่แล้ว', h);
  return txf('{0} วันที่แล้ว', Math.round(h / 24));
}

export function NotificationBell({
  userId,
  events,
  follows,
  onOpenEvent,
}: {
  userId: string;
  events: RaceEvent[];
  follows: EventFollow[];
  onOpenEvent: (eventId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [seen, setSeen] = useState<string[]>(() => readSeen(userId));
  const wrapRef = useRef<HTMLDivElement>(null);
  useDismiss(open, [wrapRef], () => setOpen(false));

  useEffect(() => setSeen(readSeen(userId)), [userId]);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const notices = useMemo(() => {
    const out: Notice[] = [];
    for (const f of follows) {
      const ev = events.find((e) => e.id === f.eventId);
      if (!ev || ev.status !== 'published') continue;
      const at = registrationOpensAtMs(ev);
      if (at === null) continue;
      const title = tx(ev.titleTh);
      // opened: only when the runner was following before it opened
      if (now >= at && now - at < OPEN_NOTICE_DAYS * DAY && Date.parse(f.createdAt) < at) {
        out.push({ id: `open:${ev.id}:${at}`, eventId: ev.id, at, title: txf('เปิดรับสมัครแล้ว: {0}', title), sub: ago(now - at), opened: true });
      } else if (now < at && at - now <= DAY) {
        out.push({ id: `soon:${ev.id}:${at}`, eventId: ev.id, at: at - DAY, title: txf('อีก 1 วันเปิดรับสมัคร: {0}', title), sub: opensAtLabel(at), opened: false });
      }
    }
    return out.sort((a, b) => b.at - a.at);
  }, [events, follows, now]);

  const unread = notices.filter((n) => !seen.includes(n.id)).length;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      const ids = Array.from(new Set([...seen, ...notices.map((n) => n.id)]));
      setSeen(ids);
      writeSeen(userId, ids);
    }
  };

  return (
    <div className="topbar-bell-wrap" ref={wrapRef}>
      <button
        type="button"
        className="topbar-bell"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={unread > 0 ? txf('การแจ้งเตือน ยังไม่อ่าน {0} รายการ', unread) : tx('การแจ้งเตือน')}
        onClick={toggle}
      >
        <IconBell size={17} />
        {unread > 0 && (
          <b className="topbar-bell-count" aria-hidden="true">
            {unread > 9 ? '9+' : unread}
          </b>
        )}
      </button>
      {open && (
        <div className="topbar-bell-panel" role="region" aria-label={tx('การแจ้งเตือน')}>
          <p className="topbar-bell-head">{tx('การแจ้งเตือน')}</p>
          {notices.length === 0 ? (
            <p className="topbar-bell-empty">{tx('ยังไม่มีแจ้งเตือน ติดตามงานที่ยังไม่เปิดรับสมัคร แล้วจะแจ้งที่นี่เมื่อใกล้เปิดและเมื่อเปิดรับ')}</p>
          ) : (
            <ul>
              {notices.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    className={`topbar-bell-item${n.opened ? ' is-open' : ''}`}
                    onClick={() => {
                      setOpen(false);
                      onOpenEvent(n.eventId);
                    }}
                  >
                    <strong>{n.title}</strong>
                    <small>
                      {n.opened ? txf('งานที่คุณติดตาม · {0} · สมัคร', n.sub) : n.sub}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
