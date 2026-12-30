import { readdir, rename, mkdir, open, readFile, lstat, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { atomicWrite, root, hash } from './deck.mjs';

const folder = join(root,'data','media');
const manifest = join(folder,'sequence.json');
const backup = join(folder,'previous.json');
const files = /^[a-f0-9]{64}\.(mp4|webm|gif|jpg)$/;
const types = { mp4:'video/mp4', webm:'video/webm', gif:'image/gif', jpg:'image/jpeg' };
const limit = 8 * 1024 * 1024;
function check(ok, message = 'Check the media details and try again.', status = 422) {
  if (!ok) throw Object.assign(new Error(message),{ status });
}
async function inspect(path) {
  try {
    const stat = await lstat(path);
    check((path === folder ? stat.isDirectory() : stat.isFile()) && await realpath(path) === path,
      'Use ordinary files and folders inside data/media.');
    return stat;
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
function validate(items) {
  check(Array.isArray(items) && items.length <= 500);
  const ids = new Set();
  for (const item of items) {
    check(item && /^m-[a-f0-9-]{36}$/.test(item.id) && !ids.has(item.id));
    ids.add(item.id);
    check(typeof item.title === 'string' && item.title.trim() && item.title.length <= 140 &&
      typeof item.body === 'string' && item.body.length <= 1000000);
    check(typeof item.file === 'string' && files.test(item.file) && !item.file.endsWith('.jpg') &&
      item.poster === item.file.slice(0,64) + '.jpg');
    check(Number.isFinite(item.ratio) && item.ratio >= .01 && item.ratio <= 100 &&
      Number.isFinite(item.duration) && item.duration >= 0 && ['manual','auto'].includes(item.start) &&
      ['hold','loop','advance'].includes(item.end));
    const a = item.anchor;
    check(a && ['start','end','before','after'].includes(a.side) && [a.frame,a.neighbour].every(v =>
      typeof v === 'string' && v.length <= 128) && Number.isSafeInteger(a.reveal) && a.reveal >= 0);
  }
  return items;
}
async function read() {
  const stat = await inspect(folder) && await inspect(manifest);
  if (!stat) return { items:[], version:'' };
  check(stat.size <= limit);
  const raw = await readFile(manifest);
  try {
    const doc = JSON.parse(raw);
    check(doc.schema === 1);
    return { items:validate(doc.items), version:hash(raw), raw };
  } catch { check(false,'Media list unreadable. Keep your files and check data/media/previous.json before restoring.'); }
}
export async function library() {
  const { items, version } = await read();
  for (const item of items) if (!await inspect(join(folder,item.file))) item.missing = true;
  return { items, version };
}

// A small JPEG precedes the original byte stream. Only hold the poster and header in memory.
async function upload(req,item,created,known) {
  const length = Number(req.headers['content-length']);
  const prefix = Number(req.headers['x-poster-size']);
  check(Number.isSafeInteger(prefix) && prefix > 2 && prefix <= 512000 && length > prefix && length-prefix <= 2**31,
    'Choose a playable file up to 2 GiB.');
  const poster = Buffer.alloc(prefix), head = Buffer.alloc(16);
  const temp = join(folder,'.studio-upload-'+randomUUID()+'.part');
  const digest = createHash('sha256');
  let received = 0;
  const file = await open(temp,'wx');
  try {
    try {
      for await (let chunk of req) {
        const offset = received;
        received += chunk.length;
        check(received <= length);
        if (offset < prefix) chunk = chunk.subarray(chunk.copy(poster,offset));
        if (!chunk.length) continue;
        const start = Math.max(0,offset-prefix);
        if (start < head.length) chunk.copy(head,start);
        digest.update(chunk);
        await file.writeFile(chunk);
      }
      check(received === length && poster.readUInt16BE() === 0xffd8);
      await file.sync();
    } finally { await file.close(); }
    const kind = /^GIF8[79]a/.test(head.toString('ascii')) ? 'gif' :
      head.readUInt32BE() === 0x1a45dfa3 ? 'webm' : head.toString('ascii',4,8) === 'ftyp' ? 'mp4' : null;
    check(kind,'Choose an MP4, WebM or GIF that plays in this browser.');
    const key = digest.digest('hex');
    item.file = key+'.'+kind;
    item.poster = key+'.jpg';
    const target = join(folder,item.file), preview = join(folder,item.poster);
    if (!await inspect(target)) {
      await rename(temp,target);
      created.push(target);
    }
    if (!await inspect(preview)) {
      await atomicWrite(preview,poster);
      created.push(preview);
      item.previewHash = hash(poster);
    } else {
      // Only retain ownership established by an earlier import. Never adopt
      // an unrelated file just because it has the expected preview name.
      item.previewHash = known.find(m=>m?.poster === item.poster && m.previewHash)?.previewHash;
    }
  } finally { await rm(temp,{force:true}); }
}

// Called only after obtaining the exclusive installation writer lock.
export async function removeInterruptedUploads() {
  if (!await inspect(folder)) return;
  for (const name of await readdir(folder)) {
    if (!/^\.studio-upload-[a-f0-9-]{36}\.part$/.test(name)) continue;
    const path = join(folder,name);
    if (await inspect(path)) await rm(path);
  }
}

// Retire only unmodified generated previews as they leave the recovery copy.
// Imported media bytes stay available even after removal from the sequence.
async function oldPreviews() {
  if (!await inspect(backup)) return [];
  const doc = JSON.parse(await readFile(backup,'utf8'));
  return doc.schema === 1 ? validate(doc.items) : [];
}
async function retirePreviews(previous) {
  const retained = [...(await read()).items, ...await oldPreviews()];
  for (const item of previous) {
    if (!item.previewHash || retained.some(m=>m.poster === item.poster)) continue;
    const path = join(folder,item.poster);
    const stat = await inspect(path);
    if (stat && stat.size <= 512000 && hash(await readFile(path)) === item.previewHash) await rm(path);
  }
}

let busy = false;
export async function changeMedia(req,action) {
  check(!busy,'Another media change is in progress. Try again shortly.',409);
  busy = true;
  const created = [];
  try {
    const doc = await read();
    check(action && action.version === doc.version,'Media changed in another workspace. Copy drafts before reopening the studio.',409);
    await mkdir(folder,{recursive:true});
    await inspect(folder);
    const items = doc.items;
    if (action.changes) {
      for (const [id,body] of Object.entries(action.changes)) {
        const item = items.find(i=>i.id===id);
        check(item);
        item.body = body;
      }
    } else {
      const index = items.findIndex(i=>i.id===action.id);
      check(index>=0 || !action.id);
      const old = index>=0 ? items.splice(index,1)[0] : null;
      if (!action.remove) {
        const { title,anchor,start,end,ratio,duration } = action;
        const item = { ...old,id:old?.id ?? 'm-'+randomUUID(),body:old?.body ?? '',title,anchor,start,end };
        if (req.headers['x-poster-size']) {
          Object.assign(item,{ratio,duration});
          await upload(req,item,created,[old,...items]);
        } else check(old,'Choose a media file first.');
        const before = items.findIndex(i=>i.id===action.before);
        items.splice(before<0 ? items.length : before,0,item);
      } else check(old);
    }
    const next = JSON.stringify({schema:1,items:validate(items)},null,2)+'\n';
    check(Buffer.byteLength(next)<=limit,'The media script collection exceeds 8 MiB.');
    const previous = doc.raw ? await oldPreviews().catch(()=>[]) : [];
    if (doc.raw) await atomicWrite(backup,doc.raw);
    await atomicWrite(manifest,next,async()=>check((await read()).version===doc.version,'Media changed during the save.',409));
    created.length = 0;
    if (previous.length) await retirePreviews(previous).catch(()=>{});
    return await library();
  } catch (error) {
    for (const path of created) {
      const name = path.slice(folder.length+1);
      const refs = await Promise.all([manifest,backup].map(async p=>{
        try { return (await readFile(p,'utf8')).includes(name); } catch (e) { return e.code!=='ENOENT'; }
      }));
      if (!refs.some(Boolean)) await rm(path,{force:true});
    }
    if (error.code==='ENOSPC') check(false,'Not enough space. Free some disk space and retry.');
    throw error;
  } finally { busy = false; }
}

export async function streamMedia(req,res,name) {
  const match = files.exec(name);
  check(match && await inspect(folder),'Media unavailable.',404);
  const path = join(folder,name);
  const size = (await inspect(path))?.size;
  check(size,'Media unavailable.',404);
  let start = 0, end = size-1;
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m) {
      start = m[1] ? Number(m[1]) : Math.max(0,size-Number(m[2]));
      if (m[1] && m[2]) end = Math.min(Number(m[2]),end);
    }
    if (!m || start>end) { res.writeHead(416,{'Content-Range':'bytes */'+size}).end(); return; }
    res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size);
  }
  const file = await open(path,'r');
  try {
    res.writeHead(range?206:200,{'Content-Type':types[match[1]],'Content-Length':end-start+1,
      'Accept-Ranges':'bytes','Cache-Control':'private, no-cache'});
    await pipeline(file.createReadStream({start,end}),res);
  } catch (error) { if (!res.destroyed) throw error; }
  finally { await file.close(); }
}
