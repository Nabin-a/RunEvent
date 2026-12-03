/**
 * When registration opens (2 Dec 2026, user approved output/announce-follow-mockup "ใช้ตามนี้").
 * An organizer may publish an event as "announced": runners see the page, a countdown and can follow
 * it, but cannot sign up until the opening moment. The moment is `RaceEvent.registrationOpensAt`
 * (ISO with +07:00); without it, the start of the first price tier (date only, Bangkok midnight).
 * The server refuses a registration before it, and the runner pages show the event as announced.
 */
import type { RaceEvent } from '../types';

type OpenFields = Pick<RaceEvent, 'registrationOpensAt' | 'categories'>;

/** the first day of any price tier, YYYY-MM-DD */
export function firstTierStart(ev: Pick<RaceEvent, 'categories'>): string | null {
  const days = ev.categories.flatMap((c) => c.priceTiers.map((t) => t.startsAt.slice(0, 10))).filter(Boolean);
  return days.length ? days.sort()[0] : null;
}

/** the opening moment in ms, or null when nothing says when */
export function registrationOpensAtMs(ev: OpenFields): number | null {
  if (ev.registrationOpensAt) {
    const ms = Date.parse(ev.registrationOpensAt);
    if (Number.isFinite(ms)) return ms;
  }
  const day = firstTierStart(ev);
  return day ? Date.parse(`${day}T00:00:00+07:00`) : null;
}

/** a published event whose registration has not opened yet */
export function isAnnounced(ev: OpenFields & Pick<RaceEvent, 'status'>, now: number): boolean {
  if (ev.status !== 'published') return false;
  const at = registrationOpensAtMs(ev);
  return at !== null && now < at;
}

/** "YYYY-MM-DDTHH:MM" in Bangkok time, as the date and time boxes show it */
export function bangkokLocal(ms: number): { date: string; time: string } {
  const d = new Date(ms + 7 * 3_600_000);
  const iso = d.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
