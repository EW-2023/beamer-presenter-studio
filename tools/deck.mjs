import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile, readdir, rename, rm, mkdir, mkdtemp, lstat, realpath, link, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { watch } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { hasScriptIds, parseScript } from './script-format.mjs';
import { edition } from './edition.mjs';
import { hasFrameIds, sourceFrames, stripComments, titleMarkup, titleText } from './frame-source.mjs';
import { bindStableFrames, validateScriptLinks } from './presenter-identity.mjs';
import { exportPage, maxSlideBytes } from './slide-export.mjs';
import { receiptName, revisionId, stagingName } from './revision-cache.mjs';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const execute = promisify(execFile);
export const bundledAssets = join(root, 'assets');
export const storage = process.env.STUDIO_ISOLATE_ASSETS === '1' ? join(bundledAssets, 'live-sync') : bundledAssets;
const config = join(root, 'data', 'Frame_Map.json');
const sourceRoot = join(root, 'source');
export async function scriptLocation() {
  return resolve(root, edition.script);
}
const toolsRunning = new Set();
const terminations = new WeakMap();
let stopping = false;

async function terminate(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    const taskkill = join(process.env.SystemRoot, 'System32', 'taskkill.exe');
    try {
      await execute(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 4000 });
      return;
    } catch (error) {
      if (child.exitCode === null && child.signalCode === null) {
        console.error('Could not stop the compiler process tree:', error.message);
      }
    }
  }
  if (child.exitCode === null && child.signalCode === null) child.kill();
}

function stopTool(child) {
  if (!terminations.has(child)) terminations.set(child, terminate(child));
  return terminations.get(child);
}

async function tool(command, args, cwd = root) {
  if (stopping) throw new Error('The studio is shutting down.');
  const run = execute(command, args, {
    cwd, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, openout_any: 'p', TEXMFOUTPUT: cwd,
      TEXMFVAR: join(cwd, '.texmf-var'), VARTEXFONTS: join(cwd, '.texmf-var', 'fonts') },
  });
  const child = run.child;
  toolsRunning.add(child);
  const timeout = setTimeout(() => { void stopTool(child); }, 120000).unref();
  try { return await run; }
  finally { clearTimeout(timeout); toolsRunning.delete(child); }
}

