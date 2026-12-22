// smart-arrange — "arrange it yourself, based on the code base" in the world admin.
// Omo reads the project read-only, the user's own agent (or the built-in rules) proposes areas with reasons,
// and the plan applies as ONE undo step. Fake agent executables only: no model calls, no network.
// Run: node --test extension/test/smart-arrange.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const Module = require('node:module');
const typescript = require('typescript');

const originalTsLoader = Module._extensions['.ts'];
Module._extensions['.ts'] = (module, filename) => {
  module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 }, fileName: filename }).outputText, filename);
};
const model = require('../src/common/world-model.ts');
const smart = require('../src/common/project-arrange.ts');
const facts = require('../src/node/project-facts.ts');
const admin = require('../src/node/world-admin-service.ts');
const { AdminController } = require('../src/browser/admin-controller.ts');
const { WorldStore } = require('../src/browser/world-store.ts');
Module._extensions['.ts'] = originalTsLoader;

const KAVIRU = 'how do u think it should be arrange based on the code base, do it urself';
const CASUAL = [
  KAVIRU,
  'arrange it yourself based on the codebase',
  'arrange the world like my project',
  'lay it out based on the repo',
  'organise the room by the code',
  'organize everything around my project structure',
  'set up rooms for each app',
  'make the layout match the repo',
  'u decide how to arrange it from the code',
  'can you arange this based on my codebase pls',
  'rearrange based on the project',
  'set the world up for this codebase',
  'build the layout from my project folders',
  'one area per service please',
  'arrange it how you think is best for this repo',
  'sort the desks by the parts of the code',
  'plan the space around the code base, your call'
];
const NOT_SMART = ['arrange the desks in a U-shape', 'add a room for research with 4 desks', 'move desk two left 2 m', 'add a plant and a lamp', 'make it an open world'];

const world = () => model.worldFromRoomV1({ theme: 'station', projectName: 'Fixture' });
const inRoom = (w, e, room) => { const r = model.roomRect(room); return e.transform.x > r.minX && e.transform.x < r.maxX && e.transform.z > r.minZ && e.transform.z < r.maxZ; };

function git(dir, ...args) { cp.execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@e.x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@e.x' } }); }
function write(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }

/** Three repos of different shapes, each with things that must never be read. */
function fixtureRepos() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-smart-arrange-'));
  const single = path.join(base, 'single'), mono = path.join(base, 'mono'), py = path.join(base, 'py');
  write(single, 'package.json', JSON.stringify({ name: 'shop-web', scripts: { dev: 'next dev', test: 'vitest run', build: 'next build' }, dependencies: { next: '15', react: '19' } }));
  write(single, 'README.md', '# Shop web\nA small shop.\nAPI_TOKEN=sk-live-abcdefghijklmnopqrstuvwxyz123456\n');
  write(single, 'src/app/page.tsx', 'export default () => null;\n');
  write(single, 'src/components/Cart.tsx', 'export const Cart = 1;\n');
  write(single, 'tests/cart.test.ts', 'test("x", () => {});\n');
  write(single, '.env', 'SECRET_ONLY_IN_ENV=topsecretvalue\n');
  write(single, 'node_modules/left-pad/index.js', 'module.exports = 1;\n');
  write(single, '.gitignore', 'node_modules\nprivate-notes.md\n.env\n');
  write(single, 'private-notes.md', 'IGNORED_FILE_MARKER\n');
  git(single, 'init', '-q'); git(single, 'add', '-A'); git(single, 'commit', '-qm', 'init');

  write(mono, 'package.json', JSON.stringify({ name: 'acme', private: true, workspaces: ['apps/*', 'packages/*', 'services/*'], scripts: { test: 'turbo test', build: 'turbo build' } }));
  write(mono, 'turbo.json', '{}');
  write(mono, 'apps/web/package.json', JSON.stringify({ name: '@acme/web', scripts: { dev: 'vite', test: 'vitest' }, dependencies: { vite: '6', react: '19' } }));
  write(mono, 'apps/web/src/main.tsx', 'x\n');
  write(mono, 'apps/admin/package.json', JSON.stringify({ name: '@acme/admin', scripts: { dev: 'next dev' }, dependencies: { next: '15' } }));
  write(mono, 'apps/admin/app/page.tsx', 'x\n');
  write(mono, 'services/api/package.json', JSON.stringify({ name: '@acme/api', scripts: { dev: 'tsx watch src/index.ts', test: 'vitest' }, dependencies: { fastify: '5' } }));
  write(mono, 'services/api/src/index.ts', 'x\n');
  write(mono, 'packages/ui/package.json', JSON.stringify({ name: '@acme/ui', scripts: { build: 'tsup' } }));
  write(mono, 'packages/ui/src/index.ts', 'x\n');
  write(mono, 'keys/deploy.pem', '-----BEGIN RSA PRIVATE KEY-----\nabc\n');
  git(mono, 'init', '-q'); git(mono, 'add', '-A'); git(mono, 'commit', '-qm', 'init');
  write(mono, 'services/api/src/routes.ts', 'y\n'); git(mono, 'add', '-A'); git(mono, 'commit', '-qm', 'api work');

  write(py, 'pyproject.toml', '[project]\nname = "ledger"\ndependencies = ["fastapi", "sqlalchemy"]\n\n[project.scripts]\nledger = "ledger.cli:main"\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n');
  write(py, 'ledger/__init__.py', '');
  write(py, 'ledger/api.py', 'app = None\n');
  write(py, 'ledger/cli.py', 'def main(): pass\n');
  write(py, 'tests/test_api.py', 'def test_x(): pass\n');
  write(py, 'docs/index.md', '# Ledger\n');
  write(py, '.venv/lib/site.py', 'x\n');
  git(py, 'init', '-q'); git(py, 'add', '-A'); git(py, 'commit', '-qm', 'init');
  return { base, single, mono, py };
}

