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
    pkg.writeStdLicences(dir);
    for (const rel of ['runtime/LICENSE', 'runtime/UPSTREAM.md', 'runtime/bridge/vendor/pyte-0.8.2.dist-info/LICENSE',
        'runtime/bridge/vendor/wcwidth-0.8.3.dist-info/licenses/LICENSE', 'runtime/bridge/vendor/websockets-17.1.dist-info/licenses/LICENSE']) {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), 'licence\n');
    }
    fs.writeFileSync(path.join(dir, 'INSTALL.txt'), `${SOURCE_LINE}\n`);
    fs.writeFileSync(path.join(dir, 'README.md'), `${SOURCE_LINE}\n`);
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

test('check-licence-files: an .app.zip needs ONE top folder (not *.app) with the files, plus Contents/Resources', { skip: !spawnSync('zip', ['-v']).stdout }, () => {
    const d = tmp();
    const top = path.join(d, 'Omo Spatial IDE 9.9.9');
    const res = path.join(top, 'Omo Spatial IDE.app', 'Contents', 'Resources');
    fs.mkdirSync(path.join(res, 'app'), { recursive: true });
    fakeLegal(res); fakePayload(path.join(res, 'app'));
    sh('zip', ['-qr', 'inner-only.app.zip', 'Omo Spatial IDE 9.9.9'], d);
    const r = check(path.join(d, 'inner-only.app.zip'));
    assert.notEqual(r.status, 0, 'files only inside the bundle are not visible when the zip is opened');
    assert.match(r.stdout, /Omo Spatial IDE 9\.9\.9\/LICENSE-EPL/);
    fakeLegal(top);
    sh('zip', ['-qr', 'good.app.zip', 'Omo Spatial IDE 9.9.9'], d);
    const ok = check(path.join(d, 'good.app.zip'));
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);

    // Reviewer's blocker: the app and the licence files side by side at the zip root make Archive Utility unpack into
    // a wrapper folder named "<zip>.app", which Finder shows as a broken app. The check must refuse that layout.
    const flat = path.join(d, 'flat'); fs.mkdirSync(flat);
    fs.cpSync(path.join(top, 'Omo Spatial IDE.app'), path.join(flat, 'Omo Spatial IDE.app'), { recursive: true });
    fakeLegal(flat);
    sh('zip', ['-qr', path.join(d, 'flat.app.zip'), 'Omo Spatial IDE.app', 'LICENSE-EPL', 'NOTICE.md', 'LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION'], flat);
    const f = check(path.join(d, 'flat.app.zip'));
    assert.notEqual(f.status, 0); assert.match(f.stdout, /ONE top folder/);
    // and a zip whose only top folder is the .app itself is refused too (no visible licence files)
    sh('zip', ['-qr', path.join(d, 'apponly.app.zip'), 'Omo Spatial IDE.app'], flat);
    assert.notEqual(check(path.join(d, 'apponly.app.zip')).status, 0);
});

test('pyte is LGPL-3.0, so the GPL-3.0 text ships too; every third-party component gets a licence text', () => {
    const d = tmp();
    pkg.writeStdLicences(d);
    assert.match(fs.readFileSync(path.join(d, 'licenses', 'GPL-3.0.txt'), 'utf8'), /GNU GENERAL PUBLIC LICENSE\s+Version 3/);
    assert.match(pkg.stdTextFor('(OFL-1.1 AND MIT)'), /SIL OPEN FONT LICENSE[\s\S]*MIT License/i);
    assert.match(pkg.stdTextFor('BSD-3-Clause'), /Redistribution and use in source and binary forms/);
    assert.equal(pkg.stdTextFor('EPL-2.0'), undefined, 'EPL packages point to LICENSE-EPL instead');
    const src = fs.readFileSync(path.join(OMO, 'scripts', 'package-release.cjs'), 'utf8');
    assert.match(src, /no licence text for \$\{noText\.length\} component/, 'a component without any licence text fails the package');
    assert.ok(pkg.PAYLOAD_REQUIRED.includes('licenses/GPL-3.0.txt'));
    assert.ok(pkg.PAYLOAD_REQUIRED.includes('runtime/bridge/vendor/pyte-0.8.2.dist-info/LICENSE'));
    const upstream = fs.readFileSync(path.join(OMO, 'runtime', 'UPSTREAM.md'), 'utf8');
    assert.doesNotMatch(upstream, /\/home\//, 'the shipped UPSTREAM.md names the public repo, not a local path');
});

test('check-licence-files: a mounted/extracted tree finds licence files at any depth (dmg layout, 9 levels)', () => {
    // CI regression: the dmg reader listed only 6 levels, so runtime/bridge/vendor/*/LICENSE inside the .app looked missing.
    const { checkTree } = require(checkScript);
    const d = tmp();
    const top = path.join(d, 'vol');
    fakeLegal(top);
    const res = path.join(top, 'Omo Spatial IDE.app', 'Contents', 'Resources');
    fakeLegal(res); fakePayload(path.join(res, 'app'));
    const ok = checkTree(top, 'dmg', 'fake.dmg');
    assert.equal(ok.ok, true, JSON.stringify(ok.problems));
    fs.rmSync(path.join(res, 'app', 'runtime', 'bridge', 'vendor', 'pyte-0.8.2.dist-info', 'LICENSE'));
    const bad = checkTree(top, 'dmg', 'fake.dmg');
    assert.equal(bad.ok, false);
    assert.match(bad.problems.join('\n'), /pyte-0\.8\.2\.dist-info\/LICENSE/);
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
    assert.match(pkgJob, /TOP="\$RUNNER_TEMP\/appzip\/Omo Spatial IDE \$OMO_PKG_VERSION"/, '.app.zip holds one top folder named for the version');
    assert.match(wf, /- 'LICENSE-EPL'/, 'a change to the licence text re-runs the package workflow');
});

test('check-licence-files: 7-Zip exit 2 is accepted only for the dmg Applications link', () => {
    // CI regression (omo-v0.14.1 attach job, Ubuntu 22.04 7-Zip 21.07): the drag-to-install link failed every dmg.
    const { onlyApplicationsLink } = require(path.join(OMO, 'scripts', 'check-licence-files.cjs'));
    const link = 'ERROR: Dangerous link path was ignored : Omo Spatial IDE/Applications : /Applications';
    assert.equal(onlyApplicationsLink(2, `x\n${link}\nSub items Errors: 1\n`), true);
    assert.equal(onlyApplicationsLink(2, `${link}\nERROR: Data Error : Omo Spatial IDE/NOTICE.md\n`), false, 'any other error still fails');
    assert.equal(onlyApplicationsLink(2, 'ERROR: Dangerous link path was ignored : Omo Spatial IDE/evil : /etc'), false, 'other links still fail');
    assert.equal(onlyApplicationsLink(2, 'Sub items Errors: 1'), false, 'exit 2 with no error line fails');
    assert.equal(onlyApplicationsLink(1, link), false, 'only exit 2');
});
