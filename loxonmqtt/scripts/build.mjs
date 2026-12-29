// Bundles the server and the web UI. `--dev` also builds the clickable draft with sample data.
import { build } from 'esbuild';
import * as fs from 'node:fs';

const dev = process.argv.includes('--dev');
const version = /^version:\s*"?([^"\s]+)/m.exec(fs.readFileSync('config.yaml', 'utf8'))[1];
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist/ui', { recursive: true });
const common = { bundle: true, minify: !dev, legalComments: 'linked', logLevel: 'warning', define: { __VERSION__: JSON.stringify(version) } };

await Promise.all([
  build({
    ...common, entryPoints: ['src/main.ts'], outfile: 'dist/server.js', platform: 'node', target: 'node24', format: 'esm', minify: false,
    // Dependencies written as CommonJS need these names.
    banner: { js: "import{createRequire as __r}from'node:module';import{fileURLToPath as __f}from'node:url';const require=__r(import.meta.url),__filename=__f(import.meta.url),__dirname=__f(new URL('.',import.meta.url));" },
    external: ['bufferutil', 'utf-8-validate'],
  }).catch((e) => { if (fs.existsSync('src/main.ts')) throw e; }),
  build({
    ...common, entryPoints: { app: 'ui/main.tsx', ...(dev ? { demo: 'ui/demo-main.tsx' } : {}) }, outdir: 'dist/ui', target: ['es2022'], format: 'esm',
    jsx: 'automatic', jsxImportSource: 'preact',
  }),
]);
const html = fs.readFileSync('ui/index.html', 'utf8');
fs.writeFileSync('dist/ui/index.html', html);
fs.copyFileSync('ui/logo.svg', 'dist/ui/logo.svg');
if (dev) fs.writeFileSync('dist/ui/demo.html', html.replaceAll('./app.', './demo.'));
fs.writeFileSync('dist/package.json', JSON.stringify({ type: 'module', version }));