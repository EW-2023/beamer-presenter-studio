import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { inactiveAfter, receiptName, removeRevision, resumeRetirements, retiredRevisions,
  revisionsAt } from '../tools/revision-cache.mjs';

const retirementReceipt = '.studio-retiring.json';

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'studio-cache-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const oldDate = Date.now() - 10 * inactiveAfter;
  async function add({ marker = receiptName, pages = ['1.svg', '2.svg'], created = oldDate } = {}) {
    const generation = randomUUID();
    const path = join(root, generation);
    await mkdir(path);
    for (const page of pages) await writeFile(join(path, page), '<svg/>');
    if (marker) await writeFile(join(path, marker),
      JSON.stringify({ kind: 'beamer-studio-svg-v1', generation, count: 2, created }));
    return { generation, path };
  }
  return { root, add, oldDate };
}

test('permanent retirement keeps the live generation, recovery, active client, and unowned files', async t => {
  const { root, add, oldDate } = await fixture(t);
  const obsolete = await add();
  const active = await add();
  const recovery = await add({ created: oldDate + 1 });
  const current = await add({ created: oldDate + 2 });
  const partial = await add({ created: oldDate + 3, pages: ['1.svg'] });
  const unknown = await add({ marker: null });
  const mixed = await add({ pages: ['1.svg', 'diagram.svg'] });
  const records = await revisionsAt(root);
  const candidates = retiredRevisions(records, current.generation, new Map());
  const deleted = [];
  for (const record of candidates) {
    if (await removeRevision(record, () => record.generation !== active.generation)) deleted.push(record.generation);
  }
  assert.deepEqual(deleted, [partial.generation, obsolete.generation]);
  await assert.rejects(lstat(obsolete.path), { code: 'ENOENT' });
  await assert.rejects(lstat(partial.path), { code: 'ENOENT' });
  for (const saved of [active, recovery, current, unknown, mixed]) {
    assert.equal((await lstat(join(saved.path, '1.svg'))).isFile(), true);
  }
});

test('an interrupted deletion resumes without claiming incomplete or mixed-content revisions', async t => {
  const { root, add } = await fixture(t);
  const retired = await add({ marker: retirementReceipt, pages: ['2.svg'] });
  const current = await add({ marker: retirementReceipt });
  const incomplete = await add({ pages: ['1.svg'] });
  const mixed = await add({ marker: retirementReceipt, pages: ['1.svg', 'diagram.svg'] });
  await resumeRetirements(root, current.generation, error => { throw error; });
  await resumeRetirements(root, current.generation, error => { throw error; });
  await assert.rejects(lstat(retired.path), { code: 'ENOENT' });
  for (const saved of [current, incomplete, mixed]) {
    assert.equal((await lstat(join(saved.path, '1.svg'))).isFile(), true);
  }
});


test('Windows locks defer page retirement and junctions never authorise deletion', { skip: process.platform !== 'win32' }, async t => {
  const { root, add } = await fixture(t);
  const owned = await add();
  const target = await add();
  const junction = join(root, randomUUID());
  await t.test('directory junction is excluded from the managed inventory', async linkTest => {
    try { await symlink(target.path, junction, 'junction'); }
    catch (error) {
      if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
      linkTest.skip('The current Windows token cannot create a junction.');
      return;
    }
    try { assert.equal((await revisionsAt(root)).has(basename(junction)), false); }
    finally { await rm(junction, { force: true }); }
  });
  const page = join(owned.path, '2.svg');
  const locker = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-Command',
    '$f=[IO.File]::Open($env:STUDIO_TEST_LOCK_PATH,"Open","Read","ReadWrite"); ' +
    'try { [Console]::WriteLine("locked"); [Console]::ReadLine() | Out-Null } finally { $f.Dispose() }'],
  { env: { ...process.env, STUDIO_TEST_LOCK_PATH: page }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const done = once(locker, 'exit');
  try {
    const [bytes] = await once(locker.stdout, 'data');
    assert.match(bytes.toString(), /locked/);
    const record = (await revisionsAt(root)).get(owned.generation);
    await assert.rejects(removeRevision(record, () => true), error => ['EPERM', 'EBUSY', 'EACCES'].includes(error.code));
    assert.equal((await lstat(join(owned.path, retirementReceipt))).isFile(), true);
    assert.equal((await lstat(page)).isFile(), true);
    assert.equal((await lstat(join(target.path, '1.svg'))).isFile(), true);
  } finally {
    locker.stdin.end('\n');
    const [code] = await done;
    assert.equal(code, 0);
  }
  await resumeRetirements(root, '', error => { throw error; });
  await assert.rejects(lstat(owned.path), { code: 'ENOENT' });
  assert.equal((await lstat(join(target.path, '1.svg'))).isFile(), true);
});



test('Windows can retry an empty retirement directory held open by another process', {
  skip: process.platform !== 'win32', timeout: 15_000,
}, async t => {
  const { root, add } = await fixture(t);
  const owned = await add();
  const holder = spawn(process.execPath, ['-e', 'console.log("ready"); process.stdin.resume()'], {
    cwd: owned.path, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const done = once(holder, 'exit');
  try {
    const [bytes] = await once(holder.stdout, 'data');
    assert.match(bytes.toString(), /ready/);
    const record = (await revisionsAt(root)).get(owned.generation);
    await assert.rejects(removeRevision(record, () => true), error => ['EPERM', 'EBUSY', 'EACCES'].includes(error.code));
    assert.equal((await lstat(join(owned.path, retirementReceipt))).isFile(), true);
    await assert.rejects(lstat(join(owned.path, '1.svg')), { code: 'ENOENT' });
    await assert.rejects(lstat(join(owned.path, '2.svg')), { code: 'ENOENT' });
  } finally {
    holder.stdin.end();
    const [code] = await done;
    assert.equal(code, 0);
  }
  await resumeRetirements(root, '', error => { throw error; });
  await assert.rejects(lstat(owned.path), { code: 'ENOENT' });
});
