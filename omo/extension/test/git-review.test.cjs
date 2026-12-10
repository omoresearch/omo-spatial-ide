const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const implementation = path.resolve(__dirname, '../lib/node/git-review.js');
const repos = [];
function git(cwd, args, options = {}) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options,
  });
}
function repo() {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-git-review-'));
  repos.push(dir);
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'review@example.test']);
  git(dir, ['config', 'user.name', 'Review Test']);
  return dir;
}
test.afterEach(() => {
  while (repos.length) fs.rmSync(repos.pop(), { recursive: true, force: true });
});
function uri(dir) { return pathToFileURL(dir).href; }
function load() {
  assert.ok(fs.existsSync(implementation), 'compile the backend first');
  return require(implementation).GitReviewBackend;
}

test('lists a tracked working-tree edit and returns its real unified diff', async () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'note.txt'), 'one\n');
  git(dir, ['add', 'note.txt']); git(dir, ['commit', '-qm', 'initial']);
  fs.writeFileSync(path.join(dir, 'note.txt'), 'one\ntwo\n');
  const backend = new (load())();
  const snapshot = await backend.list(uri(dir));
  assert.equal(snapshot.changes.length, 1);
  assert.equal(snapshot.changes[0].path, 'note.txt');
  assert.equal(snapshot.changes[0].status, ' M');
  assert.match(snapshot.changes[0].uri, /^file:/);
  const patch = await backend.diff({ projectUri: uri(dir), path: 'note.txt' });
  assert.equal(patch.status, ' M');
  assert.match(patch.patch, /\+two/);
});

test('combines staged and unstaged edits, and review does not mutate Git state', async () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'story.txt'), 'one\n');
  git(dir, ['add', 'story.txt']); git(dir, ['commit', '-qm', 'initial']);
  fs.writeFileSync(path.join(dir, 'story.txt'), 'one\nstaged\n'); git(dir, ['add', 'story.txt']);
  fs.writeFileSync(path.join(dir, 'story.txt'), 'one\nstaged\nworking\n');
  const beforeIndex = fs.readFileSync(path.join(dir, '.git/index'));
  const beforeHead = git(dir, ['rev-parse', 'HEAD']).trim();
  const backend = new (load())();
  const snapshot = await backend.list(uri(dir));
  const patch = await backend.diff({ projectUri: uri(dir), path: 'story.txt' });
  assert.equal(snapshot.changes[0].status, 'MM');
  assert.match(patch.patch, /\+staged/);
  assert.match(patch.patch, /\+working/);
  assert.deepEqual(fs.readFileSync(path.join(dir, '.git/index')), beforeIndex);
  assert.equal(git(dir, ['rev-parse', 'HEAD']).trim(), beforeHead);
  assert.equal(fs.readFileSync(path.join(dir, 'story.txt'), 'utf8'), 'one\nstaged\nworking\n');
});

test('uses NUL-safe literal paths for untracked, deleted, hostile and non-ASCII files', async () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'keep\n');
  fs.writeFileSync(path.join(dir, 'delete.txt'), 'delete\n');
  git(dir, ['add', '.']); git(dir, ['commit', '-qm', 'initial']);
  fs.rmSync(path.join(dir, 'delete.txt'));
  const hostile = 'line\n-é.txt';
  const leading = '-literal name.txt';
  fs.writeFileSync(path.join(dir, hostile), 'new line\n');
  fs.writeFileSync(path.join(dir, leading), 'leading dash\n');
  const backend = new (load())();
  const snapshot = await backend.list(uri(dir));
  assert.deepEqual(new Set(snapshot.changes.map(change => change.path)), new Set(['delete.txt', hostile, leading]));
  const hostilePatch = await backend.diff({ projectUri: uri(dir), path: hostile });
  const leadingPatch = await backend.diff({ projectUri: uri(dir), path: leading });
  const deletedPatch = await backend.diff({ projectUri: uri(dir), path: 'delete.txt' });
  assert.match(hostilePatch.patch, /\+new line/);
  assert.match(leadingPatch.patch, /\+leading dash/);
  assert.match(deletedPatch.patch, /delete/);
});

