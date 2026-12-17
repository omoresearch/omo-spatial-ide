'use strict';
/* r6: pure helpers of the desktop shell (unit-tested without Electron). */
const path = require('node:path');

/** The URL the launcher reported as ready (or an instance already running), loopback only. */
function readyUrl(line) {
    const m = /(?:ready: |already running: pid \d+ at )(http:\/\/127\.0\.0\.1:\d{1,5}\/)/.exec(String(line));
    return m ? m[1] : undefined;
}
/** Navigation inside the window stays on the local server's own origin. */
function isAllowedUrl(target, base) {
    try { const t = new URL(target), b = new URL(base); return t.protocol === 'http:' && t.origin === b.origin && t.hostname === '127.0.0.1'; } catch { return false; }
}
/** "name  ~/path" for the Open Recent menu. */
function recentLabel(fsPath, home) {
    const shown = home && (fsPath === home || fsPath.startsWith(home + path.sep)) ? '~' + fsPath.slice(home.length) : fsPath;
    return `${path.basename(fsPath) || fsPath}  ${shown}`;
}
/** A safe folder name for File > New Project (letters, digits, dot, dash, underscore). */
function projectName(raw) {
    const s = String(raw || '').trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9._-]/g, '').replace(/^[.-]+/, '').replace(/-+$/, '');
    return /^[.]*$/.test(s) ? '' : s.slice(0, 80);
}
/** r6: File > New Project writes exactly these files; the IDE trusts the folder while it holds nothing else. */
const NEW_PROJECT_MARKER = '.omo-project';
function newProjectFiles(name) {
    return { 'README.md': `# ${name}\n`, [NEW_PROJECT_MARKER]: 'Made by Omo (File > New Project). Delete this file to be asked about trust like any other folder.\n' };
}
module.exports = { readyUrl, isAllowedUrl, recentLabel, projectName, newProjectFiles, NEW_PROJECT_MARKER };
