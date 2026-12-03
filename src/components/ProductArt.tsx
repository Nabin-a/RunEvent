import { useEffect, useRef, useState, type ReactNode } from 'react';
import { backPhotoOf, souvenirPhoto } from '../data/productPhotos';
import { tx } from '../i18n';

const categoryPreviews = import.meta.glob<string>('../assets/souvenir-categories/*.webp', { eager: true, import: 'default' });
const categoryFiles: Record<string, string> = {
  'เสื้อที่ระลึก': 'shirts',
  'เหรียญที่ระลึก': 'medals',
  'อุปกรณ์เสริม': 'accessories',
};

/**
 * Product photo by name (data/productPhotos), else a preview by souvenir category; line
 * drawings remain the fallback.
 */
export type ProductArtKind = 'tee' | 'sleeveless' | 'tank' | 'medal' | 'cap' | 'bag';

const PATHS: Record<ProductArtKind, ReactNode> = {
  tee: <path d="M35 18 L20 26 L10 42 L22 48 L27 40 L27 86 L73 86 L73 40 L78 48 L90 42 L80 26 L65 18 Q50 30 35 18Z" />,
  sleeveless: (
    <path d="M36 16 L26 22 Q28 36 25 44 L25 86 L75 86 L75 44 Q72 36 74 22 L64 16 Q50 28 36 16Z" />
  ),
  tank: (
    <path d="M38 12 L34 14 Q36 34 26 46 L26 86 L74 86 L74 46 Q64 34 66 14 L62 12 Q58 34 50 34 Q42 34 38 12Z" />
  ),
  medal: (
    <>
      <path d="M34 10 L44 44 M66 10 L56 44" />
      <circle cx="50" cy="64" r="22" />
      <circle cx="50" cy="64" r="13" />
    </>
  ),
  cap: <path d="M18 62 Q18 30 50 28 Q82 30 82 62 Z M18 62 L92 62 Q90 72 70 70" />,
  bag: <path d="M24 36 L76 36 L72 88 L28 88 Z M38 36 Q38 16 50 16 Q62 16 62 36" />,
};

/**
 * How a shirt photo shows its back (28 Nov 2026, user request "hover เสื้อให้แสดงด้านหลัง"):
 * - 'hover': a mouse over the photo shows the back (the default; safe inside a clickable card)
 * - 'button': the same, plus a small "ดูด้านหลัง" button for touch screens and the keyboard;
 *   only where the photo is not inside a button or label, and its box is positioned
 * - 'none': small thumbnails (cart lines, tabs) keep the front
 * Photos with no back view (see data/productPhotos) always show the front.
 */
export type PhotoFlip = 'hover' | 'button' | 'none';

