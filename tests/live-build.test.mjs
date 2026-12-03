import { strict as assert } from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { edition } from '../tools/edition.mjs';
import { inactiveAfter, retiredRevisions } from '../tools/revision-cache.mjs';

const commands = ['pdflatex', 'pdftocairo', 'pdftotext'];
const configured = commands.every(command => spawnSync(command, [command === 'pdflatex' ? '--version' : '-v']).status === 0);
const root = fileURLToPath(new URL('../', import.meta.url));
const original = String.raw;
const titleValues = [original`The Field $\overline{\mathbb{Q}}_{\ell}$`, original`Normalised Valuation $v_F$`, original`Group $\mathrm{GL}_2(F)$`];
const document = (title, overlay = true) => original`% !TeX program = pdflatex
\documentclass[aspectratio=169]{beamer}
\usetheme{Madrid}
\begin{document}
\section{Test section}
% presenter-frame-id: f91
\begin{frame}{${title}}
An independent body uses a distinctive example with a diagram.
\includegraphics[width=1em]{local-diagram.png}
${overlay ? '\\pause A second reveal.' : ''}
\end{frame}
\input{included}
\end{document}
`;
const scriptText = '## Frame 91 - Archived heading\n<!-- presenter-script-id: s-00000000-0000-4000-8000-000000000091 frame: f91 -->\n\nOriginal speaking words.\n\n' +
  '## Frame @conclusion - Outro\n<!-- presenter-script-id: s-00000000-0000-4000-8000-000000000092 frame: label:conclusion -->\n\nOutro.\n';
const included = original`\begin{frame}[label=conclusion]
\frametitle[Short]{Conclusion}
A final result.
\end{frame}
`;

async function until(action, timeout = 30_000) {
  const stop = Date.now() + timeout;
  let last;
  do {
    last = await action();
    if (last?.ready) return last.value;
    await delay(150);
  } while (Date.now() < stop);
  throw new Error('Timed out waiting for a validated revision. Last status: ' + JSON.stringify(last?.value));
}

