import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Swal from 'sweetalert2';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { EventDetailPage, OrganizerFieldRequest, RaceEvent } from '../types';
import { contentDiff, libraryOf, withLibraryContent, type EventLibrary, type RequestInput } from '../data/questionLibrary';
import { FLOW_LIMITS, coreBlockOf, flowProblem, flowStepOf, flowWarnings, formFlowOf, isSystemStep, skeletonFlow, withoutRetiredBlocks, pagesToSections } from '../data/formFlow';
import { formStateOf, pageStateOf } from '../data/publishState';
import { isContentField, kindOf } from '../data/registrationForm';
import { tx, txf } from '../i18n';
import { FaIcon } from './FaIcon';
import { swalLook } from './RegistrationFormEditor';
import { PublishBar, fmtEventTime, type PublishVersion } from './studio/PublishBar';
import { StudioFormEditor, type FlowForm } from './studio/StudioFormEditor';
import { StudioPageEditor, blockKeyOf, livePage, pageRows, pageStart, type PageSel } from './studio/StudioPageEditor';
import type { StudioLayer } from './OrganizerNav';
import type { FormDataActions } from './studio/FormDataPanel';
import { PANEL_MINI_KEY, PANEL_WIDTH_KEY, PanelFoldContext } from './studio/panelFold';
import '../studio.css';

/**
 * "หน้างานและฟอร์มสมัคร" (27 Nov 2026, docs/registration-form-editor-plan.md section 9, phase 4):
 * one organizer menu for the event page and the registration form, each with its own publishing
 * state. Left: a collapsible menu like the sidebar (page blocks; the form's steps, which can be added,
 * removed and reordered there). Centre: the page or the step as runners see it. Right: settings / add.
 *
 * Changes are kept as a draft on the server (saved a moment after each change); runners keep
 * seeing the published version until it is published, now or at a set time.
 */

export type PublishAction = 'draft' | 'discard' | 'publish' | 'schedule' | 'cancel-schedule' | 'hide' | 'show' | 'restore';
export type PublishCall = (
  part: 'page' | 'form',
  action: PublishAction,
  body?: Record<string, unknown>
) => Promise<{ ok: boolean; error?: string; warnings?: string[]; event?: RaceEvent }>;

export type Part = 'page' | 'form';
type Status = { tone: 'idle' | 'err' | 'warn' | 'ok'; text: string };
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const HISTORY_MAX = 60;
const AUTOSAVE_MS = 1200;

/** the form the editor starts from: the saved draft, else what runners use now */
const formStart = (ev: RaceEvent): FlowForm =>
  ev.formDraft
    ? {
        fields: ev.formDraft.fields,
        // a draft from before 30 Nov 2026 may have moved the system steps: back in their place
        flow: skeletonFlow(withoutRetiredBlocks(ev.formDraft.flow, ev.formDraft.fields)),
        maxEntries: ev.formDraft.maxEntries ?? liveMaxEntries(ev),
        standard: ev.formDraft.standard ?? ev.formStandardFields ?? {},
      }
    : formLive(ev);
const liveMaxEntries = (ev: RaceEvent) => ev.maxEntriesPerOrder ?? FLOW_LIMITS.entriesDefault;
const formLive = (ev: RaceEvent): FlowForm => ({
  fields: ev.customFields ?? [],
  flow: formFlowOf(ev),
  maxEntries: liveMaxEntries(ev),
  standard: ev.formStandardFields ?? {},
});

/**
 * The editor's left panel as plain lists (the draft when there is one, like the editor shows),
 * for the organizer's event menu: page blocks, then cover images and the sign-up card; form steps
 * numbered (30 Nov 2026, user request).
 */
export function studioLayers(ev: RaceEvent): { page: StudioLayer[]; form: StudioLayer[] } {
  const page: StudioLayer[] = pageRows(pageStart(ev)).map((r) => ({ key: r.key, label: r.label, icon: r.icon, hidden: !r.visible }));
  page.unshift({ key: 'cover', label: 'ภาพปก', icon: 'image' });
  page.push({ key: 'card', label: 'การ์ดสมัคร (ติดขวา)', icon: 'id-card' });
  const form: StudioLayer[] = pagesToSections(formStart(ev)).flow.map((s, i) => ({
    key: s.id,
    label: s.title || 'ขั้นใหม่',
    icon: 'list-check',
    num: i + 1,
    hidden: s.hidden,
  }));
  // the payment step closes every form (a system step in the editor too)
  form.push({ key: 'pay', label: 'ชำระเงิน', icon: 'credit-card', num: form.length + 1 });
  return { page, form };
}

/**
 * One part's draft: what is on screen (with undo), what the server holds, and saving a moment after
 * each change. Going back to exactly what runners use drops the server draft instead of saving it.
 */
function useDraftPart<T>(opts: {
  part: Part;
  start: T;
  /** what the editor opens instead of `start` (a newer shape); differing, it is saved as the draft */
  upgrade?: (v: T) => T;
  live: T;
  hasServerDraft: boolean;
  canEdit: boolean;
  call: PublishCall;
  check?: (v: T) => string | null;
  toBody: (v: T) => Record<string, unknown>;
  onStatus: (s: Status) => void;
  /** a save went through: an earlier error about saving is no longer true */
  onSaved: () => void;
}) {
  const { part, live, hasServerDraft, canEdit, call, check, toBody, onStatus, onSaved } = opts;
  const [hist, setHist] = useState<{ now: T; past: T[]; future: T[] }>(() => ({ now: opts.upgrade ? opts.upgrade(opts.start) : opts.start, past: [], future: [] }));
  const [server, setServer] = useState<T>(opts.start);
  const [saving, setSaving] = useState(false);
  const value = hist.now;
  const dirty = !sameJson(value, server);
  const set = useCallback((next: T) => setHist((h) => (sameJson(h.now, next) ? h : { now: next, past: [...h.past, h.now].slice(-HISTORY_MAX), future: [] })), []);
  const undo = () => setHist((h) => (h.past.length ? { now: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [h.now, ...h.future] } : h));
  const redo = () => setHist((h) => (h.future.length ? { now: h.future[0], past: [...h.past, h.now], future: h.future.slice(1) } : h));
  const reset = (next: T) => {
    setHist({ now: next, past: [], future: [] });
    setServer(next);
  };
  const save = useCallback(async (): Promise<boolean> => {
    if (!canEdit) return false;
    if (sameJson(value, server)) return true;
    const problem = check?.(value);
    if (problem) {
      onStatus({ tone: 'err', text: problem });
      return false;
    }
    setSaving(true);
    const res = sameJson(value, live) && hasServerDraft ? await call(part, 'discard') : await call(part, 'draft', toBody(value));
    setSaving(false);
    if (!res.ok) {
      onStatus({ tone: 'err', text: res.error || tx('บันทึกร่างไม่สำเร็จ ลองอีกครั้ง') });
      return false;
    }
    setServer(value);
    if (res.warnings?.length) onStatus({ tone: 'warn', text: res.warnings[0] });
    else onSaved();
    return true;
  }, [canEdit, value, server, check, live, hasServerDraft, call, part, toBody, onStatus, onSaved]);
  useEffect(() => {
    if (!dirty || !canEdit) return;
    const t = window.setTimeout(() => void save(), AUTOSAVE_MS);
    return () => window.clearTimeout(t);
  }, [dirty, canEdit, save]);
  return { value, set, undo, redo, reset, save, dirty, saving, canUndo: hist.past.length > 0, canRedo: hist.future.length > 0 };
}