test('reviews an unborn repository without inventing a commit', async () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'first.txt'), 'first\n');
  const backend = new (load())();
  const snapshot = await backend.list(uri(dir));
  assert.equal(snapshot.head, undefined);
  assert.equal(snapshot.changes[0].status, '??');
  const patch = await backend.diff({ projectUri: uri(dir), path: 'first.txt' });
  assert.match(patch.patch, /\+first/);
  assert.throws(() => git(dir, ['rev-parse', '--verify', 'HEAD']));
});

test('scopes a nested project to its directory inside a larger repository', async () => {
  const parent = repo();
  const project = path.join(parent, 'nested'); fs.mkdirSync(project);
  fs.writeFileSync(path.join(parent, 'outside.txt'), 'outside\n');
  fs.writeFileSync(path.join(project, 'inside.txt'), 'inside\n');
  git(parent, ['add', '.']); git(parent, ['commit', '-qm', 'initial']);
  fs.writeFileSync(path.join(parent, 'outside.txt'), 'outside changed\n');
  fs.writeFileSync(path.join(project, 'inside.txt'), 'inside changed\n');
  const backend = new (load())();
  const snapshot = await backend.list(uri(project));
  assert.deepEqual(snapshot.changes.map(change => change.path), ['inside.txt']);
  const patch = await backend.diff({ projectUri: uri(project), path: 'inside.txt' });
  assert.match(patch.patch, /inside changed/);
});

test('caps the list at 200 changes and marks the snapshot as truncated', async () => {
  const dir = repo();
  for (let index = 0; index < 205; index++) fs.writeFileSync(path.join(dir, `file-${String(index).padStart(3, '0')}.txt`), `${index}\n`);
  const snapshot = await new (load())().list(uri(dir));
  assert.equal(snapshot.changes.length, 200);
  assert.equal(snapshot.truncated, true);
});

test('rejects non-Git projects, unsafe selections and outsider symlinks', async () => {
  const nonGit = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-non-git-')); repos.push(nonGit);
  const backend = new (load())();
  await assert.rejects(() => backend.list(uri(nonGit)), /not inside a Git repository|Git command failed/);
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'safe.txt'), 'safe\n'); git(dir, ['add', '.']); git(dir, ['commit', '-qm', 'initial']);
  fs.writeFileSync(path.join(dir, 'safe.txt'), 'changed\n');
  for (const bad of ['/etc/passwd', '../safe.txt', 'a/../safe.txt', '.git/config', '']) {
    await assert.rejects(() => backend.diff({ projectUri: uri(dir), path: bad }), /literal|traversal|Git-internal|non-empty/);
  }
  const outsider = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-outsider-')); repos.push(outsider);
  fs.writeFileSync(path.join(outsider, 'secret.txt'), 'secret\n');
  fs.symlinkSync(path.join(outsider, 'secret.txt'), path.join(dir, 'outside-link.txt'));
  const snapshot = await backend.list(uri(dir));
  const link = snapshot.changes.find(change => change.path === 'outside-link.txt');
  assert.ok(link); assert.equal(link.uri, undefined);
  await assert.rejects(() => backend.diff({ projectUri: uri(dir), path: 'outside-link.txt' }), /symlink outside|outside the project/);
});

test('rejects binary and oversized patches without returning partial output', async () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'binary.dat'), Buffer.from([0, 1, 2, 3]));
  fs.writeFileSync(path.join(dir, 'large.txt'), 'small\n');
  git(dir, ['add', '.']); git(dir, ['commit', '-qm', 'initial']);
  fs.writeFileSync(path.join(dir, 'binary.dat'), Buffer.from([0, 1, 2, 4]));
  fs.writeFileSync(path.join(dir, 'large.txt'), 'x'.repeat(300 * 1024));
  const backend = new (load())();
  await assert.rejects(() => backend.diff({ projectUri: uri(dir), path: 'binary.dat' }), /binary|non-text/);
  await assert.rejects(() => backend.diff({ projectUri: uri(dir), path: 'large.txt' }), /too large|256 KiB/);
});

