'use strict';
// look2 (Kaviru, own MacBook run of look1, 19 Dec 2026): "the click on a monitor thing on the top of the screen all the
// time when walking". Reference spirit: in-world signs, almost no HUD.
//   - The "Click a screen to use it" pill sat under the crosshair the whole time you walked. It now shows only while
//     the crosshair is on a screen in reach (the scene sets canvas[data-aim-screen]), fading in and out.
//   - "Walking · WASD to move … Click a monitor to use it" was re-posted as a view note on every walk-away, pointer
//     unlock and Esc. It is now a one-time first-run hint (remembered on this device).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = f => fs.readFileSync(path.join(__dirname, '../src/browser', f), 'utf8');

test('the crosshair hint is hidden by default and fades in only while aiming at a screen in reach', () => {
    const css = src('world-chrome.css');
    const base = css.slice(css.indexOf('.omo-crosshair-hint {'), css.indexOf('}', css.indexOf('.omo-crosshair-hint {')));
    assert.match(base, /opacity: 0/);
    assert.match(base, /transition: opacity/);
    assert.match(css, /\.omo-walking:has\(canvas\[data-aim-screen\]\) \.omo-crosshair-hint \{ opacity: 1; \}/);
    assert.doesNotMatch(css, /\.omo-walking:has\(canvas\[data-aim-screen\]\) \.omo-crosshair-hint \{ display: none; \}/);
    const scene = src('room-scene.ts');
    assert.match(scene, /hit\.distance < AIM_REACH_M/);
    assert.match(scene, /const AIM_REACH_M = [3-5](\.\d+)?;/);
});

test('the walking how-to is a one-time first-run hint, not repeated on every walk-away / unlock / Esc', () => {
    const c = src('first-person-controls.ts');
    assert.match(c, /private walkTip\(\): void/);
    assert.match(c, /WALK_TIP_SEEN_KEY/);
    assert.doesNotMatch(c, /this\.message\(this\.walkHint\(\)\)/);
    assert.doesNotMatch(c, /this\.message\('Walking · WASD to move\. Drag to look\. Click a monitor to use it\.'\)/);
    assert.doesNotMatch(c, /this\.message\(locked \? 'Mouse look[^']*' : this\.walkHint\(\)\)/);
});

// review fix: the one-time tip was only shown on Esc / walk-away, so a newcomer who stood up and walked never saw it.
test('the one-time walking tip appears on the first walk key, then never again', () => {
    const c = src('first-person-controls.ts');
    assert.match(c, /\['w', 'a', 's', 'd'\]\.includes\(event\.key\.toLowerCase\(\)\) && !event\.repeat\) this\.walkTip\(\)/);
});
