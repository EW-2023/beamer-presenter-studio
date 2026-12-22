
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { edition } from '../tools/edition.mjs';
import { inactiveAfter, receiptName, revisionId } from '../tools/revision-cache.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const browserPath = process.env.STUDIO_BROWSER_PATH;
const modulePath = process.env.STUDIO_PLAYWRIGHT_MODULE;
const preparationRun = process.env.STUDIO_LIFECYCLE_BROWSER === 'preparation';
const annotationRun = process.env.STUDIO_LIFECYCLE_BROWSER === 'annotations';
const inactiveRun = process.env.STUDIO_LIFECYCLE_BROWSER === 'inactive';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const first = 'f-primary';
const second = 'f-secondary';
const scriptId = 's-00000000-0000-4000-8000-000000000001';
const orphanId = 's-00000000-0000-4000-8000-000000000002';
const body = 'Original script with $v_F$, $\\mathbbm{1}_A$ and <fmt b=1 h=sage>emphasis</fmt>.';
const markdown = '## Frame 1 - Authored title [1:05]\n<!-- presenter-script-id: ' + scriptId + ' frame: ' + first +
  ' -->\n\n' + body + '\n\n## Frame 2 - Preserved script [0:25]\n<!-- presenter-script-id: ' + orphanId + ' frame: ' + second +
  ' -->\n\nKeep this removed-frame script.\n';
const userGraphic = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path d="M0 0h2v2z"/></svg>';
const frame = (id, title, contents) => [
  '% presenter-frame-id: ' + id, '\\begin{frame}{' + title + '}', contents, '\\end{frame}',
].join('\n');
function presentation({ theme = 'Madrid', ratio = '169', order = [first, second], title = 'Original slide', overlays = true,
  revised = false, secondRule = false }) {
  const frames = {
    [first]: frame(first, title, (revised ? 'Revised mathematics: $v_F(x)^2$ and \\textcolor{red}{new text}.' :
      'First content: $\\term$ and \\rule{1em}{1ex}.') + (overlays ? '\n\\pause Original reveal.' : '')),
    [second]: frame(second, 'Other slide', 'A second frame.' + (secondRule ? '\\par\\rule{1em}{1ex}' : '')),
    'f-extra': frame('f-extra', 'Inserted slide', 'A new frame with $x_2^3$.'),
    'f-replacement': frame('f-replacement', title, 'Independent content with a reused title.'),
  };
  return [
    '% !TeX program = pdflatex', '\\documentclass[aspectratio=' + ratio + ']{beamer}', '\\usepackage{amsfonts}',
    '\\usetheme{' + theme + '}', '\\usecolortheme{seahorse}', '\\usefonttheme{professionalfonts}',
    '\\input{support}', '\\begin{document}', ...order.map(id => frames[id]), '\\end{document}',
  ].join('\n');
}
async function until(action, description, ms = 35_000) {
  const deadline = Date.now() + ms;
  do {
    const result = await action();
    if (result) return result;
    await delay(200);
  } while (Date.now() < deadline);
  throw new Error('Timed out: ' + description);
}
async function sparePort() {
  const socket = createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}