export async function atomicWrite(path, bytes, guard = async () => {}) {
  const temp = join(dirname(path), '.' + basename(path) + '.' + randomUUID() + '.tmp');
  try {
    const file = await open(temp, 'wx');
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await guard();
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

export { sourceFrames, titleMarkup, titleText } from './frame-source.mjs';

function pdfRanges(nav, count) {
  const ranges = [...nav.matchAll(/\\beamer@framepages\s*\{(\d+)\}\s*\{(\d+)\}/g)]
    .map(match => match.slice(1).map(Number));
  let start = 1;
  for (const [from, to] of ranges) {
    if (from !== start || to < from) throw new Error('The Beamer overlay map is discontinuous.');
    start = to + 1;
  }
  if (start !== count + 1) throw new Error('The Beamer overlay map does not cover all ' + count + ' PDF pages.');
  return ranges;
}

function similarBody(frame, binding) {
  if (frame.label || binding.label || !frame.terms?.length || !binding.terms?.length) return false;
  const old = new Set(binding.terms);
  const common = frame.terms.filter(term => old.has(term)).length;
  return common >= 5 && common / Math.max(frame.terms.length, old.size) >= 0.75;
}

export function boundFrames(tex, configured, previous, scriptFrames = {}) {
  if (!Array.isArray(configured) || configured.some(frame => !/^f\d{2,}$/.test(frame?.id) ||
      typeof frame.title !== 'string' ||
      (frame.confirmedBody !== undefined && !/^[a-f0-9]{64}$/.test(frame.confirmedBody))) ||
      new Set(configured.map(frame => frame.id)).size !== configured.length) {
    throw new Error('Review the stable frame identifiers in data/Frame_Map.json.');
  }
  const frames = sourceFrames(tex);
  if (previous?.stableIds || frames.some(frame => frame.sourceId) ||
      Object.values(scriptFrames).some(section => section.sectionId)) {
    return bindStableFrames(frames, configured, previous, scriptFrames);
  }
  const catalog = new Map(configured.map(binding => {
    return [binding.id, { ...binding }];
  }));
  for (const [id, script] of Object.entries(scriptFrames)) {
    if (!catalog.has(id) && /^f\d{2,}$/.test(id)) catalog.set(id, { id, title: script.title });
  }
  for (const frame of previous?.identities ?? []) {
    // A confirmed title can resolve a previously unmatched frame on the next build.
    if (frame.id.startsWith('u') && !frame.label && configured.some(binding => !binding.label && binding.title === frame.title)) continue;
    catalog.set(frame.id, { ...catalog.get(frame.id), ...frame });
  }

  const titles = new Map();
  for (const frame of frames) {
    const title = titleText(frame.title);
    titles.set(title, (titles.get(title) ?? 0) + 1);
  }
  const active = new Set(previous?.frames?.map(frame => frame.id) ?? []);
  const used = new Set();
  const duplicateLabel = frame => frame.label && frames.filter(other => other.label === frame.label).length !== 1;
  function select(index, binding) {
    frames[index].id = binding.id;
    frames[index].group = frames[index].section || configured.find(frame => frame.id === binding.id)?.group;
    used.add(binding.id);
  }
  function uniquePass(find) {
    const candidates = frames.map((frame, index) => frame.id || duplicateLabel(frame) ? null : find(frame, index))
      .map(matches => {
        if (matches?.length === 1) return matches[0];
        const current = matches?.filter(binding => active.has(binding.id));
        return current?.length === 1 ? current[0] : null;
      });
    for (const [index, binding] of candidates.entries()) {
      if (binding && !used.has(binding.id) && candidates.filter(match => match?.id === binding.id).length === 1) {
        select(index, binding);
      }
    }
  }
  uniquePass(frame => {
    const explicit = configured.filter(binding => frame.label && binding.label === frame.label);
    if (explicit.length) return explicit;
    if (/^f\d{2,}$/.test(frame.label)) return [{ ...catalog.get(frame.label), id: frame.label }];
    if (!frame.label) return [];
    const existing = [...catalog.values()].filter(binding => binding.label === frame.label);
    const scriptId = 'label:' + frame.label;
    return existing.length ? existing : Object.hasOwn(scriptFrames, scriptId) ? [{ id: scriptId }] : [];
  });
  const compatible = (frame, binding) => !used.has(binding.id) &&
    (!frame.label || !binding.label || frame.label === binding.label);
  // An explicitly verified source body can repair a previously unresolved match.
  // Apply it before automatic body reconciliation, which may know the provisional ID.
  uniquePass(frame => configured.filter(binding => binding.confirmedBody === frame.body && compatible(frame, binding)));
  const sameBody = (frame, binding) => binding.body && (frame.body === binding.body || frame.previousBody === binding.body ||
    binding.bodyHistory?.includes(frame.body));
  // Exact structural evidence is independent of the editable title.
  const structural = frame => [...catalog.values()].filter(binding => sameBody(frame, binding) && compatible(frame, binding));
  uniquePass(frame => structural(frame).filter(binding => frame.title === binding.title));
  uniquePass(structural);
  uniquePass(frame => {
    const title = titleText(frame.title);
    if (!title || titles.get(title) !== 1) return [];
    // Bootstrap legacy numbered sections from a unique matching title only.
    // A title previously bound to a structural identity cannot reassign that script.
    return [...catalog.values()].filter(binding => !binding.body && binding.title &&
      titleText(binding.title) === title && compatible(frame, binding));
  });

  const priorFrames = previous?.frames ?? [];
  const priorPositions = new Map(priorFrames.map((frame, index) => [frame.id, index]));
  function hasAnchor(index, previousIndex, offset) {
    const anchor = frames[index + offset]?.id;
    return Boolean(anchor) && anchor === priorFrames[previousIndex + offset]?.id;
  }
  // A simultaneous title and body edit needs two surviving neighbours and
  // substantial overlap with the prior body. Position or title alone is insufficient.
  uniquePass((frame, index) => [...catalog.values()].filter(binding => {
    const before = priorPositions.get(binding.id);
    return compatible(frame, binding) && similarBody(frame, binding) &&
      hasAnchor(index, before, -1) && hasAnchor(index, before, 1);
  }));
  uniquePass((frame, index) => {
    if (!frame.title || frames.filter(other => other.title === frame.title).length !== 1) return [];
    return [...catalog.values()].filter(binding => {
      const before = priorPositions.get(binding.id);
      const adjacentAnchor = [-1, 1].some(delta => hasAnchor(index, before, delta));
      return adjacentAnchor && compatible(frame, binding) && binding.title === frame.title && similarBody(frame, binding);
    });
  });

  uniquePass(frame => frame.label ? [{ id: 'label:' + frame.label }] : []);

  // Unresolved slides get their own identities and can never acquire a numbered script by position.
  for (const [index, frame] of frames.entries()) {
    if (frame.id) continue;
    const stem = 'u' + hash(JSON.stringify([frame.title, frame.label, frame.body])).slice(0, 24);
    let id = stem;
    for (let suffix = 2; used.has(id) || catalog.has(id); suffix++) id = stem + '-' + suffix;
    select(index, { id });
  }
  for (const frame of frames) {
    const last = catalog.get(frame.id);
    catalog.set(frame.id, { ...frame, previousBody: frame.previousBody,
      bodyHistory: [...new Set([last?.body, ...(last?.bodyHistory ?? [])].filter(body => body && body !== frame.body))].slice(0, 4) });
  }
  return { frames, identities: [...catalog.values()] };
}

async function available(path) {
  try { return (await lstat(path)).isFile(); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function inside(directory, path) {
  const remainder = relative(directory, path);
  return remainder && !isAbsolute(remainder) && !/^\.\.(?:[/\\]|$)/.test(remainder);
}

const documentInput = /\\(input|include)\s*\{([^{}\\]+)\}|\\(input)\s+([^\s{}\\#%]+)/g;
const dependencyInput = /\\(includegraphics|pgfimage|pgfdeclareimage|bibliography|addbibresource|bibliographystyle|usepackage|RequirePackage|documentclass|LoadClass(?:WithOptions)?|usetheme|usecolortheme|usefonttheme|useinnertheme|useoutertheme)\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}\\]+)\}/g;
const themes = { usetheme: 'theme', usecolortheme: 'colortheme', usefonttheme: 'fonttheme',
  useinnertheme: 'innertheme', useoutertheme: 'outertheme' };
const fonts = /\\(?:setmainfont|setsansfont|setmonofont|setmathfont|newfontfamily\s*\\\w+)\s*(?:\[([^\]]*)\]\s*)?\{([^{}\\]+)\}\s*(?:\[([^\]]*)\])?/g;

