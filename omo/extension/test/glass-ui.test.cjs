'use strict';
// glass (Kaviru, 21 Dec 2026, option 3: "cmd + k i like it lets make it a little bit glassy" → "3 lets do 3").
// Frosted glass only on floating UI; code surfaces stay solid; the tint follows the World look; solid fallback on the
// low tier, without backdrop-filter, or with reduced transparency; nothing changes before the world draws.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const G = require('../lib/browser/glass-ui.js');
const src = f => fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', f), 'utf8');
const css = src('glass-ui.css');

test('plan: glass on medium/high with backdrop-filter; solid on low, without backdrop-filter, or with reduced transparency', () => {
    const base = { look: 'C', tier: 'high', backdrop: true, reducedTransparency: false };
    assert.deepEqual(G.glassPlan(base), { mode: 'on', look: 'C', reason: 'glass' });
    assert.equal(G.glassPlan({ ...base, tier: 'medium' }).mode, 'on');
    assert.deepEqual(G.glassPlan({ ...base, tier: 'low' }), { mode: 'off', look: 'C', reason: 'low quality tier' });
    assert.equal(G.glassPlan({ ...base, backdrop: false }).mode, 'off');
    assert.equal(G.glassPlan({ ...base, reducedTransparency: true }).mode, 'off');
    for (const look of ['C', 'A', 'B']) assert.equal(G.glassPlan({ ...base, look }).look, look, 'tint follows the look');
    assert.equal(G.glassPlan({ ...base, look: 'Z' }).look, 'C', 'unknown look = Bright');
});

test('apply: writes <html> data only when it changes (never per frame)', () => {
    const root = { dataset: {} };
    assert.equal(G.applyGlassUi({ mode: 'on', look: 'A', reason: 'glass' }, root), true);
    assert.equal(root.dataset.omoGlass, 'on'); assert.equal(root.dataset.omoGlassLook, 'A');
    assert.equal(G.applyGlassUi({ mode: 'on', look: 'A', reason: 'glass' }, root), false);
    assert.equal(G.applyGlassUi({ mode: 'off', look: 'A', reason: 'low quality tier' }, root), true);
    assert.equal(G.applyGlassUi({ mode: 'on', look: 'C', reason: 'glass' }, undefined), false);
});

test('backdrop support: either the plain or the -webkit- property counts; a throwing CSS.supports is "no"', () => {
    assert.equal(G.backdropSupported({ supports: p => p === 'backdrop-filter' }), true);
    assert.equal(G.backdropSupported({ supports: p => p === '-webkit-backdrop-filter' }), true);
    assert.equal(G.backdropSupported({ supports: () => false }), false);
    assert.equal(G.backdropSupported({ supports: () => { throw new Error('x'); } }), false);
    assert.equal(G.backdropSupported(undefined), false);
});

test('readability: every text level (main, second, third) keeps ≥ 4.5:1 over pure white, under the white sheen too', () => {
    const css2 = css.match(/--omo-gl-sheen: linear-gradient\(180deg, rgba\(255, 255, 255, \.(\d+)\)/);
    assert.ok(css2 && Number('0.' + css2[1]) === G.GLASS_SHEEN, 'CSS sheen = GLASS_SHEEN');
    for (const [k, hex] of Object.entries(G.GLASS_TEXT)) {
        assert.ok(css.includes(hex), `CSS uses text ${k} ${hex}`);
        for (const look of ['C', 'A', 'B']) for (const bg of [[255, 255, 255], [128, 128, 128]]) for (const sheen of [0, G.GLASS_SHEEN]) {
            const c = G.contrast(G.hexRgb(hex), G.over(look, bg, sheen));
            assert.ok(c >= 4.5, `${look} ${k} on ${bg[0]} sheen ${sheen}: ${c.toFixed(2)}`);
        }
    }
});

test('the CSS tints match the TS tints, one per look; the glass is really see-through (alpha ≤ .6)', () => {
    for (const t of Object.values(G.GLASS_TINTS)) assert.ok(t.alpha <= 0.6 && t.alpha >= 0.4, 'see-through, not a dark slab');
    for (const [look, t] of Object.entries(G.GLASS_TINTS)) {
        const rgba = `rgba(${t.rgb.join(', ')}, ${String(t.alpha).replace(/^0/, '')})`;
        if (look === 'C') assert.ok(css.includes(`brightness(${String(G.GLASS_BACKDROP_BRIGHTNESS).replace(/^0/, '')})`), 'CSS brightness = TS');
        const block = look === 'C' ? css.match(/html\[data-omo-glass\] \{[^}]*\}/)[0] : css.match(new RegExp(`html\\[data-omo-glass-look="${look}"\\] \\{[^}]*\\}`))[0];
        assert.ok(block.includes(`--omo-gl-bg: ${rgba}`), `${look}: ${rgba}`);
        assert.ok(block.includes(t.edge), `${look} edge`);
    }
});

