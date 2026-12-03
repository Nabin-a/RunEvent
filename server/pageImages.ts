import type { Express, Request, Response } from 'express';
import type { RaceEvent } from '../src/types';
import { PAGE_LIMITS, isSafePageImage } from '../src/data/eventDetailLayout';
import { eventShirtSets } from '../src/utils/shirtSets';
import type { QuestionDeps } from './questions';

/**
 * Pictures the event page draws from the event's own data (3 Dec 2026, user decision; docs/
 * registration-form-editor-plan.md section 11): a shirt set's front and back, and a product's
 * picture. They are saved on their own so the shirt counts and the shop's stock are never sent
 * along (the size sets' save also carries the totals).
 */

export interface PageImageDeps extends QuestionDeps {
  saveEvent: (ev: RaceEvent) => void;
}

/** '' = remove the picture; otherwise an uploaded, downscaled picture */
function pictureOf(v: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (v === undefined || v === null || v === '') return { ok: true, value: '' };
  const url = String(v).trim();
  if (!isSafePageImage(url) || !url.startsWith('data:image/') || url.length > PAGE_LIMITS.galleryImageChars) {
    return { ok: false, error: 'รูปใช้ไม่ได้ รองรับ JPG, PNG หรือ WebP ที่ย่อขนาดแล้ว' };
  }
  return { ok: true, value: url };
}

export function registerPageImageRoutes(app: Express, deps: PageImageDeps): void {
  const { db } = deps;

  /** runs `change` on the event in one transaction, for its owner or event manager */
  const withEvent = (req: Request, res: Response, change: (ev: RaceEvent) => { ok: true; summary: string; detail: string } | { ok: false; status: number; error: string }) => {
    const user = deps.sessionUser(req);
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare('SELECT detail_json FROM events WHERE id = ?').get(String(req.params.id)) as { detail_json: string } | undefined;
      const stop = (status: number, error: string) => {
        db.exec('ROLLBACK');
        return res.status(status).json({ ok: false, error });
      };
      if (!row) return stop(404, 'ไม่พบงานวิ่ง');
      const ev = JSON.parse(row.detail_json) as RaceEvent;
      if (!user || !deps.canEdit(user, ev)) return stop(403, 'เฉพาะเจ้าขององค์กรหรือผู้จัดการงานที่ดูแลงานนี้จึงใส่รูปได้');
      const out = change(ev);
      if (!out.ok) return stop(out.status, out.error);
      deps.saveEvent(ev);
      deps.audit(user, ev, out.summary, out.detail);
      db.exec('COMMIT');
      return deps.reply(res, user.id, {});
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* already rolled back */
      }
      throw err;
    }
  };

  // a shirt set's pictures: { front?, back? } ('' removes one; a key left out stays)
  app.put('/api/events/:id/shirt-sets/:setId/images', (req, res) =>
    withEvent(req, res, (ev) => {
      // the event's own sets, or the single set of an event from before size sets (1 Dec 2026)
      const set = eventShirtSets(ev).find((s) => s.id === String(req.params.setId));
      if (!set) return { ok: false, status: 404, error: 'ไม่พบชุดไซซ์นี้ในงาน' };
      const all = { ...(ev.shirtImages ?? {}) };
      const next = { ...(all[set.id] ?? {}) };
      for (const side of ['front', 'back'] as const) {
        if (!(side in (req.body ?? {}))) continue;
        const pic = pictureOf(req.body[side]);
        if (!pic.ok) return { ok: false, status: 400, error: pic.error };
        if (pic.value) next[side] = pic.value;
        else delete next[side];
      }
      if (next.front || next.back) all[set.id] = next;
      else delete all[set.id];
      if (Object.keys(all).length) ev.shirtImages = all;
      else delete ev.shirtImages;
      const has = [next.front && 'ด้านหน้า', next.back && 'ด้านหลัง'].filter(Boolean).join(' + ') || 'ไม่มีรูป';
      return { ok: true, summary: `ใส่รูปเสื้อ "${set.name}" งาน ${ev.code}`, detail: has };
    })
  );

  // a product's picture: { imageUrl } ('' removes it)
  app.put('/api/events/:id/products/:productId/image', (req, res) =>
    withEvent(req, res, (ev) => {
      const prd = (ev.products ?? []).find((p) => p.id === String(req.params.productId));
      if (!prd) return { ok: false, status: 404, error: 'ไม่พบสินค้านี้ในงาน' };
      const pic = pictureOf(req.body?.imageUrl);
      if (!pic.ok) return { ok: false, status: 400, error: pic.error };
      if (pic.value) prd.imageUrl = pic.value;
      else delete prd.imageUrl;
      return { ok: true, summary: `${pic.value ? 'ใส่' : 'ลบ'}รูปสินค้า "${prd.nameTh}" งาน ${ev.code}`, detail: prd.sku };
    })
  );
}