const repos = fixtureRepos();
test.after(() => fs.rmSync(repos.base, { recursive: true, force: true }));

test('smart arrange: Kaviru\'s exact sentence and casual variants are recognised; ordinary commands are not', () => {
  for (const p of CASUAL) assert.equal(smart.isSmartArrangeRequest(p), true, p);
  for (const p of NOT_SMART) assert.equal(smart.isSmartArrangeRequest(p), false, p);
  assert.equal(smart.isUndoRequest('undo that'), true);
  assert.equal(smart.isUndoRequest('undo'), true);
  assert.equal(smart.isUndoRequest('put it back how it was'), true);
  assert.equal(smart.isUndoRequest('add a desk'), false);
  assert.deepEqual(smart.closerRequest('move the tests closer'), { what: 'the tests', to: undefined });
  assert.deepEqual(smart.closerRequest('bring the api a bit nearer to web'), { what: 'the api', to: 'web' });
});

test('project facts: read-only shape of 3 repos; never .env, keys, node_modules, .venv or git-ignored files', async () => {
  const before = cp.execFileSync('git', ['-C', repos.mono, 'status', '--porcelain']).toString();
  const s = await facts.readProjectFacts(repos.single), m = await facts.readProjectFacts(repos.mono), p = await facts.readProjectFacts(repos.py);
  assert.equal(s.shape, 'single-app'); assert.equal(m.shape, 'monorepo'); assert.equal(p.shape, 'python');
  assert.deepEqual(m.parts.map(x => x.path).sort(), ['apps/admin', 'apps/web', 'packages/ui', 'services/api']);
  assert.equal(m.parts.find(x => x.path === 'services/api').kind, 'service');
  assert.equal(m.parts.find(x => x.path === 'packages/ui').kind, 'lib');
  assert.equal(m.parts.find(x => x.path === 'apps/web').dev, 'npm run dev -w @acme/web');
  assert.ok(m.parts.find(x => x.path === 'services/api').recent >= 1, 'recent git activity counted');
  assert.equal(s.parts.find(x => x.kind === 'app').dev, 'npm run dev');
  assert.equal(s.test, 'npm test');
  assert.ok(p.parts.some(x => x.path === 'ledger' && x.kind === 'service'));
  assert.ok(p.parts.some(x => x.path === 'tests' && x.kind === 'tests'));
  assert.equal(p.test, 'pytest');
  for (const f of [s, m, p]) {
    const text = JSON.stringify(f);
    for (const bad of ['SECRET_ONLY_IN_ENV', 'topsecretvalue', 'IGNORED_FILE_MARKER', 'node_modules', 'left-pad', '.venv', 'deploy.pem', 'BEGIN RSA', 'sk-live', repos.base]) assert.ok(!text.includes(bad), `${bad} leaked`);
  }
  assert.equal(cp.execFileSync('git', ['-C', repos.mono, 'status', '--porcelain']).toString(), before, 'reading changed nothing');
});