async function discoverBeamer() {
  if (!(await lstat(sourceRoot)).isDirectory() || await realpath(sourceRoot) !== sourceRoot) {
    throw new Error('Use the regular source directory inside this studio.');
  }
  const preferred = join(sourceRoot, 'presentation.tex');
  const candidates = [];
  for (const file of await readdir(sourceRoot, { withFileTypes: true })) {
    if (!file.isFile() || !/\.tex$/i.test(file.name)) continue;
    const path = join(sourceRoot, file.name);
    const content = stripComments(await readFile(path, 'utf8'));
    const doc = /\\documentclass\s*(?:\[[^\]]*\]\s*)?\{([\w.-]+)\}/.exec(content)?.[1];
    if (!doc || !/\\begin\s*\{document\}/.test(content)) continue;
    const localClass = join(sourceRoot, doc + '.cls');
    if (doc === 'beamer' || (await available(localClass) &&
        /\\LoadClass(?:WithOptions)?\s*(?:\[[^\]]*\]\s*)?\{beamer\}/.test(await readFile(localClass, 'utf8')))) {
      candidates.push(path);
    }
  }
  if (candidates.includes(preferred)) return preferred;
  if (candidates.length === 1) return candidates[0];
  throw new Error(candidates.length ? 'Several Beamer main files were found. Name the intended main file presentation.tex.' :
    'Place a Beamer main document in the source directory.');
}

