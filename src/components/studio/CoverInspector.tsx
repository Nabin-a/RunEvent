/**
 * The event cover, picked and changed in the page editor (2 Dec 2026, user approved
 * output/cover-in-preview-mockup "ใช้ตามนี้"). It replaces the "ภาพปกและภาพประกอบ" form that took the
 * place of the preview. The organizer clicks the hero cover in the preview to select it, or
 * double-clicks it to choose a file; the change is kept in the page draft (`EventDetailPage.cover`)
 * and goes live with the page when published, like any other change in the editor.
 */
import React, { useRef, useState } from 'react';
import type { EventDetailPage, EventPageCover, RaceEvent } from '../../types';
import { ALLOWED_MIME, MAX_UPLOAD_BYTES, downscaleImage, readFileAsDataUrl } from '../EventMediaManager';
import { PAGE_LIMITS, isSafeCoverUrl } from '../../data/eventDetailLayout';
import { EventCoverMedia } from '../Icons';
import { FaIcon } from '../FaIcon';
import { tx } from '../../i18n';

/** the cover the page shows with this draft: the draft's own, else the event's */
export function shownCover(ev: RaceEvent, page: EventDetailPage): EventPageCover {
  return page.cover ?? { url: ev.coverImageUrl ?? '', alt: ev.coverImageAlt };
}

/** the page with a new cover; the same as the live cover means no change (no needless draft) */
export function withCover(ev: RaceEvent, page: EventDetailPage, next: EventPageCover): EventDetailPage {
  const live = { url: ev.coverImageUrl ?? '', alt: ev.coverImageAlt ?? '' };
  const same = next.url === live.url && (next.alt ?? '') === live.alt;
  const { cover: _old, ...rest } = page;
  return same ? rest : { ...rest, cover: { url: next.url, ...(next.url && next.alt ? { alt: next.alt } : {}) } };
}

/** read a picked file into a cover image (JPG / PNG / WebP up to 8 MB, made at most 1600 px wide) */
export async function coverFromFile(file: File): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!ALLOWED_MIME.includes(file.type)) return { ok: false, error: tx('รองรับเฉพาะไฟล์ JPG, PNG หรือ WebP') };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: tx('ไฟล์ใหญ่เกิน 8 MB กรุณาเลือกรูปที่เล็กลง') };
  try {
    let url = await downscaleImage(await readFileAsDataUrl(file), 1600);
    if (url.length > PAGE_LIMITS.imageChars) url = await downscaleImage(url, 1200);
    if (url.length > PAGE_LIMITS.imageChars) return { ok: false, error: tx('รูปนี้ใหญ่เกินไปหลังย่อแล้ว ลองรูปอื่น') };
    return { ok: true, url };
  } catch {
    return { ok: false, error: tx('อ่านไฟล์รูปไม่สำเร็จ กรุณาลองใหม่อีกครั้ง') };
  }
}

