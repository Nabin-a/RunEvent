import { useEffect, useRef, useState } from 'react';
import type { CustomRegistrationField, FormStepDef, OrganizerFormStep, StandardFields } from '../types';
import { startInlineEdit } from './pagePreview';

/**
 * Live preview channel between the organizer's registration-form editor and the runner's real
 * sign-up page shown inside its iframe (`/events/<id>/register?preview=form`). Same-origin
 * postMessage only. Nothing is sent to the server from the preview: the final submit is blocked.
 *
 * editor -> page : { type: 'kr-form-preview', form: { fields, steps }, step, edit?, selected? }
 *                  (unsaved form + the step open in the editor; `edit` = the page is the editor's
 *                  canvas: clicks pick parts and double-clicks edit text, 30 Nov 2026)
 * page -> editor : { type: 'kr-form-ready' }
 *                  { type: 'kr-form-step', step }   (the runner moved to another step inside the preview)
 *                  { type: 'kr-form-pick', key }    (edit: a part was clicked — `field:<id>`,
 *                                                    `step:<id>`, `block:<core part>`)
 *                  { type: 'kr-form-move', key, before }   (edit: a question `field:<id>` or a choice
 *                                                    `opt:<field id>:<n>` was dragged before another
 *                                                    one of its list, or to its end with `before` null)
 *                  { type: 'kr-form-text', target, value }   (edit: text changed in place —
 *                                                    `field-label:<id>`, `field-help:<id>`,
 *                                                    `field-opt:<id>:<n>`, `step-title:<id>`, `step-desc:<id>`)
 *
 * Step keys are step ids ('start' | 'core' | <own step id> | 'shop' | 'souvenir' | 'address' | 'review' by default) or 'pay'.
 * Pickable parts carry `data-form-key` (with `data-form-pass` the part keeps working on the canvas:
 * a click picks it and still acts), editable text `data-form-edit` + `data-edit-value`
 * (+ `data-edit-mode="multi"`); the marks are inert outside the editor.
 */
export const FORM_PREVIEW_PARAM = 'form';

export const isFormPreviewUrl = (): boolean =>
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === FORM_PREVIEW_PARAM;

/** the unsaved form; `flow` (27 Nov 2026) is the whole step order from the combined editor */
export type PreviewForm = {
  fields: CustomRegistrationField[];
  steps: OrganizerFormStep[];
  flow?: FormStepDef[];
  standard?: StandardFields;
  /** the souvenirs' "เหลือ N ชิ้น" switch, saved at once outside the form draft (30 Nov 2026): the
   *  preview is its own page and would not see the change otherwise */
  showStock?: boolean;
};

export interface FormPreviewState {
  /** true inside the editor's iframe */
  active: boolean;
  /** the unsaved form the editor sent, if any */
  form: PreviewForm | null;
  /** the step open in the editor, and a counter that changes with each message that names one */
  step: { key: string; n: number } | null;
  /** the page is the editor's canvas: picking and in-place editing are on */
  edit: boolean;
  /** tell the editor the runner moved to another step */
  report: (key: string) => void;
}

const post = (msg: unknown) => window.parent?.postMessage(msg, window.location.origin);