async function sourceProfile() {

  const active = await discoverBeamer();
  const base = dirname(active);
  const origin = sourceRoot;
  const authorized = await realpath(origin);
  const files = new Set([active]);
  const known = await readGeneratedJson(join(storage, 'inputs.json'));
  for (const input of Array.isArray(known) ? known : []) {
    if (typeof input !== 'string') continue;
    // Accept old records, but keep new records portable across installations.
    const file = resolve(origin, input);
    if (inside(origin, file) && await available(file)) files.add(file);
  }
  const snapshots = new Map();
  const graphicsPaths = new Set([base]);
  for (const file of files) {
    if (!inside(authorized, await realpath(file))) throw new Error('A Beamer input resolves outside the source tree.');
    const bytes = await readFile(file);
    snapshots.set(file, bytes);
    if (!['.tex', '.sty', '.cls', '.tikz'].includes(extname(file).toLowerCase())) continue;
    const tex = stripComments(bytes.toString('utf8'));
    for (const [, paths] of tex.matchAll(/\\graphicspath\s*\{((?:\s*\{[^{}\\]+\}\s*)+)\}/g)) {
      for (const [, entry] of paths.matchAll(/\{([^{}]+)\}/g)) graphicsPaths.add(resolve(base, entry.trim()));
    }
    for (const match of [...tex.matchAll(documentInput), ...tex.matchAll(dependencyInput)]) {
      const [, bracedCommand, bracedName, bareCommand, bareName] = match;
      const command = bracedCommand ?? bareCommand;
      const argumentName = bracedName ?? bareName;
      const value = command === 'pgfdeclareimage' ? /^\s*\{([^{}\\]+)\}/.exec(tex.slice(match.index + match[0].length))?.[1] : argumentName;
      if (!value) continue;
      const graphic = ['includegraphics', 'pgfimage', 'pgfdeclareimage'].includes(command);
      const options = ({
        bibliography: ['.bib'],
        addbibresource: ['.bib'],
        bibliographystyle: ['.bst'],
        usepackage: ['.sty'], RequirePackage: ['.sty'], documentclass: ['.cls'],
        LoadClass: ['.cls'], LoadClassWithOptions: ['.cls'],
      })[command] ?? (graphic ? ['.pdf', '.png', '.jpg', '.jpeg', '.eps'] : themes[command] ? ['.sty'] : ['.tex']);
      const locations = graphic ? graphicsPaths : [base];
      const names = themes[command] ? value.trim().split(/\s+/) :
        ['bibliography', 'usepackage', 'RequirePackage'].includes(command) ? value.split(',') : [value];
      for (const name of names) {
        const clean = themes[command] ? 'beamer' + themes[command] + name : name.trim();
        for (const location of locations) {
          const path = resolve(location, clean);
          if (isAbsolute(clean) || !inside(origin, path)) {
            throw new Error('Use a project-relative Beamer dependency inside the source tree: ' + clean);
          }
          for (const candidate of extname(path) ? [path] : [path, ...options.map(ext => path + ext)]) {
            if (await available(candidate)) files.add(candidate);
          }
        }
      }
    }
    for (const [, leading, main, trailing] of tex.matchAll(fonts)) {
      const options = [leading, trailing].filter(Boolean).join(',');
      const prefix = /(?:^|,)\s*Path\s*=\s*\{?([^},]+)\}?/.exec(options)?.[1]?.trim() ?? '';
      const extension = /(?:^|,)\s*Extension\s*=\s*\{?(\.[a-z]+)\}?/i.exec(options)?.[1] ?? '';
      const faces = [...options.matchAll(/(?:^|,)\s*(?:Upright|Bold|Italic|BoldItalic|Slanted|BoldSlanted)Font\s*=\s*\{?([^},]+)\}?/g)]
        .map(match => match[1].trim().replaceAll('*', main));
      for (const face of [main, ...faces]) {
        if (!prefix && !extension && !/\.(?:otf|ttf|ttc|otc)$/i.test(face)) continue;
        const path = resolve(base, prefix, extname(face) ? face : face + extension);
        if (isAbsolute(prefix) || isAbsolute(face) || !inside(origin, path)) throw new Error('Keep local font files within the Beamer source tree.');
        if (await available(path)) files.add(path);
      }
    }
  }
  const bindings = edition.standalone ? Buffer.from('[]') : await readFile(config);
  const dependencies = [...snapshots].filter(([path]) => path !== active)
    .map(([path, bytes]) => [relative(base, path), hash(bytes)]).sort(([a], [b]) => a.localeCompare(b));
  // Only association changes affect slide publication. Editing a speaking
  // passage or Markdown heading is handled by script synchronisation alone.
  let links = null;
  let requiresLinks = published?.stableIds || [...snapshots].some(([path, bytes]) =>
    /\.tex$/i.test(path) && hasFrameIds(bytes.toString('utf8')));
  try {
    const script = await readFile(await scriptLocation(), 'utf8');
    requiresLinks ||= hasScriptIds(script);
    if (requiresLinks) {
      const { frames } = parseScript(script);
      links = Object.entries(frames).map(([id, section]) => [id, section.sectionId ?? null])
        .sort(([a], [b]) => a.localeCompare(b));
    }
  } catch { if (requiresLinks) links = 'invalid script associations'; }
  const fingerprint = hash(JSON.stringify(['frame-map-v7', hash(bindings), hash(snapshots.get(active)),
    ...dependencies, ...(links === null ? [] : [links])]));
  return { active, base, origin, snapshots, bindings: JSON.parse(bindings), fingerprint };
}

