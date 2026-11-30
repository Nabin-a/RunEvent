/**
 * Zoom for the editor's page and form previews (30 Nov 2026, user request "ขยาย scale preview edit
 * display ให้ใหญ่กว่านี้และทำให้สามารถปรับ zoom in-out ได้").
 *
 * 'fit' = the whole page width fits the box (as before); a number = that scale, with the box
 * scrolling sideways when the page is wider than it. The choice is kept in this browser.
 */
import { useCallback, useEffect, useState } from 'react';
import { tx, txf } from '../../i18n';
import { FaIcon } from '../FaIcon';

export type PreviewZoom = 'fit' | number;

const KEY = 'kratai.editor.zoom';
const STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5];
const listeners = new Set<(z: PreviewZoom) => void>();

const read = (): PreviewZoom => {
  try {
    const raw = window.localStorage.getItem(KEY);
    const n = Number(raw);
    return raw && raw !== 'fit' && STEPS.includes(n) ? n : 'fit';
  } catch {
    return 'fit';
  }
};

/** one zoom for both previews: changing it in one follows in the other */
export function usePreviewZoom(): [PreviewZoom, (z: PreviewZoom) => void] {
  const [zoom, setZoomState] = useState<PreviewZoom>(read);
  useEffect(() => {
    listeners.add(setZoomState);
    return () => {
      listeners.delete(setZoomState);
    };
  }, []);
  const setZoom = useCallback((z: PreviewZoom) => {
    try {
      window.localStorage.setItem(KEY, String(z));
    } catch {
      /* blocked storage: the zoom lasts for this visit */
    }
    listeners.forEach((l) => l(z));
  }, []);
  return [zoom, setZoom];
}

/** the scale to draw at: the fitted one, or the chosen one */
export const scaleOf = (zoom: PreviewZoom, fit: number) => (zoom === 'fit' ? fit : zoom);

export function ZoomControl({ zoom, fit, onChange }: { zoom: PreviewZoom; fit: number; onChange: (z: PreviewZoom) => void }) {
  const now = scaleOf(zoom, fit);
  const smaller = [...STEPS].reverse().find((s) => s < now - 0.005);
  const bigger = STEPS.find((s) => s > now + 0.005);
  return (
    <span className="fe-zoom" role="group" aria-label={tx('ซูมตัวอย่าง')}>
      <button type="button" aria-label={tx('ซูมออก')} title={tx('ซูมออก')} disabled={smaller === undefined} onClick={() => smaller !== undefined && onChange(smaller)}>
        <FaIcon name="minus" />
      </button>
      <button
        type="button"
        className="fe-zoom-now"
        aria-pressed={zoom === 'fit'}
        title={tx('พอดีความกว้าง')}
        onClick={() => onChange(zoom === 'fit' ? 1 : 'fit')}
      >
        {zoom === 'fit' ? txf('พอดี {0}%', Math.round(now * 100)) : `${Math.round(now * 100)}%`}
      </button>
      <button type="button" aria-label={tx('ซูมเข้า')} title={tx('ซูมเข้า')} disabled={bigger === undefined} onClick={() => bigger !== undefined && onChange(bigger)}>
        <FaIcon name="plus" />
      </button>
    </span>
  );
}
