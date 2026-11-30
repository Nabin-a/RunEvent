/**
 * The event's core facts as the organizer sets them (create form and "ข้อมูลงาน", 28 Nov 2026,
 * from the approved mockup `output/create-event-mockup`): name, race type, race day and first
 * start time, province and venue, and each distance with its length, price and seats.
 *
 * One set of checks for the browser and the server. Nothing here is filled in for the organizer:
 * every distance carries the length, price and seats they typed; only the region is worked out
 * from the province.
 */
import type { RaceCategory, RaceEvent } from '../types';

export type RaceType = RaceEvent['raceType'];
export type Region = RaceEvent['region'];

export const RACE_TYPE_OPTIONS: { value: RaceType; label: string }[] = [
  { value: 'Road Race', label: 'วิ่งถนน' },
  { value: 'Trail', label: 'เทรล' },
  { value: 'City Fun Run', label: 'ฟันรันในเมือง' },
];

const REGION_LISTS: [Region, string[]][] = [
  [
    'เหนือ',
    ['เชียงราย', 'เชียงใหม่', 'น่าน', 'พะเยา', 'แพร่', 'แม่ฮ่องสอน', 'ลำปาง', 'ลำพูน', 'อุตรดิตถ์', 'ตาก', 'กำแพงเพชร',
      'นครสวรรค์', 'พิจิตร', 'พิษณุโลก', 'เพชรบูรณ์', 'สุโขทัย', 'อุทัยธานี'],
  ],
  ['ตะวันออก', ['จันทบุรี', 'ฉะเชิงเทรา', 'ชลบุรี', 'ตราด', 'ปราจีนบุรี', 'ระยอง', 'สระแก้ว']],
  [
    'อีสาน',
    ['กาฬสินธุ์', 'ขอนแก่น', 'ชัยภูมิ', 'นครพนม', 'นครราชสีมา', 'บึงกาฬ', 'บุรีรัมย์', 'มหาสารคาม', 'มุกดาหาร', 'ยโสธร',
      'ร้อยเอ็ด', 'เลย', 'ศรีสะเกษ', 'สกลนคร', 'สุรินทร์', 'หนองคาย', 'หนองบัวลำภู', 'อำนาจเจริญ', 'อุดรธานี', 'อุบลราชธานี'],
  ],
  [
    'ใต้',
    ['กระบี่', 'ชุมพร', 'ตรัง', 'นครศรีธรรมราช', 'นราธิวาส', 'ปัตตานี', 'พังงา', 'พัทลุง', 'ภูเก็ต', 'ยะลา', 'ระนอง', 'สงขลา',
      'สตูล', 'สุราษฎร์ธานี'],
  ],
];
const REGION_OF = new Map<string, Region>(REGION_LISTS.flatMap(([r, ps]) => ps.map((p) => [p, r] as const)));

/** the region the directory filters by; provinces not listed above are central / Bangkok */
export function regionOfProvince(province: string): Region {
  return REGION_OF.get(province.trim()) ?? 'กลางและกรุงเทพฯ';
}

export interface SetupCategoryInput {
  /** an existing distance (editing) or the distance it was copied from (creating from an event) */
  id?: string;
  name: string;
  distanceKm: number;
  /** whole baht */
  priceBaht: number;
  quota: number;
}

export interface EventSetupInput {
  titleTh: string;
  raceType: RaceType;
  /** YYYY-MM-DD */
  eventDate: string;
  /** HH:MM, Asia/Bangkok */
  startTime: string;
  province: string;
  venue: string;
  categories: SetupCategoryInput[];
}

