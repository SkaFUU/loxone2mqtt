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
