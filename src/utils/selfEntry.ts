import type { RegistrationRecord, UserAccount } from '../types';

/**
 * Is this entry the one the account made for itself? (1 Dec 2026, user report: after reaching the
 * payment step for themself and choosing "สมัครให้คนอื่น", "สมัครให้ตนเอง" could still be picked.)
 *
 * - Entries booked since 1 Dec 2026 carry `orderSelfEntry` (group orders since 28 Nov 2026).
 * - Older single-person entries have no flag: they count as the account's own when the account
 *   booked them and the entry's Thai or English name is the account's own name. The email is not
 *   used: a friend's single entry may carry the buyer's email.
 *
 * Used by the page (to lock "yourself") and by the server (to refuse a second "yourself").
 */
export function isOwnSelfEntry(
  r: Pick<
    RegistrationRecord,
    'runnerUserId' | 'orderSelfEntry' | 'orderEntryCount' | 'participantNameTh' | 'participantNameEn'
  >,
  user: Pick<UserAccount, 'id' | 'fullNameTh' | 'fullNameEn'> | null | undefined
): boolean {
  if (!user || r.runnerUserId !== user.id) return false;
  if (r.orderSelfEntry) return true;
  // a group order's own entry has been flagged since group orders began: the rest are friends
  if (r.orderEntryCount) return false;
  // the entry's email is not a sign: a friend's single entry may carry the buyer's email
  const norm = (x: string | null | undefined) => (x ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const th = norm(user.fullNameTh);
  const en = norm(user.fullNameEn);
  return Boolean((th && norm(r.participantNameTh) === th) || (en && norm(r.participantNameEn) === en));
}
