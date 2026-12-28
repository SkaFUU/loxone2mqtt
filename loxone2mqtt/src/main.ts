import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Bridge } from './app.ts';
import { errText, hideSecret, logger, setLogLevel } from './util/log.ts';
import { Web } from './web.ts';

declare const __VERSION__: string;
const version = typeof __VERSION__ === 'string' ? __VERSION__ : 'dev';
const log = logger('main');
const env = process.env;

setLogLevel(env.LOG_LEVEL ?? 'info');
const token = env.SUPERVISOR_TOKEN ?? '';
hideSecret(token);
hideSecret(env.UI_PASSWORD);

/** Addresses of this machine; the ones of container networks do not help anybody outside. */
function localAddresses(): string[] {
  return Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal && !/^(169\.254|172\.(1[6-9]|2\d|3[01]))\./.test(a.address)).map((a) => a!.address);
}

const bridge = new Bridge({
  dir: path.resolve(env.DATA_DIR ?? 'data'), version, mode: token ? 'app' : 'docker',
  ...(token ? { access: { url: 'http://supervisor', token }, haUrl: 'ws://supervisor/core/websocket' } : {}),
  hasUiPassword: !!env.UI_PASSWORD, localAddresses, commandPort: Number(env.COMMAND_PORT) || 8098,
});
const here = path.join(import.meta.dirname, 'ui');
const web = new Web({
  bridge, port: Number(env.UI_PORT) || 8099, uiDir: fs.existsSync(path.join(here, 'index.html')) ? here : path.resolve('dist/ui'),
  ...(token ? { allow: ['172.30.32.2'] } : env.UI_PASSWORD ? { password: env.UI_PASSWORD } : {}),
});

let stopping = false;
async function stop(why: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info(`Stopping (${why})`);
  // Whatever hangs: the container is killed after a while, saying goodbye must be over by then.
  setTimeout(() => process.exit(0), 8000).unref();
  await Promise.all([web.close(), bridge.close()]);
  process.exit(0);
}
process.on('SIGTERM', () => void stop('SIGTERM'));
process.on('SIGINT', () => void stop('SIGINT'));
process.on('unhandledRejection', (e) => log.error(`Unexpected: ${e instanceof Error ? e.stack ?? e.message : errText(e)}`));

log.info(`Loxone2MQTT ${version} starts (${token ? 'Home Assistant app' : 'Docker'})`);
try {
  const port = await web.listen();
  log.info(`Web UI on port ${port}`);
} catch (e) {
  log.error(`The web UI cannot be opened: ${errText(e)}`);
  process.exit(1);
}
bridge.start();
