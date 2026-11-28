import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const source = new URL('../ui/src/', import.meta.url);
const output = new URL('../assets/', import.meta.url);
const [template, css, bundle] = await Promise.all([
  readFile(new URL('settings.html', source), 'utf8'),
  readFile(new URL('style.css', source), 'utf8'),
  build({
    entryPoints: [fileURLToPath(new URL('app.mjs', source))],
    bundle: true, platform: 'browser', format: 'iife', target: 'es2022',
    charset: 'utf8', minify: true, legalComments: 'inline', write: false,
  }),
]);

const js = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = template
  .replace('<!-- APP_CSS -->', () => `<style>\n${css}</style>`)
  .replace('<!-- APP_JS -->', () => `<script>\n${js}</script>`);
await mkdir(output, { recursive: true });
await writeFile(new URL('settings-app.html', output), html, 'utf8');
