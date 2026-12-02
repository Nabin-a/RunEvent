/**
 * What an event still lacks before the organizer can open registration, worked out from its own
 * data (2 Dec 2026: the organizer opens registration without a platform review, user decision
 * "ตัด flow ของผู้ดูแล platform ออกไปก่อน"). The server runs the same checks before it lets an event
 * go to "published", and the event home page shows them live, so the two never disagree.
 */
import type { RaceEvent } from '../types';
import { eventShirtSets } from './shirtSets';

export function openRegistrationChecks(
  ev: Pick<RaceEvent, 'venue' | 'shirtSets' | 'shirtStocks' | 'customSizeChart'>
): RaceEvent['readinessChecks'] {
  return [
    {
      id: 'chk-venue',
      label: 'ใส่สถานที่ปล่อยตัว',
      passed: Boolean(ev.venue.trim()),
      fixTargetHint: 'แก้ที่เมนู ข้อมูลงาน',
    },
    {
      id: 'chk-shirts',
      label: 'เปิดจองเสื้ออย่างน้อย 1 ไซซ์',
      // size sets (or the old per-size pool) with at least one shirt open
      passed: eventShirtSets(ev).some((set) => set.sizes.some((z) => z.total > 0)),
      fixTargetHint: 'แก้ที่เมนู เสื้อและของที่ได้รับ แท็บสต็อก',
    },
  ];
}