export type SetupErrors = Partial<Record<'titleTh' | 'raceType' | 'eventDate' | 'startTime' | 'province' | 'venue' | 'categories', string>> & {
  /** per distance row, by index */
  rows?: Record<number, Partial<Record<'name' | 'distanceKm' | 'priceBaht' | 'quota', string>>>;
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Checks the organizer's input. `provinces` is the list a province must come from; `today` is
 * YYYY-MM-DD in Asia/Bangkok; `allowPastDate` skips the future-date rule for an event that already
 * happened (editing a past event's name must still work).
 */
export function validateEventSetup(
  input: EventSetupInput,
  opts: { today: string; provinces: readonly string[]; allowPastDate?: boolean }
): SetupErrors {
  const errors: SetupErrors = {};
  if (!input.titleTh.trim()) errors.titleTh = 'ใส่ชื่องาน';
  else if (input.titleTh.trim().length > 120) errors.titleTh = 'ชื่องานยาวเกิน 120 ตัวอักษร';
  if (!RACE_TYPE_OPTIONS.some((o) => o.value === input.raceType)) errors.raceType = 'เลือกประเภทงาน';
  if (!ISO_DAY.test(input.eventDate)) errors.eventDate = 'เลือกวันจัดงาน';
  else if (!opts.allowPastDate && input.eventDate <= opts.today) errors.eventDate = 'วันจัดงานต้องเป็นวันในอนาคต';
  if (!HHMM.test(input.startTime)) errors.startTime = 'ใส่เวลาปล่อยตัว';
  if (!input.province.trim()) errors.province = 'เลือกจังหวัด';
  else if (!opts.provinces.includes(input.province.trim())) errors.province = 'เลือกจังหวัดจากรายการ';
  if (input.venue.trim().length > 200) errors.venue = 'สถานที่ยาวเกิน 200 ตัวอักษร';
  if (!input.categories.length) errors.categories = 'เพิ่มอย่างน้อย 1 ระยะ';
  if (input.categories.length > 12) errors.categories = 'เพิ่มได้ไม่เกิน 12 ระยะ';
  const rows: NonNullable<SetupErrors['rows']> = {};
  input.categories.forEach((c, i) => {
    const r: (typeof rows)[number] = {};
    if (!c.name.trim()) r.name = 'ใส่ชื่อระยะ';
    if (!Number.isFinite(c.distanceKm) || c.distanceKm <= 0 || c.distanceKm > 500) r.distanceKm = 'ใส่ระยะทาง 0.1–500 กม.';
    if (!Number.isInteger(c.priceBaht) || c.priceBaht < 0 || c.priceBaht > 100000) r.priceBaht = 'ใส่ราคาเป็นบาทเต็ม 0–100,000';
    if (!Number.isInteger(c.quota) || c.quota < 1 || c.quota > 100000) r.quota = 'ใส่จำนวนรับ 1–100,000 คน';
    if (Object.keys(r).length) rows[i] = r;
  });
  const names = input.categories.map((c) => c.name.trim().toLowerCase()).filter(Boolean);
  names.forEach((n, i) => {
    if (names.indexOf(n) !== i) rows[i] = { ...rows[i], name: 'ชื่อระยะซ้ำกับระยะอื่น' };
  });
  if (Object.keys(rows).length) errors.rows = rows;
  return errors;
}

export const hasSetupErrors = (e: SetupErrors) => Object.keys(e).length > 0;

/** distance with up to 3 decimals, as typed ("10.5", "42.195") */
export const parseKm = (text: string) => {
  const n = Number(String(text).replace(/,/g, '').trim());
  return text.trim() === '' || !Number.isFinite(n) ? NaN : Math.round(n * 1000) / 1000;
};
/** whole baht ("1,050" → 1050) */
export const parseBaht = (text: string) => {
  const t = String(text).replace(/[,\s฿]/g, '');
  return /^\d+$/.test(t) ? Number(t) : NaN;
};
export const parseCount = parseBaht;

/** the earliest start of the event's distances ("05:30"); '' when none */
export const firstStartTime = (ev: Pick<RaceEvent, 'categories'>) =>
  ev.categories.map((c) => c.startTimeLocal).filter((t) => HHMM.test(t)).sort()[0] ?? '';

/** the price tier a single "ราคา" box edits: the one on sale now, else the first */
export const editablePriceTier = (cat: RaceCategory, today: string) =>
  cat.priceTiers.find((t) => t.startsAt <= today && today <= t.endsAt) ??
  cat.priceTiers.find((t) => t.isCurrent) ??
  cat.priceTiers[0];

const BIB_LETTERS = 'ABCDEFGHJKLMNPRSTUVWXYZ';
const COLORS: RaceCategory['colorTag'][] = ['vermilion', 'navy', 'forest', 'amber'];

/** a BIB prefix not used yet in this event, from the distance name, else the next free letter */
export function freeBibPrefix(name: string, used: string[]): string {
  const first = name.trim().charAt(0).toUpperCase();
  if (/[A-Z]/.test(first) && !used.includes(first)) return first;
  return BIB_LETTERS.split('').find((l) => !used.includes(l)) ?? `D${used.length + 1}`;
}
export const colorFor = (index: number) => COLORS[index % COLORS.length];