async function start(app, cwd) {
  const port = await sparePort();
  const origin = 'http://127.0.0.1:' + port;
  const launcher = join(app, 'Launch Presenter Studio.cmd');
  const child = spawn('cmd.exe', ['/d', '/c', 'call', '"' + launcher + '"'], {
    cwd, env: { ...process.env, STUDIO_PORT: String(port), STUDIO_NO_BROWSER: '1' },
    windowsHide: true, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  const get = path => fetch(origin + path, { signal: AbortSignal.timeout(3_000) });
  await until(async () => {
    if (child.exitCode && child.exitCode !== 0) throw new Error(output);
    if (!output.includes(origin)) return false;
    const response = await get('/api/identity').catch(() => null);
    if (!response?.ok) return false;
    const identity = await response.json();
    assert.equal(identity.instance, hash(app.toLowerCase()));
    assert.equal(identity.revisionRetirement, true);
    return true;
  }, 'normal launcher from a different directory');
  return { origin, get, json: async path => (await get(path)).json() };
}
async function inventory(assets) {
  const directories = (await readdir(assets, { withFileTypes: true })).filter(item => item.isDirectory() && revisionId.test(item.name));
  let svg = 0;
  let bytes = 0;
  for (const dir of directories) {
    for (const name of await readdir(join(assets, dir.name))) {
      if (!/^\d+\.svg$/.test(name)) continue;
      try { bytes += (await lstat(join(assets, dir.name, name))).size; svg++; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  return { revisions: directories.length, svg, bytes };
}
async function waitForRelease(service, assets) {
  await until(async () => {
    if (await service.get('/api/identity').catch(() => null)) return false;
    return lstat(join(assets, '.studio-writer')).then(() => false, error => {
      if (error.code !== 'ENOENT') throw error;
      return true;
    });
  }, 'normal release of port and writer lock', 75_000);
}
function imageGeneration(page, selector, generation) {
  return page.waitForFunction(({ selector, generation }) => [...document.querySelectorAll(selector)].some(image =>
    image.src.includes('/' + generation + '/') && image.complete && image.naturalWidth > 0), { selector, generation });
}

async function checkPreparation(page, service, app) {
  const path = join(app, 'data', 'Preparation.json');
  await page.locator('#open-notes').click();
  await page.locator('[data-note="private"]').click();
  await page.locator('#edit-note').click();
  const editor = page.locator('#note-editor');
  const save = page.locator('#save-notes');
  const original = await editor.inputValue();
  assert.equal(original, 'Private notes.');
  await editor.fill('Draft');
  assert.ok(await save.isEnabled());
  await editor.fill(original);
  assert.ok(await save.isDisabled());
  await editor.fill('New private note');
  await save.click();
  await page.locator('#notes-status', { hasText: 'Saved to file' }).waitFor();
  const saved = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(saved.frames[first].private, 'New private note');
  await editor.fill('Keep this draft');
  await writeFile(path, Buffer.from([0xff]));
  await until(async () => (await service.json('/api/status')).revisions.notes.error?.includes('UTF-8'), 'invalid notes encoding');
  saved.frames[first].private = 'External version';
  await writeFile(path, JSON.stringify(saved));
  const review = page.locator('#notes-status button');
  await review.focus();
  const nextPoll = () => page.waitForResponse(response => response.url() === service.origin + '/api/status');
  await nextPoll();
  await nextPoll();
  assert.ok(await review.evaluate(button => button === document.activeElement));
  await review.click();
  await page.locator('#keep-local').click();
  assert.equal(await editor.inputValue(), 'Keep this draft');
  assert.ok(await save.isEnabled());
  assert.equal((await service.json('/api/notes')).content.frames[first].private, 'External version');
}

test(preparationRun ? 'normal launcher preserves draft and Review focus across status polls' :
  'normal launcher keeps a live presentation pinned, publishes the replacement, and retires released slides', {
  skip: process.platform !== 'win32' || (!preparationRun && !annotationRun && !inactiveRun && process.env.STUDIO_LIFECYCLE_BROWSER !== '1') || !browserPath,
  timeout: inactiveAfter + 335_000,
}, async t => {
  const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'studio lifecycle \u00e9 '));
  const app = join(temp, 'Presenter copy');
  const tex = resolve(app, edition.source ?? 'source/presentation.tex');
  const md = resolve(app, edition.externalScript ?? edition.script);
  const sources = dirname(tex);
  const assets = join(app, 'assets');
  const preparation = { frames: { [first]: { private: 'Private notes.', pronunciation: 'Pronounce this.', annotation: 'Rehearse this.' },
    [second]: { private: 'Notes for removed frame.', pronunciation: '', annotation: '' } }, questions: [] };
  const seed = randomUUID();
  let service;
  let browser;
  let ownedTemp = temp;
  try {
    await mkdir(sources, { recursive: true });
    await Promise.all(['tools', 'web', 'Launch Presenter Studio.cmd'].map(name => cp(join(root, name), join(app, name), { recursive: true })));
    await mkdir(join(app, 'data'));
    await mkdir(join(assets, seed), { recursive: true });
    await writeFile(join(app, 'data', 'Frame_Map.json'), '[]');
    await writeFile(join(app, 'data', 'Preparation.json'), JSON.stringify(preparation));
    await writeFile(join(assets, 'deck.json'), JSON.stringify({ generation: seed, size: [640, 360], count: 1, frames: [
      { id: 'f-initial', title: 'Seed', pages: [1], text: '' },
    ], identities: [] }));
    await writeFile(join(assets, seed, '1.svg'), userGraphic);
    await writeFile(join(assets, seed, receiptName), JSON.stringify({ kind: 'beamer-studio-svg-v1', generation: seed, count: 1, created: Date.now() }));
    await writeFile(join(sources, 'diagram.svg'), userGraphic);
    await writeFile(join(sources, 'support.tex'), '\\newcommand{\\term}{\\mathbb{A}_1}');
    await writeFile(join(sources, 'beamerthemeLocalStudio.sty'), '\\setbeamertemplate{footline}{\\hfill Local footer\\hspace{1em}}');
    await writeFile(md, markdown);
    await writeFile(tex, presentation({}));
    service = await start(app, temp);
    browser = await chromium.launch({ executablePath: browserPath, headless: !inactiveRun,
      ignoreDefaultArgs: inactiveRun
        ? ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
        : undefined });
    const context = await browser.newContext({ viewport: inactiveRun ? null : { width: 1510, height: 950 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(service.origin);
    const latest = () => service.json('/api/deck');
    const ready = (old, description) => until(async () => {
      const deck = (await service.json('/api/status')).deck;
      if (deck.phase === 'error') throw new Error(description + ': ' + deck.message);
      return deck.phase === 'ready' && deck.generation !== old && latest();
    }, description, 65_000);
    const initial = await ready(seed, 'initial build');
    const activeSlide = '.stage-image:not([hidden])';
    const projectedSlide = '#front:not([hidden]), #back:not([hidden])';
    await imageGeneration(page, activeSlide, initial.generation);
    if (preparationRun) {
      await checkPreparation(page, service, app);
      return;
    }
    const original = await inventory(assets);
    assert.deepEqual(initial.frames.map(item => [item.id, item.pages]), [[first, [1, 2]], [second, [3]]]);
    assert.equal(initial.frames[0].scriptId, scriptId);
    await page.locator('#timer-toggle').click();
    await page.locator('#open-presenter').click();
    const popup = context.waitForEvent('page');
    await page.locator(inactiveRun ? '#audience-window' : '#audience-tab').click();
    let audience = await popup;
    await imageGeneration(audience, projectedSlide, initial.generation);
    assert.equal(await audience.locator('body > :not(img, svg#audience-annotations)').count(), 0);
    await page.locator('#next-page').click();
    await audience.waitForFunction(() => [...document.querySelectorAll('img:not([hidden])')].some(img => img.src.endsWith('/2.svg')));
    await page.locator('#audience-black').click();
    await audience.locator('img:visible').first().waitFor({ state: 'hidden' });
    const audienceUrl = audience.url();
    await audience.close();
    if (inactiveRun) {
      await page.locator('#audience-status').click();
      const reopened = context.waitForEvent('page');
      await page.locator('#audience-window').click();
      audience = await reopened;
      assert.equal(audience.url(), audienceUrl);
    } else {
      audience = await context.newPage();
      await audience.goto(audienceUrl);
    }
    await page.getByText('Audience black', { exact: true }).waitFor();
    await page.locator('#audience-black').click();
    await imageGeneration(audience, projectedSlide, initial.generation);
    await audience.locator('img:visible').first().click();
    await audience.waitForFunction(() => Boolean(document.fullscreenElement));
    await audience.evaluate(() => document.exitFullscreen());
    await page.bringToFront();
    await page.getByRole('button', { name: 'Public ink', exact: true }).click();
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const annotation = await page.locator('#public-annotation-layer').boundingBox();
    await page.mouse.click(annotation.x + annotation.width * .48, annotation.y + annotation.height * .72);
    const textInput = page.getByLabel('Public annotation text');
    await textInput.fill('Live revision note');
    await textInput.press('Enter');
    const publicMark = audience.getByText('Live revision note', { exact: true });
    await publicMark.waitFor();
    const originalPage = '/slides/' + initial.generation + '/2.svg';
    const originalMarkup = await (await service.get(originalPage)).text();
    let setAudienceWindow;
    if (inactiveRun) {
      const cdp = await context.newCDPSession(audience);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      const privateWindow = await context.newCDPSession(page);
      assert.notEqual(windowId, (await privateWindow.send('Browser.getWindowForTarget')).windowId);
      setAudienceWindow = async windowState => {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState } });
        assert.equal((await cdp.send('Browser.getWindowBounds', { windowId })).bounds.windowState, windowState);
      };
      await setAudienceWindow('minimized');
      await page.bringToFront();
    }
    await writeFile(tex, presentation({ secondRule: true }));
    const compatible = await ready(initial.generation, 'change the other frame only');
    const pinnedAsset = '/slides/' + compatible.generation + '/2.svg';
    assert.equal(await (await service.get(pinnedAsset)).text(), originalMarkup);
    const adopt = async generation => {
      await page.waitForResponse(async response => response.url() === service.origin + '/api/status' &&
        response.ok() && (await response.json()).deck.generation === generation);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.locator('#audience-status').click();
      await page.locator('#review-live-deck').click();
      await page.locator('#apply-live-deck').click();
      await imageGeneration(page, activeSlide, generation);
      if (setAudienceWindow) {
        const lookup = '/api/presentation/' + new URL(audienceUrl).hash.slice(1).split('.')[0];
        await until(() => page.evaluate(async ({ lookup, generation }) => {
          const { snapshot } = await (await fetch(lookup)).json();
          return snapshot?.generation === generation;
        }, { lookup, generation }), 'authoritative revision while the audience window is minimised');
        await setAudienceWindow('normal');
      }
      await imageGeneration(audience, projectedSlide, generation);
    };
    await adopt(compatible.generation);
    await publicMark.waitFor();
    assert.equal((await service.get(pinnedAsset)).status, 200);
    await writeFile(join(sources, 'support.tex'), '\\newcommand{\\term}{\\mathbb{B}_{2}}');
    const dependency = await ready(compatible.generation, 'watch included mathematical macro');
    await writeFile(tex + '.editor-save', presentation({ title: 'Changed title --- same script', order: [second, first, 'f-extra'] }));
    await rename(tex + '.editor-save', tex);
    const insertion = await ready(dependency.generation, 'atomic save, insertion and reordering');
    assert.deepEqual(insertion.frames.map(item => [item.id, item.pages]), [[second, [1]], [first, [2, 3]], ['f-extra', [4]]]);
    await writeFile(tex, presentation({ title: 'Changed title --- same script', theme: 'LocalStudio', ratio: '43',
      order: [first, 'f-extra'], revised: true, overlays: false }));
    const template = await ready(insertion.generation, 'custom theme, aspect ratio, frame deletion and changed overlay');
    assert.notDeepEqual(template.size, insertion.size);
    assert.deepEqual(template.frames.map(item => [item.id, item.pages]), [[first, [1]], ['f-extra', [2]]]);
    const beforeRelease = await inventory(assets);
    assert.equal((await service.get(pinnedAsset)).status, 200);
    await imageGeneration(audience, projectedSlide, compatible.generation);
    assert.match(await page.locator('#script-content').textContent(), /Original script/);
    assert.equal(await page.locator('#planned-time').textContent(), 'Plan 1:05');
    assert.match(await page.locator('#timer-toggle').getAttribute('aria-label'), /pause/i);

    if (setAudienceWindow) { await setAudienceWindow('minimized'); await page.bringToFront(); }
    await adopt(template.generation);
    await publicMark.waitFor({ state: 'hidden' });
    assert.equal((await service.json('/api/script')).frames[first].sectionId, scriptId);
    assert.equal((await service.json('/api/script')).frames[second].sectionId, orphanId);
    assert.deepEqual((await service.json('/api/notes')).content.frames, preparation.frames);
    await page.locator('#audience-status').click();
    await page.locator('#end-presenter').click();
    await page.locator('#confirm-end-presenter').click();
    await audience.locator('img:visible').first().waitFor({ state: 'hidden' });
    await audience.close();
    if (annotationRun) {
      assert.equal(await readFile(md, 'utf8'), markdown);
      await page.close();
      await waitForRelease(service, assets);
      service = null;
      return;
    }

    const validTex = await readFile(tex);
    await writeFile(tex, validTex.toString('utf8').replace('\\end{document}', '\\invalidMacro\n\\end{document}'));
    await until(async () => (await service.json('/api/status')).deck.phase === 'error', 'failed compilation surfaced');
    assert.equal((await latest()).generation, template.generation);
    await imageGeneration(page, activeSlide, template.generation);
    await writeFile(tex, validTex);
    await until(async () => (await service.json('/api/status')).deck.phase === 'ready', 'automatic recovery to last valid source');
    assert.equal((await latest()).generation, template.generation);
    const replacementTex = presentation({ theme: 'Berlin', ratio: '1610', order: ['f-replacement'],
      title: 'Changed title --- same script', overlays: false });
    await writeFile(tex, replacementTex);
    const replacement = await ready(template.generation, 'complete replacement with coincident title');
    await imageGeneration(page, activeSlide, replacement.generation);
    assert.equal(replacement.frames.length, 1);
    assert.equal(replacement.frames[0].id, 'f-replacement');
    assert.equal(replacement.frames[0].scriptId ?? null, null);
    assert.match(await page.locator('#script-content').textContent(), /No script is associated/);
    await page.reload();
    await imageGeneration(page, activeSlide, replacement.generation);
    const afterReplacement = await inventory(assets);
    await writeFile(tex, replacementTex);
    await delay(3_000);
    assert.equal((await latest()).generation, replacement.generation);
    assert.deepEqual(await inventory(assets), afterReplacement);

    t.diagnostic('Waiting for retirement grace period: ' + JSON.stringify({ firstValid: original, pinned: beforeRelease, afterReplacement }));
    await until(async () => {
      const state = await inventory(assets);
      return state.revisions === 2;
    }, 'ordinary automatic retirement of all released revisions', inactiveAfter + 75_000);
    const after = await inventory(assets);
    assert.equal(after.svg, template.count + replacement.count);
    for (const generation of [seed, initial.generation, compatible.generation, dependency.generation, insertion.generation]) {
      await assert.rejects(lstat(join(assets, generation)), { code: 'ENOENT' });
    }
    assert.equal((await service.get(pinnedAsset)).status, 404);
    await imageGeneration(page, activeSlide, replacement.generation);
    assert.equal(await readFile(md, 'utf8'), markdown);
    assert.equal(await readFile(join(sources, 'diagram.svg'), 'utf8'), userGraphic);
    assert.deepEqual((await service.json('/api/notes')).content.frames, preparation.frames);
    t.diagnostic('Stable resources: ' + JSON.stringify(after));
    await page.close();
    await waitForRelease(service, assets);
    service = null;
    const moved = temp + '-relocated';
    await rename(temp, moved);
    ownedTemp = moved;
    const movedApp = join(moved, 'Presenter copy');
    service = await start(movedApp, moved);
    const restarted = await context.newPage();
    await restarted.goto(service.origin);
    await imageGeneration(restarted, activeSlide, replacement.generation);
    await restarted.close();
    await waitForRelease(service, join(movedApp, 'assets'));
    service = null;
    assert.deepEqual(await inventory(join(movedApp, 'assets')), after);
  } finally {
    await browser?.close();
    if (service) await waitForRelease(service, join(ownedTemp, 'Presenter copy', 'assets'));
    await rm(ownedTemp, { recursive: true, force: true });
  }
});
