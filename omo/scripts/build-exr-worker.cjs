#!/usr/bin/env node
/* r6: bundle the EXR decode worker next to the frontend bundle (browser-app/lib/frontend/omo-exr-worker.js).
 * The world loads its baked lightmaps through it so the editor keeps the main thread. Runs after `theia build`. */
'use strict';
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const production = !process.argv.includes('--dev');
require('esbuild').build({
    entryPoints: [path.join(ROOT, 'extension/src/browser/world-exr-worker.ts')],
    outfile: path.join(ROOT, 'browser-app/lib/frontend/omo-exr-worker.js'),
    bundle: true, platform: 'browser', format: 'iife', target: 'es2020', minify: production, sourcemap: false,
    logLevel: 'warning'
}).then(() => console.log('omo-exr-worker.js built'), e => { console.error(e.message); process.exit(1); });