export function useFormPreview(): FormPreviewState {
  const active = isFormPreviewUrl();
  const [form, setForm] = useState<PreviewForm | null>(null);
  const [step, setStep] = useState<{ key: string; n: number } | null>(null);
  const [edit, setEdit] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // the page reports its step only once the editor has named one (else its first step would pull the editor back)
  const heard = useRef(false);
  const editRef = useRef(false);
  editRef.current = edit;

  useEffect(() => {
    if (!active) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const data = e.data as { type?: string; form?: PreviewForm; step?: string; edit?: boolean; selected?: string | null };
      if (data?.type !== 'kr-form-preview') return;
      if (data.form && Array.isArray(data.form.fields) && Array.isArray(data.form.steps)) setForm(data.form);
      if (typeof data.step === 'string') {
        const key = data.step;
        heard.current = true;
        setStep((s) => (s && s.key === key ? s : { key, n: (s?.n ?? 0) + 1 }));
      }
      if (typeof data.edit === 'boolean') setEdit(data.edit);
      if (data.selected !== undefined) setSelected(data.selected ?? null);
    };
    window.addEventListener('message', onMessage);
    post({ type: 'kr-form-ready' });
    return () => window.removeEventListener('message', onMessage);
  }, [active]);

  // the editor's canvas: a click on a marked part picks it (instead of using the form), a
  // double-click on marked text edits it in place; the step bar and buttons keep working
  useEffect(() => {
    if (!active || !edit) return;
    const root = document.documentElement;
    root.classList.add('form-edit-mode');
    // drag a question or a choice to another place of its list (30 Nov 2026, user request: the
    // preview draggable like the side panel). A press that moves 6px starts the drag; a plain
    // click still picks. The part follows the pointer, the place it would go is marked on the part
    // it would land before or after, and the editor moves it when the pointer is let go.
    let drag: {
      el: HTMLElement;
      key: string;
      x: number;
      y: number;
      on: boolean;
      list: HTMLElement[];
      target: { el: HTMLElement; after: boolean } | null;
    } | null = null;
    let swallowClick = false;
    const kindOf = (key: string) => (key.startsWith('opt:') ? key.split(':').slice(0, 2).join(':') : 'field');
    const clearMarks = () => document.querySelectorAll('.form-drop-before, .form-drop-after').forEach((x) => x.classList.remove('form-drop-before', 'form-drop-after'));
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement | null;
      // any part of the block can be held, its inputs too: on the canvas they are not typed in
      // (user request "แบบ hold ส่วนไหนของ block ก็ได้"); text being edited in place is left alone
      if (!t || t.closest('.page-inline-edit')) return;
      const el = t.closest<HTMLElement>('[data-form-drag]');
      const key = el?.dataset.formDrag;
      if (!el || !key || !el.parentElement) return;
      const list = [...el.parentElement.querySelectorAll<HTMLElement>(':scope > [data-form-drag]')].filter((x) => kindOf(x.dataset.formDrag ?? '') === kindOf(key));
      if (list.length < 2) return;
      drag = { el, key, x: e.clientX, y: e.clientY, on: false, list, target: null };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.on) {
        if (Math.hypot(dx, dy) < 6) return;
        drag.on = true;
        drag.el.classList.add('is-form-dragging');
        root.classList.add('is-form-drag-on');
      }
      e.preventDefault();
      drag.el.style.transform = `translate(${dx}px, ${dy}px)`;
      // the nearest other part of the list, and which side of it the pointer is on
      let best: { el: HTMLElement; d: number; after: boolean } | null = null;
      for (const other of drag.list) {
        if (other === drag.el) continue;
        const r = other.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const d = Math.hypot(e.clientX - cx, e.clientY - cy);
        if (!best || d < best.d) {
          const after = Math.abs(e.clientY - cy) > r.height / 4 ? e.clientY > cy : e.clientX > cx;
          best = { el: other, d, after };
        }
      }
      clearMarks();
      drag.target = best ? { el: best.el, after: best.after } : null;
      if (best) best.el.classList.add(best.after ? 'form-drop-after' : 'form-drop-before');
    };
    const onUp = () => {
      const d = drag;
      drag = null;
      if (!d || !d.on) return;
      d.el.classList.remove('is-form-dragging');
      d.el.style.transform = '';
      root.classList.remove('is-form-drag-on');
      clearMarks();
      swallowClick = true;
      window.setTimeout(() => (swallowClick = false), 0);
      if (!d.target) return;
      // "before" names the part it now goes in front of (null = the end of the list)
      const i = d.list.indexOf(d.target.el);
      const next = d.target.after ? d.list[i + 1] : d.target.el;
      const before = next && next !== d.el ? next.dataset.formDrag ?? null : next === d.el ? undefined : null;
      if (before === undefined) return;
      post({ type: 'kr-form-move', key: d.key, before });
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
    const onClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (swallowClick) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!t || t.closest('.page-inline-edit')) return;
      const part = t.closest<HTMLElement>('[data-form-key]');
      if (!part) return;
      // a part that keeps working on the canvas (the souvenir shop): it is picked, and the click
      // still does what it does on the real form
      if (t.closest('[data-form-pass]')) {
        post({ type: 'kr-form-pick', key: part.dataset.formKey });
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      post({ type: 'kr-form-pick', key: part.dataset.formKey });
    };
    const onDbl = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      const el = t?.closest<HTMLElement>('[data-form-edit]');
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      startInlineEdit(el, { x: e.clientX, y: e.clientY }, (target, value) => post({ type: 'kr-form-text', target, value }));
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('dblclick', onDbl, true);
    return () => {
      root.classList.remove('form-edit-mode');
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('dblclick', onDbl, true);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onUp, true);
      root.classList.remove('is-form-drag-on');
    };
  }, [active, edit]);

  // the picked part is outlined (and scrolled to when it changes); runs after each render of the
  // form, since React redraws the marked elements
  const lastScrolled = useRef<string | null>(null);
  useEffect(() => {
    if (!active) return;
    document.querySelectorAll('.is-form-picked').forEach((el) => el.classList.remove('is-form-picked'));
    if (!edit || !selected) return;
    const els = document.querySelectorAll<HTMLElement>(`[data-form-key="${CSS.escape(selected)}"]`);
    els.forEach((el) => el.classList.add('is-form-picked'));
    if (els[0] && lastScrolled.current !== selected) {
      lastScrolled.current = selected;
      els[0].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });

  return {
    active,
    form,
    step,
    edit,
    report: (key: string) => {
      if (active && heard.current) post({ type: 'kr-form-step', step: key });
    },
  };
}