async function readGeneratedJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

function documentForMapping(profile) {
  const inputs = new Set();
  function expand(path) {
    if (inputs.has(path)) throw new Error('Circular local TeX input in the frame declarations.');
    inputs.add(path);
    const text = stripComments(profile.snapshots.get(path).toString('utf8'), { preserveIds: true });
    const expanded = text.replace(documentInput, (match, _bracedCommand, bracedName, _bareCommand, bareName) => {
      const absolute = resolve(profile.base, (bracedName ?? bareName).trim());
      const found = profile.snapshots.has(absolute) ? absolute : absolute + '.tex';
      return profile.snapshots.has(found) ? '\n' + expand(found) + '\n' : match;
    });
    inputs.delete(path);
    return expanded;
  }
  return expand(profile.active);
}

async function readDeck(directory = storage) {
  const deck = await readGeneratedJson(join(directory, 'deck.json'));
  if (typeof deck?.generation !== 'string' || !revisionId.test(deck.generation) ||
      !Number.isSafeInteger(deck.count) || deck.count < 1 ||
      !Array.isArray(deck.size) || deck.size.length !== 2 ||
      !deck.size.every(value => Number.isFinite(value) && value > 0) ||
      !Array.isArray(deck.frames) || !deck.frames.length ||
      !Array.isArray(deck.identities)) return null;
  let page = 0;
  const ids = new Set();
  for (const frame of deck.frames) {
    if (typeof frame?.id !== 'string' || !frame.id || ids.has(frame.id) ||
        typeof frame.title !== 'string' || typeof frame.text !== 'string' ||
        !Array.isArray(frame.pages) || !frame.pages.length ||
        !frame.pages.every(number => number === ++page)) return null;
    ids.add(frame.id);
  }
  return page === deck.count ? deck : null;
}

async function cachedDeck(directory) {
  const deck = await readDeck(directory);
  if (!deck) return null;
  const slides = join(directory, deck.generation);
  try {
    if (await realpath(slides) !== slides) return null;
    const pages = await Promise.all(Array.from({ length: deck.count }, (_, index) =>
      lstat(join(slides, (index + 1) + '.svg'))));
    if (pages.some(page => !page.isFile() || page.size === 0 || page.size > maxSlideBytes)) return null;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    throw error;
  }
  return deck;
}

let published = null;
export const currentDeck = () => published;
const rebuild = { phase: 'ready', message: '' };
export const deckStatus = () => ({ ...rebuild, generation: published?.generation ?? null });

async function scratchDirectory() {
  const parent = await realpath(tmpdir());
  const path = await mkdtemp(join(parent, 'beamer-studio-'));
  return { path, async clean() {
    if (inside(parent, path) && await realpath(path) === path) await rm(path, { recursive: true, force: true });
  } };
}

async function reusablePages(previous) {
  const reusable = { byHash: new Map(), byPage: new Map() };
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(previous?.generation ?? '')) return reusable;
  for (const parent of new Set([storage, bundledAssets])) {
    const directory = join(parent, previous.generation);
    try {
      if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) continue;
      for (const file of await readdir(directory, { withFileTypes: true })) {
        if (file.isFile() && /^[1-9]\d*\.svg$/.test(file.name)) {
          const path = join(directory, file.name);
          const fingerprint = hash(await readFile(path));
          reusable.byHash.set(fingerprint, path);
          reusable.byPage.set(Number.parseInt(file.name, 10), fingerprint);
        }
      }
    } catch { /* Vector export still works without a reusable generation. */ }
  }
  return reusable;
}

