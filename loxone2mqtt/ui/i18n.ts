import type { ItemValue, Msg } from '../src/shared/types.ts';
import { de } from './texts/de.ts';
import { en } from './texts/en.ts';

export type Lang = 'de' | 'en';
let lang: Lang = 'de';
let fmt = new Map<string, Intl.NumberFormat>();

export function setLang(wish: 'auto' | Lang): Lang {
  const l = wish === 'auto' ? (navigator.language.toLowerCase().startsWith('de') ? 'de' : 'en') : wish;
  if (l !== lang) fmt = new Map();
  lang = l;
  document.documentElement.lang = l;
  return l;
}
export const getLang = (): Lang => lang;

/** Texts have the form "{name} is on"; a key with ".1" is used if n is 1. */
export function t(code: string, params?: Record<string, string | number>): string {
  const all: Record<string, string> = lang === 'de' ? de : en;
  const text = (params?.n === 1 ? all[`${code}.1`] : undefined) ?? all[code];
  if (text === undefined) return code;
  return params ? text.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? '')) : text;
}
export const has = (code: string): boolean => code in de;
export const tm = (m: Msg | undefined): string => (m ? t(m.code, m.params) : '');
/** What to do about it, if we know. */
export const hint = (m: Msg | undefined): string => (m && has(`${m.code}.do`) ? t(`${m.code}.do`, m.params) : '');

export function num(v: number, decimals = 1): string {
  const key = `${decimals}`;
  let f = fmt.get(key);
  if (!f) fmt.set(key, (f = new Intl.NumberFormat(lang, { maximumFractionDigits: decimals })));
  return f.format(v);
}

export function valueText(v: ItemValue | null): string {
  if (!v) return '–';
  const n = v.num === undefined ? '' : `${num(v.num, Math.abs(v.num) >= 100 ? 0 : 2)}${v.unit ? `\u202f${v.unit}` : ''}`;
  const word = v.code ? t(`value.${v.code}`) : v.text ?? (v.on === undefined ? '' : t(v.on ? 'value.on' : 'value.off'));
  return [word, n].filter(Boolean).join(' · ') || '–';
}

export function ago(time: number | undefined): string {
  if (!time) return t('time.never');
  const s = Math.max(0, Math.round((Date.now() - time) / 1000));
  if (s < 10) return t('time.now');
  if (s < 60) return t('time.seconds', { n: s });
  if (s < 3600) return t('time.minutes', { n: Math.round(s / 60) });
  if (s < 86400) return t('time.hours', { n: Math.round(s / 3600) });
  return new Date(time).toLocaleDateString(lang);
}