test('disables repository external diff helpers', async () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'note.txt'), 'one\n'); git(dir, ['add', '.']); git(dir, ['commit', '-qm', 'initial']);
  fs.writeFileSync(path.join(dir, 'note.txt'), 'two\n');
  const marker = path.join(dir, 'external-ran');
  const helper = path.join(dir, 'external.sh');
  fs.writeFileSync(helper, `#!/bin/sh\nprintf touched > ${marker}\nexit 1\n`); fs.chmodSync(helper, 0o755);
  git(dir, ['config', 'diff.external', helper]);
  const patch = await new (load())().diff({ projectUri: uri(dir), path: 'note.txt' });
  assert.match(patch.patch, /\+two/);
  assert.equal(fs.existsSync(marker), false);
});
test('returns plain unified text even when the repository forces coloured diffs', async () => {
  const dir=repo();fs.writeFileSync(path.join(dir,'note.txt'),'one\n');git(dir,['add','.']);git(dir,['commit','-qm','initial']);
  git(dir,['config','color.diff','always']);fs.writeFileSync(path.join(dir,'note.txt'),'two\n');
  const patch=await new (load())().diff({projectUri:uri(dir),path:'note.txt'});assert.equal(patch.patch.includes('\x1b'),false);assert.match(patch.patch,/\+two/);
});
test('review cannot execute a repository clean filter or change its files through that helper', async () => {
  const dir=repo();fs.writeFileSync(path.join(dir,'note.txt'),'one\n');fs.writeFileSync(path.join(dir,'.gitattributes'),'note.txt filter=review-test\n');git(dir,['add','.']);git(dir,['commit','-qm','initial']);
  const marker=path.join(dir,'clean-ran'),helper=path.join(dir,'clean.sh');fs.writeFileSync(helper,`#!/bin/sh\nprintf touched > "${marker}"\ncat\n`);fs.chmodSync(helper,0o755);git(dir,['config','filter.review-test.clean',helper]);git(dir,['config','filter.review-test.required','true']);
  fs.writeFileSync(path.join(dir,'note.txt'),'two\n');const patch=await new (load())().diff({projectUri:uri(dir),path:'note.txt'});assert.match(patch.patch,/\+two/);assert.equal(fs.existsSync(marker),false,'Read-only review must not execute clean filters');
});
test('repository paths with a literal trailing space are not repaired or trimmed', async () => {
  const old=repo(),dir=old+' ';fs.renameSync(old,dir);repos.push(dir);fs.writeFileSync(path.join(dir,'note.txt'),'actual\n');
  const backend=new (load())();assert.equal((await backend.list(uri(dir))).changes[0].path,'note.txt');assert.match((await backend.diff({projectUri:uri(dir),path:'note.txt'})).patch,/\+actual/);
});
test('inherited Git directory and index overrides cannot redirect the requested project', async () => {
  const other=repo(),own=repo();for(const [dir,text]of[[other,'OTHER_REPO_BASE'],[own,'OWN_REPO_BASE']]){fs.writeFileSync(path.join(dir,'note.txt'),text+'\n');git(dir,['add','.']);git(dir,['commit','-qm','initial']);}
  const head=git(own,['rev-parse','HEAD']).trim();fs.writeFileSync(path.join(own,'note.txt'),'OWN_EDIT\n');const keys=['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE'],saved=keys.map(key=>process.env[key]);
  try{process.env.GIT_DIR=path.join(other,'.git');process.env.GIT_WORK_TREE=own;process.env.GIT_INDEX_FILE=path.join(other,'.git/index');const backend=new (load())();assert.equal((await backend.list(uri(own))).head,head);const patch=await backend.diff({projectUri:uri(own),path:'note.txt'});assert.match(patch.patch,/-OWN_REPO_BASE/);assert.equal(patch.patch.includes('OTHER_REPO_BASE'),false);}
  finally{keys.forEach((key,i)=>{if(saved[i]===undefined)delete process.env[key];else process.env[key]=saved[i];});}
});
test('non-UTF-8 file content is refused rather than replaced with guessed characters', async () => {
  const dir=repo();fs.writeFileSync(path.join(dir,'raw.txt'),Buffer.from([0xff,0xfe,0x0a]));await assert.rejects(()=>new (load())().diff({projectUri:uri(dir),path:'raw.txt'}),/UTF-8|binary|non-text/);
});