// The destination is a fresh, unpublished generation. Link verified identical
// bytes first so unchanged slides need no temporary file or durable rewrite.
async function storeVector(path, bytes, prior) {
  if (prior) {
    try { await link(prior, path); return; }
    catch { /* A retired file or a filesystem without hard links needs a copy. */ }
  }
  await atomicWrite(path, bytes);
}

async function createAssets({ pdf, nav, tex, profile, generation, directory, previous, renderDir }) {
  await copyFile(pdf, join(renderDir, 'deck.pdf'));
  const { stdout } = await tool('pdftotext', ['-enc', 'UTF-8', '-layout', 'deck.pdf', '-'], renderDir);
  const pages = stdout.split('\f');
  if (!pages.length || pages.pop()?.trim() || !pages.length) {
    throw new Error('The PDF text extractor could not determine the page boundaries.');
  }
  const count = pages.length;
  const ranges = pdfRanges(await readFile(nav, 'utf8'), count);
  let scriptFrames = {};
  let rawScript = '';
  try {
    rawScript = await readFile(await scriptLocation(), 'utf8');
    scriptFrames = parseScript(rawScript).frames;
  }
  catch (error) {
    if (previous?.stableIds || hasFrameIds(tex) || hasScriptIds(rawScript)) throw error;
  }
  const mapping = boundFrames(tex, profile.bindings, previous, scriptFrames);
  if (ranges.length !== mapping.frames.length) {
    throw new Error('The compiled frame ranges differ from the source declarations. Check conditional, included or repeated frames.');
  }
  const sizes = Array(count);
  const reusable = await reusablePages(previous);
  const fingerprints = Array(count);
  let cursor = 1;
  let exportError;
  await Promise.all(Array.from({ length: 4 }, async () => {
    try {
      while (!exportError && cursor <= count) {
        const page = cursor++;
        const path = join(directory, page + '.svg');
        const { bytes, size } = await exportPage(tool, renderDir, page);
        sizes[page - 1] = size;
        const fingerprint = hash(bytes);
        fingerprints[page - 1] = fingerprint;
        await storeVector(path, bytes, reusable.byHash.get(fingerprint));
      }
    } catch (error) { exportError ??= error; }
  }));
  if (exportError) throw exportError;
  const size = sizes[0];
  // The SVG and PDF text exporters round the same page box differently.
  if (sizes.some(box => box.some((value, i) => Math.abs(value - size[i]) > 0.002))) {
    throw new Error('The deck contains mixed page sizes. Review the compiled Beamer output.');
  }
  const frames = mapping.frames.map(({ id, title, subtitle, group, scriptId }, i) => {
    const [from, to] = ranges[i];
    const lines = pages.slice(from - 1, to).flatMap(page => page.split('\n')).map(line => line.trim()).filter(Boolean);
    const displayTitle = titleText(title);
    const displaySubtitle = titleText(subtitle);
    const formattedTitle = titleMarkup(title);
    const formattedSubtitle = titleMarkup(subtitle);
    return { id, ...(scriptId ? { scriptId } : {}), title: displayTitle || 'Untitled frame', titleSource: title,
      titleMarkup: formattedTitle !== displayTitle ? formattedTitle : undefined,
      subtitle: displaySubtitle, subtitleSource: subtitle,
      subtitleMarkup: formattedSubtitle !== displaySubtitle ? formattedSubtitle : undefined,
      group: group ? titleText(group) : undefined,
      pages: Array.from({ length: to - from + 1 }, (_, offset) => from + offset),
      text: [...new Set(lines)].join(' ').replace(/\s+/g, ' ') };
  });
  const unchanged = previous?.count === count && JSON.stringify(previous.frames) === JSON.stringify(frames) &&
    fingerprints.every((fingerprint, i) => reusable.byPage.get(i + 1) === fingerprint);
  return { generation: unchanged ? previous.generation : generation, fingerprint: profile.fingerprint,
    count, size, frames, identities: mapping.identities, ...(mapping.stableIds ? { stableIds: true } : {}) };
}

