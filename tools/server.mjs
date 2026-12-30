import { changeMedia, library, streamMedia, removeInterruptedUploads } from './media.mjs';
import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { readFile, readdir, lstat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { TextDecoder } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicWrite, bundledAssets, currentDeck, deckStatus, hash, requestRebuild, root, scriptLocation,
  startWatcher, stopWatcher, storage as assets } from './deck.mjs';
import { createSessions } from './sessions.mjs';
import { createPresentationStates } from './presentation-state.mjs';
import { maxSlideBytes } from './slide-export.mjs';
import { assembleScript, frameHeadingKey, parseScript } from './script-format.mjs';
import { frameIdPattern, sectionIdPattern, validateScriptLinks } from './presenter-identity.mjs';
import { edition } from './edition.mjs';
import { inactiveAfter, removeInterruptedBuilds, removeRevision, reserveCache, retiredRevisions,
  revisionId, revisionsAt, resumeRetirements } from './revision-cache.mjs';

const host = '127.0.0.1';
const maxBytes = 2 * 1024 * 1024;
const web = join(root, 'web');
const data = join(root, 'data');
const scriptPath = await scriptLocation();
const lastScriptPath = join(assets, 'Last_Valid_Script.md');
const notesPath = join(data, 'Preparation.json');
const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
// Preserve the authorisation of open tabs during a verified legacy upgrade.
const handoverKey = process.env.STUDIO_HANDOVER_KEY;
delete process.env.STUDIO_HANDOVER_KEY;
const secret = /^[a-f0-9]{64}$/.test(handoverKey ?? '') ? handoverKey : randomBytes(32).toString('hex');
const instance = hash(resolve(root).toLowerCase());
const fileTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
};
const publicFiles = new Map([
  ['/', join(web, 'index.html')], ['/favicon.svg', join(web, 'favicon.svg')],
  ['/audience', join(web, 'audience.html')],
  ['/rehearsal-print', join(web, 'rehearsal-print.html')],
  ...['media-player.js', 'media-manager.js', 'media-sequence.js', 'media.css', 'colour.js', 'studio.js', 'documents.js', 'markdown.js', 'studio.css', 'presenter.js', 'presentation-channel.js',
    'audience.js', 'audience.css', 'studio-session.js', 'script-tools.css', 'script-syntax.js', 'bbm.js', 'bbm-metrics.js',
    'annotation-model.js', 'annotation-layer.js', 'annotation-tools.js', 'annotation-tools.css',
    'rehearsal-export.js', 'rehearsal-export-model.js', 'rehearsal-export.css', 'rehearsal-print.js', 'rehearsal-print.css',
    'formatting.js', 'format-toolbar.js', 'slide-wheel.js', 'slide-navigator.js',
    'review-tools.css', 'language-rules.js', 'language-review.js', 'spelling-editor.js'].map(name => ['/' + name, join(web, name)]),
  ...['katex.js', 'katex.css', 'spelling-words.txt'].map(name => ['/vendor/' + name, join(web, 'vendor', name)]),
]);
for (const file of await readdir(join(web, 'vendor', 'fonts'))) {
  if (/^(?:KaTeX_[A-Za-z0-9-]+|bbm(?:10|7|5|ss10|tt10))\.woff2$/.test(file)) {
    publicFiles.set('/vendor/fonts/' + file, join(web, 'vendor', 'fonts', file));
  }
}

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

async function safeRead(path, limit = maxBytes) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw failure(422, basename(path) + ' must be a regular file.');
  if (info.size > limit) throw failure(413, basename(path) + ' is too large.');
  return readFile(path);
}

async function getFile(path) {
  const bytes = await safeRead(path);
  return decodeFile(path, bytes, hash(bytes));
}

function decodeFile(path, bytes, revision) {
  try { return { revision, raw: decode.decode(bytes) }; }
  catch { throw failure(422, basename(path) + ' must be valid UTF-8.'); }
}

function parseNotes(raw) {
  try {
    const doc = JSON.parse(raw);
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) ||
        !doc.frames || typeof doc.frames !== 'object' || Array.isArray(doc.frames) ||
        !Array.isArray(doc.questions)) throw Error();
    const validText = value => typeof value === 'string' && value.length <= 100000;
    const validUid = id => typeof id === 'string' && /^[a-z0-9-]{8,48}$/.test(id);
    const questions = doc.questions;
    if (questions.length > 500 || new Set(questions.map(item => item?.id)).size !== questions.length ||
        questions.some(item => !item || !validUid(item.id) || !validText(item.question) || !validText(item.answer))) throw Error();
    for (const [id, frame] of Object.entries(doc.frames)) {
      if ((!/^m-[a-f0-9-]{36}$/.test(id) && !frameIdPattern.test(id) && !/^u[a-f0-9]{24}(?:-\d+)?$/.test(id)) || !frame ||
          !['annotation', 'private', 'pronunciation'].every(key => validText(frame[key]))) throw Error();
    }
    return doc;
  } catch {
    throw failure(422, 'Preparation.json must contain valid frame notes and question entries.');
  }
}

