/**
 * Shirt size sets (1 Dec 2026, user request: organizers make their own size tables, each named for
 * whom it is — men, women, kids, unisex or a type of their own — and reuse them across their own
 * events only). Plan: docs/size-sets-plan.md. Used by the server and the pages alike.
 *
 * - The organization keeps a library (`Organization.sizeSets`).
 * - An event holds copies (`RaceEvent.shirtSets`); editing the library later does not change it.
 * - An event saved before sets existed has one set made from its old `shirtStocks` ("set-legacy").
 * - How many shirts of a size are taken is counted from the registrations that hold a place
 *   (confirmed or waiting for payment), never from a stored counter, so cancelled, refunded and
 *   expired entries give their shirt back by themselves.
 */
import type {
  EventShirtSet,
  OrgSizeSet,
  PlatformShirtSizeOption,
  RaceEvent,
  RegistrationRecord,
  ShirtStock,
  SizeSetType,
  SizeSetUnit,
} from '../types';

export const LEGACY_SET_ID = 'set-legacy';
export const SET_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
export const SIZE_SET_TYPES: SizeSetType[] = ['men', 'women', 'kids', 'unisex', 'custom'];

const TYPE_LABEL_TH: Record<Exclude<SizeSetType, 'custom'>, string> = {
  men: 'ผู้ชาย',
  women: 'ผู้หญิง',
  kids: 'เด็ก',
  unisex: 'รวม (Unisex)',
};

/** what the set is for, as the page names it (the organizer's own words for "custom") */
export function sizeSetTypeLabel(set: { type: SizeSetType; customType?: string }): string {
  if (set.type === 'custom') return set.customType?.trim() || 'อื่น ๆ';
  return TYPE_LABEL_TH[set.type];
}

export function unitLabel(unit: SizeSetUnit): string {
  return unit === 'cm' ? 'ซม.' : 'นิ้ว';
}

