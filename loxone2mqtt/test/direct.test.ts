import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DirectPoint } from '../src/direct.ts';
import type { V } from '../src/mapping/common.ts';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A point that is on at both sides; commands to the device stay open until `done` is called. */
function point() {
  const toHa: V[] = [], toLox: V[] = [], open: (() => void)[] = [];
  const d = new DirectPoint({
    name: 'x', type: 'digital', tol: 0, readable: true, fit: (v) => v, changed: () => {}, timing: { lox: 1000, ha: 30 },
    writeHa: (v) => { toHa.push(v); return new Promise((r) => open.push(r)); },
    writeLox: (v) => { toLox.push(v); return Promise.resolve(); },
  });
  d.onLox(1, true);
  d.onHa(1);
  return { d, toHa, toLox, done: async () => { open.shift()!(); await tick(); } };
}

test('[L29] a late answer to an older command does not count for the newest one', async () => {
  const { d, toHa, toLox, done } = point();
  d.onLox(0, false);
  d.onLox(1, false);
  await done();
  d.onLox(0, false);
  assert.deepEqual(toHa, [0, 1], 'the last wish still waits');
  d.onHa(0);
  d.onHa(1);
  assert.deepEqual(toLox, [], 'Loxone is not set back');
  await done();
  assert.deepEqual(toHa, [0, 1, 0]);
  d.onHa(0);
  await done();
  assert.deepEqual([toLox, d.equal, d.problem], [[], true, null]);
  d.close();
});

test('[L29] a slow device answers every command later: only the last answer counts', async () => {
  const { d, toHa, toLox, done } = point();
  for (const v of [0, 1, 0]) { d.onLox(v, false); await done(); }
  assert.deepEqual(toHa, [0, 1, 0], 'all are sent and accepted');
  d.onHa(1);
  d.onHa(0);
  d.onHa(1);
  d.onLox(1, false);
  await done();
  d.onHa(0);
  assert.deepEqual([toHa, toLox], [[0, 1, 0, 1], []], 'the wish is sent, Loxone does not jump');
  d.onHa(1);
  assert.deepEqual([toLox, d.equal, d.problem], [[], true, null]);
  d.close();
});

test('[L29] many timings: the last wish always wins and Loxone never jumps', async () => {
  const run = async (seed: number): Promise<string> => {
    let s = seed;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    let lox = 1, ha = 1, back = 0;
    const net = 1 + rnd() * 10, call = 1 + rnd() * 60, device = 10 + rnd() * 200, gap = 5 + rnd() * 60;
    const d = new DirectPoint({
      name: 'x', type: 'digital', tol: 0, readable: true, fit: (v) => v, changed: () => {}, timing: { lox: 1000, ha: 700 },
      writeHa: async (v) => { setTimeout(() => { if (ha !== v) { ha = Number(v); setTimeout(() => d.onHa(v), 3); } }, device); await tick(call); },
      writeLox: async (v) => { back++; await tick(net); if (lox !== v) { lox = Number(v); setTimeout(() => d.onLox(v, false), net); } },
    });
    d.onLox(1, true);
    d.onHa(1);
    for (let i = 0; i < 2 + seed % 6; i++) { const v = lox = lox ? 0 : 1; setTimeout(() => d.onLox(v, false), net); await tick(gap * (0.5 + rnd())); }
    const wish = lox;
    await tick(1500);
    d.close();
    return lox === wish && ha === wish && !back && !d.problem ? '' : `${seed}: wish ${wish}, Loxone ${lox}, device ${ha}, written back ${back}, ${d.problem?.code}`;
  };
  assert.deepEqual((await Promise.all(Array.from({ length: 400 }, (_, i) => run(i * 7919 + 1)))).filter(Boolean), []);
});

test('a device that was in the wanted state all the time is no fault', async () => {
  const { d, toHa, done } = point();
  d.onLox(0, false);
  d.onLox(1, false);
  await done();
  await done();
  assert.deepEqual(toHa, [0, 1]);
  await tick(60);
  assert.deepEqual([d.equal, d.problem], [true, null]);
  // One that really does not react is still reported.
  d.onLox(0, false);
  await done();
  await tick(60);
  assert.equal(d.problem?.code, 'item.haNotAccepted');
  d.close();
});