export function EventStudio({
  event,
  canEdit,
  answerCounts,
  call,
  onOpenSection,
  startPart = 'page',
  onPart,
  startSel,
  embedded = false,
  treeHost = null,
  view: shown = 'full',
  onRequestOpen,
  dataActions,
  focus = null,
  library,
  fieldRequests = [],
  requestActions,
}: {
  event: RaceEvent;
  canEdit: boolean;
  answerCounts: Record<string, number>;
  call: PublishCall;
  /** another organizer menu (the editor page closes first) */
  onOpenSection: (section: string) => void;
  startPart?: Part;
  /** back to the organizer dashboard */
  /** no longer called: the back / close button was removed (30 Nov 2026, user request); kept for the host */
  onExit?: () => void;
  /** the part on screen changed (kept in the address) */
  onPart?: (part: Part) => void;
  /** the block (page) or step (form) to select on opening, from the organizer's event menu */
  startSel?: string;
  /**
   * Inside the organizer page (30 Nov 2026, user request "ย้าย preview edit มาไว้หน้า /organizer
   * โดยที่ให้ layer อยู่ใน side bar"): the editor fills the main area under the organizer bars, and
   * its layer menu (drag to reorder, add block / step) is drawn into the organizer's left bar.
   */
  embedded?: boolean;
  /** where the layer menu goes on wide screens (the organizer's left bar); phones keep it in place */
  treeHost?: HTMLElement | null;
  /**
   * 'tree': the editor is not open in the main area, only its layer menu shows in the left bar —
   * still editable (drag, add step), saved as a draft like in the editor; picking a row or adding
   * a block asks to open the editor (30 Nov 2026, user request "รวมเป็นตัวเดียว"). The same instance
   * then shows in full, so the drafts and undo history carry over.
   */
  view?: 'full' | 'tree';
  onRequestOpen?: (part: Part) => void;
  /** saves the event data the form's system parts show (distances, prices, shirts, fees) */
  dataActions?: FormDataActions;
  /** a row picked elsewhere (the phone menu): select it; `n` changes for every request */
  focus?: { part: Part; key?: string; n: number } | null;
  /** the questions the event may place (3 Dec 2026, question library) */
  library: EventLibrary;
  /** the event's requests to the platform for a question */
  fieldRequests?: OrganizerFieldRequest[];
  requestActions?: {
    send: (input: RequestInput) => Promise<{ ok: boolean; error?: string }>;
    cancel: (id: string) => Promise<{ ok: boolean; error?: string }>;
  };
}) {
  const [part, setPart] = useState<Part>(startPart);
  const [status, setStatus] = useState<Status>({ tone: 'idle', text: '' });
  const clearError = useCallback(() => setStatus((s) => (s.tone === 'err' ? { tone: 'idle', text: '' } : s)), []);
  const [busy, setBusy] = useState(false);
  const [mobileTree, setMobileTree] = useState(false);
  const [groupOpen, setGroupOpen] = useState<Record<Part, boolean>>({ page: true, form: true });
  const [rowOpen, setRowOpen] = useState<Record<string, boolean>>({});
  /** headings whose section is folded in the menu (3 Dec 2026) */
  const [foldSec, setFoldSec] = useState<Record<string, boolean>>({});
  const [layoutLocked, setLayoutLocked] = useState(false);
  // the menu on the left and the panel on the right can be folded away (WordPress-style editor page)
  const [treeShown, setTreeShown] = useState(true);
  // the right panel folds to a strip of tab icons like the left menu, remembered in this browser
  // (1 Dec 2026, user request)
  const [panelMini, setPanelMiniState] = useState(() => {
    try {
      return window.localStorage.getItem(PANEL_MINI_KEY) === '1';
    } catch {
      return false;
    }
  });
  const setPanelMini = (mini: boolean) => {
    setPanelMiniState(mini);
    try {
      window.localStorage.setItem(PANEL_MINI_KEY, mini ? '1' : '0');
    } catch {
      // blocked storage: folding still works for this visit
    }
  };
  const panelShown = !panelMini;
  /* the open panel can be dragged wider (2 Dec 2026, user request): never narrower than its own
     width, and the CSS keeps the preview wide enough to read; remembered in this browser */
  const [panelWidth, setPanelWidthState] = useState<number | null>(() => {
    try {
      const n = Number(window.localStorage.getItem(PANEL_WIDTH_KEY));
      return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
      return null;
    }
  });
  const setPanelWidth = (w: number | null) => {
    setPanelWidthState(w);
    try {
      if (w === null) window.localStorage.removeItem(PANEL_WIDTH_KEY);
      else window.localStorage.setItem(PANEL_WIDTH_KEY, String(Math.round(w)));
    } catch {
      // blocked storage: the width still holds for this visit
    }
  };
  useEffect(() => onPart?.(part), [part, onPart]);
  // the left bar is shown from 48rem up (organizer-nav.css); below that the menu stays in the editor
  const [wide, setWide] = useState(() => typeof window === 'undefined' || window.matchMedia('(min-width: 48rem)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 48rem)');
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const hosted = !!treeHost && wide;
  // the editor is its own page: the window does not scroll behind it
  useEffect(() => {
    if (embedded) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [embedded]);
  const [pageSel, setPageSel] = useState<PageSel>(() => (startPart === 'page' && startSel ? (startSel as PageSel) : null));
  const [pagePanel, setPagePanel] = useState<'set' | 'add'>('set');

  const form = useDraftPart<FlowForm>({
    part: 'form',
    start: formStart(event),
    // pages of a form saved before 30 Nov 2026 become headed sections of the details step; a
    // question whose text differs from the library takes the platform's text (3 Dec 2026)
    upgrade: (v) => {
      const u = pagesToSections(v);
      return {
        ...u,
        fields: u.fields.map((f) => {
          const q = libraryOf(f, library);
          return q && contentDiff(f, q).length ? withLibraryContent(f, q) : f;
        }),
      };
    },
    live: formLive(event),
    hasServerDraft: !!event.formDraft,
    canEdit,
    call,
    check: (v) => flowProblem(v.flow),
    toBody: (v) => ({ form: v }),
    onStatus: setStatus,
    onSaved: clearError,
  });
  const page = useDraftPart<EventDetailPage>({
    part: 'page',
    start: pageStart(event),
    live: livePage(event),
    hasServerDraft: !!event.detailPageDraft,
    canEdit,
    call,
    toBody: (v) => ({ page: v }),
    onStatus: setStatus,
    onSaved: clearError,
  });
  const [view, setView] = useState<string>(() => {
    const flow0 = formStart(event).flow;
    return startPart === 'form' && startSel && (startSel === 'pay' || flow0.some((s) => s.id === startSel)) ? startSel : flow0[0]?.id ?? 'pay';
  });
  const active = part === 'page' ? page : form;

  // leaving with unsaved changes
  const anyDirty = form.dirty || page.dirty;
  useEffect(() => {
    if (!anyDirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [anyDirty]);
  // undo / redo from the keyboard, outside text boxes, for the part on screen
  const activeRef = useRef(active);
  activeRef.current = active;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shownRef.current !== 'full') return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        activeRef.current.undo();
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        activeRef.current.redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* ---------------- publishing ---------------- */
  const state = part === 'page' ? pageStateOf(event) : formStateOf(event);
  const run = async (action: PublishAction, body?: Record<string, unknown>, done?: string) => {
    // what is on screen goes to the server first, so the action uses it
    if (['publish', 'schedule'].includes(action) && !(await active.save())) return;
    setBusy(true);
    const res = await call(part, action, body);
    setBusy(false);
    if (!res.ok) {
      setStatus({ tone: 'err', text: res.error || tx('ทำรายการไม่สำเร็จ ลองอีกครั้ง') });
      return;
    }
    if (res.event && (action === 'restore' || action === 'discard' || action === 'publish')) {
      if (part === 'page') page.reset(pageStart(res.event));
      else form.reset(formStart(res.event));
    }
    setStatus({ tone: res.warnings?.length ? 'warn' : 'ok', text: res.warnings?.[0] ?? done ?? '' });
  };
  const confirm = async (title: string, text: string, ok: string) =>
    (await Swal.fire({ ...swalLook, icon: 'question', title, text, showCancelButton: true, confirmButtonText: ok, cancelButtonText: tx('ยกเลิก'), focusConfirm: true })).isConfirmed;
  const versions: PublishVersion[] = useMemo(
    () =>
      part === 'form'
        ? [...(event.formVersionHistory ?? [])].reverse().map((v) => ({ id: v.versionLabel, label: v.versionLabel, at: v.publishedAt, by: v.publishedBy, note: v.changeSummary }))
        : [...(event.detailPageVersions ?? [])].reverse().map((v) => ({ id: String(v.version), label: txf('ฉบับที่ {0}', v.version), at: v.publishedAt, by: v.publishedBy })),
    [part, event.formVersionHistory, event.detailPageVersions]
  );
  const partName = part === 'page' ? 'หน้ารายละเอียดงาน' : 'ฟอร์มสมัคร';

  /* ---------------- menu: page blocks ---------------- */
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const rows = pageRows(page.value);
  const moveBlockTo = (from: number, to: number) => {
    const list = page.value.layout;
    const b = list[from];
    if (!canEdit || !b || to < 0 || to >= list.length || from === to) return;
    if (layoutLocked) return setStatus({ tone: 'err', text: tx('ล็อกโครงหน้าอยู่ ปลดล็อกก่อนจึงย้ายได้') });
    // a heading takes its section along (3 Dec 2026): it and everything under it, up to the next
    // heading of the same or a higher level
    const row = rows[from];
    const end = row?.heading ? row.end : from + 1;
    if (end - from > 1) {
      if (to >= from && to < end) return;
      const part = list.slice(from, end);
      if (part.some((l) => l.lock) || list[to].lock) return setStatus({ tone: 'err', text: tx('บล็อกที่ล็อกไว้ย้ายไม่ได้ ปลดล็อกก่อน') });
      const rest = [...list.slice(0, from), ...list.slice(end)];
      // dropped on a row above: in front of it; below: after it
      const at = to < from ? to : to - part.length + 1;
      page.set({ ...page.value, layout: [...rest.slice(0, at), ...part, ...rest.slice(at)] });
      setStatus({ tone: 'idle', text: txf('ย้ายหัวข้อพร้อม {0} ส่วนใต้หัวข้อแล้ว', part.length - 1) });
      return;
    }
    if (b.lock || list[to].lock) return setStatus({ tone: 'err', text: tx('บล็อกที่ล็อกไว้ย้ายไม่ได้ ปลดล็อกก่อน') });
    page.set({ ...page.value, layout: arrayMove(list, from, to) });
    setStatus({ tone: 'idle', text: tx('ย้ายบล็อกแล้ว') });
  };
  /** the arrow buttons / Alt+arrows: one row up, or past the next row (a whole section for a heading) */
  const moveRow = (i: number, d: -1 | 1) => {
    const row = rows[i];
    const end = row?.heading ? row.end : i + 1;
    const lvl = row?.heading ? row.level : null;
    if (d > 0) {
      // a heading hops over the next section of its own level whole
      const next = rows[end];
      return moveBlockTo(i, lvl && next?.level && next.level <= lvl ? next.end - 1 : end);
    }
    let to = i - 1;
    if (lvl) {
      for (let j = i - 1; j >= 0; j--) {
        if (rows[j].level === null) continue;
        if (rows[j].level === lvl && rows[j].end === i) to = j;
        break;
      }
    }
    moveBlockTo(i, to);
  };
  const onPageDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const ids = page.value.layout.map((l) => `p:${l.block}`);
    moveBlockTo(ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id)));
  };
  /** rows shown in the menu: none of a folded heading's section */
  const shownRows = (() => {
    const out: { r: (typeof rows)[number]; i: number }[] = [];
    for (let i = 0; i < rows.length; i++) {
      out.push({ r: rows[i], i });
      if (rows[i].heading && foldSec[rows[i].key]) i = rows[i].end - 1;
    }
    return out;
  })();
  const pickPage = (key: PageSel) => {
    setPart('page');
    setPageSel(key);
    setPagePanel('set');
    setMobileTree(false);
    if (shown === 'tree') onRequestOpen?.('page');
  };

  /* ---------------- menu: form steps ---------------- */
  const flow = form.value.flow;
  const moveStepTo = (from: number, to: number) => {
    const s = flow[from];
    if (!canEdit || !s || to < 0 || to >= flow.length || from === to) return;
    if (s.lock || flow[to].lock) return setStatus({ tone: 'err', text: tx('ขั้นที่ล็อกไว้ย้ายไม่ได้ ปลดล็อกก่อน') });
    // only the organizer's pages move, between the details step and the system steps (30 Nov 2026)
    if (to < 1 || to > flow.length - 4) return setStatus({ tone: 'err', text: tx('หน้าของผู้จัดอยู่ระหว่างขั้นข้อมูลผู้สมัครกับขั้นของที่ระลึก') });
    const next = { ...form.value, flow: arrayMove(flow, from, to) };
    const problem = flowProblem(next.flow);
    if (problem) return setStatus({ tone: 'err', text: problem });
    form.set(next);
    const notes = flowWarnings(next.flow);
    setStatus({ tone: notes.length ? 'warn' : 'idle', text: notes[0] ?? txf('ย้ายขั้น "{0}" แล้ว', tx(s.title)) });
  };
  const onFormDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const ids = flow.map((s) => `t:${s.id}`);
    moveStepTo(ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id)));
  };
  const pickStep = (id: string) => {
    setPart('form');
    setView(id);
    setMobileTree(false);
    if (shown === 'tree') onRequestOpen?.('form');
  };
  // a row picked from the phone menu (the layer menu itself calls pickPage / pickStep)
  useEffect(() => {
    if (!focus) return;
    setPart(focus.part);
    if (focus.part === 'page') {
      if (focus.key) setPageSel(focus.key as PageSel);
      setPagePanel('set');
    } else if (focus.key) {
      setView(focus.key);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);

  const groupHead = (p: Part, icon: string, title: string, sub: string) => (
    <button type="button" className={`st-group-head${part === p ? ' is-current' : ''}`} aria-expanded={groupOpen[p]} onClick={() => setGroupOpen((g) => ({ ...g, [p]: !g[p] }))}>
      <span className="st-group-ico">
        <FaIcon name={icon} />
      </span>
      <span>
        {tx(title)}
        <small>{tx(sub)}</small>
      </span>
      <FaIcon name="chevron-down" className="st-chev" />
    </button>
  );

  const tree = (
    <nav className="st-tree" aria-label={tx('เมนูหน้างานและฟอร์มสมัคร')}>
      <section className="st-group">
        {groupHead('page', 'file-lines', 'หน้ารายละเอียดงาน', 'หน้าที่นักวิ่งเห็นก่อนสมัคร')}
        {groupOpen.page && (
          <div className="st-group-body">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onPageDragEnd}>
              <SortableContext items={shownRows.map(({ r }) => `p:${r.key}`)} strategy={verticalListSortingStrategy}>
                <ol className="st-list">
                  {/* the cover is picked in the preview (2 Dec 2026, approved output/cover-in-preview-mockup) */}
                  <li className={`st-row is-system${part === 'page' && pageSel === 'cover' ? ' is-selected' : ''}`}>
                    <span className="st-grip is-off" aria-hidden="true" />
                    <button type="button" className="st-row-main" onClick={() => pickPage('cover')}>
                      <FaIcon name="image" className="st-ico" />
                      <span className="st-name">{tx('ภาพปก')}</span>
                    </button>
                    <span className="st-caret" aria-hidden="true" />
                  </li>
                  {shownRows.map(({ r, i }) => (
                    <TreeRow
                      key={r.key}
                      id={`p:${r.key}`}
                      label={r.label}
                      icon={r.icon}
                      lock={r.lock}
                      hidden={!r.visible}
                      selected={part === 'page' && blockKeyOf(pageSel) === r.key}
                      movable={canEdit && !layoutLocked && !r.lock}
                      first={i === 0}
                      last={(r.heading ? r.end : i + 1) >= rows.length}
                      depth={r.depth}
                      level={r.level}
                      warn={r.expected ? txf('ข้ามระดับหัวข้อ ควรเป็น H{0}', r.expected) : undefined}
                      open={r.heading ? !foldSec[r.key] : !!rowOpen[r.key]}
                      onToggle={
                        r.heading
                          ? r.end > i + 1
                            ? () => setFoldSec((o) => ({ ...o, [r.key]: !o[r.key] }))
                            : undefined
                          : r.pieces.length
                            ? () => setRowOpen((o) => ({ ...o, [r.key]: !o[r.key] }))
                            : undefined
                      }
                      onPick={() => pickPage(r.pickKey)}
                      onMove={(d) => moveRow(i, d)}
                      sub={
                        r.pieces.length
                          ? r.pieces.map((p) => (
                              <li key={p.key} className={pageSel === p.key ? 'is-selected' : ''}>
                                <button type="button" onClick={() => pickPage(p.key)}>
                                  <FaIcon name={p.icon} />
                                  <span>{tx(p.label)}</span>
                                </button>
                              </li>
                            ))
                          : null
                      }
                      flag={r.core || !r.pieces.length ? undefined : 'table-columns'}
                    />
                  ))}
                  <li className={`st-row is-system${part === 'page' && pageSel === 'card' ? ' is-selected' : ''}`}>
                    <span className="st-grip is-off" aria-hidden="true" />
                    <button type="button" className="st-row-main" onClick={() => pickPage('card')}>
                      <FaIcon name="id-card" className="st-ico" />
                      <span className="st-name">{tx('การ์ดสมัคร (ติดขวา)')}</span>
                    </button>
                    <span className="st-flag" title={tx('ส่วนของระบบ ราคาและที่นั่งมาจากเมนูระยะ ราคา')}>
                      <FaIcon name="lock" />
                    </span>
                  </li>
                </ol>
              </SortableContext>
            </DndContext>
            <button
              type="button"
              className="st-add"
              disabled={!canEdit || layoutLocked}
              onClick={() => {
                setPart('page');
                setPagePanel('add');
                // the block list to pick from is in the editor's panel
                if (shown === 'tree') onRequestOpen?.('page');
              }}
            >
              <FaIcon name="plus" />
              <span>{tx('เพิ่มบล็อก')}</span>
            </button>
          </div>
        )}
      </section>

      <section className="st-group">
        {groupHead('form', 'list-check', 'ขั้นตอนสมัคร', 'ฟอร์มที่นักวิ่งกรอกทีละขั้น')}
        {groupOpen.form && (
          <div className="st-group-body">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onFormDragEnd}>
              <SortableContext items={flow.map((s) => `t:${s.id}`)} strategy={verticalListSortingStrategy}>
                <ol className="st-list">
                  {flow.map((s, i) => {
                    const qs = form.value.fields.filter((f) => flowStepOf(f, flow) === s.id && !isContentField(f));
                    const parts = s.blocks ?? [];
                    return (
                      <TreeRow
                        key={s.id}
                        id={`t:${s.id}`}
                        label={s.title || tx('ขั้นใหม่')}
                        num={i + 1}
                        lock={s.lock}
                        system={isSystemStep(s)}
                        hidden={s.hidden}
                        selected={part === 'form' && view === s.id}
                        movable={canEdit && !s.lock && !s.blocks?.length}
                        first={i <= 1}
                        last={i >= flow.length - 4}
                        open={!!rowOpen[s.id]}
                        onToggle={() => setRowOpen((o) => ({ ...o, [s.id]: !o[s.id] }))}
                        onPick={() => pickStep(s.id)}
                        onMove={(d) => moveStepTo(i, i + d)}
                        sub={
                          <>
                            {parts.map((b) => (
                              <li key={b} className="is-part">
                                <FaIcon name={coreBlockOf(b).icon} />
                                <span>{tx(coreBlockOf(b).label)}</span>
                                <span className="st-flag" title={tx('ส่วนของระบบ')}>
                                  <FaIcon name="shield-halved" />
                                </span>
                              </li>
                            ))}
                            {/* the runner card's groups: general details, the organizer's questions, souvenirs */}
                            {parts.includes('participant') && (
                              <li className="is-part is-sub">
                                <FaIcon name="user" />
                                <span>{tx('ข้อมูลทั่วไป')}</span>
                              </li>
                            )}
                            {qs.map((q) => (
                              <li key={q.id} className={parts.includes('participant') ? 'is-sub' : undefined}>
                                <FaIcon name={kindOf(q.type)?.icon ?? 'circle-question'} />
                                <span>{q.label || tx('คำถามใหม่')}</span>
                              </li>
                            ))}
                            {parts.includes('participant') && (
                              <li className="is-part is-sub">
                                <FaIcon name="shirt" />
                                <span>{tx('สินค้าที่ระลึก')}</span>
                              </li>
                            )}
                            {parts.length === 0 && qs.length === 0 && <li className="is-empty">{tx('ยังไม่มีคำถาม นักวิ่งจะข้ามขั้นนี้')}</li>}
                          </>
                        }
                      />
                    );
                  })}
                  <li className={`st-row is-system${part === 'form' && view === 'pay' ? ' is-selected' : ''}`}>
                    <span className="st-grip is-off" aria-hidden="true" />
                    <button type="button" className="st-row-main" onClick={() => pickStep('pay')}>
                      <span className="st-num">{flow.length + 1}</span>
                      <span className="st-name">
                        {tx('ชำระเงิน')}
                        <span className="st-lock" title={tx('ขั้นของระบบ อยู่ท้ายเสมอ กดเพื่อดูช่องทางชำระเงิน')}>
                          <FaIcon name="lock" />
                          <span className="sr-only">{tx('ขั้นของระบบ')}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                </ol>
              </SortableContext>
            </DndContext>
            {/* no "เพิ่มหน้า" since 30 Nov 2026 (user decision "ก"): questions go in the details
                step, grouped by headings */}
          </div>
        )}
      </section>

      {/* "ข้อมูลที่แก้ในเมนูอื่น" left on 2 Dec 2026: every event menu is a plain button in the
          side bar's "จัดการงาน" group (option A of output/event-rail-menu-mockup) */}
    </nav>
  );

  const pageRowName = rows.find((r) => r.key === blockKeyOf(pageSel))?.label;
  const viewName =
    part === 'page'
      ? pageSel === 'card'
        ? tx('การ์ดสมัคร')
        : pageSel === 'cover'
          ? tx('ภาพปก')
        : tx(pageRowName ?? 'หน้ารายละเอียดงาน')
      : view === 'pay'
        ? tx('ชำระเงิน')
        : tx(flow.find((s) => s.id === view)?.title ?? '');

  const publishBar = (
    <PublishBar
      key={part}
      part={part}
      state={state}
      dirty={active.dirty}
      saving={active.saving || busy}
      canEdit={canEdit}
      versions={versions}
      compact
      hideLabel={part === 'page' ? 'ซ่อนหน้านี้ชั่วคราว' : 'ปิดรับสมัครทางเว็บชั่วคราว'}
      showLabel={part === 'page' ? 'แสดงหน้านี้อีกครั้ง' : 'เปิดรับสมัครทางเว็บอีกครั้ง'}
      onPublish={async () => {
        const text = notOpen
          ? tx('งานนี้ยังไม่เปิดรับสมัคร นักวิ่งจะเห็นฉบับนี้เมื่อเปิดรับสมัครที่หน้าหลักของงาน')
          : part === 'page'
            ? tx('นักวิ่งจะเห็นหน้าใหม่ทันที ฟอร์มสมัครไม่เปลี่ยน')
            : tx('ใบสมัครใหม่จะใช้ฟอร์มนี้ทันที ใบสมัครเดิมยังผูกกับฉบับเดิม');
        if (await confirm(txf('เผยแพร่{0}?', tx(partName)), text, tx('เผยแพร่'))) void run('publish', undefined, tx('เผยแพร่แล้ว'));
      }}
      onSchedule={(at) => void run('schedule', { at }, tx('ตั้งเวลาเผยแพร่แล้ว'))}
      onCancelSchedule={() => void run('cancel-schedule', undefined, tx('ยกเลิกการตั้งเวลาแล้ว'))}
      onHide={async () => {
        const ok =
          part === 'page'
            ? await confirm(tx('ซ่อนหน้านี้ชั่วคราว?'), tx('หน้ารายละเอียดหายจากรายการงาน ลิงก์เดิมขึ้นข้อความว่าปิดไว้ชั่วคราว ใบสมัครที่มีอยู่ไม่เปลี่ยน'), tx('ซ่อนชั่วคราว'))
            : await confirm(tx('ปิดรับสมัครทางเว็บชั่วคราว?'), tx('นักวิ่งใหม่สมัครทางเว็บไม่ได้จนกว่าจะเปิดอีกครั้ง สถานะงาน โควตา และใบสมัครที่มีอยู่ไม่เปลี่ยน คนที่กรอกค้างอยู่ส่งได้ภายใน 30 นาที'), tx('ปิดชั่วคราว'));
        if (ok) void run('hide', undefined, tx(part === 'page' ? 'ซ่อนหน้าแล้ว' : 'ปิดรับสมัครทางเว็บชั่วคราวแล้ว'));
      }}
      onShow={() => void run('show', undefined, tx(part === 'page' ? 'แสดงหน้าอีกครั้งแล้ว' : 'เปิดรับสมัครทางเว็บอีกครั้งแล้ว'))}
      onDiscard={async () => {
        if (await confirm(tx('ยกเลิกการแก้ไขทั้งหมด?'), txf('ร่างจะถูกทิ้ง {0}กลับเป็นฉบับที่ใช้อยู่', tx(partName)), tx('ยกเลิกการแก้ไข'))) {
          if (state.hasDraft) void run('discard', undefined, tx('ยกเลิกการแก้ไขแล้ว'));
          else if (part === 'page') page.reset(livePage(event));
          else form.reset(formLive(event));
        }
      }}
      onRestore={(id) => void run('restore', { version: part === 'page' ? Number(id) : id }, tx('นำฉบับที่เลือกกลับมาเป็นร่างแล้ว'))}
    />
  );

  // runners cannot see a draft event (or one left in the old review) at all
  const notOpen = event.status === 'draft' || event.status === 'in_review';
  const statusEl = (
    <span className={`st-status is-${status.tone}`} role="status" aria-live="polite">
      {status.text
        ? tx(status.text)
        : !canEdit
          ? tx('ดูอย่างเดียว — บทบาทนี้แก้หน้างานและฟอร์มสมัครไม่ได้')
          : active.saving
            ? tx('กำลังบันทึกร่าง…')
            : ''}
    </span>
  );

  // only the layer menu, in the left bar (wide screens); phones use the organizer's own menu
  if (shown === 'tree') return hosted ? createPortal(tree, treeHost!) : null;

  return (
    <div className={`st-editor${embedded ? ' is-embedded' : ''}${hosted ? ' is-tree-hosted' : ''}`}>
      <header className="st-topbar">
        <div className="st-titles">
          <small>{tx('หน้างานและฟอร์มสมัคร')}</small>
          <strong title={event.titleTh}>{tx(event.titleTh)}</strong>
        </div>
        <span className="st-partseg" role="tablist" aria-label={tx('ส่วนที่แก้')}>
          {(
            [
              ['page', 'file-lines', 'หน้ารายละเอียดงาน', pageStateOf(event)],
              ['form', 'list-check', 'ขั้นตอนสมัคร', formStateOf(event)],
            ] as const
          ).map(([p, icon, label, st]) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={part === p}
              onClick={() => setPart(p)}
              title={tx(p === 'form' && st.key === 'hidden' ? 'ปิดรับสมัครทางเว็บชั่วคราว' : st.label)}
            >
              <FaIcon name={icon} />
              <span>{tx(label)}</span>
              <i className={`st-dot is-${st.key}`} aria-hidden="true" />
            </button>
          ))}
        </span>
        <span className="st-tools">
          {!hosted && (
          <button
            type="button"
            className="pe-icon-btn"
            aria-pressed={treeShown}
            aria-label={tx(treeShown ? 'ซ่อนเมนูด้านซ้าย' : 'แสดงเมนูด้านซ้าย')}
            title={tx(treeShown ? 'ซ่อนเมนูด้านซ้าย' : 'แสดงเมนูด้านซ้าย')}
            onClick={() => setTreeShown(!treeShown)}
          >
            <FaIcon name="list" />
          </button>
          )}
          <button type="button" className="pe-icon-btn" aria-label={tx('ย้อนกลับ')} title={tx('ย้อนกลับ (Ctrl+Z)')} disabled={!active.canUndo} onClick={active.undo}>
            <FaIcon name="rotate-left" />
          </button>
          <button type="button" className="pe-icon-btn" aria-label={tx('ทำซ้ำ')} title={tx('ทำซ้ำ (Ctrl+Y)')} disabled={!active.canRedo} onClick={active.redo}>
            <FaIcon name="rotate-right" />
          </button>
          {part === 'page' && (
            <button
              type="button"
              className={`pe-icon-btn st-layout-lock${layoutLocked ? ' is-on' : ''}`}
              aria-pressed={layoutLocked}
              disabled={!canEdit}
              aria-label={tx(layoutLocked ? 'ล็อกโครงหน้าอยู่' : 'ล็อกโครงหน้า')}
              title={tx('ล็อกโครงหน้า: ย้าย เพิ่ม ลบไม่ได้ แต่ยังแก้ข้อความได้')}
              onClick={() => setLayoutLocked(!layoutLocked)}
            >
              <FaIcon name={layoutLocked ? 'lock' : 'lock-open'} />
            </button>
          )}
          <button
            type="button"
            className="pe-icon-btn"
            aria-pressed={panelShown}
            aria-label={tx(panelShown ? 'ย่อแผงด้านขวา' : 'ขยายแผงด้านขวา')}
            title={tx(panelShown ? 'ย่อแผงด้านขวา' : 'ขยายแผงด้านขวา')}
            onClick={() => setPanelMini(panelShown)}
          >
            <FaIcon name="sliders" />
          </button>
        </span>
        {embedded && statusEl}
        <div className="st-topbar-pub">{publishBar}</div>
      </header>

      {/* a draft event: publishing the page or the form shows nothing to runners until the
          organizer opens registration on the event home (2 Dec 2026, user request "เพิ่มคำเตือน") */}
      {notOpen && (
        <div className="st-notlive" role="note">
          <FaIcon name="eye-slash" />
          <span>
            <strong>{tx('งานนี้ยังไม่เปิดรับสมัคร')}</strong>{' '}
            {tx('นักวิ่งยังไม่เห็นหน้านี้และฟอร์มสมัคร แม้กดเผยแพร่แล้ว จะเห็นเมื่อเปิดรับสมัครที่หน้าหลักของงาน')}
          </span>
          <button type="button" className="btn-secondary" onClick={() => onOpenSection('evt_overview')}>
            {tx('ไปเปิดรับสมัคร')}
            <FaIcon name="arrow-right" />
          </button>
        </div>
      )}

      <div className="st-subbar">
        <button type="button" className="btn-secondary st-mobile-tree" aria-expanded={mobileTree} onClick={() => setMobileTree(!mobileTree)}>
          <FaIcon name="bars" />
          <span>
            <small>{tx(part === 'page' ? 'หน้ารายละเอียดงาน' : 'ขั้นตอนสมัคร')}</small>
            {viewName}
          </span>
          <FaIcon name="chevron-down" />
        </button>
        {!embedded && statusEl}
      </div>

      <PanelFoldContext.Provider value={{ mini: panelMini, setMini: setPanelMini, width: panelWidth, setWidth: setPanelWidth }}>
      <div className={`st-layout${mobileTree ? ' is-tree-open' : ''}${treeShown && !hosted ? '' : ' is-tree-off'}${panelShown ? '' : ' is-panel-mini'}`}>
        {hosted ? createPortal(tree, treeHost!) : tree}
        {part === 'page' ? (
          <StudioPageEditor
            event={event}
            canEdit={canEdit}
            layoutLocked={layoutLocked}
            value={page.value}
            onChange={page.set}
            selected={pageSel}
            onSelect={setPageSel}
            onStatus={setStatus}
            onOpenSection={onOpenSection}
            panelTab={pagePanel}
            onPanelTab={setPagePanel}
          />
        ) : (
          <StudioFormEditor
            event={event}
            canEdit={canEdit}
            answerCounts={answerCounts}
            value={form.value}
            onChange={form.set}
            view={view}
            onView={setView}
            onStatus={setStatus}
            dataActions={dataActions}
            onOpenSection={onOpenSection}
            library={library}
            requests={fieldRequests}
            requestActions={requestActions}
          />
        )}
      </div>
      </PanelFoldContext.Provider>
    </div>
  );
}

