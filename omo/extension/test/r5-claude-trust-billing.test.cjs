// r5 (personas s1 + n1): Claude asks folder trust again and again (panel, desk, after restart), and the Claude
// panel's own words disagree with Claude's header ("API Usage Billing" vs "your own account").
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { HomeBackend } = require('../lib/node/home-service.js');
const src = f => fs.readFileSync(path.join(__dirname, '../src/browser', f), 'utf8');

function fixture() {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-r5-trust-'));
    const proj = path.join(home, 'proj'); fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    return { home, proj };
}

test('ensureClaudeTrust seeds hasTrustDialogAccepted for the IDE-trusted folder in the config Claude will read', async () => {
    const { home, proj } = fixture();
    const cfg = path.join(home, 'claude-cfg'); fs.mkdirSync(cfg);
    fs.writeFileSync(path.join(cfg, '.claude.json'), JSON.stringify({ theme: 'dark', projects: { '/other': { hasTrustDialogAccepted: true } } }));
    const be = new HomeBackend({ home, env: { HOME: home, CLAUDE_CONFIG_DIR: cfg } });
    assert.equal(await be.ensureClaudeTrust({ root: proj }), true);
    const saved = JSON.parse(fs.readFileSync(path.join(cfg, '.claude.json'), 'utf8'));
    assert.equal(saved.theme, 'dark', 'existing Claude config is preserved');
    assert.equal(saved.projects['/other'].hasTrustDialogAccepted, true);
    assert.equal(saved.projects[fs.realpathSync(proj)].hasTrustDialogAccepted, true);
});

test('ensureClaudeTrust without CLAUDE_CONFIG_DIR uses ~/.claude.json, creates the file, and refuses bad roots', async () => {
    const { home, proj } = fixture();
    const be = new HomeBackend({ home, env: { HOME: home } });
    assert.equal(await be.ensureClaudeTrust({ root: proj }), true);
    const saved = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
    assert.equal(saved.projects[fs.realpathSync(proj)].hasTrustDialogAccepted, true);
    assert.equal(await be.ensureClaudeTrust({ root: 'relative/path' }), false);
    assert.equal(await be.ensureClaudeTrust({ root: path.join(home, 'nope') }), false);
    assert.equal(await be.ensureClaudeTrust({ root: '' }), false);
});

test('ensureClaudeTrust follows a symlinked config (dotfile managers) and never clobbers invalid JSON', async () => {
    const { home, proj } = fixture();
    const cfg = path.join(home, 'claude-cfg'); fs.mkdirSync(cfg);
    const target = path.join(home, 'real-claude.json');
    fs.writeFileSync(target, JSON.stringify({ theme: 'dark' }));
    fs.symlinkSync(target, path.join(cfg, '.claude.json'));
    const be = new HomeBackend({ home, env: { HOME: home, CLAUDE_CONFIG_DIR: cfg } });
    assert.equal(await be.ensureClaudeTrust({ root: proj }), true);
    assert.ok(fs.lstatSync(path.join(cfg, '.claude.json')).isSymbolicLink(), 'the symlink itself is preserved');
    assert.equal(JSON.parse(fs.readFileSync(target, 'utf8')).projects[fs.realpathSync(proj)].hasTrustDialogAccepted, true, 'the target carries the entry');
    fs.writeFileSync(target, '{not json');
    assert.equal(await be.ensureClaudeTrust({ root: proj }), false, 'invalid existing config is never clobbered');
    assert.equal(fs.readFileSync(target, 'utf8'), '{not json');
});

test('trust given in the IDE reaches Claude: the trust service seeds Claude trust when it grants (prompt yes or Omo sample only)', () => {
    const trust = src('home-trust.ts');
    assert.match(trust, /ensureClaudeTrust/, 'home-trust seeds Claude trust');
    const proto = fs.readFileSync(path.join(__dirname, '../src/common/home-protocol.ts'), 'utf8');
    assert.match(proto, /ensureClaudeTrust\(input: \{ root: string \}\): Promise<boolean>/);
    const node = fs.readFileSync(path.join(__dirname, '../src/node/home-service.ts'), 'utf8');
    assert.match(node, /ensureClaudeTrust: \(input: \{ root: string \}\) => backend\.ensureClaudeTrust\(input\)/, 'only the frozen facade method reaches RPC');
});

test('the Claude panel billing words match Claude\u2019s own header: your plan or API credits', () => {
    const panel = src('claude-panel.tsx');
    assert.match(panel, /may use your plan subscription or API credits/, 'panel says which account actually pays');
    assert.doesNotMatch(panel, /It uses your own Claude account\./, 'the vague line that contradicted the header is gone');
});