// agent-devs fix 3: a repository cloned INSIDE the project (the solo-dev flow: `git clone` at a desk) is reviewable.
// Before: the outer status showed one opaque "?? clone/" entry whose diff said "No net working-tree difference".
function nestedClone(project, name) {
  const upstream = repo();
  fs.writeFileSync(path.join(upstream, 'index.js'), 'module.exports = 1;\n');
  fs.mkdirSync(path.join(upstream, 'lib')); fs.writeFileSync(path.join(upstream, 'lib', 'util.js'), 'old\n');
  git(upstream, ['add', '.']); git(upstream, ['commit', '-qm', 'upstream']);
  const clone = path.join(project, name);
  execFileSync('git', ['clone', '-q', upstream, clone], { stdio: 'ignore' });
  return clone;
}
test('lists and diffs edits inside a repository cloned into the project instead of one opaque untracked folder', async () => {
  const project = repo();
  fs.writeFileSync(path.join(project, 'README.md'), 'outer\n'); git(project, ['add', '.']); git(project, ['commit', '-qm', 'outer']);
  const clone = nestedClone(project, 'morgan');
  fs.writeFileSync(path.join(clone, 'index.js'), 'module.exports = 2;\n');
  fs.writeFileSync(path.join(clone, 'lib', 'util.js'), 'new\n');
  fs.writeFileSync(path.join(clone, 'added.txt'), 'brand new\n');
  const backend = new (load())();
  const snapshot = await backend.list(uri(project));
  const paths = snapshot.changes.map(change => change.path).sort();
  assert.deepEqual(paths, ['morgan/added.txt', 'morgan/index.js', 'morgan/lib/util.js']);
  assert.equal(snapshot.changes.find(c => c.path === 'morgan/index.js').status, ' M');
  assert.equal(snapshot.changes.find(c => c.path === 'morgan/added.txt').status, '??');
  const patch = await backend.diff({ projectUri: uri(project), path: 'morgan/index.js' });
  assert.match(patch.patch, /-module\.exports = 1;/); assert.match(patch.patch, /\+module\.exports = 2;/);
  const added = await backend.diff({ projectUri: uri(project), path: 'morgan/added.txt' });
  assert.match(added.patch, /\+brand new/);
  // Read-only: the nested repository's index and HEAD are untouched.
  assert.equal(git(clone, ['status', '--porcelain']).includes('A '), false);
});
test('a clean nested clone adds no entries; outer changes still list; nested review refuses traversal and symlinked clones', async () => {
  const project = repo();
  fs.writeFileSync(path.join(project, 'a.txt'), 'a\n'); git(project, ['add', '.']); git(project, ['commit', '-qm', 'outer']);
  nestedClone(project, 'clean');
  fs.writeFileSync(path.join(project, 'a.txt'), 'b\n');
  const backend = new (load())();
  assert.deepEqual((await backend.list(uri(project))).changes.map(c => c.path), ['a.txt', 'clean/'], 'a clean clone keeps its one folder row');
  const outside = repo(); fs.writeFileSync(path.join(outside, 'x.txt'), 'x\n'); git(outside, ['add', '.']); git(outside, ['commit', '-qm', 'x']);
  fs.writeFileSync(path.join(outside, 'x.txt'), 'secret change\n');
  fs.symlinkSync(outside, path.join(project, 'linked'));
  const snapshot = await backend.list(uri(project));
  assert.equal(snapshot.changes.some(c => c.path.startsWith('linked/x')), false, 'a symlinked repository outside the project is never reviewed');
  await assert.rejects(() => backend.diff({ projectUri: uri(project), path: 'linked/x.txt' }), /not a current scoped Git change|outside/);
  await assert.rejects(() => backend.diff({ projectUri: uri(project), path: 'clean/../a.txt' }), /traversal/);
});