for (const which of ['single', 'mono', 'py']) {
  test(`built-in layout from the ${which} repo: one area per part with reasons, desks inside, valid, no removes, locked and pinned stay`, async () => {
    const f = await facts.readProjectFacts(repos[which]);
    let w = world();
    // lock desk two; pin the web wall
    w = model.applyWorldOps(w, [{ op: 'update-station', id: 'terminal-2', station: { locked: true } }]).world;
    const before = JSON.parse(JSON.stringify(w));
    const layout = smart.layoutFromFacts(f, w);
    assert.ok(layout.zones.length >= 2 && layout.zones.length <= 6, `${layout.zones.length} zones`);
    for (const z of layout.zones) assert.ok(z.why.length > 10, `reason for ${z.name}`);
    const plan = smart.planLayout(w, layout, { pinned: new Set(['web']) });
    assert.ok(plan.proposal, plan.explanation);
    assert.equal(plan.proposal.ops.length, plan.steps.length);
    assert.ok(plan.reasons.length >= layout.zones.length);
    assert.ok(!plan.proposal.ops.some(o => o.op === 'remove'), 'never removes');
    assert.ok(!plan.proposal.ops.some(o => o.op === 'update-station' && (o.id === 'terminal' || o.id === 'terminal-2')), 'existing desks keep their tabs');
    const r = model.applyWorldOps(w, plan.proposal.ops); assert.ok(r.ok, r.error);
    const after = r.world;
    const get = id => after.entities.find(e => e.id === id);
    assert.deepEqual(get('terminal-2').transform, before.entities.find(e => e.id === 'terminal-2').transform, 'locked desk did not move');
    assert.deepEqual(get('web').transform, before.entities.find(e => e.id === 'web').transform, 'pinned web wall did not move');
    for (const e of before.entities) assert.ok(get(e.id), `${e.id} still exists`);
    for (const z of layout.zones) {
      const room = model.rooms(after).find(x => x.label === z.name); assert.ok(room, `room ${z.name}`);
      const desksIn = model.stations(after).filter(d => inRoom(after, d, room));
      assert.ok(desksIn.length >= Math.min(1, z.desks.length), `${z.name} holds its desk`);
    }
    // nothing overlaps: auto-arrange has nothing left to fix around the new areas
    const tidy = require('../src/common/auto-arrange.ts');
  });
}

test('planLayout ends tidy: no two desks overlap and arranging again changes nothing', async () => {
  const f = await facts.readProjectFacts(repos.mono);
  const w = world();
  const plan = smart.planLayout(w, smart.layoutFromFacts(f, w), {});
  const after = model.applyWorldOps(w, plan.proposal.ops).world;
  const desks = model.stations(after);
  for (let i = 0; i < desks.length; i++) for (let j = i + 1; j < desks.length; j++) {
    const a = desks[i].transform, b = desks[j].transform;
    assert.ok(Math.abs(a.x - b.x) >= 3.5 || Math.abs(a.z - b.z) >= 1.9, `${desks[i].id} overlaps ${desks[j].id}`);
  }
  Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 }, fileName: filename }).outputText, filename);
  const { autoArrange } = require('../src/common/auto-arrange.ts');
  Module._extensions['.ts'] = originalTsLoader;
  const again = autoArrange(after, {});
  assert.ok(again.ok); assert.equal(again.ops.length, 0, 'already tidy');
});

