import { useCallback, useEffect, useRef, useState } from 'react';
import Swal from 'sweetalert2';
import { swalLook } from '../RegistrationFormEditor';
import { ZoomControl, scaleOf, usePreviewZoom } from './previewZoom';
import type {
  EditorLock,
  EventCoreText,
  EventCustomBlock,
  EventDetailBlockId,
  EventDetailLayoutItem,
  EventDetailPage,
  EventPageItem,
  PageImage,
  RaceEvent,
} from '../../types';
import {
  DEFAULT_EVENT_DETAIL_LAYOUT,
  EVENT_DETAIL_BLOCKS,
  PAGE_LIMITS,
  coreBlockDef,
  customIdOf,
  customKey,
  headingBlockOf,
  isCoreBlock,
  isSafePageImage,
  isStandardLayout,
  layoutEntries,
  missingPageImages,
  newPageId,
  pageOf,
  pageOutline,
  resetToStandard,
} from '../../data/eventDetailLayout';
import { coreTextOf, mergedCoreText } from '../../data/eventDataPieces';
import { isTotalQuotaEnabled } from '../../utils/eventConfig';
import { tx, txf } from '../../i18n';
import { FaIcon } from '../FaIcon';
import { PanelFoldButton, PanelResizeHandle, panelWidthStyle, usePanelFold } from './panelFold';
import { PREVIEW_PARAM } from '../pagePreview';
import {
  BLOCK_ICON,
  BlockInspector,
  CardInspector,
  CoreInspector,
  ItemInspector,
  PALETTE,
  PALETTE_GROUPS,
  isCoreTextKey,
  itemSummary,
  kindEntry,
  newItem,
  type CoreTextKey,
  type PaletteEntry,
} from '../PageItemEditors';
import { CoverFileInput, CoverInspector, coverFromFile, shownCover, withCover } from './CoverInspector';

/**
 * The event page part of the combined editor "หน้างานและฟอร์มสมัคร" (27 Nov 2026, phase 4c):
 * the organizer arranges the page freely (user decision), with Canva-like locks on blocks.
 * Centre: the real public page in an iframe, fed the unsaved page (click to select, double-click
 * to edit text in place). Right: settings of what is selected, and what can be added.
 *
 * Controlled by the shell (EventStudio), which keeps the page as a draft on the server.
 * The page is always a freely arranged page (v 3): built-in blocks may be moved, hidden or removed.
 */

/** the page runners see now, as a freely arranged page (the template's order when never arranged) */
export function livePage(ev: RaceEvent): EventDetailPage {
  const base: EventDetailPage =
    ev.detailPageV === 3
      ? pageOf(ev)
      : { layout: DEFAULT_EVENT_DETAIL_LAYOUT.map((l) => ({ ...l })), customBlocks: [], ...(ev.detailRegisterCard ? { card: ev.detailRegisterCard } : {}) };
  return { ...base, coreText: coreTextOf(ev), v: 3 };
}
/** the page the editor starts from: the saved draft, else the live page */
export function pageStart(ev: RaceEvent): EventDetailPage {
  if (ev.detailPageDraft && ev.detailPageDraft.v === 3) {
    const { updatedAt: _a, updatedBy: _b, ...page } = ev.detailPageDraft;
    return withOldGallery(ev, { ...page, coreText: mergedCoreText(ev, page.coreText), v: 3 });
  }
  return withOldGallery(ev, livePage(ev));
}

/* "ภาพประกอบเพิ่มเติม" (up to 3 images) was saved but never shown on the page. The editor moves
   those images into a gallery block once (2 Dec 2026, approved output/cover-in-preview-mockup); it
   goes live with the page, and publishing clears the old list (server/publishing.ts). Images the
   page cannot hold (plain http links, or too large) are left out. */
const OLD_GALLERY_BLOCK = 'blk-old-gallery';
function withOldGallery(ev: RaceEvent, page: EventDetailPage): EventDetailPage {
  const urls = (ev.galleryImageUrls ?? []).filter(
    (u) => isSafePageImage(u) && (!u.startsWith('data:') || u.length <= PAGE_LIMITS.galleryImageChars)
  );
  if (urls.length === 0 || page.customBlocks.some((b) => b.id === OLD_GALLERY_BLOCK)) return page;
  if (page.customBlocks.length >= PAGE_LIMITS.customBlocks) return page;
  const block: EventCustomBlock = {
    id: OLD_GALLERY_BLOCK,
    title: 'ภาพบรรยากาศ',
    columns: 1,
    cells: [[{ id: 'it-old-gallery', kind: 'gallery', images: urls.map((url) => ({ url, alt: ev.titleTh })) }]],
  };
  return {
    ...page,
    customBlocks: [...page.customBlocks, block],
    layout: [...page.layout, { block: customKey(OLD_GALLERY_BLOCK), visible: true }],
  };
}

/** where an entry of the "เพิ่ม" panel dragged into the preview lands (2 Dec 2026): a place in the
 *  page's block list, or a column of a free block in front of a piece (null = its end) */
type PageDrop = { kind: 'layout'; at: number } | { kind: 'col'; blockId: string; col: number; before: string | null };
type PalDrag = { kind: 'block'; columns: 1 | 2 | 3 } | { kind: 'piece'; entry: PaletteEntry } | { kind: 'core'; id: EventDetailBlockId };

/** what is selected: a layout key (built-in id or custom:<id>), `item:<blockId>:<itemId>`, 'card', or
 *  'cover' (the hero cover, 2 Dec 2026) */
export type PageSel = string | null;
const itemParts = (key: PageSel) => {
  if (!key?.startsWith('item:')) return null;
  const [, blockId, itemId] = key.split(':');
  return { blockId, itemId };
};
/** the layout key a selection belongs to */
export const blockKeyOf = (key: PageSel): string | null => {
  const it = itemParts(key);
  return it ? customKey(it.blockId) : key && key !== 'card' && key !== 'cover' ? key : null;
};

const PREVIEW_WIDTH = { desktop: 1280, phone: 390 } as const;

/** the one piece of an untitled one-column block: it stands on the page by itself (3 Dec 2026,
 *  the page is one flow; a heading or a paragraph added to the page is such a block) */
export function standalonePiece(b: EventCustomBlock | undefined): EventPageItem | null {
  return b && !b.title.trim() && b.columns === 1 && b.cells[0]?.length === 1 ? b.cells[0][0] : null;
}
/** a piece added to the page as an entry of its own: a heading starts a section (H2) */
const asEntry = (it: EventPageItem): EventPageItem => (it.kind === 'heading' ? { ...it, level: 2 } : it);

