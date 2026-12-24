'use strict';
/* r6: pure helpers of the desktop shell (unit-tested without Electron). */
const path = require('node:path');
const { spawn } = require('node:child_process');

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
/**
 * look7: an app opened from the Dock gets launchd's short PATH, not the one the person set in ~/.zshrc or ~/.zprofile
 * (nvm, npm-global, bun, pyenv ...), so Claude Code and node looked "not installed". Ask the person's own login shell
 * once for its PATH. Never throws and never waits long: a slow or broken shell profile leaves the PATH as it was.
 */
const PATH_MARK = '__OMO_PATH__';
function parseLoginPath(output) {
    const m = new RegExp(`${PATH_MARK}(.*?)${PATH_MARK}`, 's').exec(String(output));
    return m ? m[1].split(':').filter(d => path.isAbsolute(d) && !/[\r\n\0]/.test(d)).join(':') : '';
}
function mergePath(...lists) { return [...new Set(lists.flatMap(l => String(l || '').split(':')).filter(Boolean))].join(':'); }
function loginShellPath(shell, env, timeoutMs = 5000) {
    if (!/^\/.*\/(?:zsh|bash)$/.test(String(shell || ''))) return Promise.resolve('');
    return new Promise(resolve => {
        let out = '', done = false, child;
        const finish = value => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
        // its own process group: a profile that starts something slow is stopped as a whole
        const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } };
        const timer = setTimeout(() => { stop(); finish(parseLoginPath(out)); }, timeoutMs);
        try {
            child = spawn(shell, ['-ilc', `printf '${PATH_MARK}%s${PATH_MARK}' "$PATH"`], { env: { ...env, TERM: 'dumb', DISABLE_AUTO_UPDATE: 'true' }, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
        } catch { finish(''); return; }
        process.once('exit', stop); child.once('close', () => process.removeListener('exit', stop)); // quitting meanwhile leaves no shell behind
        child.stdout.on('data', c => { if (out.length < 1 << 20) out += c; if (parseLoginPath(out)) { stop(); finish(parseLoginPath(out)); } });
        child.on('error', () => finish(''));
        child.on('close', () => finish(parseLoginPath(out)));
    });
}
module.exports = { parseLoginPath, mergePath, loginShellPath, readyUrl, isAllowedUrl, recentLabel, projectName, newProjectFiles, NEW_PROJECT_MARKER };