async function publish({ pdf, nav, tex, profile }) {
  const generation = randomUUID();
  const directory = join(storage, generation);
  await mkdir(directory, { recursive: true });
  let scratch;
  let deck;
  try {
    await atomicWrite(join(directory, stagingName), JSON.stringify({
      kind: 'beamer-studio-building-v1', generation, pid: process.pid,
    }));
    scratch = await scratchDirectory();
    deck = await createAssets({ pdf, nav, tex, profile, generation, directory, previous: published ?? await readDeck(), renderDir: scratch.path });
    if (deck.generation === generation) {
      await atomicWrite(join(directory, receiptName),
        JSON.stringify({ kind: 'beamer-studio-svg-v1', generation, count: deck.count, created: Date.now() }));
    }
    await rm(join(directory, stagingName));
    await atomicWrite(join(storage, 'deck.json'), JSON.stringify(deck, null, 2) + '\n', async () => {
      if ((await sourceProfile()).fingerprint !== profile.fingerprint) {
        throw Object.assign(new Error('The Beamer source changed during the build.'), { superseded: true });
      }
      if (deck.stableIds) {
        const scripts = parseScript(await readFile(await scriptLocation(), 'utf8')).frames;
        try { validateScriptLinks(scripts, deck, true); }
        catch (error) { error.superseded = true; throw error; }
      }
    });
    if (deck.generation !== generation && inside(storage, directory)) await rm(directory, { recursive: true, force: true });
  } catch (error) {
    // This is a newly created UUID directory, scoped to the application assets.
    if (inside(storage, directory)) await rm(directory, { recursive: true, force: true });
    throw error;
  } finally { await scratch?.clean(); }
  published = deck;
  return deck;
}

function formatError(error) {
  const log = [error.stdout, error.stderr].filter(Boolean).join('\n').split(/\r?\n/);
  const issue = log.find(line => /(?:^! |\.tex:\d+:|Error:)/.test(line)) ??
    log.find(line => /^kpathsea:(?! Running\b)/.test(line));
  return (issue ?? error.message.split(/\r?\n/, 1)[0]).slice(0, 420);
}