/** put text edited in the preview into a piece (same paths as the earlier page editor) */
function applyItemText(it: EventPageItem, path: string, value: string): EventPageItem {
  const [field, a, b] = path.split('.');
  const L = PAGE_LIMITS;
  if (field === 'text') return { ...it, text: value.slice(0, it.kind === 'heading' ? L.heading : L.text) };
  if (field === 'label') return { ...it, label: value.slice(0, L.label) };
  if (field === 'imageAlt') return { ...it, imageAlt: value.slice(0, L.alt) };
  if (field === 'items') {
    const items = [...(it.items ?? [])];
    const at = Number(a);
    if (!value.trim()) items.splice(at, 1);
    else items[Math.min(at, items.length)] = value.slice(0, L.listItem);
    return { ...it, items: items.slice(0, L.listItems) };
  }
  if (field === 'rows') {
    const rows = (it.rows ?? []).map((r) => [...r]);
    const r = Number(a);
    const c = Number(b);
    if (!rows[r] || c >= rows[r].length) return it;
    rows[r][c] = value.slice(0, L.tableCell);
    return { ...it, rows };
  }
  if (field === 'cards' || field === 'timeline') {
    const rows = [...((field === 'cards' ? it.cards : it.timeline) ?? [])] as Record<string, string>[];
    const n = Number(a);
    if (!rows[n] || !b) return it;
    rows[n] = { ...rows[n], [b]: value.slice(0, b === 'detail' ? 400 : 160) };
    return field === 'cards' ? { ...it, cards: rows as unknown as EventPageItem['cards'] } : { ...it, timeline: rows as unknown as EventPageItem['timeline'] };
  }
  if (field === 'faqs') {
    const faqs = (it.faqs ?? []).map((f) => ({ ...f }));
    const n = Number(a);
    if (!faqs[n]) return it;
    if (b === 'q') faqs[n].q = value.slice(0, L.faqQuestion);
    else faqs[n].a = value.slice(0, L.faqAnswer);
    return { ...it, faqs };
  }
  return it;
}