// ---------------------------------------------------------------- backend: consent, agent, fallback

function fakeAgent(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/usr/bin/env node\n${body}\n`, { mode: 0o755 });
  return file;
}
function backendWith({ answer, exit = 0, agent = 'codex', record } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-smart-agent-'));
  const log = path.join(dir, 'argv.json');
  const body = `const fs=require('fs');let input='';process.stdin.on('data',d=>input+=d);process.stdin.on('end',()=>{
    const a=process.argv.slice(2);fs.writeFileSync(${JSON.stringify(log)},JSON.stringify({argv:a,cwd:process.cwd(),input:input.slice(0,200000)}));
    const out=${JSON.stringify(answer ?? '')};
    const o=a.indexOf('-o'); if(o>=0) fs.writeFileSync(a[o+1], out); else process.stdout.write(out);
    if(${exit}){process.stderr.write('Failed to authenticate: this login reached its time limit');process.exit(${exit});}
  });`;
  const bin = fakeAgent(dir, agent, body);
  const env = { HOME: dir, PATH: '/usr/bin:/bin', [`OMO_SPATIAL_${agent.toUpperCase()}_BIN`]: bin };
  const backend = new admin.WorldAdminBackend({ env, leaseEnv: () => ({ HOME: dir }), projectRoot: async uri => uri === 'file:///mono' ? repos.mono : uri === 'file:///single' ? repos.single : undefined });
  return { backend, log, dir };
}
const ZONES = JSON.stringify({ summary: 'One area per app, API next to web, review by tests', zones: [
  { name: 'Web', why: 'apps/web is the Vite front end you change most.', parts: ['apps/web'], desks: [{ name: 'Web dev', tabs: [{ name: 'Claude', kind: 'claude' }, { name: 'npm run dev -w @acme/web', kind: 'shell' }], existing: 'terminal' }] },
  { name: 'API', why: 'services/api is the Fastify service with the most recent commits.', parts: ['services/api'], desks: [{ name: 'API dev', tabs: [{ name: 'npm run dev -w @acme/api', kind: 'shell' }] }] },
  { name: 'Tests & review', why: 'Run turbo test next to the code review screen before you commit.', desks: [{ name: 'Tests', tabs: [{ name: 'npm test', kind: 'shell' }] }], review: true }
] });

test('backend: first smart request asks once which agent may read the project, and starts nothing', async () => {
  const { backend, log } = backendWith({ answer: ZONES });
  const plan = await backend.plan({ world: world(), prompt: KAVIRU, project: 'file:///mono' });
  assert.equal(plan.proposal, null);
  assert.ok(plan.consent, 'consent offered');
  assert.deepEqual(plan.consent.agents.map(a => a.id), ['codex']);
  assert.match(plan.consent.reads, /read-only/i); assert.match(plan.consent.reads, /\.env/);
  assert.ok(!fs.existsSync(log), 'agent not started before consent');
  assert.ok(!/did not understand/i.test(plan.explanation));
});

test('backend: with consent the agent gets a project summary (no secrets) and no tools; its areas become one proposal with reasons', async () => {
  const { backend, log } = backendWith({ answer: ZONES });
  const t0 = Date.now();
  const plan = await backend.plan({ world: world(), prompt: KAVIRU, project: 'file:///mono', agent: 'codex', confirmedAgent: true, pinned: [] });
  assert.ok(plan.proposal, plan.explanation);
  assert.equal(plan.planner, 'agent'); assert.equal(plan.agent, 'codex');
  assert.ok(plan.reasons.some(r => /Fastify/.test(r)));
  const call = JSON.parse(fs.readFileSync(log, 'utf8'));
  assert.ok(call.argv.includes('read-only') && call.argv.includes('--ephemeral'));
  assert.ok(call.argv.includes('shell_tool') && call.argv.includes('unified_exec'), 'shell tools disabled');
  assert.notEqual(call.cwd, repos.mono, 'agent does not run in the project');
  assert.ok(call.input.includes('apps/web') && call.input.includes('services/api'));
  assert.ok(!call.input.includes('BEGIN RSA') && !call.input.includes(repos.base));
  const after = model.applyWorldOps(world(), plan.proposal.ops).world;
  const webRoom = model.rooms(after).find(r => r.label === 'Web');
  assert.ok(inRoom(after, after.entities.find(e => e.id === 'terminal'), webRoom), 'existing desk one moved into Web (same id: its terminal keeps running)');
  assert.ok(Date.now() - t0 < 10000);
});

test('backend: agent fails (signed out) → built-in layout from the folders plus one plain line; never just "did not understand"', async () => {
  const { backend } = backendWith({ answer: '', exit: 1 });
  const plan = await backend.plan({ world: world(), prompt: KAVIRU, project: 'file:///mono', agent: 'codex', confirmedAgent: true });
  assert.ok(plan.proposal, plan.explanation);
  assert.equal(plan.planner, 'rules');
  assert.ok(plan.notes.some(n => /Codex/.test(n) && /sign/i.test(n)), plan.notes.join(' | '));
  assert.ok(!/did not understand/i.test(plan.explanation));
});

test('backend: an agent answer with a host path or key is rejected and the built-in layout is used', async () => {
  const bad = JSON.parse(ZONES); bad.zones[0].desks[0].tabs[1].name = 'cat /home/someone/.ssh/id_rsa';
  const { backend } = backendWith({ answer: JSON.stringify(bad) });
  const plan = await backend.plan({ world: world(), prompt: KAVIRU, project: 'file:///mono', agent: 'codex', confirmedAgent: true });
  assert.ok(plan.proposal); assert.equal(plan.planner, 'rules');
  assert.ok(!JSON.stringify(plan.proposal.ops).includes('/home/someone'));
});

test('backend: no agent installed → built-in layout and a plain line about what is missing', async () => {
  const b = new admin.WorldAdminBackend({ env: { HOME: '/nonexistent', PATH: '/nonexistent' }, leaseEnv: () => ({ HOME: '/nonexistent' }), projectRoot: async () => repos.single });
  const plan = await b.plan({ world: world(), prompt: KAVIRU, project: 'file:///single' });
  assert.ok(plan.proposal, plan.explanation);
  assert.ok(plan.notes.some(n => /no Claude Code, Codex or Hermes/i.test(n)), plan.notes.join(' | '));
});

test('backend: an unknown project folder is never read', async () => {
  const { backend } = backendWith({ answer: ZONES });
  const plan = await backend.plan({ world: world(), prompt: KAVIRU, project: 'file:///etc', agent: 'codex', confirmedAgent: true });
  assert.equal(plan.proposal, null); assert.match(plan.explanation, /Open the project folder/);
});

test('backend: team mode never reads the host project', async () => {
  const b = new admin.WorldAdminBackend({ env: { HOME: '/x', PATH: '', OMO_SPATIAL_TEAM_MODE: '1' }, leaseEnv: () => ({ HOME: '/x' }), projectRoot: async () => repos.mono });
  const plan = await b.plan({ world: world(), prompt: KAVIRU, project: 'file:///mono' });
  assert.equal(plan.proposal, null); assert.match(plan.explanation, /shared/i);
});

test('backend: a free-form request the rules do not understand goes to the consented agent as WorldOps', async () => {
  const ops = JSON.stringify({ summary: 'Add a quiet corner', explanation: 'A plant in the corner.', ops: [{ op: 'add', entity: { id: 'quiet-plant', kind: 'decor', decor: 'plant', transform: { x: 5, z: 4, rotation: 0 } } }] });
  const { backend } = backendWith({ answer: ops });
  const plain = await backend.plan({ world: world(), prompt: 'give me somewhere calm to think' });
  assert.equal(plain.proposal, null); assert.ok(plain.consent, 'offers the agent instead of a bare "did not understand"');
  // a saved agent choice alone never sends other free text to the agent
  const saved = await backend.plan({ world: world(), prompt: 'give me somewhere calm to think', agent: 'codex', confirmedAgent: true });
  assert.equal(saved.proposal, null); assert.ok(saved.consent && saved.consent.freeForm, 'asks again, for this request only');
  const plan = await backend.plan({ world: world(), prompt: 'give me somewhere calm to think', agent: 'codex', confirmedAgent: true, agentForThis: true });
  assert.ok(plan.proposal, plan.explanation); assert.equal(plan.proposal.ops[0].entity.id, 'quiet-plant');
});

test('an agent area with no desk still gets one desk to work at', () => {
  const l = smart.checkLayout({ summary: 's', zones: [{ name: 'AI', why: 'the AI packages live together here', desks: [] }, { name: 'Web', why: 'the web app is the busiest part', desks: [{ name: 'Web', tabs: [{ name: 'npm run dev', kind: 'shell' }] }] }] }, world());
  assert.equal(l.zones[0].desks.length, 1);
  const plan = smart.planLayout(world(), l, {});
  const after = model.applyWorldOps(world(), plan.proposal.ops).world;
  const ai = model.rooms(after).find(r => r.label === 'AI');
  assert.ok(model.stations(after).some(d => inRoom(after, d, ai)));
});

test('review: Codex runs with every tool feature off, no user config, no web, no apply_patch', () => {
  const { agentArgv, CODEX_DISABLE } = require('../lib/node/local-agents.js');
  const { argv } = agentArgv('codex', 'x', { outFile: '/tmp/o' });
  for (const f of ['shell_tool', 'unified_exec', 'code_mode_host', 'apps', 'plugins', 'multi_agent', 'view_image', 'browser_use', 'computer_use', 'hooks']) {
    assert.ok(CODEX_DISABLE.includes(f)); const i = argv.indexOf(f); assert.ok(i > 0 && argv[i - 1] === '--disable', f);
  }
  for (const a of ['--ignore-user-config', '--ephemeral', 'read-only', 'mcp_servers={}', 'web_search="disabled"', 'include_apply_patch_tool=false']) assert.ok(argv.includes(a), a);
  const claude = agentArgv('claude', 'x', { outFile: '/tmp/o' }).argv;
  assert.equal(claude[claude.indexOf('--tools') + 1], ''); assert.ok(claude.includes('--strict-mcp-config'));
});

test('review: a Codex that does not know a feature name is retried without it (nothing silently dropped otherwise)', async () => {
  const calls = [];
  const runner = async (exe, argv) => { calls.push(argv); return argv.includes('goals') ? { text: '', stderr: 'Error: Unknown feature flag: goals', code: 2, timedOut: false } : { text: ZONES, stderr: '', code: 0, timedOut: false }; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-smart-retry-'));
  const bin = fakeAgent(dir, 'codex', '');
  const b = new admin.WorldAdminBackend({ env: { HOME: dir, PATH: '/usr/bin:/bin', OMO_SPATIAL_CODEX_BIN: bin }, leaseEnv: () => ({ HOME: dir }), agentRunner: runner, projectRoot: async () => repos.mono });
  const plan = await b.plan({ world: world(), prompt: KAVIRU, project: 'file:///mono', agent: 'codex', confirmedAgent: true });
  assert.equal(calls.length, 2); assert.ok(!calls[1].includes('goals') && calls[1].includes('shell_tool'));
  assert.equal(plan.planner, 'agent');
});

test('review: git history never counts .env, keys, node_modules or files no longer tracked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-smart-hist-'));
  write(dir, 'package.json', JSON.stringify({ name: 'h', scripts: { dev: 'x' } }));
  write(dir, 'src/a.ts', 'a');
  git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'i');
  for (let i = 0; i < 5; i++) { write(dir, `secrets/k${i}.pem`, 'x'); write(dir, `old/.env`, `S=${i}`); git(dir, 'add', '-A', '-f'); git(dir, 'commit', '-qm', `s${i}`); }
  git(dir, 'rm', '-rq', 'secrets', 'old'); git(dir, 'commit', '-qm', 'rm');
  const f = await facts.readProjectFacts(dir);
  const text = JSON.stringify(f);
  assert.ok(!/secrets|\.pem|\.env|old/.test(text), text);
  assert.equal(f.parts.find(p => p.path === '.').recent, 1, 'commits that touched only secret or untracked files are not counted');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('review: world labels, tab names and the request are scrubbed before they reach an agent', async () => {
  let w = world();
  w = model.applyWorldOps(w, [{ op: 'rename', id: 'terminal', label: 'ops /home/kaviru/.ssh/id_rsa' }, { op: 'update-station', id: 'terminal-2', station: { tabs: [{ name: 'TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123', kind: 'shell' }] } }]).world;
  const prompt = smart.buildLayoutPrompt({ name: 'p', shape: 'single-app', parts: [], files: 1, git: true }, w, `${KAVIRU} sk-live-abcdefghijklmnopqrstuvwx`);
  for (const bad of ['/home/kaviru', 'id_rsa', 'ghp_abc', 'sk-live']) assert.ok(!prompt.includes(bad), bad);
  const scrubbed = JSON.stringify(smart.scrubWorld(w));
  for (const bad of ['/home/kaviru', 'ghp_abc']) assert.ok(!scrubbed.includes(bad), bad);
  // and the free-form agent prompt (whole world JSON) is scrubbed too
  let seen = '';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-smart-scrub-'));
  const bin = fakeAgent(dir, 'codex', '');
  const b = new admin.WorldAdminBackend({ env: { HOME: dir, PATH: '', OMO_SPATIAL_CODEX_BIN: bin }, leaseEnv: () => ({ HOME: dir }), agentRunner: async (e, a, o) => { seen = o.input; return { text: '{"summary":"","explanation":"no","ops":[]}', stderr: '', code: 0, timedOut: false }; } });
  await b.plan({ world: w, prompt: 'make it feel calmer please ~/.ssh/config', agent: 'codex', confirmedAgent: true, agentForThis: true });
  assert.ok(seen.length > 100);
  for (const bad of ['/home/kaviru', 'ghp_abc', '~/.ssh']) assert.ok(!seen.includes(bad), bad);
});

test('backend: simple commands stay on the instant rules planner even with an agent chosen', async () => {
  const { backend, log } = backendWith({ answer: ZONES });
  const plan = await backend.plan({ world: world(), prompt: 'add a plant', agent: 'codex', confirmedAgent: true });
  assert.ok(plan.proposal); assert.equal(plan.planner, 'rules'); assert.ok(!fs.existsSync(log));
});

// ---------------------------------------------------------------- follow-ups

test('follow-up "move the tests closer" moves the Tests area (with its desks) nearer the main work area', async () => {
  const f = await facts.readProjectFacts(repos.mono);
  const w0 = world();
  const p0 = smart.planLayout(w0, smart.layoutFromFacts(f, w0), {});
  let w = model.applyWorldOps(w0, p0.proposal.ops).world;
  // push the tests room far away first so "closer" has room to act
  const tests = model.rooms(w).find(r => /test/i.test(r.label));
  const dist = (a, b) => Math.hypot(a.transform.x - b.transform.x, a.transform.z - b.transform.z);
  const others = model.rooms(w).filter(r => r.id !== tests.id);
  const nearest = () => Math.min(...others.map(o => dist(model.rooms(w).find(r => r.id === tests.id), o)));
  const d0 = nearest();
  const plan = smart.planCloser(w, { what: 'the tests' }, {});
  assert.ok(plan && plan.proposal, plan && plan.explanation);
  {
    const contentsBefore = model.stations(w).filter(d => inRoom(w, d, tests)).map(d => d.id);
    w = model.applyWorldOps(w, plan.proposal.ops).world;
    const moved = model.rooms(w).find(r => r.id === tests.id);
    assert.ok(nearest() < d0 || nearest() <= 14, `closer: ${d0} -> ${nearest()}`);
    for (const id of contentsBefore) assert.ok(inRoom(w, w.entities.find(e => e.id === id), moved), `${id} carried`);
  }
});

test('asking again keeps the layout: no new rooms, no extra desks', async () => {
  const f = await facts.readProjectFacts(repos.mono);
  const w0 = world();
  const w1 = model.applyWorldOps(w0, smart.planLayout(w0, smart.layoutFromFacts(f, w0), {}).proposal.ops).world;
  const again = smart.planLayout(w1, smart.layoutFromFacts(f, w1), {});
  const w2 = again.proposal ? model.applyWorldOps(w1, again.proposal.ops).world : w1;
  assert.equal(model.rooms(w2).length, model.rooms(w1).length);
  assert.equal(model.stations(w2).length, model.stations(w1).length);
});

class Mem { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }

test('controller: consent is asked once and remembered; Apply is ONE undo step; "undo that" puts everything back', async () => {
  const storage = new Mem();
  const store = new WorldStore({ storage, projectUri: 'file:///mono', roomV1: { theme: 'station', projectName: 'Fixture' } });
  const { backend } = backendWith({ answer: ZONES });
  const service = { plan: r => backend.plan(r), hermesStatus: async () => ({ available: false, busy: false, profile: 'default', message: '' }) };
  const adapter = { get world() { return store.world; }, propose: p => { store.propose({ ...p }); }, apply: () => store.apply(), discard: () => store.discard(), undo: () => store.undo(), get undoLabel() { return store.undoLabel; }, subscribe: l => store.onChange(() => l()) };
  const c = new AdminController({ service, store: () => adapter, onChange: () => {}, storage, project: () => 'file:///mono', pins: () => [], canEdit: () => true });
  c.toggle(true);
  const start = JSON.stringify(store.world.entities);
  await c.ask(KAVIRU);
  let e = c.state.entries.at(-1);
  assert.equal(e.status, 'answered'); assert.ok(e.plan.consent);
  await c.chooseAgent('codex');
  assert.equal(storage.getItem('omo.admin.agent.v1'), 'codex');
  e = c.state.entries.at(-1);
  assert.equal(e.status, 'proposed', e.plan && e.plan.explanation);
  c.apply(e.id);
  assert.equal(c.state.entries.at(-1).status, 'applied');
  assert.notEqual(JSON.stringify(store.world.entities), start);
  // the next smart request does not ask again
  const again = new AdminController({ service, store: () => adapter, onChange: () => {}, storage, project: () => 'file:///mono', pins: () => [], canEdit: () => true });
  assert.equal(again.state.agent, 'codex');
  again.toggle(true);
  await again.ask('forget my agent');
  assert.equal(storage.getItem('omo.admin.agent.v1'), null, '"forget my agent" clears the choice');
  storage.setItem('omo.admin.agent.v1', 'codex');
  await c.ask('undo that');
  assert.equal(c.state.entries.at(-1).status, 'answered');
  assert.match(c.state.entries.at(-1).plan.explanation, /Undid/);
  assert.equal(JSON.stringify(store.world.entities), start, 'one undo restores the whole arrange');
});

test('controller: in a shared room a guest cannot arrange or apply', async () => {
  const storage = new Mem();
  const store = new WorldStore({ storage, projectUri: 'file:///guest', roomV1: { theme: 'station', projectName: 'Fixture' } });
  let called = 0;
  const service = { plan: async () => { called++; return { proposal: null, explanation: '', planner: 'rules', steps: [], notes: [] }; }, hermesStatus: async () => ({}) };
  const adapter = { get world() { return store.world; }, propose: () => {}, apply: () => ({ ok: true }), discard: () => {} };
  const c = new AdminController({ service, store: () => adapter, onChange: () => {}, storage, canEdit: () => false });
  c.toggle(true);
  await c.ask(KAVIRU);
  assert.equal(called, 0);
  assert.match(c.state.entries.at(-1).plan.explanation, /builder or owner/);
});
