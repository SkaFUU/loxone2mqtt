// Clicks through the first setup and "make a device available in Loxone" like a person does:
// the built program runs as its own process, all other parties are simulated.
// Needs an installed Chrome (CHROME=path); without one these tests are skipped.
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { sampleHouse, sleep, tempDir, until, U } from './helpers.ts';
import { SimBroker, SimHa } from './sim/ha.ts';
import { freePort } from './world.ts';

const chrome = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  .find((x) => x && fs.existsSync(x));
const root = path.resolve(import.meta.dirname, '..');
const shots = process.env.SHOTS;

describe('clicking through', { skip: chrome ? false : 'no Chrome found' }, () => {
  let browser: Browser;
  before(async () => {
    execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root });
    browser = await chromium.launch({ executablePath: chrome! });
  });
  after(() => browser?.close());

  for (const [name, width, height] of [['PC', 1280, 860], ['phone', 390, 844]] as const) {
    test(`first setup, both ways to Loxone and deselecting on a ${name}`, async (c) => {
      const sim = sampleHouse();
      const GATE = '20000001-0000-0043-ffff000000000001';
      sim.controls.push({ ...sim.find('Steckdose Küche'), uuid: GATE, name: 'Hoftor Antrieb', room: 'Garage', states: { active: 0 } });
      const broker = new SimBroker();
      const ha = new SimHa();
      ha.add('switch.steckdose_buero', 'off', { friendly_name: 'Steckdose Büro', device_class: 'outlet' }, { room: 'Büro' });
      ha.add('switch.pumpe', 'off', { friendly_name: 'Pumpe' }, { room: 'Garten' });
      ha.add('sensor.boiler', '55', { friendly_name: 'Boilerfühler', unit_of_measurement: '°C', battery_level: 87, mode: 'eco' }, { room: 'Keller' });
      ha.add('weather.haus', 'cloudy', { friendly_name: 'Wetter', temperature: 8.4, temperature_unit: '°C', humidity: 71 }, { room: 'Garten' });
      ha.add('alarm_control_panel.haus', 'disarmed', { friendly_name: 'Alarmzentrale' }, { room: 'Garten' });
      ha.add('lock.haustuer', 'locked', { friendly_name: 'Haustürschloss' }, { room: 'Garten' });
      await Promise.all([sim.start(), broker.start()]);
      await ha.start(broker);
      const dir = tempDir();
      const [ui, httpPort] = [await freePort(), await freePort()];
      // Only the ports differ from a fresh installation, because everything runs on one computer here.
      fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ xml: { bridgeHost: '127.0.0.1', httpPort, udpPort: sim.udpPort } }));

      let output = '';
      let child: ChildProcess;
      const boot = async () => {
        const env = { ...process.env, DATA_DIR: dir, UI_PORT: String(ui), COMMAND_PORT: String(httpPort), LOG_LEVEL: 'debug' };
        delete (env as NodeJS.ProcessEnv).SUPERVISOR_TOKEN;
        child = spawn(process.execPath, ['dist/server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
        for (const s of [child.stdout!, child.stderr!]) s.on('data', (d) => { output += d; });
        await until('the program answers', () => fetch(`http://127.0.0.1:${ui}/healthz`).then((r) => r.ok, () => false), 10_000);
      };
      const stop = async () => {
        if (child.exitCode !== null) return;
        const gone = new Promise((r) => child.once('exit', r));
        child.kill();
        await gone;
      };
      let ctx: BrowserContext | undefined;
      c.after(async () => {
        if (process.env.TEST_LOG) console.log(output);
        await ctx?.close();
        await stop();
        await ha.stop();
        await Promise.all([sim.stop(), broker.stop()]);
        fs.rmSync(dir, { recursive: true, force: true });
      });
      await boot();

      ctx = await browser.newContext({ viewport: { width, height }, locale: 'de-AT', reducedMotion: 'reduce', hasTouch: name === 'phone', acceptDownloads: true });
      const p: Page = await ctx.newPage();
      p.setDefaultTimeout(8000);
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(e.message));
      let n = 0;
      const look = async (what: string) => {
        assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${what} scrolls sideways`);
        if (shots) { await sleep(150); await p.screenshot({ path: path.join(shots, `real-${name}-${++n}-${what}.png`) }); }
      };
      const click = (text: string) => p.getByRole('button', { name: text, exact: true }).last().click();
      const fill = (label: string, v: string) => p.getByLabel(label, { exact: true }).last().fill(v);
      const works = () => p.locator('dialog .test .notice.ok', { hasText: 'Funktioniert' }).waitFor()
        .catch(async (e) => { throw new Error(`the check says: ${await p.locator('dialog').innerText()}`, { cause: e }); });
      const row = (text: string) => p.locator('.row-main', { hasText: text }).first();
      const find = (text: string) => p.getByRole('searchbox').first().fill(text);

      // --- First setup ---
      await p.goto(`http://127.0.0.1:${ui}/`);
      await fill('Adresse des Miniservers', `127.0.0.1:${sim.port}`);
      await fill('Benutzer', sim.user);
      await fill('Passwort', 'falsch');
      await click('Verbindung testen');
      await p.locator('.setup .notice').first().waitFor();
      assert.equal(await p.getByRole('button', { name: 'Weiter', exact: true }).count(), 0, 'no way on with a wrong password');
      await look('wrong-password');
      await fill('Passwort', sim.password);
      await click('Verbindung testen');
      await click('Weiter');
      await fill('Adresse des MQTT-Brokers', '127.0.0.1');
      await fill('Benutzer', broker.user);
      await fill('Passwort', broker.password);
      await p.locator('summary').first().click();
      await fill('Port', String(broker.port));
      await fill('Adresse von Home Assistant', `http://127.0.0.1:${ha.port}`);
      await fill('Zugriffstoken', ha.token);
      await look('home-assistant');
      await click('Weiter zu den Geräten');
      await row('Steckdose Büro').waitFor();
      await row('Lampe').waitFor();
      await look('devices');

      // --- "Select all" never ticks doors, gates, locks and alarm systems ---
      const guarded = ['Garagentor', 'Hoftor Antrieb', 'Alarmzentrale', 'Haustürschloss'];
      const box = (text: string) => p.locator('.rows li', { hasText: text }).locator('.check').first();
      const ticked = async (text: string) => (await box(text).getAttribute('aria-checked')) ?? String(await box(text).locator('input').isChecked());
      const allTicked = async (by: () => Promise<void>, also: string) => {
        await by();
        assert.equal(await ticked(also), 'true');
        for (const g of guarded) if (await box(g).count()) assert.equal(await ticked(g), 'false', g);
        await click('Prüfen');
        await p.locator('dialog', { hasText: also }).waitFor();
        const text = await p.locator('dialog').innerText();
        assert.ok(text.includes(also), text);
        for (const g of guarded) assert.ok(!text.includes(g), `${g} in the preview`);
        await p.keyboard.press('Escape');
        await click('Verwerfen');
      };
      for (const g of guarded) await box(g).waitFor();
      await allTicked(() => p.locator('.allbar .check').click(), 'Lampe');
      await allTicked(() => p.locator('.room', { hasText: 'Garagentor' }).locator('.room-head .check').click(), 'Sollwert Boiler');
      await allTicked(() => p.locator('.room', { hasText: 'Haustürschloss' }).locator('.room-head .check').click(), 'Pumpe');
      await find('gara');
      await box('Garagentor').waitFor();
      await allTicked(() => p.locator('.allbar .check').click(), 'Sollwert Boiler');

      // --- Loxone to Home Assistant: tick, check, apply ---
      await find('Lampe');
      await p.locator('.rows .check').first().click();
      await click('Prüfen');
      await look('preview');
      await click('Übernehmen');
      const lamp = `loxone2mqtt_${U.lamp.replace(/[^A-Za-z0-9]+/g, '_')}`;
      await until('the lamp is in Home Assistant', () => ha.find(lamp));

      // --- Home Assistant to Loxone, connected directly ---
      await find('Steckdose Büro');
      await row('Steckdose Büro').click();
      await click('In Loxone verfügbar machen');
      await look('way');
      await p.locator('.way-card', { hasText: 'Direkt verbinden' }).click();
      await click('Weiter');
      await p.getByLabel('Baustein in Loxone').selectOption(U.viSwitch);
      await look('block');
      await click('Verbinden');
      await p.getByText('Steckdose Büro prüfen').waitFor();
      await until('connected', () => p.locator('.dialog-box .test').count());
      ha.call('switch.steckdose_buero', 'turn_on');
      await until('Loxone shows the socket', () => sim.find('VI Steckdose Büro').states!.active === 1);
      await until('no command under way', () => sleep(400).then(() => true));
      sim.set('VI Steckdose Büro', 'active', 0);
      await until('Loxone switches the socket', () => ha.entities.get('switch.steckdose_buero')!.state === 'off');
      await works();
      await look('direct-works');
      await click('Fertig');

      // --- A gate of the Miniserver is only connected with a tick for exactly this block ---
      await find('Pumpe');
      await row('Pumpe').click();
      await click('In Loxone verfügbar machen');
      await p.locator('.way-card', { hasText: 'Direkt verbinden' }).click();
      await click('Weiter');
      const connect = p.getByRole('button', { name: 'Verbinden', exact: true });
      const tick = p.locator('dialog .confirm .check');
      await p.getByLabel('Baustein in Loxone').selectOption(GATE);
      await tick.waitFor();
      assert.ok(await connect.isDisabled());
      await look('gate');
      await tick.click();
      assert.ok(await connect.isEnabled());
      await p.getByLabel('Baustein in Loxone').selectOption(U.socket);
      await tick.waitFor({ state: 'detached' });
      await p.getByLabel('Baustein in Loxone').selectOption(GATE);
      await tick.waitFor();
      assert.ok(await connect.isDisabled(), 'the tick does not carry over');
      await p.keyboard.press('Escape');

      // --- Home Assistant to Loxone with templates ---
      await find('Pumpe');
      await row('Pumpe').click();
      await click('In Loxone verfügbar machen');
      await p.locator('.way-card', { hasText: 'Vorlage für Loxone Config' }).click();
      await click('Weiter');
      await click('Vorlage erstellen');
      await p.locator('a.file').first().waitFor();
      await look('import');
      const files = p.locator('a.file');
      assert.equal(await files.count(), 2);
      for (let i = 0; i < 2; i++) {
        const [d] = await Promise.all([p.waitForEvent('download'), files.nth(i).click()]);
        assert.match(d.suggestedFilename(), /\.xml$/);
        sim.importTemplate(fs.readFileSync(await d.path(), 'utf8'));
      }
      await click('Ist importiert, jetzt prüfen');
      await p.getByText('Pumpe prüfen').waitFor();
      ha.call('switch.pumpe', 'turn_on');
      const input = () => sim.udpInputs.find((x) => JSON.stringify(x).includes('Pumpe'));
      await until('the status arrives at the virtual input', () => input() && JSON.stringify(input()).includes('"value":1'), 8000);
      const out = sim.httpOutputs.find((x) => JSON.stringify(x).includes('Pumpe'))!;
      await until('Loxone switches the pump', async () => { await sim.output(out.title, 0); await sleep(150); return ha.entities.get('switch.pumpe')!.state === 'off'; }, 8000);
      await works();
      await look('template-works');
      await click('Fertig');

      // --- The program restarts: everything is still there, the page finds back by itself ---
      const calls = ha.calls.length;
      await stop();
      await boot();
      await until('lamp online again', () => broker.retained.get('loxone2mqtt/miniserver/status') === 'online', 10_000);
      await sleep(500);
      assert.equal(ha.calls.length, calls, 'nothing was switched by the restart');

      // --- Deselect ---
      await find('Lampe');
      await p.locator('.rows .check').first().click();
      await click('Prüfen');
      await click('Übernehmen');
      await until('the lamp is gone from Home Assistant', () => !ha.find(lamp));
      await find('');
      await look('end');

      // --- An own input from an attribute ---
      await click('Neuer Ein-/Ausgang');
      await fill('Gerät suchen', 'Boilerf');
      await p.locator('.picker button', { hasText: 'Boilerfühler' }).click();
      const field = (label: string) => p.locator('dialog').getByLabel(label);
      await field('Attribut').waitFor();
      const shown = async () => [await field('Name').inputValue(), await field('Einheit').inputValue()];
      assert.equal(await field('Attribut').inputValue(), '', 'the state is the default');
      assert.deepEqual(await shown(), ['Boilerfühler', '°C']);
      await field('Attribut').selectOption('battery_level');
      assert.deepEqual([...await shown(), await field('Was ist es?').inputValue()], ['Boilerfühler battery level', '%', 'analog']);
      await look('attribute');
      await field('Attribut').selectOption('');
      assert.deepEqual(await shown(), ['Boilerfühler', '°C']);
      await field('Attribut').selectOption('battery_level');
      await field('Name').fill('Boiler Akku');
      await click('Weiter');
      await p.locator('.way-card', { hasText: 'Vorlage für Loxone Config' }).click();
      await click('Weiter');
      await click('Vorlage erstellen');
      const file = p.locator('a.file');
      await file.first().waitFor();
      assert.equal(await file.count(), 1, 'only an input');
      const [got] = await Promise.all([p.waitForEvent('download'), file.click()]);
      sim.importTemplate(fs.readFileSync(await got.path(), 'utf8'));
      await click('Ist importiert, jetzt prüfen');
      await until('the attribute arrives', () => sim.udpInputs.find((x) => x.title.includes('Boiler Akku'))?.value === 87, 8000);
      await p.getByText('Boiler Akku prüfen').waitFor();
      await look('attribute-works');
      await p.keyboard.press('Escape');

      // --- Editing keeps the saved value, also while the weather does not report it ---
      await click('Neuer Ein-/Ausgang');
      await fill('Gerät suchen', 'Wetter');
      await p.locator('.picker button', { hasText: 'Wetter' }).click();
      await field('Welcher Wert?').waitFor();
      await field('Name').fill('Draußen');
      await click('Weiter');
      await p.locator('.way-card').first().waitFor();
      await p.keyboard.press('Escape');
      const weather = ha.entities.get('weather.haus')!;
      weather.attributes = { friendly_name: 'Wetter' };
      ha.set('weather.haus', 'cloudy');
      await sleep(400);
      await find('Draußen');
      await row('Draußen').click();
      await click('Bearbeiten');
      await field('Raum').fill('Garten');
      await field('Welcher Wert?').waitFor();
      assert.deepEqual([await field('Welcher Wert?').inputValue(), await field('Einheit').inputValue()], ['temperature', '°C']);
      await look('value-missing');
      await click('Weiter');
      await p.locator('.way-card').first().waitFor();
      await p.keyboard.press('Escape');
      const saved = Object.values((JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')) as { own: Record<string, { name: string; room: string; type: string; link: { ch: string } }> }).own).find((x) => x.name === 'Draußen')!;
      assert.deepEqual([saved.room, saved.type, saved.link.ch], ['Garten', 'analog', 'temperature']);
      await find('');

      // --- A refused setting says so where the button is ---
      await p.getByRole('link', { name: 'Einstellungen' }).or(p.getByRole('button', { name: 'Einstellungen' })).first().click();
      await fill('Adresse des Miniservers', '127.0.0.1:9');
      await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await click('Speichern');
      const notice = p.locator('.applybar .notice');
      await notice.waitFor();
      await sleep(300);
      const at = (await notice.boundingBox())!;
      assert.ok(at.y >= 0 && at.y + at.height <= height, 'the message is visible');
      assert.match(await notice.innerText(), /geänderte Adresse/);
      await look('refused');
      await click('Verwerfen');
      await fill('Adresse des Miniservers', '127.0.0.1:8');
      await p.getByRole('button', { name: 'Speichern' }).waitFor();
      assert.equal(await notice.count(), 0, 'the old message is gone');
      // The same after typing the old address again instead of discarding.
      await fill('Adresse des Miniservers', '127.0.0.1:9');
      await click('Speichern');
      await notice.waitFor();
      await fill('Adresse des Miniservers', `127.0.0.1:${sim.port}`);
      await p.getByRole('button', { name: 'Speichern' }).waitFor({ state: 'detached' });
      await fill('Adresse des Miniservers', '127.0.0.1:8');
      await p.getByRole('button', { name: 'Speichern' }).waitFor();
      assert.equal(await notice.count(), 0, 'the old message does not come back');
      await click('Verwerfen');

      assert.deepEqual(errors, []);
      for (const secret of [sim.password, broker.password, ha.token]) assert.ok(!output.includes(secret), 'secret in the log');
    });
  }
});