export function StudioPageEditor({
  event,
  canEdit,
  layoutLocked,
  value,
  onChange,
  selected,
  onSelect,
  onStatus,
  onOpenSection,
  panelTab,
  onPanelTab,
}: {
  event: RaceEvent;
  canEdit: boolean;
  /** "lock the layout": nothing may be moved, added or removed (text still editable) */
  layoutLocked: boolean;
  value: EventDetailPage;
  onChange: (next: EventDetailPage) => void;
  selected: PageSel;
  onSelect: (key: PageSel) => void;
  onStatus: (s: { tone: 'idle' | 'err' | 'warn' | 'ok'; text: string }) => void;
  onOpenSection: (section: string) => void;
  panelTab: 'set' | 'add';
  onPanelTab: (t: 'set' | 'add') => void;
}) {
  const [device, setDevice] = useState<'desktop' | 'phone'>('desktop');
  const page = value;
  const entryOf = (key: string) => page.layout.find((l) => l.block === key);
  const lockOf = (key: string | null): EditorLock | undefined => (key ? entryOf(key)?.lock : undefined);
  const editable = (key: string | null) => canEdit && lockOf(key) !== 'all';
  const coreText = mergedCoreText(event, page.coreText);

  const fold = usePanelFold();
  /** a "+" picked between entries in the preview (3 Dec 2026): the next piece goes before this entry
   *  (null = at the end); undefined = none, pieces go after the selected entry */
  const [insertBefore, setInsertBefore] = useState<string | null | undefined>(undefined);
  const [insQuery, setInsQuery] = useState('');
  useEffect(() => {
    if (panelTab === 'set') setInsertBefore(undefined);
  }, [panelTab, selected]);
  /* the cover: one file picker for the inspector's button and a double-click in the preview */
  const coverFileRef = useRef<HTMLInputElement | null>(null);
  const [coverError, setCoverError] = useState('');
  const pageRef = useRef(page);
  const coverFileRefCb = useRef<(f: File) => Promise<void>>(async () => undefined);
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  pageRef.current = page;
  const onCoverFile = async (file: File) => {
    if (!canEdit) return;
    setCoverError('');
    const res = await coverFromFile(file);
    if (!res.ok) {
      setCoverError(res.error);
      return;
    }
    const now = pageRef.current;
    const alt = shownCover(event, now).alt || event.titleTh;
    onChange(withCover(event, now, { url: res.url, alt }));
    onStatus({ tone: 'idle', text: tx('เปลี่ยนรูปปกแล้ว นักวิ่งเห็นเมื่อกดเผยแพร่') });
  };
  coverFileRefCb.current = onCoverFile;
  /* ---------------- changes ---------------- */
  const setLayout = (fn: (l: EventDetailLayoutItem[]) => EventDetailLayoutItem[]) => onChange({ ...page, layout: fn(page.layout) });
  const setBlock = (id: string, fn: (b: EventCustomBlock) => EventCustomBlock) =>
    onChange({ ...page, customBlocks: page.customBlocks.map((b) => (b.id === id ? fn(b) : b)) });
  const patchEntry = (key: string, patch: Partial<EventDetailLayoutItem>) => setLayout((l) => l.map((x) => (x.block === key ? { ...x, ...patch } : x)));
  const setCoreText = (key: CoreTextKey, next: Required<EventCoreText>[CoreTextKey]) =>
    onChange({ ...page, coreText: { ...coreText, ...page.coreText, [key]: next } });
  const setBlockImages = (id: EventDetailBlockId, next: PageImage[]) =>
    onChange({ ...page, coreText: { ...coreText, ...page.coreText, blockImages: { ...coreText.blockImages, [id]: next } } });
  /* the standard template (3 Dec 2026, user decision): every event starts from it and may change it;
     going back hides the free blocks, never deletes them */
  const standard = isStandardLayout(page);
  const missing = missingPageImages(event, page);
  const backToStandard = async () => {
    if (!canEdit || standard) return;
    if (layoutLocked) {
      onStatus({ tone: 'err', text: tx('ล็อกโครงหน้าอยู่ ปลดล็อกก่อนจึงย้าย เพิ่ม หรือลบได้') });
      return;
    }
    const res = await Swal.fire({
      ...swalLook,
      icon: 'question',
      title: tx('คืนเป็นแม่แบบมาตรฐาน?'),
      text: tx('บล็อกของระบบกลับไปเรียงตามแม่แบบและแสดงทุกบล็อก บล็อกที่สร้างเองจะถูกซ่อนไว้ ไม่ถูกลบ ข้อความและรูปยังอยู่ครบ เป็นฉบับร่างจนกว่าจะกดเผยแพร่'),
      showCancelButton: true,
      confirmButtonText: tx('คืนเป็นแม่แบบ'),
      cancelButtonText: tx('ยกเลิก'),
    });
    if (!res.isConfirmed) return;
    onChange(resetToStandard(page));
    onSelect(null);
    onStatus({ tone: 'idle', text: tx('คืนเป็นแม่แบบมาตรฐานแล้ว บล็อกที่สร้างเองซ่อนอยู่ เปิดกลับได้') });
  };
  const guardMove = (key: string) => {
    if (!canEdit) return false;
    if (layoutLocked) {
      onStatus({ tone: 'err', text: tx('ล็อกโครงหน้าอยู่ ปลดล็อกก่อนจึงย้าย เพิ่ม หรือลบได้') });
      return false;
    }
    if (lockOf(key)) {
      onStatus({ tone: 'err', text: tx('บล็อกนี้ล็อกอยู่ ปลดล็อกก่อนจึงย้ายหรือลบได้') });
      return false;
    }
    return true;
  };
  const removeBlock = (key: string) => {
    if (!guardMove(key)) return;
    const cid = customIdOf(key);
    onChange({
      ...page,
      layout: page.layout.filter((l) => l.block !== key),
      customBlocks: cid ? page.customBlocks.filter((b) => b.id !== cid) : page.customBlocks,
    });
    onSelect(null);
    onStatus({ tone: 'idle', text: tx('ลบบล็อกแล้ว ย้อนกลับได้ด้วยปุ่มย้อนกลับ') });
  };
  const duplicateBlock = (key: string) => {
    const cid = customIdOf(key);
    const b = cid && page.customBlocks.find((x) => x.id === cid);
    if (!b || !canEdit || layoutLocked) return;
    if (page.customBlocks.length >= PAGE_LIMITS.customBlocks) {
      onStatus({ tone: 'err', text: txf('เพิ่มบล็อกอิสระได้ไม่เกิน {0} บล็อก', PAGE_LIMITS.customBlocks) });
      return;
    }
    const copy: EventCustomBlock = { ...b, id: newPageId('blk'), cells: b.cells.map((c) => c.map((it) => ({ ...it, id: newPageId('it') }))) };
    const at = page.layout.findIndex((l) => l.block === key) + 1;
    onChange({ ...page, customBlocks: [...page.customBlocks, copy], layout: [...page.layout.slice(0, at), { block: customKey(copy.id), visible: true }, ...page.layout.slice(at)] });
    onSelect(customKey(copy.id));
  };
  /** the place after the selected block; the end when nothing (or a block no longer on the page, e.g.
   *  after an undo) is selected */
  const afterSel = (sel: string | null) => {
    const i = sel ? page.layout.findIndex((l) => l.block === sel) : -1;
    return i < 0 ? page.layout.length : i + 1;
  };
  /** where a new entry goes: the "+" spot picked in the preview, else after the selected entry */
  const insertIndex = () => {
    if (insertBefore === undefined) return afterSel(blockKeyOf(selected));
    const i = insertBefore === null ? -1 : page.layout.findIndex((l) => l.block === insertBefore);
    return i < 0 ? page.layout.length : i;
  };
  /** a new free block after the selected block (or at the end), or at `atIndex` of the layout when
   *  dropped in the preview (2 Dec 2026). No title of its own (3 Dec 2026): headings are pieces */
  const addBlock = (columns: 1 | 2 | 3, first?: EventPageItem, atIndex?: number) => {
    if (!canEdit) return;
    if (layoutLocked) return onStatus({ tone: 'err', text: tx('ล็อกโครงหน้าอยู่ ปลดล็อกก่อนจึงเพิ่มได้') });
    if (page.customBlocks.length >= PAGE_LIMITS.customBlocks) {
      return onStatus({ tone: 'err', text: txf('เพิ่มบล็อกอิสระได้ไม่เกิน {0} บล็อก', PAGE_LIMITS.customBlocks) });
    }
    const b: EventCustomBlock = { id: newPageId('blk'), title: '', columns, cells: Array.from({ length: columns }, (_, i) => (i === 0 && first ? [first] : [])) };
    const at = atIndex ?? insertIndex();
    setInsertBefore(undefined);
    onChange({ ...page, customBlocks: [...page.customBlocks, b], layout: [...page.layout.slice(0, at), { block: customKey(b.id), visible: true }, ...page.layout.slice(at)] });
    onSelect(first ? `item:${b.id}:${first.id}` : customKey(b.id));
    onPanelTab('set');
  };
  /** a piece as an entry of its own after the selected entry (or at the "+" spot); into a column of
   *  the selected block only when that block has columns or a title of its own (3 Dec 2026, the page
   *  is one flow). Dropped in the preview: into the column it was let go over, or at that place */
  const addPiece = (entry: PaletteEntry, drop?: PageDrop) => {
    if (entry.id === 'block') return addBlock(1, undefined, drop?.kind === 'layout' ? drop.at : undefined);
    const it = newItem(entry.id as Exclude<PaletteEntry['id'], 'block'>);
    if (drop?.kind === 'layout') return addBlock(1, asEntry(it), drop.at);
    if (drop?.kind === 'col') {
      const into = page.customBlocks.find((b) => b.id === drop.blockId);
      if (!into || !editable(customKey(into.id))) return onStatus({ tone: 'err', text: tx('บล็อกนี้ล็อกทั้งหมดอยู่ ปลดล็อกก่อนจึงแก้ได้') });
      if ((into.cells[drop.col]?.length ?? 0) >= PAGE_LIMITS.itemsPerColumn) {
        return onStatus({ tone: 'err', text: txf('แต่ละคอลัมน์ใส่ได้ไม่เกิน {0} ชิ้น', PAGE_LIMITS.itemsPerColumn) });
      }
      setBlock(into.id, (b) => ({
        ...b,
        cells: b.cells.map((c, i) => {
          if (i !== drop.col) return c;
          const at = drop.before ? c.findIndex((x) => x.id === drop.before) : -1;
          return at < 0 ? [...c, it] : [...c.slice(0, at), it, ...c.slice(at)];
        }),
      }));
      onSelect(`item:${into.id}:${it.id}`);
      onPanelTab('set');
      return;
    }
    const key = blockKeyOf(selected);
    const cid = key ? customIdOf(key) : null;
    const target = cid ? page.customBlocks.find((b) => b.id === cid) : undefined;
    const intoBlock = insertBefore === undefined && target && editable(key) && entry.id !== 'heading' && (target.columns > 1 || !!target.title.trim());
    if (!target || !intoBlock) return addBlock(1, asEntry(it));
    // the column of the selected piece, right after it; else the end of the first column
    const sp = itemParts(selected);
    const col = Math.max(0, sp && sp.blockId === target.id ? target.cells.findIndex((c) => c.some((x) => x.id === sp.itemId)) : 0);
    if (target.cells[col].length >= PAGE_LIMITS.itemsPerColumn) {
      return onStatus({ tone: 'err', text: txf('แต่ละคอลัมน์ใส่ได้ไม่เกิน {0} ชิ้น', PAGE_LIMITS.itemsPerColumn) });
    }
    setBlock(target.id, (b) => ({
      ...b,
      cells: b.cells.map((c, i) => {
        if (i !== col) return c;
        const after = sp ? c.findIndex((x) => x.id === sp.itemId) : -1;
        const at = after < 0 ? c.length : after + 1;
        return [...c.slice(0, at), it, ...c.slice(at)];
      }),
    }));
    onSelect(`item:${target.id}:${it.id}`);
    onPanelTab('set');
  };
  /** a built-in block that was removed, back after the selected block (or where it was dropped) */
  const addCore = (id: EventDetailBlockId, atIndex?: number) => {
    if (!canEdit || layoutLocked) return;
    const at = atIndex ?? insertIndex();
    setInsertBefore(undefined);
    onChange({ ...page, layout: [...page.layout.slice(0, at), { block: id, visible: true }, ...page.layout.slice(at)] });
    onSelect(id);
    onPanelTab('set');
  };
  const missingCore = EVENT_DETAIL_BLOCKS.filter((d) => !page.layout.some((l) => l.block === d.id));

  /* ---------------- the preview ---------------- */
  const frameRef = useRef<HTMLIFrameElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setBoxWidth(el.clientWidth));
    ro.observe(el);
    setBoxWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const send = useCallback(() => {
    frameRef.current?.contentWindow?.postMessage({ type: 'kr-page-preview', page, selected, readOnly: !canEdit }, window.location.origin);
  }, [page, selected, canEdit]);
  useEffect(() => {
    if (ready) send();
  }, [ready, send]);

  /** text edited in place in the preview */
  const textRef = useRef<(target: string, value: string) => void>(() => undefined);
  textRef.current = (target, val) => {
    if (!canEdit) return;
    if (target === 'card:kicker' || target === 'card:promo') {
      const field = target.slice(5) as 'kicker' | 'promo';
      onChange({ ...page, card: { ...page.card, [field]: val.trim() || undefined } });
      onSelect('card');
      return;
    }
    if (target.startsWith('core:')) {
      const [, block, path] = target.split(':');
      if (!isCoreTextKey(block) || !path) return;
      if (!editable(block)) return onStatus({ tone: 'err', text: tx('บล็อกนี้ล็อกทั้งหมดอยู่ ปลดล็อกก่อนจึงแก้ได้') });
      const [list, nStr, field] = path.split('.');
      const n = Number(nStr);
      if (block === 'about' && (list === 'paragraphs' || list === 'highlights')) {
        const rows = [...coreText.about[list]];
        if (!val.trim()) rows.splice(n, 1);
        else rows[n] = val;
        setCoreText('about', { ...coreText.about, [list]: rows });
      } else if ((block === 'racepack' || block === 'schedule') && list === 'items' && field) {
        const items = coreText[block].items.map((it, i) => (i === n ? { ...it, [field]: val } : it));
        setCoreText(block, { ...coreText[block], items } as Required<EventCoreText>[typeof block]);
      }
      onSelect(block);
      return;
    }
    if (target.startsWith('title:')) {
      const id = target.slice(6);
      if (!editable(customKey(id))) return onStatus({ tone: 'err', text: tx('บล็อกนี้ล็อกทั้งหมดอยู่ ปลดล็อกก่อนจึงแก้ได้') });
      // may be emptied (3 Dec 2026): the block then has no heading of its own
      const title = val.trim().slice(0, PAGE_LIMITS.title);
      setBlock(id, (b) => ({ ...b, title }));
      onSelect(customKey(id));
      return;
    }
    const [kind, blockId, itemId, path] = target.split(':');
    if (kind !== 'item' || !path) return;
    if (!editable(customKey(blockId))) return onStatus({ tone: 'err', text: tx('บล็อกนี้ล็อกทั้งหมดอยู่ ปลดล็อกก่อนจึงแก้ได้') });
    setBlock(blockId, (b) => ({ ...b, cells: b.cells.map((c) => c.map((it) => (it.id === itemId ? applyItemText(it, path, val) : it))) }));
    onSelect(`item:${blockId}:${itemId}`);
  };
  const pickRef = useRef(onSelect);
  pickRef.current = onSelect;
  /** a block or a piece dragged in the preview (30 Nov 2026): `key` goes in front of `before` */
  const moveInPage = (key: string, before: string | null) => {
    if (key.startsWith('item:')) {
      const [, blockId, itemId] = key.split(':');
      const bItem = before?.startsWith('item:') ? before.split(':')[2] : null;
      if (!editable(customKey(blockId))) return onStatus({ tone: 'err', text: tx('บล็อกนี้ล็อกทั้งหมดอยู่ ปลดล็อกก่อนจึงย้ายได้') });
      setBlock(blockId, (b) => ({
        ...b,
        cells: b.cells.map((c) => {
          const from = c.findIndex((it) => it.id === itemId);
          if (from < 0) return c;
          const rest = c.filter((it) => it.id !== itemId);
          const at = bItem ? rest.findIndex((it) => it.id === bItem) : rest.length;
          return [...rest.slice(0, at < 0 ? rest.length : at), c[from], ...rest.slice(at < 0 ? rest.length : at)];
        }),
      }));
      onSelect(key);
      onStatus({ tone: 'idle', text: tx('ย้ายชิ้นส่วนแล้ว') });
      return;
    }
    if (!guardMove(key) || (before && lockOf(before))) return;
    const list = page.layout;
    const moved = list.find((l) => l.block === key);
    if (!moved) return;
    const rest = list.filter((l) => l.block !== key);
    const at = before ? rest.findIndex((l) => l.block === before) : rest.length;
    const next = [...rest.slice(0, at < 0 ? rest.length : at), moved, ...rest.slice(at < 0 ? rest.length : at)];
    // let go where it already was: no change, no message
    if (next.every((l, i) => l.block === list[i]?.block)) return;
    setLayout(() => next);
    onSelect(key);
    onStatus({ tone: 'idle', text: tx('ย้ายบล็อกแล้ว') });
  };
  const moveRef = useRef(moveInPage);
  moveRef.current = moveInPage;
  /** an item of a built-in block's list dragged in the preview (2 Dec 2026): `list` is `racepack`,
   *  `schedule`, `about.paragraphs` or `about.highlights`; the item at `from` goes to `to` */
  const moveCoreItem = (list: string, from: number, to: number) => {
    const [block, field] = list.split('.');
    if (!canEdit || !isCoreTextKey(block)) return;
    if (!editable(block)) return onStatus({ tone: 'err', text: tx('บล็อกนี้ล็อกทั้งหมดอยู่ ปลดล็อกก่อนจึงย้ายได้') });
    const reorder = <T,>(rows: T[]): T[] | null => {
      if (from < 0 || from >= rows.length || to < 0 || to >= rows.length || from === to) return null;
      const next = rows.filter((_, i) => i !== from);
      next.splice(to, 0, rows[from]);
      return next;
    };
    if (block === 'about' && (field === 'paragraphs' || field === 'highlights')) {
      const rows = reorder(coreText.about[field]);
      if (!rows) return;
      setCoreText('about', { ...coreText.about, [field]: rows });
    } else if (block === 'racepack' || block === 'schedule') {
      const items = reorder(coreText[block].items as unknown[]);
      if (!items) return;
      setCoreText(block, { ...coreText[block], items } as Required<EventCoreText>[typeof block]);
    } else return;
    onSelect(block);
    onStatus({ tone: 'idle', text: tx('ย้ายรายการแล้ว ย้อนกลับได้ด้วยปุ่มย้อนกลับ') });
  };
  const coreMoveRef = useRef(moveCoreItem);
  coreMoveRef.current = moveCoreItem;
  /** a "+" between entries in the preview: open the add panel for that spot */
  const insertRef = useRef<(before: string | null) => void>(() => undefined);
  insertRef.current = (before) => {
    if (!canEdit) return;
    if (layoutLocked) return onStatus({ tone: 'err', text: tx('ล็อกโครงหน้าอยู่ ปลดล็อกก่อนจึงเพิ่มได้') });
    onPanelTab('add');
    if (fold.mini) fold.setMini(false);
    setInsertBefore(before);
  };
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frameRef.current?.contentWindow) return;
      const data = e.data as { type?: string; key?: string; target?: string; value?: string; before?: string | null; list?: string; from?: number; to?: number; file?: unknown };
      if (data?.type === 'kr-page-ready') {
        setReady(true);
        send();
      }
      if (data?.type === 'kr-page-pick' && data.key) {
        pickRef.current(data.key);
        onPanelTab('set');
      }
      if (data?.type === 'kr-page-text' && data.target && typeof data.value === 'string') textRef.current(data.target, data.value);
      if (data?.type === 'kr-page-move' && data.key && (typeof data.before === 'string' || data.before === null)) moveRef.current(data.key, data.before);
      if (data?.type === 'kr-page-core-move' && typeof data.list === 'string' && typeof data.from === 'number' && typeof data.to === 'number') {
        coreMoveRef.current(data.list, data.from, data.to);
      }
      if (data?.type === 'kr-page-cover-drop' && data.file instanceof File) {
        pickRef.current('cover');
        onPanelTab('set');
        void coverFileRefCb.current(data.file);
      }
      if (data?.type === 'kr-page-cover-file') {
        pickRef.current('cover');
        onPanelTab('set');
        if (canEditRef.current) coverFileRef.current?.click();
      }
      if (data?.type === 'kr-page-insert' && (typeof data.before === 'string' || data.before === null)) insertRef.current(data.before);
      if (data?.type === 'kr-page-edit-none') onStatus({ tone: 'idle', text: tx('ส่วนนี้แก้ข้อความในตัวอย่างไม่ได้ ใช้แผงตั้งค่าด้านขวา') });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [send, onPanelTab, onStatus]);
  const width = PREVIEW_WIDTH[device];
  const fit = boxWidth > 0 ? Math.min(1, boxWidth / width) : 1;
  const [zoom, setZoom] = usePreviewZoom();
  const scale = scaleOf(zoom, fit);

  /* ------ dragging an entry of the "เพิ่ม" panel into the preview (2 Dec 2026, user request "อยากให้
     drag drop ใน preview ได้ ในส่วนของหน้ารายละเอียดงาน") ------
     The page in the iframe is same-origin, so the editor measures it directly: a bar shows where the
     entry would land (in front of a block, or in a free block's column for a piece), and letting go
     adds it there. A plain click still adds it after the selected block, as before. */
  const [ghost, setGhost] = useState<{ x: number; y: number; label: string } | null>(null);
  const swallowPalClick = useRef(false);
  const clearDropMarks = (doc: Document) =>
    doc
      .querySelectorAll('.page-drop-before, .page-drop-after, .page-drop-into')
      .forEach((x) => x.classList.remove('page-drop-before', 'page-drop-after', 'page-drop-into'));
  const findDrop = (cx: number, cy: number, what: PalDrag): PageDrop | null => {
    const frame = frameRef.current;
    const doc = frame?.contentDocument;
    if (!frame || !doc) return null;
    clearDropMarks(doc);
    const r = frame.getBoundingClientRect();
    if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
    // the page is scaled down in the box: pointer -> the page's own pixels
    const x = (cx - r.left) / scale;
    const y = (cy - r.top) / scale;
    const below = (el: HTMLElement) => {
      const b = el.getBoundingClientRect();
      return y < b.top + b.height / 2;
    };
    if (what.kind === 'piece') {
      const col = doc.elementFromPoint(x, y)?.closest<HTMLElement>('[data-page-col]');
      const [blockId, colStr] = (col?.dataset.pageCol ?? '').split(':');
      if (col && blockId && editable(customKey(blockId))) {
        const items = [...col.querySelectorAll<HTMLElement>(':scope > [data-page-item]')];
        const next = items.find(below);
        if (next) next.classList.add('page-drop-before');
        else if (items.length) items[items.length - 1].classList.add('page-drop-after');
        else col.classList.add('page-drop-into');
        return { kind: 'col', blockId, col: Number(colStr), before: next ? ((next.dataset.pageItem ?? '').split(':')[1] ?? null) : null };
      }
    }
    // the page's own blocks, not the built-in blocks shown inside a free block
    const blocks = [...doc.querySelectorAll<HTMLElement>('[data-page-key]')].filter(
      (el) => !el.parentElement?.closest('[data-page-key], [data-page-item]')
    );
    const next = blocks.find(below);
    if (next) next.classList.add('page-drop-before');
    else if (blocks.length) blocks[blocks.length - 1].classList.add('page-drop-after');
    const at = next ? page.layout.findIndex((l) => l.block === next.dataset.pageKey) : -1;
    return { kind: 'layout', at: at < 0 ? page.layout.length : at };
  };
  const palDrag = (what: PalDrag, label: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      const btn = e.currentTarget;
      // the iframe would swallow the pointer once it is over the page
      btn.setPointerCapture(e.pointerId);
      const sx = e.clientX;
      const sy = e.clientY;
      let on = false;
      let drop: PageDrop | null = null;
      const stop = (apply: boolean) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('keydown', esc);
        document.body.classList.remove('is-st-pal-drag');
        const doc = frameRef.current?.contentDocument;
        if (doc) clearDropMarks(doc);
        setGhost(null);
        if (!on) return;
        swallowPalClick.current = true;
        window.setTimeout(() => (swallowPalClick.current = false), 0);
        if (!apply || !drop) return;
        if (what.kind === 'block') addBlock(what.columns, undefined, drop.kind === 'layout' ? drop.at : undefined);
        else if (what.kind === 'piece') addPiece(what.entry, drop);
        else addCore(what.id, drop.kind === 'layout' ? drop.at : undefined);
      };
      const move = (ev: PointerEvent) => {
        if (!on) {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
          on = true;
          document.body.classList.add('is-st-pal-drag');
        }
        setGhost({ x: ev.clientX, y: ev.clientY, label });
        drop = findDrop(ev.clientX, ev.clientY, what);
        // near the preview's top or bottom edge the page scrolls, so the far end can be reached
        const frame = frameRef.current;
        if (frame && drop) {
          const r = frame.getBoundingClientRect();
          if (ev.clientY < r.top + 70) frame.contentWindow?.scrollBy(0, -28);
          else if (ev.clientY > r.bottom - 70) frame.contentWindow?.scrollBy(0, 28);
        }
      };
      const up = () => stop(true);
      const cancel = () => stop(false);
      const esc = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') stop(false);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('keydown', esc);
    },
  });
  /** a click on a panel entry, unless it ended a drag */
  const palClick = (fn: () => void) => () => {
    if (swallowPalClick.current) return;
    fn();
  };

  /* ---------------- the right panel ---------------- */
  // an untitled block holding one piece is that piece: picking the block edits the piece
  const loneOf = selected && customIdOf(selected) ? page.customBlocks.find((b) => b.id === customIdOf(selected)) : undefined;
  const lone = standalonePiece(loneOf);
  const key = lone && loneOf ? `item:${loneOf.id}:${lone.id}` : selected;
  const item = itemParts(key);
  const selBlock = item ? page.customBlocks.find((b) => b.id === item.blockId) : key && customIdOf(key) ? page.customBlocks.find((b) => b.id === customIdOf(key)) : undefined;
  const bKey = blockKeyOf(key);
  const entry = bKey ? entryOf(bKey) : undefined;
  const lockSeg = bKey && entry && (
    <div className="st-panel-sec">
      <div className="st-field">
        <span>{tx('ล็อกบล็อกนี้')}</span>
        <span className="st-seg" role="group" aria-label={tx('ล็อก')}>
          {(
            [
              ['none', 'lock-open', 'ไม่ล็อก'],
              ['position', 'thumbtack', 'ล็อกตำแหน่ง'],
              ['all', 'lock', 'ล็อกทั้งหมด'],
            ] as const
          ).map(([v, icon, label]) => (
            <button key={v} type="button" aria-pressed={(entry.lock ?? 'none') === v} disabled={!canEdit} onClick={() => patchEntry(bKey, { lock: v === 'none' ? undefined : v })}>
              <FaIcon name={icon} />
              <span>{tx(label)}</span>
            </button>
          ))}
        </span>
        <small className="fe-hint">
          {tx(entry.lock === 'position' ? 'แก้ข้อความได้ แต่ย้ายหรือลบไม่ได้' : entry.lock === 'all' ? 'ย้าย แก้ หรือลบไม่ได้ จนกว่าจะปลดล็อก' : 'ย้าย แก้ และลบได้')}
        </small>
      </div>
      <div className="st-panel-actions">
        <button type="button" className="btn-secondary" disabled={!editable(bKey)} onClick={() => patchEntry(bKey, { visible: !entry.visible })}>
          <FaIcon name={entry.visible ? 'eye-slash' : 'eye'} />
          <span>{tx(entry.visible ? 'ซ่อนบล็อกนี้' : 'แสดงบล็อกนี้')}</span>
        </button>
        <button type="button" className="btn-secondary is-danger" disabled={!canEdit || layoutLocked || !!entry.lock} onClick={() => removeBlock(bKey)}>
          <FaIcon name="trash-can" />
          <span>{tx('ลบบล็อก')}</span>
        </button>
      </div>
    </div>
  );

  /* the "เพิ่ม" panel: search, and where the next piece goes */
  const insMatch = (label: string, keywords: string) => {
    const q = insQuery.trim().toLowerCase();
    return !q || tx(label).toLowerCase().includes(q) || label.toLowerCase().includes(q) || keywords.toLowerCase().includes(q);
  };
  const insEmpty =
    insQuery.trim() !== '' &&
    !PALETTE.some((p) => p.id !== 'block' && insMatch(p.label, p.keywords)) &&
    !insMatch(txf('{0} คอลัมน์', 2), 'columns column grid') &&
    !missingCore.some((d) => insMatch(d.label, d.id));
  const rowLabel = (k: string | null) => (k ? (pageRows(page).find((r) => r.key === k)?.label ?? '') : '');
  const selIntoBlock = insertBefore === undefined && !!selBlock && editable(bKey) && (selBlock.columns > 1 || !!selBlock.title.trim());
  const insWhere =
    insertBefore === null
      ? tx('ชิ้นใหม่จะไปท้ายหน้า')
      : insertBefore !== undefined
        ? txf('ชิ้นใหม่จะแทรกก่อน "{0}"', tx(rowLabel(insertBefore)))
        : selIntoBlock && selBlock
          ? txf('ชิ้นใหม่จะเข้าไปในบล็อก "{0}" ต่อจากที่เลือก (หัวข้อจะต่อจากบล็อกนี้)', selBlock.title.trim() || tx('บล็อกหลายคอลัมน์'))
          : bKey && page.layout.some((l) => l.block === bKey)
            ? txf('ชิ้นใหม่จะต่อจาก "{0}"', tx(rowLabel(bKey)))
            : tx('ชิ้นใหม่จะไปท้ายหน้า');

  let inspector: React.ReactNode = (
    <div className="st-panel-sec">
      <h3>
        <FaIcon name="hand-pointer" /> {tx('เลือกส่วนที่จะแก้')}
      </h3>
      <p className="fe-hint">{tx('คลิกบล็อกในตัวอย่างหรือในเมนูซ้าย ดับเบิลคลิกข้อความในตัวอย่างเพื่อแก้ในที่')}</p>
      {/* page-wide switch (28 Nov 2026, user request): the countdown under the event title */}
      <h3>
        <FaIcon name="stopwatch" /> {tx('นับถอยหลังสู่วันแข่ง')}
      </h3>
      <label className="pe-check">
        <input
          type="checkbox"
          checked={page.card?.showCountdown !== false}
          disabled={!canEdit}
          onChange={(e) => canEdit && onChange({ ...page, card: { ...page.card, showCountdown: e.target.checked } })}
        />
        <span>{tx('แสดงนับถอยหลังใต้ชื่องาน')}</span>
      </label>
      <p className="fe-hint">
        {tx('นักวิ่งเห็นเฉพาะ 30 วันก่อนเวลาปล่อยตัวรอบแรก ตัวอย่างหน้าแสดงตลอดเพื่อให้ดูได้ ไม่แสดงเมื่องานยกเลิก ระงับ หรือจบแล้ว')}
      </p>
    </div>
  );
  if (key === 'cover') {
    inspector = (
      <CoverInspector
        event={event}
        page={page}
        canEdit={canEdit}
        onChange={onChange}
        onPickFile={() => coverFileRef.current?.click()}
        error={coverError}
      />
    );
  } else if (key === 'card') {
    inspector = (
      <CardInspector card={page.card ?? {}} totalQuotaOn={isTotalQuotaEnabled(event)} onChange={(card) => canEdit && onChange({ ...page, card })} onOpenSection={onOpenSection} />
    );
  } else if (key && isCoreBlock(key)) {
    const id = key as EventDetailBlockId;
    inspector = (
      <fieldset className="st-plain" disabled={!editable(key)}>
        <CoreInspector
          blockId={id}
          visible={entry?.visible ?? true}
          onToggle={() => patchEntry(key, { visible: !(entry?.visible ?? true) })}
          text={isCoreTextKey(id) ? coreText[id] : undefined}
          onText={isCoreTextKey(id) ? (next) => setCoreText(id, next) : undefined}
          onOpenSection={onOpenSection}
          hiddenOnPublic={id === 'merch' && event.products.length === 0}
          images={coreText.blockImages[id] ?? []}
          onImages={(next) => setBlockImages(id, next)}
          onError={(text) => onStatus({ tone: 'err', text })}
        />
      </fieldset>
    );
  } else if (item && selBlock) {
    const col = selBlock.cells.findIndex((c) => c.some((x) => x.id === item.itemId));
    const it = selBlock.cells[col]?.find((x) => x.id === item.itemId);
    const alone = standalonePiece(selBlock) === it;
    // a heading of its own: where it sits in the outline (3 Dec 2026)
    let headingNote: React.ReactNode = null;
    if (it?.kind === 'heading' && alone) {
      const outline = pageOutline(page);
      const at = outline.findIndex((o) => o.key === customKey(selBlock.id));
      const o = outline[at];
      if (o) {
        const under = o.end - at - 1;
        headingNote = (
          <div className="pe-hnote">
            <p className="pe-hint">
              {under > 0 ? txf('ใต้หัวข้อนี้มี {0} ส่วน ย้ายหัวข้อในเมนูซ้ายแล้วส่วนใต้หัวข้อไปด้วย', under) : tx('ยังไม่มีอะไรใต้หัวข้อนี้ กด + ในตัวอย่างใต้หัวข้อเพื่อเพิ่ม')}
            </p>
            {o.expected && (
              <p className="pe-warn" role="status">
                <FaIcon name="triangle-exclamation" />
                <span>{txf('ข้ามระดับหัวข้อ: ก่อนหน้านี้เป็น H{0} หัวข้อนี้ควรเป็น H{1} โปรแกรมอ่านหน้าจอจะอ่านโครงหน้าผิด', o.expected - 1, o.expected)}</span>
                <button type="button" className="btn-ghost-sm" onClick={() => setBlock(selBlock.id, (b) => ({ ...b, cells: [[{ ...it, level: o.expected ?? 3 }]] }))}>
                  {txf('เปลี่ยนเป็น H{0}', o.expected)}
                </button>
              </p>
            )}
          </div>
        );
      }
    }
    if (it) {
      inspector = (
        <fieldset className="st-plain" disabled={!editable(customKey(selBlock.id))}>
          <ItemInspector
            item={it}
            block={selBlock}
            col={col}
            index={selBlock.cells[col].indexOf(it)}
            standalone={alone}
            headingNote={headingNote}
            onChange={(patch) => setBlock(selBlock.id, (b) => ({ ...b, cells: b.cells.map((c) => c.map((x) => (x.id === it.id ? { ...x, ...patch } : x))) }))}
            onMove={(dCol, dIdx) =>
              setBlock(selBlock.id, (b) => {
                const cells = b.cells.map((c) => [...c]);
                const i = cells[col].findIndex((x) => x.id === it.id);
                const [moved] = cells[col].splice(i, 1);
                const toCol = Math.max(0, Math.min(cells.length - 1, col + dCol));
                const toIdx = dCol ? cells[toCol].length : Math.max(0, Math.min(cells[col].length, i + dIdx));
                cells[toCol].splice(toIdx, 0, moved);
                return { ...b, cells };
              })
            }
            onDuplicate={() =>
              alone
                ? duplicateBlock(customKey(selBlock.id))
                : setBlock(selBlock.id, (b) => ({ ...b, cells: b.cells.map((c) => c.flatMap((x) => (x.id === it.id ? [x, { ...x, id: newPageId('it') }] : [x]))) }))
            }
            onRemove={() => {
              // a piece standing alone takes its block with it
              if (alone) return removeBlock(customKey(selBlock.id));
              setBlock(selBlock.id, (b) => ({ ...b, cells: b.cells.map((c) => c.filter((x) => x.id !== it.id)) }));
              onSelect(customKey(selBlock.id));
            }}
            onBack={() => onSelect(customKey(selBlock.id))}
            onError={(text) => onStatus({ tone: 'err', text })}
            event={event}
            onOpenSection={onOpenSection}
          />
        </fieldset>
      );
    }
  } else if (selBlock && bKey) {
    inspector = (
      <fieldset className="st-plain" disabled={!editable(bKey)}>
        <BlockInspector
          block={selBlock}
          visible={entry?.visible ?? true}
          onTitle={(t) => setBlock(selBlock.id, (b) => ({ ...b, title: t.slice(0, PAGE_LIMITS.title) }))}
          onColumns={(n) =>
            setBlock(selBlock.id, (b) => {
              const cells = Array.from({ length: n }, (_, i) => b.cells[i] ?? []);
              // pieces of removed columns go to the last kept column
              for (let i = n; i < b.cells.length; i++) cells[n - 1] = [...cells[n - 1], ...b.cells[i]];
              return { ...b, columns: n, cells };
            })
          }
          onSelectItem={(itemId) => onSelect(`item:${selBlock.id}:${itemId}`)}
          onToggle={() => patchEntry(bKey, { visible: !(entry?.visible ?? true) })}
          onDuplicate={() => duplicateBlock(bKey)}
          onRemove={() => removeBlock(bKey)}
          modLabel="Ctrl"
        />
      </fieldset>
    );
  }

  return (
    <div className="st-form" style={panelWidthStyle(fold.width)}>
      <CoverFileInput ref={coverFileRef} onFile={(f) => void onCoverFile(f)} />
      <div className="st-center">
        <div className="st-center-bar">
          <span className="fe-seg" role="group" aria-label={tx('ขนาดจอของตัวอย่าง')}>
            {(['desktop', 'phone'] as const).map((d) => (
              <button key={d} type="button" aria-pressed={device === d} className={device === d ? 'is-on' : ''} onClick={() => setDevice(d)}>
                <FaIcon name={d === 'phone' ? 'mobile-screen' : 'desktop'} />
                <span>{tx(d === 'phone' ? 'มือถือ' : 'เดสก์ท็อป')}</span>
              </button>
            ))}
          </span>
          <span className="fe-hint">{tx('คลิกเพื่อเลือก ดับเบิลคลิกข้อความเพื่อแก้ในที่')}</span>
          <span className={`pg-tpl${standard ? '' : ' is-custom'}`}>
            <FaIcon name={standard ? 'table-list' : 'pen-ruler'} />
            {tx(standard ? 'แม่แบบมาตรฐาน' : 'ปรับแต่งแล้ว')}
          </span>
          {!standard && canEdit && (
            <button type="button" className="btn-ghost-sm" onClick={() => void backToStandard()}>
              <FaIcon name="rotate-left" />
              <span>{tx('คืนเป็นแม่แบบมาตรฐาน')}</span>
            </button>
          )}
          <span className="fe-count">{txf('บล็อกอิสระ {0}/{1}', page.customBlocks.length, PAGE_LIMITS.customBlocks)}</span>
          <ZoomControl zoom={zoom} fit={fit} onChange={setZoom} />
        </div>
        <div
          ref={boxRef}
          className={`fe-preview-frame st-page-frame is-${device}${scale > fit + 0.001 ? ' is-zoomed' : ''}`}
          style={device === 'phone' && scale > fit ? { maxWidth: Math.round(width * scale) + 2 } : undefined}
        >
          {!ready && <p className="fe-preview-loading">{tx('กำลังโหลดตัวอย่าง…')}</p>}
          {/* the box the scaled page takes, so a zoom past the box width scrolls sideways */}
          <div className="fe-zoom-sizer" style={{ width: Math.round(width * scale) }}>
            <iframe
              ref={frameRef}
              key={device}
              title={tx('ตัวอย่างหน้ารายละเอียดงาน (หน้าจริงพร้อมการแก้ไขที่ยังไม่เผยแพร่)')}
              src={`/events/${encodeURIComponent(event.id)}?preview=${PREVIEW_PARAM}`}
              style={{ width, height: `${100 / scale}%`, transform: `scale(${scale})` }}
              onLoad={() => send()}
            />
          </div>
        </div>
      </div>

      <aside className={`st-panel is-page${fold.mini ? ' is-mini' : ''}`} aria-label={tx('ตั้งค่าและเพิ่มส่วนของหน้า')}>
        <PanelFoldButton />
        <div className="st-ptabs" role="tablist" aria-orientation={fold.mini ? 'vertical' : 'horizontal'}>
          {(
            [
              ['set', 'sliders', 'ตั้งค่า'],
              ['add', 'plus', 'เพิ่ม'],
            ] as const
          ).map(([k, icon, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={panelTab === k}
              aria-label={fold.mini ? tx(label) : undefined}
              title={fold.mini ? tx(label) : undefined}
              onClick={() => {
                onPanelTab(k);
                if (fold.mini) fold.setMini(false);
              }}
            >
              <FaIcon name={icon} />
              <span>{tx(label)}</span>
            </button>
          ))}
        </div>
        {panelTab === 'set' ? (
          <>
            {missing.length > 0 && !fold.mini && (
              <div className="pg-missing" role="note">
                <strong>
                  <FaIcon name="image" />
                  {txf('ยังเผยแพร่หน้าฉบับใหม่ไม่ได้ ขาดรูป {0} รายการ', missing.length)}
                </strong>
                <ul>
                  {missing.map((m) => {
                    const blk = m.key.startsWith('alt:') ? (m.key.slice(4) as EventDetailBlockId) : null;
                    return (
                      <li key={m.key}>
                        <span>{tx(m.text)}</span>
                        <button type="button" className="btn-ghost-sm" onClick={() => (blk ? onSelect(blk) : onOpenSection(m.section))}>
                          <FaIcon name={blk ? 'pen' : 'arrow-up-right-from-square'} />
                          <span>{tx(blk ? 'ใส่คำอธิบาย' : 'ไปใส่รูป')}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {inspector}
            {lockSeg}
          </>
        ) : (
          /* WordPress-style inserter (3 Dec 2026, user decision): search, then tiles by group */
          <div className="st-panel-sec st-ins">
            <label className="st-ins-search">
              <FaIcon name="magnifying-glass" />
              <span className="sr-only">{tx('ค้นหาชิ้นส่วน')}</span>
              <input type="search" value={insQuery} placeholder={tx('ค้นหา เช่น หัวข้อ ตาราง ภาพ')} onChange={(e) => setInsQuery(e.target.value)} />
            </label>
            <p className="st-ins-where">
              <FaIcon name="location-crosshairs" />
              <span>{insWhere}</span>
              {insertBefore !== undefined && (
                <button type="button" className="btn-ghost-sm" onClick={() => setInsertBefore(undefined)}>
                  {tx('ยกเลิกตำแหน่งนี้')}
                </button>
              )}
            </p>
            <p className="fe-hint">{tx('คลิกเพื่อเพิ่ม หรือลากไปวางตรงที่ต้องการในตัวอย่าง กด + ระหว่างส่วนในตัวอย่างเพื่อเลือกตำแหน่ง')}</p>
            {layoutLocked && <p className="fe-hint">{tx('ล็อกโครงหน้าอยู่ ปลดล็อกก่อนจึงเพิ่มได้')}</p>}
            {PALETTE_GROUPS.map((g) => {
              const pieces = PALETTE.filter((p) => p.group === g.id && p.id !== 'block' && insMatch(p.label, p.keywords));
              const cols = g.id === 'layout' ? ([2, 3] as const).filter((n) => insMatch(txf('{0} คอลัมน์', n), 'columns column grid')) : [];
              if (pieces.length === 0 && cols.length === 0) return null;
              return (
                <div key={g.id} className="st-ins-group">
                  <span className="fe-pal-title">{tx(g.label)}</span>
                  <div className="st-ins-grid">
                    {pieces.map((p) => (
                      <button key={p.id} type="button" className="st-ins-tile" disabled={!canEdit || (layoutLocked && !selBlock)} onClick={palClick(() => addPiece(p))} {...palDrag({ kind: 'piece', entry: p }, tx(p.label))}>
                        <FaIcon name={p.icon} />
                        <span>{tx(p.label)}</span>
                      </button>
                    ))}
                    {cols.map((n) => (
                      <button key={`cols-${n}`} type="button" className="st-ins-tile" disabled={!canEdit || layoutLocked} onClick={palClick(() => addBlock(n))} {...palDrag({ kind: 'block', columns: n }, txf('{0} คอลัมน์', n))}>
                        <FaIcon name="table-columns" />
                        <span>{txf('{0} คอลัมน์', n)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
            {missingCore.filter((d) => insMatch(d.label, d.id)).length > 0 && (
              <div className="st-ins-group">
                <span className="fe-pal-title">{tx('บล็อกของระบบที่เอาออกไปแล้ว')}</span>
                <div className="st-ins-grid">
                  {missingCore
                    .filter((d) => insMatch(d.label, d.id))
                    .map((d) => (
                      <button key={d.id} type="button" className="st-ins-tile" disabled={!canEdit || layoutLocked} onClick={palClick(() => addCore(d.id))} {...palDrag({ kind: 'core', id: d.id }, tx(d.label))}>
                        <FaIcon name={BLOCK_ICON[d.id]} />
                        <span>{tx(d.label)}</span>
                      </button>
                    ))}
                </div>
              </div>
            )}
            {insEmpty && <p className="fe-hint">{txf('ไม่พบชิ้นส่วนที่ตรงกับ "{0}"', insQuery.trim())}</p>}
          </div>
        )}
      </aside>
      <PanelResizeHandle />
      {ghost && (
        <div className="st-pal-ghost" style={{ left: ghost.x + 14, top: ghost.y + 14 }} aria-hidden="true">
          {ghost.label}
        </div>
      )}
    </div>
  );
}

/** the menu rows of the page: every block in order (hidden ones too), and their pieces. A piece
 *  standing alone (an untitled one-piece block) is a row of its own; rows carry the outline (heading
 *  level, indent, a skipped level, where a heading's section ends) since 3 Dec 2026 */
export function pageRows(page: EventDetailPage) {
  const outline = pageOutline(page);
  return layoutEntries(page).map((e, i) => {
    const custom = e.resolved.custom;
    const lone = standalonePiece(custom);
    const heading = custom ? headingBlockOf(custom) : null;
    const o = outline[i];
    const loneLabel = lone ? ((lone.kind === 'heading' || lone.kind === 'text') && lone.text?.trim() ? itemSummary(lone) : (kindEntry(lone)?.label ?? lone.kind)) : '';
    return {
      key: e.item.block,
      /** what a click selects: the piece itself when it stands alone */
      pickKey: lone && custom ? `item:${custom.id}:${lone.id}` : e.item.block,
      label: custom ? custom.title.trim() || loneLabel || 'กลุ่มคอลัมน์' : coreBlockDef(e.item.block as EventDetailBlockId).label,
      icon: lone ? (kindEntry(lone)?.icon ?? 'square') : custom ? 'table-columns' : BLOCK_ICON[e.item.block as EventDetailBlockId],
      core: !custom,
      /** a heading of its own (its section moves with it) */
      heading: !!heading,
      level: o?.level ?? null,
      depth: o?.depth ?? 0,
      expected: o?.expected ?? null,
      end: o?.end ?? i + 1,
      visible: e.item.visible,
      lock: e.item.lock,
      pieces: custom && !lone ? custom.cells.flat().map((it) => ({ key: `item:${custom.id}:${it.id}`, label: kindEntry(it)?.label ?? it.kind, icon: kindEntry(it)?.icon ?? 'square' })) : [],
    };
  });
}
