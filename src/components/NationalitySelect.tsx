import React, { useMemo } from 'react';
import { getLang, tx } from '../i18n';
import { SelectMenu } from './SelectMenu';

/**
 * Nationality dropdown (the shared SelectMenu list, same look as every other dropdown). Stored value stays
 * the English country name used across the app (e.g. "Thailand") so existing profiles and
 * registrations keep working. Labels are localised with Intl.DisplayNames (TH/EN).
 * Thailand is pinned first and is the default.
 */
const REGION_CODES = [
  'TH', 'KH', 'LA', 'MM', 'MY', 'SG', 'VN', 'ID', 'PH', 'BN', 'TL',
  'CN', 'HK', 'TW', 'JP', 'KR', 'IN', 'BD', 'NP', 'LK', 'PK',
  'AU', 'NZ', 'GB', 'IE', 'FR', 'DE', 'NL', 'BE', 'CH', 'AT', 'IT', 'ES', 'PT',
  'SE', 'NO', 'DK', 'FI', 'PL', 'RU', 'US', 'CA', 'MX', 'BR', 'AR',
  'AE', 'SA', 'IL', 'TR', 'ZA', 'KE',
];

const englishNames = new Intl.DisplayNames(['en'], { type: 'region' });

interface NationalitySelectProps {
  id: string;
  value: string;
  onChange: (englishCountryName: string) => void;
  /** the sign-up form's "สัญชาติ" block (30 Nov 2026): nothing picked yet shows a placeholder
   *  instead of Thailand (a friend starts empty; the answer must match what is on screen) */
  allowEmpty?: boolean;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
}

/** the country's name in the current language, for a stored English name ("Thailand" → "ไทย") */
export function nationalityLabel(value: string): string {
  const v = value.trim();
  if (!v) return '';
  const code = REGION_CODES.find((c) => englishNames.of(c) === v || (v === 'ไทย' && c === 'TH'));
  if (!code) return tx(v);
  return new Intl.DisplayNames([getLang() === 'en' ? 'en' : 'th'], { type: 'region' }).of(code) ?? v;
}

export const NationalitySelect: React.FC<NationalitySelectProps> = ({ id, value, onChange, allowEmpty = false, ariaInvalid, ariaDescribedBy }) => {
  const lang = getLang();

  // Older profiles may hold free text ("ไทย", custom values): map Thai to Thailand and keep
  // any other unknown value as an extra option so nothing is silently lost.
  const normalized = value.trim() === 'ไทย' ? 'Thailand' : value.trim() || (allowEmpty ? '' : 'Thailand');

  const options = useMemo(() => {
    const local = new Intl.DisplayNames([lang === 'en' ? 'en' : 'th'], { type: 'region' });
    const list = REGION_CODES.map((code) => ({
      value: englishNames.of(code) ?? code,
      label: local.of(code) ?? code,
    }));
    const [thailand, ...rest] = list;
    rest.sort((a, b) => a.label.localeCompare(b.label, lang === 'en' ? 'en' : 'th'));
    const all = [thailand, ...rest];
    if (normalized && !all.some((o) => o.value === normalized)) {
      all.push({ value: normalized, label: tx(normalized) });
    }
    return all;
  }, [lang, normalized]);

  return (
    <SelectMenu
      id={id}
      value={normalized}
      placeholder={allowEmpty ? tx('-- เลือกสัญชาติ --') : undefined}
      ariaInvalid={ariaInvalid}
      ariaDescribedBy={ariaDescribedBy}
      onChange={onChange}
      options={options}
    />
  );
};