function scriptFile(file, deck = currentDeck()) {
  try {
    const content = parseScript(file.raw);
    validateScriptLinks(content.frames, deck);
    return { ...file, content };
  }
  catch (error) { throw failure(422, error.message); }
}

async function document(kind) {
  const file = await getFile(kind === 'script' ? scriptPath : notesPath);
  return kind === 'script' ? scriptFile(file) : { ...file, content: parseNotes(file.raw) };
}

let lastValidScript = null;
let observedScript = null;
let observedScriptDeck = null;
let checkingScript = null;
try { lastValidScript = scriptFile(await getFile(lastScriptPath)); } catch {}

async function rememberScript(valid, deck = currentDeck()) {
  if (lastValidScript?.revision !== valid.revision) {
    lastValidScript = valid;
    try { await atomicWrite(lastScriptPath, valid.raw); }
    catch (error) { console.error('Could not persist the last valid speaking script:', error.message); }
  }
  observedScriptDeck = deck;
  return observedScript = { revision: valid.revision };
}

function syncScript() {
  if (checkingScript) return checkingScript;
  checkingScript = (async () => {
    let file;
    const deck = currentDeck();
    try {
      const bytes = await safeRead(scriptPath);
      const revision = hash(bytes);
      if (observedScript?.revision === revision && observedScriptDeck === deck) return observedScript;
      file = decodeFile(scriptPath, bytes, revision);
      if (observedScript && writes.has(scriptPath)) return observedScript;
      if (observedScript) {
        await delay(100);
        if (hash(await safeRead(scriptPath)) !== revision) return observedScript;
      }
      return await rememberScript(scriptFile(file, deck), deck);
    } catch (error) {
      observedScriptDeck = deck;
      return observedScript = { revision: file?.revision, error: error.status ? error.message : 'The speaking script could not be read.' };
    }
  })().finally(() => { checkingScript = null; });
  return checkingScript;
}

// Share only in-flight reads. Every new poll still checks the actual bytes,
// including edits with an unchanged file size or modification time.
let checkingNotes;
async function notesRevision() {
  const bytes = await safeRead(notesPath);
  if (!isUtf8(bytes)) throw failure(422, basename(notesPath) + ' must be valid UTF-8.');
  return hash(bytes);
}

function publicDocument(kind, { revision, content }) {
  return kind === 'script'
    ? { revision, frames: content.frames, reference: content.reference }
    : { revision, content };
}

async function bodyJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw failure(415, 'Expected JSON.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw failure(413, 'The update is too large.');
    chunks.push(chunk);
  }
  try { return JSON.parse(decode.decode(Buffer.concat(chunks))); }
  catch { throw failure(400, 'The update is not valid JSON.'); }
}