async function compile(profile) {
  const tex = documentForMapping(profile);
  const defaultEngine = edition.standalone ? 'pdflatex' : 'xelatex';
  const directive = /^\s*%\s*!\s*TeX\s+program\s*=\s*(\w+)\s*$/im.exec(
    profile.snapshots.get(profile.active).toString('utf8').split('\n').slice(0, 15).join('\n'))?.[1];
  const engine = directive?.toLowerCase() || defaultEngine;
  if (!['pdflatex', 'xelatex', 'lualatex'].includes(engine)) throw new Error('Select pdflatex, xelatex or lualatex in the TeX program directive.');
  const scratch = await scratchDirectory();
  const work = scratch.path;
  const mirror = join(work, 'mirror');
  const origin = profile.origin;
  try {
    for (const [path, bytes] of profile.snapshots) {
      if (!inside(origin, path)) throw new Error('A source dependency falls outside the configured source tree.');
      const copy = join(mirror, relative(origin, path));
      await mkdir(dirname(copy), { recursive: true });
      // Private scratch inputs are consumed only after the mirror is complete.
      await writeFile(copy, bytes, { flag: 'wx' });
    }
    const target = join(mirror, relative(origin, profile.active));
    const cwd = dirname(target);
    const args = ['-no-shell-escape', '-recorder', '-halt-on-error', '-file-line-error',
      '-interaction=nonstopmode', '-jobname=studio-deck', basename(target)];
    // Beamer's frame totals and navigation data require two passes.
    await tool(engine, args, cwd);
    const base = join(cwd, 'studio-deck');
    const auxiliary = await readFile(base + '.aux', 'utf8');
    const biblatex = await available(base + '.bcf');
    if (biblatex || /\\bibdata\{/.test(auxiliary)) {
      await tool(biblatex ? 'biber' : 'bibtex', ['studio-deck'], cwd);
      await tool(engine, args, cwd);
    }
    await tool(engine, args, cwd);
    const recorder = await readFile(base + '.fls', 'utf8');
    const inputs = new Set();
    for (const match of recorder.matchAll(/^INPUT (.+)\r?$/gm)) {
      const path = resolve(cwd, match[1].trim());
      if (inside(mirror, path)) {
        const original = join(origin, relative(mirror, path));
        if (profile.snapshots.has(original)) inputs.add(original);
      }
    }
    Object.assign(rebuild, { phase: 'validating', message: 'Validating the compiled slides and frame associations.' });
    const result = await publish({ pdf: base + '.pdf', nav: base + '.nav', tex, profile });
    await atomicWrite(join(storage, 'inputs.json'), JSON.stringify([...inputs].map(input => relative(origin, input))));
    return result;
  } finally {
    await scratch.clean();
  }
}

let afterPublish;
let attempted = null;
let inspection;
let trigger = false;
let pending = null;
let debounce;
let watchTimer;
const watchers = new Map();
let watchedFiles = new Set();

function queueCheck() {
  if (stopping) return;
  clearTimeout(debounce);
  debounce = setTimeout(() => { void inspect(); }, 250);
  debounce.unref();
}

function watchInputs(profile) {
  watchedFiles = new Set([config, ...profile.snapshots.keys()].filter(Boolean).map(path => path.toLowerCase()));
  const directories = new Set([...(edition.standalone ? [] : [dirname(config)]), profile.base, ...[...profile.snapshots.keys()].map(dirname)]);
  for (const [path, watcher] of watchers) {
    if (!directories.has(path)) { watcher.close(); watchers.delete(path); }
  }
  for (const path of directories) {
    if (watchers.has(path)) continue;
    try {
      const watcher = watch(path, { persistent: false }, (_event, name) => {
        if (!name || watchedFiles.has(join(path, name).toLowerCase())) queueCheck();
      });
      watcher.on('error', () => { watcher.close(); watchers.delete(path); });
      watchers.set(path, watcher);
    } catch { /* The content check below covers unavailable filesystem notifications. */ }
  }
}

export function requestRebuild() {
  if (stopping) return;
  trigger = true;
  void inspect();
}

function inspect() {
  if (!stopping) inspection ??= inspectSource().finally(() => {
    inspection = undefined;
    if (trigger) queueCheck();
  });
  return inspection;
}

async function inspectSource() {
  try {
    const profile = await sourceProfile();
    if (stopping) return;
    watchInputs(profile);
    const manual = trigger;
    trigger = false;
    if (profile.fingerprint !== attempted) attempted = null;
    if (!manual && (profile.fingerprint === published?.fingerprint || profile.fingerprint === attempted)) {
      pending = null;
      if (profile.fingerprint === published?.fingerprint) Object.assign(rebuild, { phase: 'ready', message: '' });
      return;
    }
    if (!manual && pending !== profile.fingerprint) {
      pending = profile.fingerprint;
      Object.assign(rebuild, { phase: 'pending', message: 'Beamer source changed. Waiting for the save to settle.' });
      queueCheck();
      return;
    }
    pending = null;
    attempted = profile.fingerprint;
    Object.assign(rebuild, { phase: 'building', message: 'Rebuilding Beamer slides…' });
    await compile(profile);
    Object.assign(rebuild, { phase: 'ready', message: '' });
    afterPublish?.();
  } catch (error) {
    if (stopping) return;
    if (error.superseded) {
      attempted = null;
      Object.assign(rebuild, { phase: 'pending', message: 'A newer Beamer save is waiting to build.' });
      queueCheck();
    } else Object.assign(rebuild, { phase: 'error', message: formatError(error) });
  }
}

export async function startWatcher(onPublish) {
  await mkdir(storage, { recursive: true });
  published = await cachedDeck(storage);
  if (!published && storage !== bundledAssets) published = await cachedDeck(bundledAssets);
  if (!published) await rebuildNow();
  Object.assign(rebuild, { phase: 'pending', message: 'Checking Beamer source.' });
  await inspect();
  afterPublish = onPublish;
  if (rebuild.phase === 'pending') queueCheck();
  watchTimer = setInterval(() => { void inspect(); }, 2000).unref();
  return published;
}

export async function rebuildNow() {
  return compile(await sourceProfile());
}

export async function stopWatcher() {
  stopping = true;
  clearTimeout(debounce);
  clearInterval(watchTimer);
  for (const watcher of watchers.values()) watcher.close();
  watchers.clear();
  await Promise.all([...toolsRunning].map(stopTool));
  await inspection;
}

