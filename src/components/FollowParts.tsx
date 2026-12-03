import { useEffect, useState } from 'react';
import { tx, txf } from '../i18n';
import { bangkokLocal } from '../utils/registrationOpen';
import { formatBasisDate } from '../utils/age';
import { IconHeart } from './Icons';

/**
 * Following an announced event (2 Dec 2026, user approved output/announce-follow-mockup "ใช้ตามนี้").
 * Before registration opens the summary card counts down to the opening and offers "ติดตามงานนี้";
 * list cards carry a heart. Followers get a bell notice in the web when it opens and a day before.
 */

/** "1 ม.ค. 2570 · 09:00 น." */
export function opensAtLabel(ms: number): string {
  const { date, time } = bangkokLocal(ms);
  return `${formatBasisDate(date)} · ${txf('{0} น.', time)}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** days, hours, minutes and seconds left until `at`; calls `onDone` once it passes */
export function OpensCountdown({ at, onDone }: { at: number; onDone?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = Math.max(0, at - now);
  useEffect(() => {
    if (left === 0) onDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left === 0]);
  const s = Math.floor(left / 1000);
  const parts: Array<[string, string]> = [
    [String(Math.floor(s / 86400)), tx('วัน')],
    [pad(Math.floor((s % 86400) / 3600)), tx('ชม.')],
    [pad(Math.floor((s % 3600) / 60)), tx('นาที')],
    [pad(s % 60), tx('วินาที')],
  ];
  return (
    <div className="kr-countdown" role="timer" aria-label={txf('อีก {0} วันเปิดรับสมัคร', Math.floor(s / 86400))}>
      {parts.map(([n, unit]) => (
        <div key={unit} aria-hidden="true">
          <strong className="mono-num">{n}</strong>
          <span>{unit}</span>
        </div>
      ))}
    </div>
  );
}

/** the summary card's follow control: a button, or "following" with a way to stop */
export function FollowToggle({
  following,
  count,
  busy,
  error,
  onToggle,
}: {
  following: boolean;
  count: number;
  busy: boolean;
  error?: string;
  onToggle: (follow: boolean) => void;
}) {
  return (
    <div className="kr-follow">
      {following ? (
        <div className="kr-following">
          <span>
            <IconHeart size={16} className="is-filled" />
            {tx('กำลังติดตาม')}
          </span>
          <button type="button" className="kr-follow-stop" disabled={busy} onClick={() => onToggle(false)}>
            {tx('เลิกติดตาม')}
          </button>
        </div>
      ) : (
        <button type="button" className="btn-cta-accent btn-full" disabled={busy} onClick={() => onToggle(true)}>
          <IconHeart size={16} />
          <span>{tx(busy ? 'กำลังบันทึก…' : 'ติดตามงานนี้')}</span>
        </button>
      )}
      <p className="kr-follow-fine">
        {count > 0
          ? txf('แจ้งเตือนในเว็บเมื่อเปิดรับสมัคร · มีคนติดตาม {0} คน', count.toLocaleString())
          : tx('แจ้งเตือนในเว็บเมื่อเปิดรับสมัคร')}
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** the heart on a list card */
export function FollowHeart({
  following,
  title,
  busy,
  onToggle,
}: {
  following: boolean;
  title: string;
  busy: boolean;
  onToggle: (follow: boolean) => void;
}) {
  return (
    <button
      type="button"
      className={`kr-card-heart${following ? ' is-on' : ''}`}
      aria-pressed={following}
      aria-label={txf(following ? 'เลิกติดตาม {0}' : 'ติดตาม {0}', title)}
      title={tx(following ? 'กำลังติดตาม' : 'ติดตามงานนี้')}
      disabled={busy}
      onClick={() => onToggle(!following)}
    >
      <IconHeart size={16} className={following ? 'is-filled' : undefined} />
    </button>
  );
}
