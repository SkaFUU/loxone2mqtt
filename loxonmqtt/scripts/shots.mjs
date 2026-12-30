// Screenshots of the draft: node scripts/shots.mjs <target folder> [name filter]
// Uses an installed Chrome (CHROME=path), LOCALE=en shows the English user interface, and also reports page errors and sideways scrolling.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

execFileSync(process.execPath, ['scripts/build.mjs', '--dev'], { stdio: 'inherit' });

const [out = 'shots', only = ''] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer((q, r) => {
  const f = path.join('dist/ui', path.basename(new URL(q.url, 'http://x').pathname));
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404).end(); return; }
  r.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f));
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/demo.html`;

const open = (name) => (p) => p.locator('.row-main', { hasText: name }).first().click();
const steps = (...f) => async (p) => { for (const x of f) { await x(p); await p.waitForTimeout(150); } };
const btn = (name) => (p) => p.getByRole('button', { name, exact: true }).last().click();
const PC = [1280, 860], PHONE = [390, 844], NARROW = [640, 860];
const SHOTS = [
  ['overview', 'normal', 'overview', PC], ['overview', 'normal', 'overview', PC, 'dark'], ['overview', 'normal', 'overview', PHONE], ['overview', 'normal', 'overview', PHONE, 'dark'],
  ['fine', 'fine', 'overview', PC], ['error', 'error', 'overview', PC],
  ['devices', 'normal', 'devices', PC], ['devices', 'normal', 'devices', PC, 'dark'], ['devices', 'normal', 'devices', PHONE], ['devices', 'normal', 'devices', NARROW],
  ['tick', 'normal', 'devices', PC, 'light', async (p) => p.locator('.allbar .check').click()], ['tick', 'normal', 'devices', PHONE, 'light', async (p) => p.locator('.allbar .check').click()],
  ['preview', 'normal', 'devices', PC, 'light', steps((p) => p.locator('.allbar .check').click(), btn('Prüfen'))],
  ['details', 'normal', 'devices', PC, 'light', open('Steckdose Kaffeemaschine')], ['details', 'normal', 'devices', PHONE, 'dark', open('Deckenlicht')],
  ['bring', 'normal', 'devices', PC, 'light', steps(open('Stehlampe'), btn('In Loxone verfügbar machen'))],
  ['bring2', 'normal', 'devices', PHONE, 'light', steps(open('Stehlampe'), btn('In Loxone verfügbar machen'), btn('Weiter'))],
  ['bring3', 'normal', 'devices', PC, 'dark', steps(open('Stehlampe'), btn('In Loxone verfügbar machen'), btn('Weiter'), btn('Verbinden'), (p) => p.waitForTimeout(700))],
  ['import', 'normal', 'overview', PC, 'light', btn('Anleitung öffnen')], ['import', 'normal', 'overview', PHONE, 'light', btn('Anleitung öffnen')],
  ['own', 'normal', 'devices', PC, 'light', btn('Neuer Ein-/Ausgang')],
  ['setup', 'setup', 'overview', PC], ['setup', 'setup', 'overview', PHONE, 'dark', async (p) => { await p.getByRole('button', { name: 'Verbindung testen' }).click(); await p.waitForTimeout(700); }],
  ['settings', 'normal', 'settings', PC], ['settings', 'normal', 'settings', PHONE, 'dark'],
  ['empty', 'empty', 'devices', PC], ['loading', 'loading', 'overview', PC], ['many', 'many', 'devices', PC],
];
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
let bad = 0;
const one = async ([name, demo, page, [w, h], scheme = 'light', act]) => {
  const file = `${name}-${w < 500 ? 'phone' : w < 700 ? 'narrow' : 'pc'}-${scheme}.png`;
  if (only && !file.includes(only)) return;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, locale: process.env.LOCALE ?? 'de-AT', reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  const say = (t) => { bad++; console.log(`${file}: ${t}`); };
  p.on('pageerror', (e) => say(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) say(m.text()); });
  try {
    await p.goto(`${base}?demo=${demo}#/${page}`);
    await p.waitForTimeout(150);
    if (act) await act(p);
    await p.waitForTimeout(250);
  } catch (e) { say(String(e.message).split('\n')[0]); }
  if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) say('scrolls sideways');
  // Texts that are missing in a language would show up as their key.
  const keys = (await p.evaluate(() => document.body.innerText)).match(/\b(ui|page|overview|todo|devices|source|cat|status|value|ch|way|details|preview|bring|check|export|import|own|set|setup|backup|log|test|item|lox)\.[a-z][\w.-]+/gi);
  if (keys) say(`missing texts ${keys}`);
  await p.screenshot({ path: path.join(out, file) });
  await ctx.close();
};
const queue = [...SHOTS];
await Promise.all(Array.from({ length: 4 }, async () => { for (let s; (s = queue.shift());) await one(s); }));
await browser.close();
server.close();
console.log(bad ? `${bad} findings` : 'no findings');