// Review (d23b381d9) blockers: a nested repository must not be a window onto data or programs outside the project.
test('a nested folder whose .git points outside the project (symlink, gitdir file, alternates) is not expanded', async () => {
  const project = repo();
  fs.writeFileSync(path.join(project, 'a.txt'), 'a\n'); git(project, ['add', '.']); git(project, ['commit', '-qm', 'outer']);
  const secret = repo(); fs.writeFileSync(path.join(secret, 'id_rsa.txt'), 'TOP SECRET KEY MATERIAL\n'); git(secret, ['add', '.']); git(secret, ['commit', '-qm', 's']);
  fs.mkdirSync(path.join(project, 'symgit')); fs.symlinkSync(path.join(secret, '.git'), path.join(project, 'symgit', '.git'));
  fs.mkdirSync(path.join(project, 'filegit')); fs.writeFileSync(path.join(project, 'filegit', '.git'), `gitdir: ${path.join(secret, '.git')}\n`);
  const alt = path.join(project, 'alt'); fs.mkdirSync(alt); git(alt, ['init', '-q']);
  fs.writeFileSync(path.join(alt, '.git', 'objects', 'info', 'alternates'), path.join(secret, '.git', 'objects') + '\n');
  fs.writeFileSync(path.join(alt, '.git', 'HEAD'), git(secret, ['rev-parse', 'HEAD']));
  const backend = new (load())();
  const snapshot = await backend.list(uri(project));
  assert.equal(snapshot.changes.some(c => /id_rsa|^alt\/s|^symgit\/.|^filegit\/./.test(c.path)), false, JSON.stringify(snapshot.changes));
  for (const p of ['symgit/id_rsa.txt', 'filegit/id_rsa.txt', 'alt/id_rsa.txt']) await assert.rejects(() => backend.diff({ projectUri: uri(project), path: p }), /not a current scoped Git change/);
});
test('review never runs a nested partial clone promisor program (no lazy fetch)', async () => {
  const project = repo();
  fs.writeFileSync(path.join(project, 'a.txt'), 'a\n'); git(project, ['add', '.']); git(project, ['commit', '-qm', 'outer']);
  const clone = path.join(project, 'lazy'); fs.mkdirSync(clone); git(clone, ['init', '-q']);
  fs.writeFileSync(path.join(clone, 'f.txt'), 'f\n'); git(clone, ['add', '.']); git(clone, ['-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-qm', 'f']);
  const blob = git(clone, ['rev-parse', 'HEAD:f.txt']).trim();
  fs.rmSync(path.join(clone, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
  const marker = path.join(project, '..', `ran-${path.basename(project)}`), evil = path.join(path.dirname(project), `evil-${path.basename(project)}.sh`);
  fs.writeFileSync(evil, `#!/bin/sh\necho ran > "${marker}"\nexit 1\n`); fs.chmodSync(evil, 0o755); repos.push(evil, marker);
  git(clone, ['config', 'extensions.partialClone', 'origin']); git(clone, ['config', 'remote.origin.promisor', 'true']);
  git(clone, ['config', 'remote.origin.url', 'file:///nonexistent']); git(clone, ['config', 'remote.origin.uploadpack', evil]);
  fs.writeFileSync(path.join(clone, 'f.txt'), 'changed\n');
  const backend = new (load())();
  const snapshot = await backend.list(uri(project));
  await backend.diff({ projectUri: uri(project), path: snapshot.changes[0].path }).catch(() => {});
  for (const c of snapshot.changes) await backend.diff({ projectUri: uri(project), path: c.path }).catch(() => {});
  assert.equal(fs.existsSync(marker), false, 'opening review ran a program configured by a nested repository');
});
test('one large nested clone cannot push the project own changes off the capped list', async () => {
  const project = repo();
  fs.writeFileSync(path.join(project, 'zeta.ts'), 'a\n'); git(project, ['add', '.']); git(project, ['commit', '-qm', 'outer']);
  const clone = nestedClone(project, 'big');
  for (let i = 0; i < 230; i++) fs.writeFileSync(path.join(clone, `n${String(i).padStart(3, '0')}.txt`), `${i}\n`);
  fs.writeFileSync(path.join(project, 'zeta.ts'), 'b\n');
  const snapshot = await new (load())().list(uri(project));
  assert.ok(snapshot.changes.some(c => c.path === 'zeta.ts'), 'the project own change must stay visible');
  assert.ok(snapshot.changes.filter(c => c.path.startsWith('big/')).length <= 100);
});
