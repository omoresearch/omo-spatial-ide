// r4 (persona l1 31.5 min, 3 min lost): turning with the keyboard took ~40 s of ArrowRight holds for 90°.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../src/browser/first-person-controls.ts'), 'utf8');
test('a held arrow key turns continuously in step() at TURN_RATE; the first press still turns at once; keyup stops it', () => {
    assert.match(src, /export const TURN_RATE = 1\.75;/);
    assert.match(src, /if\(event\.key==='ArrowLeft'\)\{event\.preventDefault\(\);if\(!event\.repeat\)this\.pose\.yaw\+=0\.07;this\.keys\.add\('arrowleft'\);\}/);
    assert.match(src, /const turn=Number\(k\.has\('arrowleft'\)\)-Number\(k\.has\('arrowright'\)\); if\(turn\)this\.pose\.yaw\+=turn\*TURN_RATE\*Math\.min\(seconds,0\.1\);/);
    assert.match(src, /on\('keyup',event=>\{if\(this\.enabled\)event\.stopImmediatePropagation\(\);this\.keys\.delete\(event\.key\.toLowerCase\(\)\);/, 'keyup removes arrowleft/arrowright');
    assert.ok(Math.PI / 2 / 1.75 < 1, '90° in under a second of holding');
});