async function start(app) {
  const child = spawn(process.execPath, ['tools/server.mjs'], {
    cwd: app, env: { ...process.env, STUDIO_PORT: '0', STUDIO_ISOLATE_ASSETS: '0' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', bytes => { stdout += bytes; });
  child.stderr.on('data', bytes => { stderr += bytes; });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const finished = once(child, 'exit');
      child.kill();
      await finished;
    }
  };
  try {
    const address = await until(() => {
      if (child.exitCode !== null) throw Error(stderr);
      const url = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      return { ready: Boolean(url), value: url ?? stderr };
    }, 65_000);
    return { request: (path, init) => fetch(address + path, init), stop, address };
  } catch (error) { await stop(); throw error; }
}

test('actual server builds, watches, saves and restarts in a relocated workspace', { skip: !configured, timeout: 125_000 }, async () => {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'studio verifying é '));
  const app = join(temp, 'Relocated Studio é');
  const tex = resolve(app, edition.source ?? 'source/presentation.tex');
  const script = resolve(app, edition.externalScript ?? edition.script);
  const source = dirname(tex);
  let server;
  try {
    await mkdir(source, { recursive: true });
    for (const name of ['web', 'tools', 'assets', 'data']) await cp(join(root, name), join(app, name), {
      recursive: true, filter: path => !/(?:\.studio-(?:writer|takeover)|studio\.(?:lock|stdout\.log|stderr\.log))$/.test(path),
    });
    await writeFile(tex, document('Archived heading'));
    await writeFile(script, scriptText);
    await writeFile(join(source, 'included.tex'), included);
    const diagram = join(source, 'local-diagram.png');
    await writeFile(diagram, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAASSURBVBhXY/jPwPAfGTOQLgAAPEAf4VUKBeIAAAAASUVORK5CYII=', 'base64'));
    if (!edition.standalone) {
      // A conflicting obsolete source must never become authoritative.
      await mkdir(join(app, 'source'));
      await writeFile(join(app, 'source', 'Presentation_Script.md'), 'Obsolete script.');
    }
    const obsolete = randomUUID();
    const obsoletePath = join(app, 'assets', obsolete);
    await mkdir(obsoletePath);
    await writeFile(join(obsoletePath, '1.svg'), '<svg/>');
    await writeFile(join(obsoletePath, '.studio-retiring.json'), JSON.stringify({
      kind: 'beamer-studio-svg-v1', generation: obsolete, count: 2, created: Date.now() - 2 * inactiveAfter,
    }));
    server = await start(app);
    await until(async () => {
      try { await lstat(obsoletePath); return { ready: false }; }
      catch (error) { if (error.code !== 'ENOENT') throw error; return { ready: true }; }
    });
    const request = (...args) => server.request(...args);
    const waitForDeck = (condition) => until(async () => {
      const status = await (await request('/api/status')).json();
      const deck = await (await request('/api/deck')).json();
      return { ready: status.deck.phase === 'ready' && condition(deck), value: { generation: deck.generation, frames: deck.frames.map(({ id, title, pages }) => ({id, title, pages})), status: status.deck } };
    });
    const first = await waitForDeck(deck => deck.frames[0].title === 'Archived heading');
    assert.equal(first.frames[0].id, 'f91');
    assert.deepEqual(first.frames[0].pages, [1, 2]);
    assert.equal(first.frames[1].id, 'label:conclusion');
    const recorded = JSON.parse(await readFile(join(app, 'assets', 'inputs.json'), 'utf8'));
    assert.ok(recorded.includes('included.tex'));
    assert.ok(recorded.every(input => !isAbsolute(input)));
    const oldSlide = '/slides/' + first.generation + '/2.svg';
    assert.equal((await request(oldSlide)).status, 200);

    const interrupted = document('A save temporarily withdrawn');
    const pendingFile = tex + '.save-test';
    const atomicSave = async (source) => {
      await writeFile(pendingFile, source);
      await rename(pendingFile, tex);
    };
    await atomicSave(interrupted);
    await until(async () => {
      const status = (await (await request('/api/status')).json()).deck;
      return { ready: status.phase === 'building', value: status };
    });
    await atomicSave(document('Archived heading'));
    await waitForDeck(deck => deck.frames[0].title === 'Archived heading');
    assert.equal((await (await request('/api/deck')).json()).generation, first.generation);
    await atomicSave(interrupted);
    const reapplied = await waitForDeck(deck => deck.frames[0].title === 'A save temporarily withdrawn');
    assert.equal(reapplied.frames[0].id, 'f91');

    for (const title of titleValues) {
      await writeFile(tex, document(title));
      const deck = await waitForDeck(result => result.frames[0].title === title);
      assert.equal(deck.frames[0].id, 'f91');
      const response = await request('/api/script');
      const savedScript = await response.json();
      assert.equal(response.status, 200, savedScript.error);
      assert.equal(savedScript.frames.f91.title, 'Archived heading');
      assert.equal(await readFile(script, 'utf8'), scriptText);
    }

    const updatedScript = scriptText.replace('Original speaking words.', 'Externally edited words.');
    await writeFile(script, updatedScript);
    const observed = await until(async () => {
      const script = await (await request('/api/script')).json();
      return { ready: script.frames?.f91?.body === 'Externally edited words.', value: script };
    });
    const initial = await (await request('/api/start')).json();
    const payload = { revision: observed.revision, changes: { f91: 'Studio edit.' }, bases: { f91: observed.frames.f91.body } };
    const headers = { 'content-type': 'application/json', origin: server.address, 'x-studio-key': initial.key };
    assert.equal((await request('/api/script', { method: 'POST', headers: { ...headers, 'x-studio-key': '0'.repeat(64) },
      body: JSON.stringify(payload) })).status, 403);
    const saved = await request('/api/script', { method: 'POST', headers, body: JSON.stringify(payload) });
    assert.equal(saved.status, 200);
    assert.equal(await readFile(script, 'utf8'), updatedScript.replace('Externally edited words.', 'Studio edit.'));
    const beforeRestore = await saved.json();
    const orphan = { title: 'Removed slide', planned: '1:05', body: 'Original orphan body.',
      sectionId: 's-00000000-0000-4000-8000-000000000093' };
    const restore = { revision: beforeRestore.revision, changes: { 'f-removed': 'Kept draft.' },
      bases: { 'f-removed': null }, restored: { 'f-removed': orphan } };
    const restored = await request('/api/script', { method: 'POST', headers, body: JSON.stringify(restore) });
    const restoredResult = await restored.json();
    assert.equal(restored.status, 200, restoredResult.error);
    assert.deepEqual(restoredResult.frames['f-removed'], { ...orphan, body: 'Kept draft.' });
    const conflicting = await request('/api/script', { method: 'POST', headers, body: JSON.stringify(restore) });
    assert.equal(conflicting.status, 409);
    assert.match(await readFile(script, 'utf8'), /presenter-script-id: s-00000000-0000-4000-8000-000000000093 frame: f-removed/);
    assert.equal((await request('/vendor/fonts/bbm10.woff2')).status, 200);
    assert.equal((await request('/vendor/spelling-words.txt')).status, 200);
    assert.doesNotMatch(await (await request('/audience')).text(), /language-review|navigator|script-content/);

    const valid = await (await request('/api/deck')).json();
    await writeFile(join(source, 'included.tex'), '\\badcommandthatdoesnotexist\n' + included);
    await until(async () => {
      const state = await (await request('/api/status')).json();
      return { ready: state.deck.phase === 'error', value: state.deck };
    });
    assert.equal((await (await request('/api/deck')).json()).generation, valid.generation);
    assert.equal((await request(oldSlide)).status, 200);
    await writeFile(join(source, 'included.tex'), included.replace('Conclusion', 'Refreshed conclusion'));
    await writeFile(tex, document(titleValues.at(-1), false));
    const recovery = await waitForDeck(deck => deck.frames[1].title === 'Refreshed conclusion');
    assert.equal(recovery.frames[0].id, 'f91');
    assert.deepEqual(recovery.frames[0].pages, [1]);
    const oldGraphic = await (await request('/slides/' + recovery.generation + '/1.svg')).text();
    await writeFile(diagram, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAARSURBVBhXY2Bg+P8fFZMsAAAcYB/h7S2LWgAAAABJRU5ErkJggg==', 'base64'));
    const newGraphic = await waitForDeck(deck => deck.generation !== recovery.generation);
    assert.equal(newGraphic.frames[0].id, 'f91');
    const changed = await request('/slides/' + newGraphic.generation + '/1.svg');
    assert.equal(changed.status, 200);
    assert.notEqual(await changed.text(), oldGraphic);

    const addedPart = join(source, 'second-part.tex');
    await writeFile(addedPart, String.raw`% presenter-frame-id: f-extra
\begin{frame}{A newly included frame}
Included speaking slide.
\end{frame}
`);
    await writeFile(tex, document(titleValues.at(-1), false).replace('\\end{document}', '\\input second-part\n\\end{document}'));
    const extra = await until(async () => {
      const { deck: status } = await (await request('/api/status')).json();
      assert.notEqual(status.phase, 'error', status.message);
      const deck = await (await request('/api/deck')).json();
      return { ready: deck.frames[2]?.title === 'A newly included frame', value: deck };
    });
    assert.equal(extra.frames[2].id, 'f-extra');
    assert.equal((await request('/slides/' + extra.generation + '/3.svg')).status, 200);
    assert.ok(JSON.parse(await readFile(join(app, 'assets', 'inputs.json'), 'utf8')).includes('second-part.tex'));
    await server.stop();
    server = await start(app);
    assert.equal((await (await request('/api/deck')).json()).generation, extra.generation);
    assert.equal((await (await request('/api/script')).json()).frames.f91.body, 'Studio edit.');
  } finally {
    await server?.stop();
    await rm(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test('builds and serves the first cache and repairs damaged generated resources from the edition sources', { skip: !configured, timeout: 200_000 }, async () => {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'studio first cache é '));
  const app = join(temp, 'Presenter Studio');
  const tex = resolve(app, edition.source ?? 'source/presentation.tex');
  const script = resolve(app, edition.externalScript ?? edition.script);
  const source = dirname(tex);
  const assets = join(app, 'assets');
  let server;
  try {
    await mkdir(source, { recursive: true });
    for (const name of ['web', 'tools']) await cp(join(root, name), join(app, name), { recursive: true });
    if (!edition.standalone) {
      await mkdir(join(app, 'data'));
      await writeFile(join(app, 'data', 'Frame_Map.json'), '[]');
    }
    const texSource = document('First cache from source', false).split('\n')
      .filter(line => !line.includes('local-diagram.png')).join('\n');
    await writeFile(tex, texSource);
    await writeFile(script, scriptText);
    await writeFile(join(source, 'included.tex'), included);
    await assert.rejects(lstat(assets), { code: 'ENOENT' });
    server = await start(app);
    const deck = await (await server.request('/api/deck')).json();
    assert.deepEqual(deck.frames.map(({ id, pages }) => [id, pages]), [['f91', [1]], ['label:conclusion', [2]]]);
    assert.equal(deck.frames[0].scriptId, 's-00000000-0000-4000-8000-000000000091');
    assert.equal((await server.request('/slides/' + deck.generation + '/2.svg')).status, 200);
    assert.equal((await lstat(join(assets, deck.generation, '.studio-revision.json'))).isFile(), true);
    assert.equal(await readFile(tex, 'utf8'), texSource);
    assert.equal(await readFile(script, 'utf8'), scriptText);

    await server.stop();
    await rm(join(assets, deck.generation, '2.svg'));
    server = await start(app);
    const repaired = await (await server.request('/api/deck')).json();
    assert.notEqual(repaired.generation, deck.generation);
    assert.equal((await server.request('/slides/' + repaired.generation + '/2.svg')).status, 200);
    assert.equal(repaired.frames[0].scriptId, deck.frames[0].scriptId);

    await server.stop();
    await writeFile(join(assets, 'deck.json'), '{"interrupted":');
    await writeFile(join(assets, 'inputs.json'), '[broken');
    server = await start(app);
    const rebuilt = await (await server.request('/api/deck')).json();
    assert.deepEqual(rebuilt.frames, repaired.frames);
    assert.equal((await server.request('/slides/' + rebuilt.generation + '/2.svg')).status, 200);
    assert.equal(await readFile(tex, 'utf8'), texSource);
    assert.equal(await readFile(script, 'utf8'), scriptText);
  } finally {
    await server?.stop();
    await rm(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test('cache retirement keeps current, recovery and leased generations', () => {
  const now = 100 * inactiveAfter;
  const entries = ['old', 'active', 'current', 'recovery'].map((generation, i) =>
    [generation, { generation, created: (i + 1) * inactiveAfter }]);
  assert.deepEqual(retiredRevisions(new Map(entries), 'current', new Map([['active', now - 10]]), now)
    .map(item => item.generation), ['old']);
});


test('standalone builds its first cache from its own source without legacy seed files', {
  skip: !configured, timeout: 50_000,
}, async () => {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'studio prepare '));
  const app = join(temp, 'Portable studio');
  const source = join(app, 'source');
  try {
    await mkdir(source, { recursive: true });
    for (const folder of ['tools', 'web']) await cp(join(root, folder), join(app, folder), { recursive: true });
    const originalTex = document('First independent build', false).split('\n')
      .filter(line => !line.includes('local-diagram.png')).join('\n');
    const tex = join(source, 'presentation.tex');
    await writeFile(tex, originalTex);
    await writeFile(join(source, 'included.tex'), included);
    await writeFile(join(source, 'script.md'), scriptText);
    const prepared = spawnSync(process.execPath, [join(app, 'tools', 'prepare.mjs')], {
      cwd: temp, encoding: 'utf8', timeout: 35_000, windowsHide: true,
      env: { ...process.env, STUDIO_ISOLATE_ASSETS: '0' },
    });
    assert.ifError(prepared.error);
    assert.equal(prepared.status, 0, prepared.stderr);
    const assets = join(app, 'assets');
    const deck = JSON.parse(await readFile(join(assets, 'deck.json'), 'utf8'));
    assert.deepEqual(deck.frames.map(({ id, pages }) => [id, pages]), [['f91', [1]], ['label:conclusion', [2]]]);
    assert.equal(deck.frames[0].scriptId, 's-00000000-0000-4000-8000-000000000091');
    const receipt = JSON.parse(await readFile(join(assets, deck.generation, '.studio-revision.json'), 'utf8'));
    assert.equal(receipt.generation, deck.generation);
    assert.equal(receipt.count, 2);
    assert.equal((await lstat(join(assets, deck.generation, '2.svg'))).isFile(), true);
    await assert.rejects(lstat(join(app, 'data', 'Frame_Map.json')), { code: 'ENOENT' });
    await assert.rejects(lstat(join(assets, '.studio-writer')), { code: 'ENOENT' });
    assert.equal(await readFile(tex, 'utf8'), originalTex);
    assert.equal(await readFile(join(source, 'script.md'), 'utf8'), scriptText);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