/** one row of the menu: drag to reorder (or Alt+arrows / the arrow buttons), expand to see inside */
function TreeRow({
  id,
  label,
  icon,
  num,
  flag,
  lock,
  system,
  hidden,
  selected,
  movable,
  first,
  last,
  open,
  onToggle,
  onPick,
  onMove,
  sub,
  depth = 0,
  level = null,
  warn,
}: {
  id: string;
  label: string;
  icon?: string;
  num?: number;
  /** page outline (3 Dec 2026): indent under the headings above, the heading level, a skipped level */
  depth?: number;
  level?: number | null;
  warn?: string;
  flag?: string;
  lock?: 'position' | 'all';
  /** a step of the system: keeps its place (30 Nov 2026) */
  system?: boolean;
  hidden?: boolean;
  selected: boolean;
  movable: boolean;
  first: boolean;
  last: boolean;
  open: boolean;
  onToggle?: () => void;
  onPick: () => void;
  onMove: (d: -1 | 1) => void;
  sub: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !movable });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`st-row-wrap${isDragging ? ' is-dragging' : ''}`}
      onKeyDown={(e) => {
        if (!movable || !e.altKey) return;
        if (e.key === 'ArrowUp' && !first) {
          e.preventDefault();
          onMove(-1);
        } else if (e.key === 'ArrowDown' && !last) {
          e.preventDefault();
          onMove(1);
        }
      }}
    >
      <div
        className={`st-row${selected ? ' is-selected' : ''}${hidden ? ' is-hidden' : ''}${level ? ` is-h${level}` : ''}`}
        style={depth ? ({ '--st-depth': depth } as React.CSSProperties) : undefined}
      >
        <button type="button" className={`st-grip${movable ? '' : ' is-off'}`} aria-label={txf('ลากเพื่อย้าย {0} (หรือ Alt+ลูกศรขึ้น/ลง)', tx(label))} {...attributes} {...listeners} tabIndex={movable ? 0 : -1}>
          <FaIcon name="grip-vertical" />
        </button>
        {/* the whole row can be dragged with the mouse or a finger (a 4px move starts it, so a
            click still picks the row); the keyboard drag stays on the grip (30 Nov 2026) */}
        <button
          type="button"
          className={`st-row-main${movable ? ' is-movable' : ''}`}
          onClick={onPick}
          aria-current={selected ? 'true' : undefined}
          onPointerDown={movable ? (listeners?.onPointerDown as React.PointerEventHandler<HTMLButtonElement> | undefined) : undefined}
        >
          {num !== undefined ? (
            <span className="st-num">{num}</span>
          ) : level && icon === 'heading' ? (
            <span className="st-hlvl" aria-label={`H${level}`}>
              H{level}
            </span>
          ) : icon ? (
            <FaIcon name={icon} className="st-ico" />
          ) : null}
          <span className="st-name">
            {tx(label)}
            {/* a step of the system keeps its place: a small lock after its name, no grip
                (30 Nov 2026, user request); it can still be opened to preview it and edit the
                event data it uses */}
            {system && !lock && (
              <span className="st-lock" title={tx('ขั้นของระบบ ย้าย ซ่อน หรือลบไม่ได้ กดเพื่อดูและแก้ข้อมูลที่ขั้นนี้ใช้')}>
                <FaIcon name="lock" />
                <span className="sr-only">{tx('ขั้นของระบบ')}</span>
              </span>
            )}
          </span>
        </button>
        {warn && (
          <span className="st-flag is-warn" title={warn}>
            <FaIcon name="triangle-exclamation" />
            <span className="sr-only">{warn}</span>
          </span>
        )}
        {flag && (
          <span className="st-flag" title={tx('บล็อกอิสระ')}>
            <FaIcon name={flag} />
          </span>
        )}
        {hidden && (
          <span className="st-flag" title={tx('ซ่อนอยู่')}>
            <FaIcon name="eye-slash" />
          </span>
        )}
        {lock && (
          <span className="st-flag" title={tx(lock === 'all' ? 'ล็อกทั้งหมด' : 'ล็อกตำแหน่ง')}>
            <FaIcon name={lock === 'all' ? 'lock' : 'thumbtack'} />
          </span>
        )}
        <span className="st-move" hidden={!movable}>
          <button type="button" className="pe-icon-btn" aria-label={txf('ย้าย {0} ขึ้น', tx(label))} disabled={!movable || first} onClick={() => onMove(-1)}>
            <FaIcon name="arrow-up" />
          </button>
          <button type="button" className="pe-icon-btn" aria-label={txf('ย้าย {0} ลง', tx(label))} disabled={!movable || last} onClick={() => onMove(1)}>
            <FaIcon name="arrow-down" />
          </button>
        </span>
        {onToggle ? (
          <button type="button" className="st-caret" aria-expanded={open} aria-label={txf('{0}สิ่งที่อยู่ใน {1}', open ? tx('ซ่อน') : tx('แสดง'), tx(label))} onClick={onToggle}>
            <FaIcon name="chevron-down" />
          </button>
        ) : (
          <span className="st-caret" aria-hidden="true" />
        )}
      </div>
      {open && sub && <ul className="st-sub">{sub}</ul>}
    </li>
  );
}

