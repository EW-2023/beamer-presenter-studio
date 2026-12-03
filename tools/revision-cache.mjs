import { lstat, mkdir, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export const revisionId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const receiptName = '.studio-revision.json';
export const stagingName = '.studio-building.json';
const retiringName = '.studio-retiring.json';
const svgPage = /^[1-9]\d*\.svg$/;

// A revision can remain selected even while its window is projecting black.
export const inactiveAfter = 5 * 60 * 1000;

async function ownedRevision(root, generation, markerName) {
  if (!revisionId.test(generation) || await realpath(root) !== root) return;
  const path = join(root, generation);
  const marker = join(path, markerName);
  if (await realpath(path) !== path || !(await lstat(marker)).isFile()) return;
  const record = JSON.parse(await readFile(marker, 'utf8'));
  if (record.generation !== generation || record.kind !== 'beamer-studio-svg-v1' ||
      !Number.isSafeInteger(record.count) || record.count < 1 || !Number.isFinite(record.created)) return;
  const contents = await readdir(path, { withFileTypes: true });
  if (contents.some(file => !file.isFile() || (file.name !== markerName &&
      (!svgPage.test(file.name) || Number.parseInt(file.name, 10) > record.count)))) return;
  const pages = contents.filter(file => file.name !== markerName).map(file => file.name);
  return { ...record, path, marker, pages, complete: pages.length === record.count };
}

export async function revisionsAt(root) {
  const revisions = new Map();
  if (await realpath(root) !== root) return revisions;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !revisionId.test(entry.name)) continue;
    try {
      const record = await ownedRevision(root, entry.name, receiptName);
      if (record) revisions.set(entry.name, record);
    } catch { /* Unverified or unavailable directories stay on disk. */ }
  }
  return revisions;
}

export function retiredRevisions(revisions, current, leases, now = Date.now()) {
  const newest = [...revisions.values()].sort((a, b) => b.created - a.created);
  const fallback = newest.find(record => record.generation !== current && record.complete !== false)?.generation;
  return newest.filter(record => record.generation !== current && record.generation !== fallback &&
    now - Math.max(record.created, leases.get(record.generation) ?? 0) >= inactiveAfter);
}

async function deleteRetiredRevision(root, generation) {
  const retired = await ownedRevision(root, generation, retiringName);
  if (!retired) return false;
  for (const page of retired.pages) await rm(join(retired.path, page), { force: true });
  await rm(retired.marker);
  // Never recursively remove anything that appeared during retirement.
  try { await rmdir(retired.path); }
  catch (error) {
    if (error.code === 'ENOTEMPTY') return false;
    if (error.code === 'ENOENT') return true;
    // Windows may hold the directory open even after the last page has gone.
    // Restore the retirement receipt so a later pass can retry the directory.
    if (await realpath(retired.path).catch(() => null) === retired.path) {
      const { generation, kind, count, created } = retired;
      await writeFile(retired.marker, JSON.stringify({ generation, kind, count, created }), { flag: 'wx' });
    }
    throw error;
  }
  return true;
}

export async function removeRevision(record, claim) {
  const root = join(record.path, '..');
  const verified = await ownedRevision(root, record.generation, receiptName);
  if (!verified || verified.created !== record.created || !claim()) return false;
  // Record the deletion intent before removing any pages. A lock or crash then
  // leaves a recoverable ownership receipt even when only some pages remain.
  await rename(verified.marker, join(verified.path, retiringName));
  return deleteRetiredRevision(root, record.generation);
}

export async function resumeRetirements(root, current, onError) {
  if (await realpath(root) !== root) return;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === current || !revisionId.test(entry.name)) continue;
    try { await deleteRetiredRevision(root, entry.name); }
    catch (error) { if (error.code !== 'ENOENT') onError(error); }
  }
}

export async function removeInterruptedBuilds(root, current) {
  if (await realpath(root) !== root) return;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !revisionId.test(entry.name) || entry.name === current) continue;
    const path = join(root, entry.name);
    const marker = join(path, stagingName);
    try {
      if (await realpath(path) !== path || !(await lstat(marker)).isFile()) continue;
      const record = JSON.parse(await readFile(marker, 'utf8'));
      if (record.kind !== 'beamer-studio-building-v1' || record.generation !== entry.name ||
          !Number.isSafeInteger(record.pid) || record.pid < 1) continue;
      try { process.kill(record.pid, 0); continue; }
      catch (error) { if (error.code !== 'ESRCH') continue; }
      const contents = await readdir(path, { withFileTypes: true });
      if (contents.some(file => !file.isFile() || (file.name !== stagingName && file.name !== receiptName &&
          !svgPage.test(file.name) && !/^(?:[1-9]\d*\.svg\.link|\.(?:[1-9]\d*\.svg|\.studio-revision\.json)\.[a-f0-9-]{36}\.tmp)$/.test(file.name)))) continue;
      for (const file of contents) if (file.name !== stagingName) await rm(join(path, file.name));
      await rm(marker);
      await rmdir(path);
    } catch { /* Leave unverifiable or locked resources for manual review. */ }
  }
}

export async function reserveCache(root) {
  await mkdir(root, { recursive: true });
  if (await realpath(root) !== root) throw new Error('The slide cache must be a regular application directory.');
  const lock = join(root, '.studio-writer');
  const owner = String(process.pid);
  try { await writeFile(lock, owner, { flag: 'wx' }); }
  catch (error) {
    if (error.code !== 'EEXIST' || !(await lstat(lock)).isFile()) throw error;
    const old = await readFile(lock, 'utf8');
    if (!/^[1-9]\d{0,9}$/.test(old)) throw new Error('The slide cache writer could not be verified.');
    try { process.kill(Number(old), 0); }
    catch (signalError) {
      if (signalError.code !== 'ESRCH') throw signalError;
      // Serialize takeover attempts so a second starter cannot discard the new owner.
      const takeover = join(root, '.studio-takeover');
      await mkdir(takeover);
      try {
        if (await readFile(lock, 'utf8') !== old) throw new Error('The slide cache writer changed. Retry the launcher.');
        await rm(lock);
        await writeFile(lock, owner, { flag: 'wx' });
      } finally { await rmdir(takeover); }
    }
    if (await readFile(lock, 'utf8') !== owner) throw new Error('Another process already owns the slide cache.');
  }
  process.once('exit', () => {
    try { if (readFileSync(lock, 'utf8') === owner) rmSync(lock); } catch {}
  });
}
