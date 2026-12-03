import { useId, useState } from 'react';
import type { PageImage } from '../types';
import { PAGE_LIMITS } from '../data/eventDetailLayout';
import { tx, txf } from '../i18n';
import { FaIcon } from './FaIcon';
import { ALLOWED_MIME, MAX_UPLOAD_BYTES, downscaleImage, readFileAsDataUrl } from './EventMediaManager';
import '../page-images.css';

/**
 * Pictures the organizer adds for the event page (3 Dec 2026, user decision; docs/
 * registration-form-editor-plan.md section 11): a standard block's pictures, a shirt set's front and
 * back, a product's picture. Every file is checked and made smaller in the browser first.
 */

export async function pickPicture(file: File, maxEdge = 900): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!ALLOWED_MIME.includes(file.type)) return { ok: false, error: tx('รองรับเฉพาะไฟล์ JPG, PNG หรือ WebP') };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: tx('ไฟล์ใหญ่เกิน 8 MB') };
  try {
    const url = await downscaleImage(await readFileAsDataUrl(file), maxEdge);
    if (url.length > PAGE_LIMITS.galleryImageChars) return { ok: false, error: tx('ภาพยังใหญ่เกินไปหลังย่อ ลองใช้ภาพที่เล็กลง') };
    return { ok: true, url };
  } catch {
    return { ok: false, error: tx('อ่านไฟล์ภาพไม่สำเร็จ') };
  }
}

/** a standard block's pictures in the page editor: up to 6, each needs its text for screen readers */
export function BlockImagesEditor({
  images,
  onChange,
  onError,
}: {
  images: PageImage[];
  onChange: (next: PageImage[]) => void;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const max = PAGE_LIMITS.blockImages;
  const full = images.length >= max;
  return (
    <div className="pe-gallery-edit pg-block-edit">
      <span className="pe-label">{tx('รูปประกอบ')}</span>
      <p className="pe-hint">{tx('1 รูปแสดงเต็มกว้าง หลายรูปเรียงเป็นแกลเลอรี ทุกรูปต้องมีคำอธิบาย')}</p>
      {images.length > 0 && (
        <ul>
          {images.map((g, i) => {
            const missing = !g.alt.trim();
            return (
              <li key={i}>
                <img src={g.url} alt="" />
                <input
                  type="text"
                  maxLength={PAGE_LIMITS.alt}
                  value={g.alt}
                  placeholder={tx('คำอธิบายภาพ (จำเป็น)')}
                  aria-label={txf('คำอธิบายภาพที่ {0}', i + 1)}
                  aria-invalid={missing || undefined}
                  onChange={(e) => onChange(images.map((x, xi) => (xi === i ? { ...x, alt: e.target.value } : x)))}
                />
                <button
                  type="button"
                  className="pe-icon-btn is-danger"
                  aria-label={txf('ลบภาพที่ {0}', i + 1)}
                  onClick={() => onChange(images.filter((_, xi) => xi !== i))}
                >
                  <FaIcon name="trash-can" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {images.some((g) => !g.alt.trim()) && (
        <p className="pg-need" role="note">
          <FaIcon name="triangle-exclamation" />
          <span>{tx('ใส่คำอธิบายให้ครบทุกรูปก่อนเผยแพร่')}</span>
        </p>
      )}
      <label className={`btn-secondary pe-upload ${full ? 'is-disabled' : ''}`}>
        <FaIcon name="upload" />
        <span>{busy ? tx('กำลังย่อภาพ…') : txf('เพิ่มภาพ ({0}/{1})', images.length, max)}</span>
        <input
          type="file"
          multiple
          accept={ALLOWED_MIME.join(',')}
          className="sr-only"
          disabled={full || busy}
          onChange={async (e) => {
            const files = Array.from(e.target.files ?? []).slice(0, max - images.length);
            e.target.value = '';
            setBusy(true);
            const added: PageImage[] = [];
            for (const f of files) {
              const res = await pickPicture(f);
              if (res.ok) added.push({ url: res.url, alt: '' });
              else onError(res.error);
            }
            setBusy(false);
            if (added.length) onChange([...images, ...added]);
          }}
        />
      </label>
    </div>
  );
}

/**
 * One picture slot with its own save (shirt front/back, a product). `onSave('')` removes it.
 * The save goes to the server right away; the slot shows what it is doing and any error.
 */
export function PictureSlot({
  label,
  url,
  canEdit,
  onSave,
  square,
}: {
  label: string;
  url?: string;
  canEdit: boolean;
  onSave: (url: string) => Promise<{ ok: boolean; error?: string }>;
  /** a square frame (shirts, products) */
  square?: boolean;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (next: string) => {
    setBusy(true);
    setError('');
    const res = await onSave(next);
    setBusy(false);
    if (!res.ok) setError(res.error ?? tx('บันทึกรูปไม่สำเร็จ'));
  };
  return (
    <div className={`pg-slot${square ? ' is-square' : ''}${url ? ' has-pic' : ''}`}>
      <span className="pg-slot-label" id={`${id}-l`}>
        {label}
      </span>
      <div className="pg-slot-frame">
        {url ? <img src={url} alt={label} /> : <span className="pg-slot-empty">
          <FaIcon name="image" />
          <span>{tx('ยังไม่มีรูป')}</span>
        </span>}
      </div>
      {canEdit && (
        <div className="pg-slot-actions">
          <label className="btn-ghost-sm pg-slot-pick">
            <FaIcon name="upload" />
            <span>{busy ? tx('กำลังบันทึก…') : tx(url ? 'เปลี่ยนรูป' : 'ใส่รูป')}</span>
            <input
              type="file"
              accept={ALLOWED_MIME.join(',')}
              className="sr-only"
              aria-describedby={`${id}-l`}
              disabled={busy}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                const res = await pickPicture(f, 900);
                if (!res.ok) return setError(res.error);
                await save(res.url);
              }}
            />
          </label>
          {url && (
            <button type="button" className="btn-ghost-sm is-danger" disabled={busy} aria-label={txf('ลบรูป {0}', label)} onClick={() => void save('')}>
              <FaIcon name="trash-can" />
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="pg-slot-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
