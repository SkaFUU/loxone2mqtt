// The whole system to play with, without a Miniserver and without Home Assistant: npm run demo
// Templates that are downloaded in the UI count as imported once "imported" is confirmed.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Web } from '../../src/web.ts';
import { World } from '../world.ts';

const root = path.resolve(import.meta.dirname, '../..');
if (!fs.existsSync(path.join(root, 'dist/ui/index.html'))) execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'inherit' });
const w = await World.create();
const web = new Web({ bridge: w.bridge, port: Number(process.env.UI_PORT) || 8099, uiDir: path.join(root, 'dist/ui') });
console.log(`Open http://127.0.0.1:${await web.listen()}  (Ctrl+C ends the demo)`);

const known = new Set<string>();
const timer = setInterval(() => {
  w.sim.set('Temperatur', 'value', Math.round((21 + Math.random() * 2) * 10) / 10);
  w.ha.set('sensor.aussen', (7 + Math.random() * 2).toFixed(1));
  for (const e of w.bridge.meta().exports) {
    if (!e.confirmed || known.has(e.id)) continue;
    known.add(e.id);
    for (const f of e.files) w.sim.importTemplate(w.api.file(e.id, f.name)!);
  }
}, 3000);
process.on('SIGINT', () => {
  clearInterval(timer);
  void web.close().then(() => w.close()).then(() => process.exit(0));
});