export function ProductPhoto({
  src,
  className,
  alt = '',
  flip = 'hover',
  onError,
  backShown = false,
  onTouchSide,
  onSideShown,
}: {
  src: string;
  className?: string;
  /** '' for a picture that sits next to its name */
  alt?: string;
  flip?: PhotoFlip;
  onError?: () => void;
  /** the back chosen outside the photo (the shirt preview's "ด้านหน้า | ด้านหลัง", 30 Nov 2026) */
  backShown?: boolean;
  /** touch screens (no hover): a tap turns the shirt, a sideways swipe picks a side */
  onTouchSide?: (side: 'front' | 'back' | 'toggle') => void;
  /** told whenever the side on screen changes (mouse over, button, tap): for a "ด้านหน้า/ด้านหลัง" tag */
  onSideShown?: (back: boolean) => void;
}) {
  const back = flip === 'none' ? undefined : backPhotoOf(src);
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // another shirt starts on its front; the back is fetched early so the swap does not blink
  useEffect(() => {
    setHover(false);
    setPinned(false);
    if (back) new Image().src = back;
  }, [src, back]);

  const showBack = !!back && (hover || pinned || backShown);
  // 'button' photos (souvenir cards, the shop's product window) turn on a tap / swipe themselves
  const touchSide =
    onTouchSide ??
    (flip === 'button' ? (side: 'front' | 'back' | 'toggle') => setPinned((v) => (side === 'toggle' ? !v : side === 'back')) : undefined);
  const sideRef = useRef(onSideShown);
  sideRef.current = onSideShown;
  useEffect(() => sideRef.current?.(showBack), [showBack]);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const enter = (e: React.PointerEvent) => {
    if (back && e.pointerType === 'mouse') setHover(true);
  };
  // moving between the photo and its button keeps the back showing
  const leave = (e: React.PointerEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && (to === btnRef.current || to === imgRef.current)) return;
    setHover(false);
  };

  const img = (
    <img
      ref={imgRef}
      src={showBack ? back : src}
      className={className}
      alt={alt && showBack ? `${alt} (${tx('ด้านหลัง')})` : alt}
      aria-hidden={alt ? undefined : true}
      loading="lazy"
      decoding="async"
      onError={onError}
      onPointerEnter={enter}
      onPointerLeave={leave}
      onPointerDown={(e) => {
        touch.current = back && touchSide && e.pointerType !== 'mouse' ? { x: e.clientX, y: e.clientY } : null;
      }}
      onPointerUp={(e) => {
        const t = touch.current;
        touch.current = null;
        if (!t || !touchSide) return;
        const dx = e.clientX - t.x;
        const dy = e.clientY - t.y;
        if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy)) touchSide(dx < 0 ? 'back' : 'front');
        else if (Math.hypot(dx, dy) < 10) touchSide('toggle');
      }}
      style={back && touchSide ? { touchAction: 'pan-y' } : undefined}
    />
  );
  if (!back || flip !== 'button') return img;
  // souvenir shirts (30 Nov 2026, user requests): one small tag in the picture's corner says the
  // side on screen and turns the shirt when pressed; a tap or a sideways swipe on the picture works
  // too, and a mouse over it shows the back. Nothing else covers the picture on a small card.
  return (
    <>
      {img}
      <button
        ref={btnRef}
        type="button"
        className={`photo-side-tag${showBack ? ' is-back' : ''}`}
        aria-pressed={showBack}
        aria-label={showBack ? tx('ด้านหลัง กดเพื่อดูด้านหน้า') : tx('ด้านหน้า กดเพื่อดูด้านหลัง')}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setPinned(!showBack);
          setHover(false);
        }}
      >
        <span>{tx(showBack ? 'ด้านหลัง' : 'ด้านหน้า')}</span>
        <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
          <path d="M2.5 6h9l-2.5-2.5M13.5 10h-9l2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </>
  );
}

export function ProductArt({
  kind,
  className,
  categoryLabel,
  name,
  flip,
  imageUrl,
}: {
  kind: ProductArtKind;
  className?: string;
  categoryLabel?: string;
  /** product name: picks a product photo when one matches (26 Nov 2026) */
  name?: string;
  /** how a shirt photo shows its back (see PhotoFlip) */
  flip?: PhotoFlip;
  /** the organizer's own picture of the product (3 Dec 2026): wins over everything else */
  imageUrl?: string;
}) {
  const file = categoryLabel ? categoryFiles[categoryLabel] : undefined;
  const photo = categoryLabel && name ? souvenirPhoto(categoryLabel, name) : undefined;
  const src = photo ?? (file ? categoryPreviews[`../assets/souvenir-categories/${file}.webp`] : undefined);
  const [failedSrc, setFailedSrc] = useState<string>();
  if (imageUrl && imageUrl !== failedSrc) {
    return <img src={imageUrl} alt="" className={`${className ?? ''} product-preview-image is-photo`} onError={() => setFailedSrc(imageUrl)} />;
  }
  if (src && src !== failedSrc) {
    return <ProductPhoto src={src} className={`${className ?? ''} product-preview-image`} flip={flip} onError={() => setFailedSrc(src)} />;
  }
  return (
    <svg
      viewBox="0 0 100 100"
      className={className}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {PATHS[kind]}
    </svg>
  );
}

/** Picks a drawing for a souvenir from its category and name. */
export function souvenirArt(categoryLabel: string, nameTh: string): ProductArtKind {
  if (categoryLabel === 'เหรียญที่ระลึก') return 'medal';
  if (categoryLabel === 'เสื้อที่ระลึก') {
    if (/กล้าม|singlet|tank/i.test(nameTh)) return 'tank';
    if (/แขนกุด|sleeveless/i.test(nameTh)) return 'sleeveless';
    return 'tee';
  }
  if (/หมวก|cap/i.test(nameTh)) return 'cap';
  return 'bag';
}
