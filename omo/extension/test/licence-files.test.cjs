'use strict';
// Licence fix (Kaviru, 17 Dec 2026): every release package carries compiled Eclipse Theia, so EPL-2.0 needs the
// licence text, the NOTICE and a link to the source in every package. v0.14.0 shipped none of the three.
// These tests pin: (1) the packager writes LICENSE-EPL + NOTICE.md (+ the Source line) into the payload, the .app's
// Contents/Resources and the top level of every archive; (2) scripts/check-licence-files.cjs fails a package without
// them; (3) the release workflow runs that check on every package before anything is uploaded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const OMO = path.resolve(__dirname, '..', '..');
const REPO = path.resolve(OMO, '..');
const SOURCE_LINE = 'Source: https://github.com/omoresearch/omo-spatial-ide';
const pkg = require(path.join(OMO, 'scripts', 'package-release.cjs'));
const checkScript = path.join(OMO, 'scripts', 'check-licence-files.cjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'omo-licence-'));
const sh = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr}`); return r; };
const check = (...files) => spawnSync(process.execPath, [checkScript, ...files], { encoding: 'utf8' });

test('writeLegal puts the EPL-2.0 text, NOTICE.md and the source link into a package folder', () => {
    const d = tmp();
    pkg.writeLegal(d, { version: '9.9.9', platformArch: 'linux-x64' });
    const epl = fs.readFileSync(path.join(d, 'LICENSE-EPL'), 'utf8');
    assert.equal(epl, fs.readFileSync(path.join(REPO, 'LICENSE-EPL'), 'utf8'), 'LICENSE-EPL is the exact text Theia ships');
    assert.match(epl, /^Eclipse Public License - v 2\.0/);
    assert.ok(fs.existsSync(path.join(d, 'LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION')), 'the secondary licence named in the NOTICE is shipped too');
    const notice = fs.readFileSync(path.join(d, 'NOTICE.md'), 'utf8');
    assert.ok(notice.includes(SOURCE_LINE), 'NOTICE.md carries the plain Source line');
    assert.ok(notice.includes(fs.readFileSync(path.join(REPO, 'NOTICE.md'), 'utf8').trim()), 'Theia\'s own NOTICE is included unchanged');
    for (const word of ['Built on Eclipse Theia', 'EPL-2.0', 'pyte', 'LGPL-3.0', 'wcwidth', 'websockets', 'BSD-3-Clause', 'Omo bridge', 'MIT', 'Node.js', 'tmux', 'ws ', 'Poly Haven', 'CC0'])
        assert.ok(notice.includes(word), `NOTICE.md names ${word}`);
    assert.ok(!/Theia IDE|Omo Theia/i.test(notice.split('\n')[0]), 'the product name stays Omo, Theia is credit only');
});

test('INSTALL.txt (the plain readme at the top of every package) carries the Source line and points at the licence files', () => {
    const src = fs.readFileSync(path.join(OMO, 'scripts', 'package-release.cjs'), 'utf8');
    const install = src.slice(src.indexOf("'INSTALL.txt'"), src.indexOf('`);', src.indexOf("'INSTALL.txt'")));
    assert.equal(pkg.SOURCE_LINE, SOURCE_LINE);
    assert.ok(install.includes('${SOURCE_LINE}'), 'INSTALL.txt has the Source line');
    assert.match(install, /LICENSE-EPL/);
    assert.match(install, /NOTICE\.md/);
    assert.ok(pkg.PAYLOAD_REQUIRED.includes('LICENSE-EPL') && pkg.PAYLOAD_REQUIRED.includes('NOTICE.md'), 'a payload without them fails verifyPayload');
});

test('the .app, the dmg and the AppImage carry the files at their top level too', () => {
    const src = fs.readFileSync(path.join(OMO, 'scripts', 'package-release.cjs'), 'utf8');
    assert.match(src, /writeLegal\(path\.join\(contents, 'Resources'\)/, '.app: Contents/Resources/{LICENSE-EPL,NOTICE.md}');
    const dmg = fs.readFileSync(path.join(OMO, 'packaging', 'macos', 'make-dmg.sh'), 'utf8');
    assert.match(dmg, /LICENSE-EPL/); assert.match(dmg, /NOTICE\.md/);
    const ai = fs.readFileSync(path.join(OMO, 'packaging', 'linux', 'make-appimage.sh'), 'utf8');
    assert.match(ai, /LICENSE-EPL/); assert.match(ai, /NOTICE\.md/);
});

function fakeLegal(dir) {
    fs.mkdirSync(dir, { recursive: true });
    pkg.writeLegal(dir, { version: '9.9.9', platformArch: 'linux-x64' });
}
/** A payload folder as package-release.cjs stages it (legal files + INSTALL.txt + npm notices + the bridge licence). */
function fakePayload(dir) {
    fakeLegal(dir);
    fs.mkdirSync(path.join(dir, 'runtime'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'runtime', 'LICENSE'), 'MIT License\n');
    fs.writeFileSync(path.join(dir, 'INSTALL.txt'), `${SOURCE_LINE}\n`);
    fs.writeFileSync(path.join(dir, 'THIRD-PARTY-NOTICES.md'), '- @theia/core 1.77.0: EPL-2.0\n');
}

test('check-licence-files: a tarball WITHOUT the files fails (the v0.14.0 layout), one with them passes', () => {
    const d = tmp();
    const bad = path.join(d, 'omo-spatial-ide-9.9.9-linux-x64');
    fs.mkdirSync(path.join(bad, 'runtime'), { recursive: true });
    fs.writeFileSync(path.join(bad, 'INSTALL.txt'), 'no licence here\n');
    fs.writeFileSync(path.join(bad, 'runtime', 'LICENSE'), 'MIT\n');
    sh('tar', ['-czf', 'bad.tar.gz', 'omo-spatial-ide-9.9.9-linux-x64'], d);
    const r = check(path.join(d, 'bad.tar.gz'));
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /LICENSE-EPL/);

    fakePayload(bad);
    sh('tar', ['-czf', 'good.tar.gz', 'omo-spatial-ide-9.9.9-linux-x64'], d);
    const ok = check(path.join(d, 'good.tar.gz'));
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
});

