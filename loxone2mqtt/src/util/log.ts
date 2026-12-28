import type { LogLine } from '../shared/types.ts';

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 } as const;
type Level = keyof typeof LEVELS;

const secrets = new Set<string>();
const ring: LogLine[] = [];
const RING_SIZE = 1000;
let threshold: Level = 'info';
let sink: ((line: string) => void) | null = (line) => process.stdout.write(line + '\n');

/** Registers a password, token or key that must never appear in the log. */
export function hideSecret(value: string | undefined | null): void {
  if (!value || value.length < 3) return;
  secrets.add(value);
  secrets.add(encodeURIComponent(value));
}

export function setLogLevel(level: string): void {
  if (level in LEVELS) threshold = level as Level;
}

export function setLogSink(fn: ((line: string) => void) | null): void { sink = fn; }

// Parts of Loxone commands and URLs that carry credentials, even if the value is not registered.
const PATTERNS: [RegExp, string][] = [
  [/(authwithtoken|getjwt|gettoken|killtoken|refreshjwt|refreshtoken|checktoken|otpresend|keyexchange|authenticate|enc|fenc)\/[^\s"]+/gi, '$1/***'],
  [/(autht?|auth_token|password|passwd|pwd|token)=([^&\s"]+)/gi, '$1=***'],
  [/(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 ***'],
  [/(\/c\/)[A-Za-z0-9_-]{12,}/g, '$1***'],
  [/([a-z]+:\/\/)[^/\s:@]*:[^/\s@]*@/gi, '$1***@'],
];

export function redact(text: string): string {
  let out = text;
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) out = out.split(s).join('***');
  for (const [re, to] of PATTERNS) out = out.replace(re, to);
  // Control characters could forge log lines.
  return out.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => (c === '\n' ? '\\n' : `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`));
}

function write(level: Level, area: string, text: string): void {
  if (LEVELS[level] < LEVELS[threshold]) return;
  const clean = redact(text).slice(0, 2000);
  const line: LogLine = { time: Date.now(), level, area, text: clean };
  ring.push(line);
  if (ring.length > RING_SIZE) ring.splice(0, ring.length - RING_SIZE);
  sink?.(`${new Date(line.time).toISOString()} ${level.toUpperCase().padEnd(5)} [${area}] ${clean}`);
}

export interface Logger { debug(t: string): void; info(t: string): void; warn(t: string): void; error(t: string): void }

export function logger(area: string): Logger {
  return {
    debug: (t) => write('debug', area, t),
    info: (t) => write('info', area, t),
    warn: (t) => write('warn', area, t),
    error: (t) => write('error', area, t),
  };
}

export function logLines(): LogLine[] { return ring.slice(); }

export function errText(e: unknown): string {
  if (e instanceof AggregateError && e.errors.length) return errText(e.errors[0]);
  return e instanceof Error ? e.message || String((e as { code?: string }).code ?? e.name) : String(e);
}
