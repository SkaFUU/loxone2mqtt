// Keeps the list of lessons, the translations and the UI complete.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { de } from '../ui/texts/de.ts';
import { en } from '../ui/texts/en.ts';

const app = path.join(import.meta.dirname, '..');
const read = (dir: string, ext: RegExp): [string, string][] => (fs.readdirSync(path.join(app, dir), { recursive: true }) as string[])
  .filter((f) => ext.test(f)).map((f) => [path.join(dir, f), fs.readFileSync(path.join(app, dir, f), 'utf8')]);

test('every lesson has a test that carries its number', () => {
  const lessons = [...fs.readFileSync(path.join(app, '..', 'LESSONS.md'), 'utf8').matchAll(/^\| (L\d+) \|/gm)].map((m) => m[1]!);
  assert.ok(lessons.length >= 37);
  const tests = read('test', /\.test\.ts$/).map(([, t]) => t).join('\n');
  const named = new Set([...tests.matchAll(/test\(\s*[`'"]\[(L\d+)\]/g)].map((m) => m[1]!));
  assert.deepEqual(lessons.filter((l) => !named.has(l)), []);
  assert.deepEqual([...named].filter((l) => !lessons.includes(l)), []);
});

test('[L27] both languages have the same texts with the same placeholders', () => {
  const a = de as Record<string, string>, b = en as Record<string, string>;
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
  const holes = (s: string) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort().join();
  for (const k of Object.keys(a)) {
    assert.ok(a[k]!.trim() && b[k]!.trim(), k);
    assert.equal(holes(a[k]!), holes(b[k]!), k);
  }
});

test('[L27] every code used in the program has a text', () => {
  const texts = de as Record<string, string>;
  const areas = new Set(Object.keys(texts).map((k) => k.split('.')[0]!));
  const missing: string[] = [];
  for (const [file, text] of [...read('src', /\.ts$/), ...read('ui', /\.tsx?$/)]) {
    if (/texts|demo/.test(file)) continue;
    for (const m of text.matchAll(/(?<![\w./-])'([a-z][A-Za-z]*(?:\.[A-Za-z0-9_-]+)+)'/g)) {
      const code = m[1]!;
      if (/\.(ts|tsx|js|html|css|json|xml|bak)$/.test(code) || !areas.has(code.split('.')[0]!)) continue;
      if (!(code in texts)) missing.push(`${file}: ${code}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('[L26] the UI loads nothing from the internet', () => {
  for (const [file, text] of read('ui', /\.(tsx?|css|html)$/)) {
    const urls = [...text.matchAll(/(?:src|href)=["'{`]+(https?:)?\/\/|@import|url\(\s*["']?(?!data:|#)|import\(["']https?:/g)].map((m) => m[0]);
    assert.deepEqual(urls, [], file);
  }
});

test('the translations of the app settings are complete', () => {
  const keys = (f: string) => [...fs.readFileSync(path.join(app, 'translations', f), 'utf8').matchAll(/^\s*(?!name|description)([\w/]+):/gm)].map((m) => m[1]!).sort();
  assert.deepEqual(keys('de.yaml'), keys('en.yaml'));
});