test('check-licence-files: a NOTICE.md without the Source line, or a wrong EPL text, fails', () => {
    const d = tmp();
    const root = path.join(d, 'omo-spatial-ide-9.9.9-linux-x64');
    fakePayload(root);
    fs.writeFileSync(path.join(root, 'NOTICE.md'), fs.readFileSync(path.join(root, 'NOTICE.md'), 'utf8').split(SOURCE_LINE).join('Source: (none)'));
    sh('tar', ['-czf', 'a.tar.gz', 'omo-spatial-ide-9.9.9-linux-x64'], d);
    assert.notEqual(check(path.join(d, 'a.tar.gz')).status, 0);
    fakeLegal(root);
    fs.writeFileSync(path.join(root, 'LICENSE-EPL'), 'MIT License\n');
    sh('tar', ['-czf', 'b.tar.gz', 'omo-spatial-ide-9.9.9-linux-x64'], d);
    assert.notEqual(check(path.join(d, 'b.tar.gz')).status, 0);
    fakePayload(root);
    sh('tar', ['-czf', 'c.tar.gz', 'omo-spatial-ide-9.9.9-linux-x64'], d);
    const ok = check(path.join(d, 'c.tar.gz'));
    assert.equal(ok.status, 0, 'the same tree with intact files passes, so the two failures above came from the edits: ' + ok.stdout);
});

test('check-licence-files: an .app.zip needs the files in Contents/Resources AND at the zip top level', { skip: !spawnSync('zip', ['-v']).stdout }, () => {
    const d = tmp();
    const res = path.join(d, 'Omo Spatial IDE.app', 'Contents', 'Resources');
    fs.mkdirSync(path.join(res, 'app'), { recursive: true });
    fakeLegal(res); fakePayload(path.join(res, 'app'));
    sh('zip', ['-qr', 'inner-only.app.zip', 'Omo Spatial IDE.app'], d);
    const r = check(path.join(d, 'inner-only.app.zip'));
    assert.notEqual(r.status, 0, 'files only inside the bundle are not visible at the top of the archive');
    fakeLegal(path.join(d, 'top'));
    sh('zip', ['-qj', path.join(d, 'inner-only.app.zip'), path.join(d, 'top', 'LICENSE-EPL'), path.join(d, 'top', 'NOTICE.md')], d);
    const ok = check(path.join(d, 'inner-only.app.zip'));
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
});

test('check-licence-files: an unknown package type is an error, not a silent pass', () => {
    const d = tmp(); fs.writeFileSync(path.join(d, 'x.rpm'), 'x');
    assert.notEqual(check(path.join(d, 'x.rpm')).status, 0);
});

test('the release workflow checks the licence files of every package before upload, and names the .app.zip with the release version', () => {
    const wf = fs.readFileSync(path.join(REPO, '.github', 'workflows', 'omo-macos-release.yml'), 'utf8');
    const pkgJob = wf.slice(wf.indexOf('  package:'), wf.indexOf('  attach:'));
    const attach = wf.slice(wf.indexOf('  attach:'));
    assert.match(pkgJob, /check-licence-files\.cjs/, 'package job checks its own packages (dmg via hdiutil on macOS)');
    assert.ok(pkgJob.indexOf('check-licence-files.cjs') < pkgJob.indexOf('upload-artifact'), 'before the artifacts are uploaded');
    assert.match(attach, /check-licence-files\.cjs/, 'attach job re-checks all 8 packages before the release upload');
    assert.ok(attach.indexOf('check-licence-files.cjs') < attach.indexOf('gh release upload'));
    assert.doesNotMatch(pkgJob, /version="\$\(node -p 'require\("\.\/package\.json"\)\.version'\)"/, 'the .app.zip no longer takes package.json 0.1.0');
});
