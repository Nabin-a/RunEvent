import type { PageImage } from '../types';
import { tx } from '../i18n';
import '../page-images.css';

/**
 * Pictures of a standard block on the event page (3 Dec 2026, user decision): one picture is drawn
 * wide, more make a gallery. A picture without its text is left out of the reading order.
 */
export function BlockPictures({ images }: { images?: PageImage[] }) {
  const list = (images ?? []).filter((g) => g.url);
  if (!list.length) return null;
  if (list.length === 1) {
    const g = list[0];
    return (
      <figure className="pg-wide">
        <img src={g.url} alt={g.alt} loading="lazy" decoding="async" />
      </figure>
    );
  }
  return (
    <ul className={`pg-gallery is-${Math.min(list.length, 3)}`}>
      {list.map((g, i) => (
        <li key={i}>
          <img src={g.url} alt={g.alt} loading="lazy" decoding="async" />
        </li>
      ))}
    </ul>
  );
}

/** a shirt set's front and back beside the size table */
export function ShirtPictures({ name, images }: { name: string; images?: { front?: string; back?: string } }) {
  if (!images?.front && !images?.back) return null;
  return (
    <div className="pg-shirt">
      {(['front', 'back'] as const).map((side) =>
        images[side] ? (
          <figure key={side}>
            <img src={images[side]} alt={`${tx(name)} ${tx(side === 'front' ? 'ด้านหน้า' : 'ด้านหลัง')}`} loading="lazy" decoding="async" />
            <figcaption>{tx(side === 'front' ? 'ด้านหน้า' : 'ด้านหลัง')}</figcaption>
          </figure>
        ) : null
      )}
    </div>
  );
}