/**
 * The dashboard menu "หน้างานและฟอร์มสมัคร" (27 Nov 2026): what is live and what waits, and a
 * button into the full-window editor (WordPress-style, user request).
 */
export function EventStudioCard({
  event,
  canEdit,
  onOpen,
}: {
  event: RaceEvent;
  canEdit: boolean;
  onOpen: (part: Part) => void;
}) {
  const rows: { part: Part; icon: string; title: string; sub: string; state: ReturnType<typeof pageStateOf>; live: string }[] = [
    {
      part: 'page',
      icon: 'file-lines',
      title: 'หน้ารายละเอียดงาน',
      sub: 'หน้าที่นักวิ่งเห็นก่อนสมัคร',
      state: pageStateOf(event),
      live: event.detailPageVersions?.length
        ? txf('ฉบับที่ {0} · {1}', event.detailPageVersions[event.detailPageVersions.length - 1].version, fmtEventTime(event.detailPageVersions[event.detailPageVersions.length - 1].publishedAt))
        : tx('ใช้หน้าแม่แบบของระบบ'),
    },
    {
      part: 'form',
      icon: 'list-check',
      title: 'ขั้นตอนสมัคร',
      sub: 'ฟอร์มที่นักวิ่งกรอกทีละขั้น',
      state: formStateOf(event),
      live: txf('ฉบับ {0} · {1} ขั้น + ชำระเงิน', event.publishedFormVersion ?? '-', formFlowOf(event).length),
    },
  ];
  return (
    <div className="canvas-stack">
      <div className="page-guide-header">
        <h1>{tx('หน้างานและฟอร์มสมัคร')}</h1>
        <p className="page-purpose-desc">
          {tx('จัดหน้ารายละเอียดงานและขั้นตอนสมัครในตัวแก้ไขเต็มจอ การแก้ไขถูกบันทึกเป็นร่าง นักวิ่งเห็นเมื่อเผยแพร่ หน้าและฟอร์มเผยแพร่แยกกัน')}
        </p>
      </div>
      <div className="st-cards">
        {rows.map((r) => (
          <section key={r.part} className="st-card">
            <header>
              <span className="st-group-ico">
                <FaIcon name={r.icon} />
              </span>
              <span>
                <strong>{tx(r.title)}</strong>
                <small>{tx(r.sub)}</small>
              </span>
            </header>
            <dl>
              <div>
                <dt>{tx('สถานะ')}</dt>
                <dd>
                  <span className={`st-state is-${r.state.key}`}>
                    {tx(r.part === 'form' && r.state.key === 'hidden' ? 'ปิดรับสมัครทางเว็บชั่วคราว' : r.state.label)}
                  </span>
                </dd>
              </div>
              <div>
                <dt>{tx('ที่นักวิ่งเห็นอยู่')}</dt>
                <dd>{r.live}</dd>
              </div>
              {r.state.schedule && (
                <div>
                  <dt>{tx('ตั้งเวลาเผยแพร่')}</dt>
                  <dd>{fmtEventTime(r.state.schedule.at)}</dd>
                </div>
              )}
              {r.state.failed && (
                <div className="is-fail">
                  <dt>{tx('เผยแพร่ตามเวลาไม่สำเร็จ')}</dt>
                  <dd>{tx(r.state.failed.error)}</dd>
                </div>
              )}
            </dl>
            <button type="button" className="btn-primary" onClick={() => onOpen(r.part)}>
              <FaIcon name={canEdit ? 'pen-ruler' : 'eye'} />
              <span>{tx(canEdit ? 'เปิดตัวแก้ไข' : 'เปิดดู')}</span>
            </button>
          </section>
        ))}
      </div>
    </div>
  );
}