const parseMeasure = (v: string | undefined): number | null => {
  const n = Number(String(v ?? '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** the event's sets; an event saved before sets existed gets one made from its shirt stock */
export function eventShirtSets(ev: Pick<RaceEvent, 'shirtSets' | 'shirtStocks' | 'customSizeChart'>): EventShirtSet[] {
  if (Array.isArray(ev.shirtSets) && ev.shirtSets.length > 0) return ev.shirtSets;
  const stocks = Array.isArray(ev.shirtStocks) ? ev.shirtStocks : [];
  return [
    {
      id: LEGACY_SET_ID,
      name: 'เสื้อตามสิทธิ์',
      type: 'unisex',
      unit: 'inch',
      sizes: stocks.map((s) => ({
        code: s.size,
        chest: parseMeasure(ev.customSizeChart?.[s.size]?.chestInch),
        length: parseMeasure(ev.customSizeChart?.[s.size]?.lengthInch),
        total: s.total,
        reservedOrConfirmed: s.reservedOrConfirmed,
      })),
    },
  ];
}

/** the sets a runner of this distance may pick from (a set with no distances listed fits all) */
export function setsForCategory(sets: EventShirtSet[], categoryId: string | null | undefined): EventShirtSet[] {
  return sets.filter((s) => !s.categoryIds || s.categoryIds.length === 0 || !categoryId || s.categoryIds.includes(categoryId));
}

const holdsPlace = (r: Pick<RegistrationRecord, 'registrationStatus'>) =>
  r.registrationStatus === 'confirmed' || r.registrationStatus === 'pending_payment';

/** the set an entry's shirt counts against: its own, else (older entries) the legacy set, else the
 *  first set that has that size */
export function entrySetId(r: Pick<RegistrationRecord, 'shirtSetId' | 'shirtSize'>, sets: EventShirtSet[]): string | null {
  if (r.shirtSetId && sets.some((s) => s.id === r.shirtSetId)) return r.shirtSetId;
  const legacy = sets.find((s) => s.id === LEGACY_SET_ID);
  if (legacy) return legacy.id;
  return sets.find((s) => s.sizes.some((z) => z.code === r.shirtSize))?.id ?? sets[0]?.id ?? null;
}

export const usageKey = (setId: string, size: string) => `${setId}\u0000${size}`;

/** shirts taken per (set, size), from the entries that hold a place in the event */
export function shirtUsage(
  sets: EventShirtSet[],
  regs: Pick<RegistrationRecord, 'eventId' | 'registrationStatus' | 'shirtSetId' | 'shirtSize'>[],
  eventId: string
): Map<string, number> {
  const used = new Map<string, number>();
  for (const r of regs) {
    if (r.eventId !== eventId || !holdsPlace(r) || !r.shirtSize) continue;
    const setId = entrySetId(r, sets);
    if (!setId) continue;
    const k = usageKey(setId, r.shirtSize);
    used.set(k, (used.get(k) ?? 0) + 1);
  }
  return used;
}

/** the event with every set's "taken" counted from its entries, and the old per-size stock list
 *  rebuilt from the sets (summed by size name) for the screens that still read it */
export function withShirtCounts(ev: RaceEvent, regs: RegistrationRecord[]): RaceEvent {
  const sets = eventShirtSets(ev);
  const used = shirtUsage(sets, regs, ev.id);
  const counted = sets.map((s) => ({
    ...s,
    sizes: s.sizes.map((z) => ({ ...z, reservedOrConfirmed: used.get(usageKey(s.id, z.code)) ?? 0 })),
  }));
  const bySize = new Map<string, ShirtStock>();
  for (const s of counted)
    for (const z of s.sizes) {
      const cur = bySize.get(z.code) ?? { size: z.code, total: 0, reservedOrConfirmed: 0 };
      bySize.set(z.code, { ...cur, total: cur.total + z.total, reservedOrConfirmed: cur.reservedOrConfirmed + z.reservedOrConfirmed });
    }
  return { ...ev, shirtSets: counted, shirtStocks: [...bySize.values()] };
}

/** an event with no sets of its own shows its organization's default sets as the type tabs
 *  (1 Dec 2026, option A); the stock stays the event's own pool */
export function withOrgDefaults(ev: RaceEvent, orgs: { id: string; sizeSets?: OrgSizeSet[] }[]): RaceEvent {
  const own = (ev.shirtSets ?? []).some((s) => s.id !== LEGACY_SET_ID);
  const defaults = own ? [] : (orgs.find((o) => o.id === ev.organizationId)?.sizeSets ?? []).filter((s) => s.isDefault);
  const { defaultSizeSets: _drop, ...rest } = ev;
  return defaults.length > 0 ? { ...rest, defaultSizeSets: defaults } : rest;
}

/* ---------------- templates for a new set in the library ---------------- */

const KIDS_TEMPLATE: { code: string; chest: number; length: number }[] = [
  { code: '110', chest: 66, length: 46 },
  { code: '120', chest: 70, length: 50 },
  { code: '130', chest: 76, length: 54 },
  { code: '140', chest: 80, length: 58 },
  { code: '150', chest: 86, length: 62 },
];

/** a new set to start from: men / women / unisex take the platform's standard size table, kids
 *  start from 110–150 cm for the organizer to adjust, "custom" starts empty */
export function sizeSetTemplate(
  type: SizeSetType,
  platformSizes: PlatformShirtSizeOption[],
  id: string,
  nowIso: string
): OrgSizeSet {
  const base = { id, type, updatedAt: nowIso } as const;
  if (type === 'kids') {
    return { ...base, name: 'เสื้อเด็ก', unit: 'cm', sizes: KIDS_TEMPLATE.map((z) => ({ ...z })) };
  }
  if (type === 'custom') return { ...base, name: '', customType: '', unit: 'inch', sizes: [] };
  const cut = type === 'men' ? 'Men' : type === 'women' ? 'Women' : 'Unisex';
  const names: Record<string, string> = { men: 'เสื้อผู้ชาย', women: 'เสื้อผู้หญิง', unisex: 'เสื้อ Unisex' };
  return {
    ...base,
    name: names[type],
    unit: 'inch',
    sizes: platformSizes
      .filter((s) => s.enabled)
      .map((s) => ({
        code: s.code,
        chest: parseMeasure(s.chartByType?.[cut]?.chestInch),
        length: parseMeasure(s.chartByType?.[cut]?.lengthInch),
      })),
  };
}

/** problems in a set the organizer typed (shared by the page and the server) */
export function sizeSetProblem(set: Pick<OrgSizeSet, 'id' | 'name' | 'type' | 'customType' | 'unit' | 'sizes'>): string | null {
  if (!SET_ID_RE.test(set.id)) return 'รหัสชุดไซซ์ไม่ถูกต้อง';
  if (!set.name.trim()) return 'ตั้งชื่อชุดไซซ์ก่อนบันทึก';
  if (set.name.trim().length > 60) return 'ชื่อชุดไซซ์ยาวเกิน 60 ตัวอักษร';
  if (!SIZE_SET_TYPES.includes(set.type)) return 'เลือกประเภทของชุดไซซ์';
  if (set.type === 'custom' && !set.customType?.trim()) return `ชุด "${set.name}": ตั้งชื่อประเภทเอง`;
  if (set.unit !== 'inch' && set.unit !== 'cm') return 'เลือกหน่วยขนาด';
  if (set.sizes.length === 0) return `ชุด "${set.name}": เพิ่มไซซ์อย่างน้อย 1 ไซซ์`;
  if (set.sizes.length > 30) return `ชุด "${set.name}": มีไซซ์ได้ไม่เกิน 30 ไซซ์`;
  const seen = new Set<string>();
  for (const z of set.sizes) {
    const code = z.code.trim();
    if (!code) return `ชุด "${set.name}": ไซซ์ทุกแถวต้องมีชื่อ`;
    if (code.length > 20) return `ชุด "${set.name}": ชื่อไซซ์ยาวเกิน 20 ตัวอักษร`;
    if (seen.has(code.toLowerCase())) return `ชุด "${set.name}": ไซซ์ ${code} ซ้ำ`;
    seen.add(code.toLowerCase());
    for (const v of [z.chest, z.length]) {
      if (v !== null && (!Number.isFinite(v) || v <= 0 || v > 400)) return `ชุด "${set.name}" ไซซ์ ${code}: ขนาดต้องเป็นตัวเลขมากกว่า 0`;
    }
  }
  return null;
}