test('glass only on floating UI: palette, top bar, menus, toasts, switcher; the code surfaces are never named', () => {
    for (const sel of ['.omo-palette', '.omo-topbar', '.omo-sheet', '.omo-select-list', '.omo-focus-menu', '.omo-hud-toast', '.omo-since', '.omo-hud-notice-list', '.omo-station-switch', '.lm-Menu', '.quick-input-widget', '.theia-notification-toasts'])
        assert.ok(css.includes(`html[data-omo-glass="on"] ${sel}`) && css.includes(`html[data-omo-glass="off"] ${sel}`), `${sel}: glass + solid fallback`);
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const code of ['monaco-editor', 'theia-editor', 'xterm', 'terminal', 'omo-focus-pane', 'omo-focus-layer', 'omo-focus-screen', 'git-review', 'omo-patch', 'lm-DockPanel', 'theia-main-content-panel', 'theia-bottom-content-panel'])
        assert.ok(!rules.includes(code), `glass-ui.css must not touch ${code}`);
    assert.ok(!/@keyframes|transition/.test(rules), 'no new motion');
});

test('solid fallback really is solid: no blur, opaque colour; nothing applies before the world sets the attribute', () => {
    const off = css.match(/html\[data-omo-glass="off"\] \.theia-notification-toasts \.theia-notification-list-item \{[^}]*\}/)[0];
    assert.match(off, /backdrop-filter: none !important/); assert.match(off, /background: var\(--omo-gl-bg-solid\)/);
    for (const m of css.matchAll(/--omo-gl-bg-solid: (#[0-9a-f]{6})/g)) assert.ok(m[1].length === 7, 'hex = opaque');
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const block of rules.split('}')) { const sel = block.split('{')[0].trim().replace(/ :(is|where)\(\.[^)]*\)/g, ' :is()'); if (sel && !sel.startsWith('@media')) assert.ok(sel.split(',').every(s => /^html(\[data-omo-glass|:where\(\[data-omo-glass)/.test(s.trim())), `scoped: ${sel.slice(0, 80)}`); }
});

test('review 2b: a selected row (palette item, active menu row, active select row) keeps main text ≥ 4.5:1 over white with the sheen', () => {
    for (const sel of ['.omo-palette-item[aria-selected="true"]', '.omo-select-list li.is-active', '.lm-Menu-item.lm-mod-active']) {
        const rule = css.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{[^}]*\\}'))[0];
        assert.ok(rule.includes(`rgba(255, 255, 255, ${String(G.GLASS_HIGHLIGHT).replace(/^0/, '')})`), `${sel} uses GLASS_HIGHLIGHT`);
        assert.match(rule, /color: var\(--omo-gl-text\)/, `${sel}: main text`);
    }
    for (const look of ['C', 'A', 'B']) {
        const base = G.over(look, [255, 255, 255], G.GLASS_SHEEN), hi = base.map(v => Math.round(v * (1 - G.GLASS_HIGHLIGHT) + 255 * G.GLASS_HIGHLIGHT));
        const c = G.contrast(G.hexRgb(G.GLASS_TEXT.main), hi); assert.ok(c >= 4.5, `${look} highlight ${c.toFixed(2)}`);
    }
});

test('review 2c: the material rule sets no text colour (a leave toast keeps its dim text); the alert keeps its red edge', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const block of rules.split('}')) { const [sel, body = ''] = block.split('{'); if (sel && /backdrop-filter/.test(body)) assert.ok(!/(^|[;\s])color:/.test(body), `no color in ${sel.trim().slice(0, 50)}`); }
    const edge = rules.match(/:is\(([^)]*)\) \{\s*border-left: 1px/); assert.ok(edge && !edge[1].includes('omo-topbar-alert') && !edge[1].includes('omo-hud-toast'));
});