export function CoverInspector({
  event,
  page,
  canEdit,
  onChange,
  onPickFile,
  error,
}: {
  event: RaceEvent;
  page: EventDetailPage;
  canEdit: boolean;
  onChange: (next: EventDetailPage) => void;
  /** open the file picker (kept by the editor, so a double-click in the preview can open it too) */
  onPickFile: () => void;
  /** the last upload problem, from the editor */
  error: string;
}) {
  const cover = shownCover(event, page);
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState('');
  const altRef = useRef<HTMLInputElement | null>(null);
  const pending = page.cover !== undefined;
  const set = (next: EventPageCover) => canEdit && onChange(withCover(event, page, next));
  const shown = { ...event, coverImageUrl: cover.url || undefined, coverImageAlt: cover.alt };

  return (
    <div className="st-panel-sec cv-insp">
      <h3>
        <FaIcon name="image" /> {tx('ภาพปก')}
      </h3>
      <p className="fe-hint">
        {cover.url
          ? tx('JPG / PNG / WebP ไม่เกิน 8 MB หรือใส่ลิงก์ ดับเบิลคลิกรูปปกในตัวอย่าง หรือลากไฟล์มาวางบนรูปเพื่อเปลี่ยนได้เลย')
          : tx('ยังไม่มีรูปปก ตอนนี้ใช้ภาพลายเส้นตามประเภทเส้นทางของงาน ลากไฟล์มาวางบนส่วนหัวในตัวอย่างได้')}
      </p>
      <div className="cv-actions">
        <button type="button" className="btn-primary" disabled={!canEdit} onClick={onPickFile}>
          <FaIcon name="upload" /> {tx(cover.url ? 'อัปโหลดรูปใหม่' : 'อัปโหลดรูป')}
        </button>
        {cover.url && (
          <button type="button" className="btn-secondary cv-remove" disabled={!canEdit} onClick={() => set({ url: '' })}>
            <FaIcon name="trash" /> {tx('ลบรูปปก')}
          </button>
        )}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}

      <form
        className="cv-link"
        // our own check below also takes a site path such as /event-covers/…, which the browser's
        // url check would block
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const v = link.trim();
          if (!v || !isSafeCoverUrl(v) || v.startsWith('data:')) {
            setLinkError(tx('ลิงก์รูปต้องขึ้นต้นด้วย https:// หรือ http://'));
            return;
          }
          setLinkError('');
          setLink('');
          set({ url: v, alt: cover.alt });
        }}
      >
        <label className="pe-label" htmlFor="cv-link">
          {tx('หรือใส่ลิงก์รูป')}
        </label>
        <div className="cv-link-row">
          <input
            id="cv-link"
            type="url"
            inputMode="url"
            placeholder="https://…"
            value={link}
            disabled={!canEdit}
            aria-invalid={linkError ? true : undefined}
            onChange={(e) => {
              setLink(e.target.value);
              setLinkError('');
            }}
          />
          <button type="submit" className="btn-secondary" disabled={!canEdit || !link.trim()}>
            {tx('ใช้ลิงก์นี้')}
          </button>
        </div>
        {linkError && <p className="field-error">{linkError}</p>}
      </form>

      {cover.url && (
        <>
          <label className="pe-label" htmlFor="cv-alt">
            {tx('คำอธิบายรูป (สำหรับโปรแกรมอ่านหน้าจอ)')}
          </label>
          <input
            id="cv-alt"
            ref={altRef}
            type="text"
            maxLength={PAGE_LIMITS.alt}
            placeholder={tx('เช่น นักวิ่งขึ้นเขาดอยสุเทพยามเช้า')}
            value={cover.alt ?? ''}
            disabled={!canEdit}
            onChange={(e) => set({ url: cover.url, alt: e.target.value })}
          />
        </>
      )}

      <span className="pe-label">{tx('รูปนี้ขึ้นที่')}</span>
      <ul className="cv-where">
        <li>
          <span className="cv-thumb is-wide">
            <EventCoverMedia event={shown} illustrated />
          </span>
          <span>
            {tx('ส่วนหัวหน้ารายละเอียดงาน')}
            <small>{tx('ตัดเป็นแถบกว้าง')}</small>
          </span>
        </li>
        <li>
          <span className="cv-thumb is-card">
            <EventCoverMedia event={shown} illustrated />
          </span>
          <span>
            {tx('การ์ดงานในหน้าแรก')}
            <small>{tx('ตัดเกือบจัตุรัส')}</small>
          </span>
        </li>
        <li>
          <span className="cv-thumb is-tall">
            <EventCoverMedia event={shown} illustrated />
          </span>
          <span>
            {tx('แผงซ้ายหน้าสมัคร')}
            <small>{tx('ตัดแนวตั้ง')}</small>
          </span>
        </li>
      </ul>

      {pending && (
        <p className="cv-pending" role="status">
          <FaIcon name="clock" />
          {tx('ยังไม่เผยแพร่ · นักวิ่งเห็นรูปใหม่เมื่อกด "เผยแพร่" หน้างาน')}
        </p>
      )}
    </div>
  );
}

/** the hidden file input the editor keeps mounted (the inspector and a double-click both open it) */
export const CoverFileInput = React.forwardRef<HTMLInputElement, { onFile: (file: File) => void }>(function CoverFileInput(
  { onFile },
  ref
) {
  return (
    <input
      ref={ref}
      type="file"
      accept={ALLOWED_MIME.join(',')}
      hidden
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) onFile(f);
      }}
    />
  );
});
