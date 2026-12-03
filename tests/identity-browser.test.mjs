import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { edition } from '../tools/edition.mjs';
import { parseScript } from '../tools/script-format.mjs';
import { inactiveAfter } from '../tools/revision-cache.mjs';

const appRoot = fileURLToPath(new URL('../', import.meta.url));
const executable = process.env.STUDIO_BROWSER_PATH;
const engine = process.env.STUDIO_IDENTITY_TEST_ENGINE ?? 'xelatex';
const customBuildWait = Number(process.env.STUDIO_IDENTITY_BUILD_WAIT_MS);
const buildWait = customBuildWait > 0 ? customBuildWait : 65_000;
const modulePath = process.env.STUDIO_PLAYWRIGHT_MODULE;
const id = 'f-rehearsal';
const other = 'f-companion';
const inserted = 'f-independent';
const scriptId = 's-00000000-0000-4000-8000-000000000001';
const body = String.raw`We explain $v_F$ and <fmt b=1>preserve this formatting</fmt>.`;
const scriptText = `## Frame 21 - Authored heading [1:20]\n<!-- presenter-script-id: ${scriptId} frame: ${id} -->\n\n${body}\n`;
const generation = 'c41a0a61-1662-4a8f-9f35-efa2becc7c05';
const noteText = 'This private note belongs to the rehearsal frame.';
const latex = String.raw;
const titles = [
  'An ordinary title', latex`Boundary Cases (2 \& 3)`, latex`The \textit{Formatted Case} --- A Revision`,
  latex`Representations of $\mathrm{GL}_2(F)$`, latex`The Normalised Valuation $v_F$`,
  latex`The Indicator Function $\mathbbm{1}_A$`, 'A companion title',
  latex`A \textbf{Nested \textit{Title}}`, latex`An Accent Caf\'{e}`, 'A Final Ordinary Title',
];
const displayTitles = [
  'An ordinary title', 'Boundary Cases (2 & 3)', 'The Formatted Case — A Revision',
  titles[3], titles[4], titles[5], 'A companion title', 'A Nested Title', 'An Accent Café', 'A Final Ordinary Title',
];
const frame = (frameId, title, content) => latex`% presenter-frame-id: ${frameId}
\begin{frame}{${title}}
${content}
\end{frame}
`;
const companion = frame(other, 'A companion title', 'Independent visible content.');
const document = frames => latex`% !TeX program = ${engine}
\documentclass[aspectratio=169]{beamer}
\usepackage{bbm}
\begin{document}
${frames}
\end{document}
`;
const main = (title, content = 'A distinctive compiled slide.', first = true) => document(first
  ? frame(id, title, content) + companion : companion + frame(id, title, content));

async function until(check, timeout = 25_000) {
  const limit = Date.now() + timeout;
  let last;
  do {
    last = await check();
    if (last?.value !== undefined) return last.value;
    await delay(175);
  } while (Date.now() < limit);
  throw Error('Timed out waiting for presentation. Last observation: ' + JSON.stringify(last));
}

async function sparePort() {
  const socket = createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}