test('review 1: a toast keeps its coloured 4 px left edge (no !important left border on toasts)', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const block of rules.split('}')) {
        const [sel, body = ''] = block.split('{'); if (!sel) continue;
        if (/omo-hud-toast/.test(sel)) assert.ok(!/border(-left)?(-color)?:[^;]*!important/.test(body.replace(/border-(top|right|bottom)-color:[^;]*;/g, '').replace(/border-style:[^;]*;/g, '')), `toast left edge untouched: ${sel.trim().slice(0, 60)}`);
        if (/border-left: 1px solid/.test(body)) assert.ok(!/omo-hud-toast/.test(sel), 'the 1 px left edge skips toasts');
    }
});

test('review 2: text colours on glass add no specificity, so pressed/selected/unread/hover states keep winning', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const block of rules.split('}')) {
        const [sel, body = ''] = block.split('{'); if (!sel || /@media/.test(sel)) continue;
        if (/(^|[;\s])color:/.test(body) && !/!important/.test(body) && /button|-item|li\b|-room|-group|small|-empty/.test(sel))
            assert.ok(sel.split(',').every(x => x.trim().startsWith('html:where(')), `zero-specificity: ${sel.trim().slice(0, 70)}`);
    }
});

test('review 4: the glass state is cleared when the world goes away', () => {
    const root = { dataset: { omoGlass: 'on', omoGlassLook: 'A', omoGlassReason: 'glass', other: 'x' } };
    G.clearGlassUi(root); assert.deepEqual(root.dataset, { other: 'x' });
    assert.match(src('room-scene.ts'), /dispose\(\):void\{\n\s*if\(this\.renderer\?\.domElement\.dataset\.glassUi\)clearGlassUi\(\);/);
});

test('wiring: RoomScene syncs the glass with the look on screen; the module loads the CSS', () => {
    const rs = src('room-scene.ts');
    assert.match(rs, /private syncGlass\(\): void/);
    assert.match(rs, /this\.hallShownKey = id; this\.setData\('worldLook', this\.effectiveLook\(\)\); this\.syncGlass\(\);/, 'a look switch re-tints');
    assert.match(rs, /glassPlan\(\{ look: shown, tier: this\.quality\(\)\.tier, backdrop: backdropSupported\(\), reducedTransparency: prefersReducedTransparency\(\) \}\)/);
    assert.match(src('omo-frontend-module.ts'), /import '\.\.\/\.\.\/src\/browser\/glass-ui\.css'/);
});

test('seated: the editor and terminal panels are fully opaque and never blurred (code is never see-through)', () => {
    const seated = src('seated.css');
    assert.match(seated, /--omo-glass-dense: rgb\(30, 30, 30\);/);
    assert.match(seated, /\.lm-DockPanel-widget:not\(\.omo-world-widget\) \{ background: var\(--omo-glass-dense\); backdrop-filter: none; \}/);
    assert.match(seated, /#theia-bottom-content-panel \{ background: var\(--omo-glass-dense\) !important; backdrop-filter: none !important; \}/);
});
