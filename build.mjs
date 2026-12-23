// Offline preview build: same source as the Next.js app, bundled with esbuild + Tailwind.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const esbuild = require('esbuild');
const { compile } = require('tailwindcss');
const out = path.join(root, 'dist');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
fs.cpSync(path.join(root, 'public'), out, { recursive: true });

await esbuild.build({
  stdin: {
    contents: `import React from 'react'; import { createRoot } from 'react-dom/client'; import { App } from './src/ui/App';
      createRoot(document.getElementById('root')).render(<App config={window.__SUPABASE__ || null} />);`,
    resolveDir: root, loader: 'tsx',
  },
  bundle: true, minify: true, jsx: 'automatic', outfile: path.join(out, 'app.js'),
  define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: (process.env.NODE_PATH ?? '').split(':').filter(Boolean),
});

const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const candidates = new Set(walk(path.join(root, 'src')).flatMap(f => fs.readFileSync(f, 'utf8').split(/[\s"'`{}]+/)));
const tw = path.dirname(require.resolve('tailwindcss/package.json'));
const compiler = await compile(fs.readFileSync(path.join(root, 'app/globals.css'), 'utf8'), {
  base: root,
  loadStylesheet: async id => ({ base: tw, content: fs.readFileSync(path.join(tw, id === 'tailwindcss' ? 'index.css' : id), 'utf8') }),
});
fs.writeFileSync(path.join(out, 'app.css'), compiler.build([...candidates]));
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Petalfold</title><link rel="icon" href="/icon.svg"><link rel="manifest" href="/manifest.webmanifest"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/config.js"></script><script src="/app.js"></script></body></html>`);
console.log('built dist/');
