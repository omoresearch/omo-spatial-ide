'use strict';
// look1 (Kaviru, 18 Dec 2026): the combined test Mac app must carry the bright hall kit. The kit is git-ignored, so the
// release workflow fetches a checksum-verified zip and package-release.cjs fails closed when OMO_REQUIRE_KITS=1 and the
// hall files are missing (otherwise the app silently falls back to procedural boxes).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..', '..');
const rel = require(path.join(ROOT, 'scripts', 'package-release.cjs'));
const wf = fs.readFileSync(path.join(ROOT, '..', '.github', 'workflows', 'omo-macos-release.yml'), 'utf8');

test('package-release requires the office-hall kit files when kits are required', () => {
    assert.ok(Array.isArray(rel.HALL_KIT_REQUIRED), 'HALL_KIT_REQUIRED exported');
    for (const f of ['kits/office-hall/office.glb', 'kits/office-hall/desk_proto.glb', 'kits/office-hall/hall-kit.json', 'kits/office-hall/probe.exr']) {
        assert.ok(rel.HALL_KIT_REQUIRED.includes(f), `requires ${f}`);
    }
});

test('the release workflow installs the hall kit from a checksum-verified zip and checks it', () => {
    assert.match(wf, /omo-hall-kit-v2/, 'look3: v2 carries world looks A and B');
    assert.match(wf, /hall-kit-install\.cjs --check/);
    const hall = wf.search(/omo-hall-kit-v[12]/), pkg = wf.indexOf('- name: Package');
    assert.ok(hall > 0 && hall < pkg, 'hall kit step runs before packaging');
});