async function launch(app) {
  const port = await sparePort();

  const processEnv = { ...process.env, STUDIO_PORT: String(port), STUDIO_NO_BROWSER: '1' };
  delete processEnv.STUDIO_ISOLATE_ASSETS;
  const child = spawn('cmd.exe', ['/d', '/c', 'call', '"Launch Presenter Studio.cmd"'],
    { cwd: app, env: processEnv, windowsHide: true, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  return until(() => {
    const origin = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin) return { value: origin };
    if (child.exitCode && child.exitCode !== 0) throw Error(output);
    return { output };
  }, 15_000);
}

test('ten consecutive user-facing Beamer saves retain the exact active script and private notes', {
  skip: !executable || process.env.STUDIO_IDENTITY_BROWSER !== '1' || process.platform !== 'win32',
  timeout: inactiveAfter + (customBuildWait > 0 ? 16 * buildWait : 370_000),
}, async () => {
  const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
  const root = await mkdtemp(join(await realpath(process.env.STUDIO_IDENTITY_TEST_ROOT ?? tmpdir()), 'studio-identity-'));
  const app = join(root, 'Studio');
  const tex = resolve(app, edition.source ?? 'source/presentation.tex');
  const md = resolve(app, edition.externalScript ?? edition.script);
  const sources = dirname(tex);
  let browser;
  let origin;
  const request = name => fetch(origin + '/api/' + name, { signal: AbortSignal.timeout(8000) }).then(r => r.json());
  const waitForRevision = (previous, expected = 'ready', diagnostic = /./) => until(async () => {
    const { deck } = await request('status');
    if (deck.phase === expected && (expected === 'error' ? diagnostic.test(deck.message) : deck.generation !== previous)) {
      return { value: deck };
    }
    return { deck };
  }, buildWait);
  async function shutdown(page) {
    await page.locator('#open-settings').click();
    await page.locator('#open-exit-studio').click();
    await page.locator('#discard-exit-studio').click();
    await page.locator('#studio-exited-dialog[open]').waitFor();
    await until(async () => {
      try { await request('identity'); return {}; }
      catch { return { value: true }; }
    }, 12_000);
  }
  try {
    await mkdir(sources, { recursive: true });
    for (const directory of ['web', 'tools']) await cp(join(appRoot, directory), join(app, directory), { recursive: true });
    await cp(join(appRoot, 'Launch Presenter Studio.cmd'), join(app, 'Launch Presenter Studio.cmd'));
    await mkdir(join(app, 'data'));
    await mkdir(join(app, 'assets', generation), { recursive: true });
    const options = { generation, size: [640, 360], count: 1, frames: [{ id: other, title: 'Initial slide', pages: [1], text: '' }], identities: [] };
    await writeFile(join(app, 'assets', 'deck.json'), JSON.stringify(options));
    await writeFile(join(app, 'assets', generation, '1.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"></svg>');
    await writeFile(join(app, 'assets', generation, '.studio-revision.json'), JSON.stringify({
      kind: 'beamer-studio-svg-v1', generation, count: 1, created: Date.now(),
    }));
    await writeFile(join(app, 'data', 'Frame_Map.json'), '[]');
    await writeFile(join(app, 'data', 'Preparation.json'), JSON.stringify({
      frames: { [id]: { private: noteText, annotation: '', pronunciation: '' } }, questions: [],
    }));
    await writeFile(tex, main('Original presentation'));
    await writeFile(md, scriptText);
    origin = await launch(app);
    browser = await chromium.launch({ executablePath: executable });
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
    await page.goto(origin);
    await page.locator('#slide-title:not(:empty)').waitFor();
    let state = await waitForRevision(generation);
    await page.waitForFunction(gen => document.querySelector('.stage-image:not([hidden])')?.src.includes(gen), state.generation);
    if (!await page.locator('#navigator-list').isVisible()) await page.locator('#toggle-navigator').click();
    await page.locator('#navigator-list [data-page="1"]').click();
    let previousAsset;
    const replaced = [];
    async function verify(current, expectedBody = body) {
      const deck = await request('deck');
      const frame = deck.frames.find(item => item.id === id);
      assert.equal(frame.scriptId, scriptId);
      await page.waitForFunction(({gen, pageNo}) =>
        document.querySelector('.stage-image:not([hidden])')?.src.endsWith('/' + gen + '/' + pageNo + '.svg'),
      {gen: current.generation, pageNo: frame.pages[0]});
      const view = await page.evaluate(async ({ frame, expectedBody }) => {
        const { inline, renderMarkdown } = await import('/markdown.js');
        const script = document.createElement('article');
        renderMarkdown(script, expectedBody);
        const heading = document.createElement('span');
        inline(heading, frame.titleMarkup ?? frame.title);
        return {
          script: document.querySelector('#script-content').innerHTML === script.innerHTML,
          title: document.querySelector('#slide-title').innerHTML === heading.innerHTML,
          thumbnail: document.querySelector('#navigator-list [aria-current="page"] .navigator-title')?.innerHTML === heading.innerHTML,
          timing: document.querySelector('#planned-time').textContent,
        };
      }, { frame, expectedBody });
      assert.deepEqual(view, { script: true, title: true, thumbnail: true, timing: 'Plan 1:20' });
      await page.locator('#open-search').click();
      await page.locator('#search-input').fill(frame.title);
      assert.ok(await page.locator('#search-results [data-frame-id="' + id + '"]').isVisible());
      await page.locator('#search-dialog [data-close]').click();
      assert.equal((await request('notes')).content.frames[id].private, noteText);
      assert.equal((await request('script')).frames[id].sectionId, scriptId);
      assert.equal(parseScript(await readFile(md, 'utf8')).frames[id].body, expectedBody);
      const response = await fetch(origin + '/slides/' + current.generation + '/' + frame.pages[0] + '.svg');
      assert.equal(response.status, 200);
      return { frame, asset: await response.text() };
    }
    previousAsset = (await verify(state)).asset;
    for (const [index, title] of titles.entries()) {
      replaced.push(state.generation);
      const content = index >= 4 ? 'A changed compiled slide.' : undefined;
      if (index % 2 === 0) await writeFile(tex, main(title, content));
      else {
        await writeFile(tex + '.editor-save', main(title, content));
        await rename(tex + '.editor-save', tex);
      }
      state = await waitForRevision(state.generation);
      const { frame, asset } = await verify(state);
      assert.equal(frame.titleSource, title);
      assert.equal(frame.title, displayTitles[index]);
      assert.notEqual(asset, previousAsset);
      previousAsset = asset;
      assert.equal(await readFile(md, 'utf8'), scriptText);
      console.log('Verified title save ' + (index + 1));
    }
    const code = '\n\n~~~markdown\n## Frame 1 — Example heading\n<!-- presenter-script-id: sample -->\n~~~';
    const changedBody = body.replace('We explain', 'We now explain') + code;
    const external = scriptText.replace('Frame 21 - Authored heading', 'Renamed Markdown heading')
      .replace(body, changedBody);
    await writeFile(md, external);
    await page.getByText('We now explain', { exact: false }).first().waitFor();
    assert.equal((await request('deck')).generation, state.generation);
    await page.locator('#toggle-edit').click();
    const editor = page.locator('#script-editor');
    const draft = changedBody + ' Unsaved rehearsal detail.';
    await editor.fill(draft);
    await writeFile(tex, main('After moving the rehearsal frame', 'Reordered visible material.', false));
    state = await waitForRevision(state.generation);
    const reordered = (await request('deck')).frames.find(frame => frame.id === id);
    await page.waitForFunction(({gen, pageNo}) =>
      document.querySelector('.stage-image:not([hidden])')?.src.endsWith('/' + gen + '/' + pageNo + '.svg'),
    {gen: state.generation, pageNo: reordered.pages[0]});
    assert.equal(await editor.inputValue(), draft);
    assert.equal(await readFile(md, 'utf8'), external);
    await editor.fill(changedBody);
    await page.locator('#toggle-edit').click();
    await verify(state, changedBody);

    const originalFrame = frame(id, 'After moving the rehearsal frame', 'Reordered visible material.');
    const newFrame = frame(inserted, 'After moving the rehearsal frame', latex`Only the new frame. \uncover<2->{Second reveal.}`);
    await writeFile(tex, document(newFrame + companion + originalFrame));
    state = await waitForRevision(state.generation);
    await verify(state, changedBody);
    const newDeck = await request('deck');
    assert.deepEqual(newDeck.frames.map(({ id, scriptId }) => [id, scriptId]),
      [[inserted, undefined], [other, undefined], [id, scriptId]]);
    assert.equal(newDeck.frames[0].pages.length, 2);
    await page.locator('#navigator-list [data-page="2"]').click();
    await page.getByText('No script is associated with this slide.', { exact: false }).waitFor();
    await writeFile(tex, document(newFrame + companion));
    state = await waitForRevision(state.generation);
    assert.ok(!(await request('deck')).frames.some(item => item.id === id));
    assert.equal((await request('script')).frames[id].body, changedBody);
    await page.waitForFunction(frameId =>
      document.querySelector('#build-message').textContent.includes('Scripts kept on disk without a matching slide: ' + frameId), id);
    await writeFile(tex, main('After moving the rehearsal frame', 'Reordered visible material.', false));
    state = await waitForRevision(state.generation);
    await page.waitForFunction(gen => document.querySelector('.stage-image:not([hidden])')?.src.includes(gen), state.generation);
    await page.locator('#navigator-list [data-page="2"]').click();
    await verify(state, changedBody);

    const valid = await readFile(tex, 'utf8');
    const previous = state.generation;
    const unlinked = external.replace('## Renamed Markdown heading', '## Frame 21 - Renamed Markdown heading')
      .replace('<!-- presenter-script-id: ' + scriptId + ' frame: ' + id + ' -->\n', '');
    await writeFile(md, unlinked);
    await until(async () => {
      const { revisions } = await request('status');
      return /established script reference/.test(revisions.script.error ?? '') ? { value: true } : { revisions };
    });
    assert.equal((await request('deck')).generation, previous);
    assert.match(await page.locator('#script-content').textContent(), /We now explain/);
    await writeFile(md, external);
    await until(async () => {
      const { revisions } = await request('status');
      return revisions.script.error ? { revisions } : { value: true };
    });
    await writeFile(tex, valid.replace('% presenter-frame-id: ' + other, '% presenter-frame-id: ' + id));
    await waitForRevision(previous, 'error', /Duplicate presenter frame ID/);
    await verify(state, changedBody);
    await writeFile(tex, valid.replace('% presenter-frame-id: ' + id + '\n', ''));
    await waitForRevision(previous, 'error', /lacks a persistent ID/);
    await writeFile(tex, main('A recovered revision'));
    state = await waitForRevision(previous);
    await until(async () => {
      for (const obsolete of replaced) {
        try { await lstat(join(app, 'assets', obsolete)); return { remaining: obsolete }; }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      return { value: true };
    }, inactiveAfter + 80_000);
    await verify(state, changedBody);
    console.log('Verified automatic permanent retirement of all ten replaced title revisions');
    await shutdown(page);
    origin = await launch(app);
    await page.goto(origin);
    await page.locator('#slide-title:not(:empty)').waitFor();
    if (!await page.locator('#navigator-list').isVisible()) await page.locator('#toggle-navigator').click();
    await page.locator('#navigator-list [data-page="1"]').click();
    await verify(state, changedBody);
    await shutdown(page);
  } finally {
    await browser?.close();
    if (origin) await until(async () => {
      try { await request('identity'); return {}; }
      catch { return { value: true }; }
    }, 16_000);
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }
});
