// Two bundles: the extension host (node, CommonJS, vscode external) and the room webview (browser IIFE).
// The webview bundle is the SAME RoomScene the Theia app draws (../extension/src/browser/room-scene.ts): one renderer, two shells.
import { build } from '../node_modules/esbuild/lib/main.js';
const common = { bundle: true, logLevel: 'warning', sourcemap: false, minify: process.env.MINIFY === '1' };
await build({ ...common, entryPoints: ['src/extension.ts'], outfile: 'out/extension.js', platform: 'node', format: 'cjs', external: ['vscode'], target: 'node20' });
await build({ ...common, entryPoints: ['src/webview.ts'], outfile: 'out/webview.js', platform: 'browser', format: 'iife', target: 'chrome120', loader: { '.css': 'empty' } });
console.log('built out/extension.js + out/webview.js');