const writes = new Set();
async function save(kind, payload) {
  const path = kind === 'script' ? scriptPath : notesPath;
  if (writes.has(path)) throw failure(409, 'Another save is in progress. Try again shortly.');
  writes.add(path);
  try {
    const current = await document(kind);
    if (kind !== 'script' && current.revision !== payload?.revision) {
      throw failure(409, 'The file has changed on disk. Review the conflict before saving.');
    }
    let next;
    if (kind === 'script') {
      const changes = payload?.changes;
      const restored = payload?.restored ?? {};
      if (!changes || typeof changes !== 'object' || Array.isArray(changes) ||
          !restored || typeof restored !== 'object' || Array.isArray(restored) ||
          Object.entries(restored).some(([id, frame]) => !frameHeadingKey(id) || !Object.hasOwn(changes, id) ||
            typeof frame?.title !== 'string' || !frame.title.trim() || /[\r\n]/.test(frame.title) ||
            typeof frame.planned !== 'string' || (frame.planned && !/^\d+:\d{2}$/.test(frame.planned)) ||
            (frame.sectionId !== undefined && (typeof frame.sectionId !== 'string' || !sectionIdPattern.test(frame.sectionId)))) ||
          Object.entries(changes).some(([id, value]) =>
            !frameHeadingKey(id) || typeof value !== 'string')) {
        throw failure(400, 'The script update contains an unknown frame or non-text value.');
      }
      if (current.revision !== payload.revision && Object.keys(changes).some(id => {
        const disk = current.content.frames[id]?.body.replace(/\r\n?/g, '\n') ?? null;
        return !Object.hasOwn(payload.bases ?? {}, id) || disk !== payload.bases[id];
      })) throw failure(409, 'A script section changed on disk. Review the conflict before saving.');
      if (Object.keys(restored).some(id => Object.hasOwn(current.content.frames, id))) {
        throw failure(409, 'A removed script section reappeared on disk. Review the conflict before saving.');
      }
      if (Object.keys(changes).some(id => !Object.hasOwn(current.content.frames, id) && !Object.hasOwn(restored, id))) {
        throw failure(409, 'A script section was removed on disk. Review the conflict before saving.');
      }
      next = assembleScript(current.content, changes);
      try {
        let parsed = parseScript(next);
        if (JSON.stringify(parsed.parts.map(part => typeof part === 'string' ? part : part.id)) !==
            JSON.stringify(current.content.parts.map(part => typeof part === 'string' ? part : part.id))) {
          // Blank lines before the next heading may change with the body. Compare
          // structure and nonblank boundaries separately below.
          const boundary = parts => parts.map(part => typeof part === 'string' ? part.trim() : part.id);
          if (JSON.stringify(boundary(parsed.parts)) !== JSON.stringify(boundary(current.content.parts))) {
            throw new Error('Frame boundaries must be edited in the Markdown file.');
          }
        }
        if (Object.keys(restored).length) {
          const newline = current.raw.includes('\r\n') ? '\r\n' : '\n';
          const blocks = Object.entries(restored).map(([id, frame]) => {
            const heading = '## Frame ' + frameHeadingKey(id) + ' - ' + frame.title +
              (frame.planned ? ' [' + frame.planned + ']' : '');
            const marker = frame.sectionId ? ['<!-- presenter-script-id: ' + frame.sectionId + ' frame: ' + id + ' -->'] : [];
            return [heading, ...marker, '', changes[id].replace(/\r?\n/g, newline)].join(newline);
          });
          const end = parsed.afterword ?? next.length;
          next = next.slice(0, end) + newline.repeat(2) + blocks.join(newline.repeat(2)) +
            newline.repeat(2) + next.slice(end);
          const result = parseScript(next);
          if (Object.keys(result.frames).length !== Object.keys(parsed.frames).length + blocks.length ||
              Object.keys(restored).some(id => !Object.hasOwn(result.frames, id))) {
            throw new Error('The restored script contains invalid frame headings.');
          }
          parsed = result;
        }
        validateScriptLinks(parsed.frames, currentDeck());
      } catch (error) { throw failure(422, error.message); }
    } else {
      next = JSON.stringify(payload.content, null, 2) + '\n';
      parseNotes(next);
    }
    const expected = hash(next);
    if (Buffer.byteLength(next) > maxBytes) throw failure(413, 'The saved file would exceed the size limit.');
    await atomicWrite(path, next, async () => {
      if ((await getFile(path)).revision !== current.revision) {
        throw failure(409, 'The file changed again during the save. Review the latest version.');
      }
    });
    const verified = await document(kind);
    if (verified.revision !== expected) throw failure(409, 'The file changed immediately after the save.');
    if (kind === 'script') {
      await checkingScript;
      await rememberScript(verified);
    }
    return publicDocument(kind, verified);
  } finally {
    writes.delete(path);
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function baseHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "connect-src 'self'; media-src 'self' blob:; img-src 'self' blob: data:; font-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
}

function authorized(req, origin) {
  const provided = req.headers['x-studio-key'];
  return req.headers.origin === origin && typeof provided === 'string' && /^[a-f0-9]{64}$/.test(provided) &&
    timingSafeEqual(Buffer.from(provided), Buffer.from(secret));
}

const generations = new Map();
const leases = new Map();
const managed = process.env.STUDIO_MANAGED === '1';
const presentations = createPresentationStates();
const sessions = createSessions(managed, () => void shutdown(), generation => leases.set(generation, Date.now()), presentations.order);
let shuttingDown = false;
let retirement;
let cacheReady = false;
await reserveCache(assets);
await removeInterruptedUploads().catch(()=>{});
const initial = await startWatcher(() => scheduleRetirement());
await removeInterruptedBuilds(assets, initial.generation);
await syncScript();
for (const record of (await revisionsAt(assets)).values()) {
  if (!record.complete) continue;
  generations.set(record.generation, record.count);
  leases.set(record.generation, Date.now());
}
generations.set(initial.generation, initial.count);
function retirementError(error) {
  console.error('Slide cache retirement deferred:', error.code ?? error.message);
}

async function retireUnused() {
  try {
    await resumeRetirements(assets, currentDeck().generation, retirementError);
    const records = await revisionsAt(assets);
    for (const record of retiredRevisions(records, currentDeck().generation, leases)) {
      try {
        await removeRevision(record, () => {
          const generation = record.generation;
          if (sessions.ownsGeneration(generation) || presentations.holdsGeneration(generation) ||
              generation === currentDeck().generation ||
              Date.now() - (leases.get(generation) ?? 0) < inactiveAfter) return false;
          // Stop admitting requests or sessions before the first asynchronous deletion.
          generations.delete(generation);
          leases.delete(generation);
          return true;
        });
      } catch (error) { retirementError(error); }
    }
  } catch (error) { retirementError(error); }
}

function scheduleRetirement() {
  if (cacheReady && !shuttingDown) retirement ??= retireUnused().finally(() => { retirement = undefined; });
}
const retireTimer = setInterval(() => {
  presentations.expire(sessions.hasPresenter);
  scheduleRetirement();
}, 30_000).unref();
cacheReady = true;
scheduleRetirement();
const qaFilename = edition.reference?.file;
let hasReference = false;
try { hasReference = Boolean(qaFilename && (await lstat(join(data, qaFilename))).isFile()); } catch {}

async function handle(req, res) {
  baseHeaders(res);
  const local = host + ':' + server.address().port;
  const origin = 'http://' + local;
  try {
    if (req.headers.host !== local ||
        (req.headers.origin && req.headers.origin !== origin) ||
        ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
      throw failure(403, 'Open the studio at its loopback address.');
    }
    const url = new URL(req.url, origin);
    if (url.origin !== origin || url.search || !['GET', 'POST'].includes(req.method)) throw failure(404, 'Route unavailable.');
    const route = url.pathname;
    if (shuttingDown) throw failure(503, 'The studio is shutting down.');
    if (route === '/audience') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; " +
        "connect-src 'self'; media-src 'self' blob:; img-src 'self' blob: data:; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
    }
    if (route === '/rehearsal-print') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' blob: data:; font-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
    }
    if (req.method === 'GET' && route.startsWith('/media/')) {
      await streamMedia(req,res,route.slice(7));
      return;
    }
    if (route.startsWith('/api/')) {
      if (sessions.open(route, req, res, generation => generations.has(generation))) return;
      if (req.method === 'GET' && route === '/api/identity') {
        return json(res, 200, { instance, reviewTools: true, liveSync: true, presenterView: true, scriptTools: true,
          frameSync: true, resourceLifecycle: true, revisionRetirement: true, sessionShutdown: managed });
      }
      const deck = currentDeck();
      generations.set(deck.generation, deck.count);
      if (req.method === 'POST' && !authorized(req, origin)) throw failure(403, 'Reload the studio before trying again.');
      if (route === '/api/media') {
        if (req.method === 'GET') return json(res,200,await library());
        let action;
        if (req.headers['x-poster-size']) {
          try { action = JSON.parse(decodeURIComponent(req.headers['x-media-action'])); }
          catch { throw failure(400,'Invalid media details.'); }
        } else action = await bodyJson(req);
        return json(res,200,await changeMedia(req,action));
      }
      const presentation = presentations.id(route);
      if (presentation) {
        if (req.headers['sec-fetch-site'] !== 'same-origin') throw failure(403, 'Audience View is local to this studio.');
        if (req.method === 'GET') {
          const snapshot = presentations.get(presentation);
          return json(res, 200, { snapshot: snapshot ?? null, order: presentations.order(presentation) });
        }
        const previousOrder = presentations.order(presentation);
        if (!presentations.put(presentation, await bodyJson(req), generation => generations.get(generation))) {
          throw failure(400, 'The presentation snapshot is invalid.');
        }
        const order = presentations.order(presentation);
        if (order !== previousOrder) sessions.publishPresentation(presentation, order);
        return json(res, 200, {});
      }
      if (req.method === 'POST' && route === '/api/exit') {
        const body = await bodyJson(req);
        if (shuttingDown || !sessions.exitAllowed(body?.client)) {
          throw failure(409, 'Close other studio workspace tabs after saving their drafts. If this is the only tab, wait for it to reconnect and try again.');
        }
        json(res, 202, {});
        void shutdown();
        return;
      }
      if (req.method === 'GET' && route === '/api/start') {
        const scriptStatus = await syncScript();
        const latest = currentDeck();
        generations.set(latest.generation, latest.count);
        leases.set(latest.generation, Date.now());
        const reference = edition.reference && { title: edition.reference.title, url: hasReference ? '/qa-reference.pdf' : edition.reference.url };
        return json(res, 200, { key: secret, instance, reviewTools: true, deck: latest, reference, hasReference, standalone: edition.standalone,
          frameSync: true, presenterView: true, scriptTools: true, resourceLifecycle: true, build: deckStatus(),
          script: lastValidScript ? publicDocument('script', lastValidScript) : null, scriptStatus });
      }
      if (req.method === 'GET' && route === '/api/deck') {
        leases.set(deck.generation, Date.now());
        return json(res, 200, deck);
      }
      if (req.method === 'GET' && route === '/api/status') {
        const viewed = req.headers['x-studio-generation'];
        if (revisionId.test(viewed ?? '') && generations.has(viewed)) leases.set(viewed, Date.now());
        checkingNotes ??= notesRevision()
          .catch(error => ({ error: error.status ? error.message : 'The file could not be read.' }))
          .finally(() => { checkingNotes = null; });
        const [script, notes] = await Promise.all([syncScript(), checkingNotes]);
        const revisions = { script, notes };
        return json(res, 200, { key: secret, deck: deckStatus(), revisions });
      }
      if (req.method === 'POST' && route === '/api/rebuild') {
        requestRebuild();
        return json(res, 202, {});
      }
      const match = /^\/api\/(script|notes)$/.exec(route);
      if (match) {
        const kind = match[1];
        let result;
        if (req.method === 'GET' && kind === 'script') {
          const status = await syncScript();
          if (status.error) throw failure(422, status.error);
          result = publicDocument(kind, lastValidScript);
        } else result = req.method === 'GET'
          ? publicDocument(kind, await document(kind))
          : await save(kind, await bodyJson(req));
        return json(res, 200, result);
      }
      throw failure(404, 'Route unavailable.');
    }
    if (req.method !== 'GET') throw failure(404, 'Route unavailable.');
    const slide = /^\/slides\/([a-f0-9-]{36})\/([1-9]\d*)\.svg$/.exec(route);
    let path = publicFiles.get(route);
    const slideAllowed = slide && Number(slide[2]) <= generations.get(slide[1]);
    if (slideAllowed) {
      leases.set(slide[1], Date.now());
      path = join(assets, slide[1], slide[2] + '.svg');
    }
    if (route === '/qa-reference.pdf' && hasReference) path = join(data, qaFilename);
    if (!path) throw failure(404, 'File unavailable.');
    const ext = path.slice(path.lastIndexOf('.'));
    const contents = await safeRead(path, maxSlideBytes).catch(error => {
      if (error.code === 'ENOENT' && slideAllowed && assets !== bundledAssets) {
        return safeRead(join(bundledAssets, slide[1], slide[2] + '.svg'), maxSlideBytes);
      }
      throw error;
    });
    res.writeHead(200, {
      'Content-Type': fileTypes[ext],
      'Cache-Control': slide || ext === '.woff2' ? 'private, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(contents);
  } catch (error) {
    const status = error.status ?? (error.code === 'ENOENT' ? 404 : 500);
    if (status === 500) console.error(error.message);
    if (!res.destroyed) json(res, status, error.status ? { error: error.message } : { error: 'The studio could not complete this operation.' });
  }
}

const requests = new Set();
const server = http.createServer((req, res) => {
  const request = handle(req, res).catch(error => {
    res.destroy();
    console.error('Studio request failed:', error.message);
  });
  requests.add(request);
  void request.then(() => requests.delete(request));
});

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(retireTimer);
  sessions.close();
  const closed = new Promise(resolve => server.close(resolve));
  const drain = setTimeout(() => server.closeAllConnections(), 2000).unref();
  const results = await Promise.allSettled([closed, stopWatcher(), retirement, ...requests]);
  clearTimeout(drain);
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('Studio shutdown:', result.reason.message);
      process.exitCode = 1;
    }
  }
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
const port = Number(process.env.STUDIO_PORT ?? 41738);
server.once('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'Another process is using the studio port.' : error.message);
  process.exitCode = 1;
  void shutdown();
});
server.listen(port, host, () => {
  console.log(edition.name + '  http://' + host + ':' + server.address().port);
  sessions.started();
});
