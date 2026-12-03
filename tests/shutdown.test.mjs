import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, basename } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { edition } from '../tools/edition.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sampleScript = '## Frame 1 - Test\n\nOriginal script.\n';
const sampleTex = '\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{Test}\\end{frame}\n\\end{document}\n';

async function start(app) {
  const child = spawn(process.execPath, [join(app, 'tools/server.mjs')], {
    cwd: app, env: { ...process.env, STUDIO_PORT: '0', STUDIO_MANAGED: '1', STUDIO_ISOLATE_ASSETS: '0' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const exited = once(child, 'exit');
  let output = '';
  let errors = '';
  child.stdout.on('data', bytes => { output += bytes; });
  child.stderr.on('data', bytes => { errors += bytes; });
  try {
    for (let attempt = 0; attempt < 150; attempt++) {
      const address = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (address) return { child, exited, address, errors: () => errors };
      if (child.exitCode !== null) break;
      await delay(100);
    }
    throw Error('Studio did not start: ' + errors);
  } catch (error) {
    if (child.exitCode === null) child.kill();
    await exited;
    throw error;
  }
}

async function connect(address, role, generation) {
  const client = randomUUID();
  const controller = new AbortController();
  const suffix = generation ? '/' + generation : '';
  const response = await fetch(address + '/api/session/' + role + '/' + client + suffix, {
    headers: { Accept: 'text/event-stream', 'Sec-Fetch-Site': 'same-origin' }, signal: controller.signal,
  });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  assert.match(Buffer.from((await reader.read()).value).toString(), /event: ready/);
  return { client, reader, close: () => controller.abort() };
}

async function waitForExit(service) {
  const timeout = new AbortController();
  try {
    const [code] = await Promise.race([service.exited,
      delay(15_000, undefined, { signal: timeout.signal }).then(() => { throw Error('Studio is still running.'); })]);
    assert.equal(code, 0, service.errors());
    await assert.rejects(fetch(service.address + '/api/identity'));
  } finally { timeout.abort(); }
}

test('managed studio preserves reconnects and audience-only sessions, then releases Windows folder and port', { timeout: 60_000 }, async () => {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'studio-sessions-'));
  const stage = join(temp, 'stage');
  const relocated = join(temp, 'relocated');
  let app = join(stage, 'studio');
  const texPath = resolve(app, edition.source ?? 'source/presentation.tex');
  const source = dirname(texPath);
  const texName = basename(texPath);
  const scriptName = basename(resolve(app, edition.externalScript ?? edition.script));
  let service;
  try {
    await mkdir(source, { recursive: true });
    await mkdir(relocated);
    for (const folder of ['tools', 'web', 'data']) await cp(join(root, folder), join(app, folder), { recursive: true });
    const assets = join(app, 'assets');
    await mkdir(assets);
    const metadata = await readFile(join(root, 'assets', 'deck.json'));
    const { generation } = JSON.parse(metadata);
    await writeFile(join(assets, 'deck.json'), metadata);
    await cp(join(root, 'assets', generation), join(assets, generation), { recursive: true });
    await writeFile(join(source, scriptName), sampleScript);
    await writeFile(join(source, texName), sampleTex);

    service = await start(app);
    const { address } = service;
    const first = await connect(address, 'presenter');
    const second = await connect(address, 'presenter');
    const audience = await connect(address, 'audience', generation);
    const initial = await (await fetch(address + '/api/start')).json();
    const exit = client => fetch(address + '/api/exit', { method: 'POST',
      headers: { Origin: address, 'Content-Type': 'application/json', 'X-Studio-Key': initial.key },
      body: JSON.stringify({ client }) });

    assert.equal((await exit(first.client)).status, 409);
    first.close();
    second.close();
    await delay(8500);
    assert.equal((await fetch(address + '/api/identity')).status, 200);
    audience.close();
    await delay(500);
    const refreshed = await connect(address, 'presenter');
    await delay(8100);
    assert.equal((await fetch(address + '/api/identity')).status, 200);
    refreshed.close();
    await waitForExit(service);
    assert.equal(await readFile(join(source, scriptName), 'utf8'), sampleScript);
    await assert.rejects(readFile(join(assets, '.studio-writer')), { code: 'ENOENT' });

    const renamed = join(stage, 'renamed');
    await rename(app, renamed);
    app = join(relocated, 'studio');
    await rename(renamed, app);
    if (!edition.standalone) await rename(source, dirname(resolve(app, edition.source)));
    service = await start(app);
    const previous = await (await fetch(service.address + '/api/start')).json();
    const workspace = await connect(service.address, 'presenter');
    const display = await connect(service.address, 'audience', previous.deck.generation);
    const response = await fetch(service.address + '/api/exit', { method: 'POST',
      headers: { Origin: service.address, 'Content-Type': 'application/json', 'X-Studio-Key': previous.key },
      body: JSON.stringify({ client: workspace.client }) });
    assert.equal(response.status, 202);
    assert.match(Buffer.from((await display.reader.read()).value).toString(), /event: exit/);
    await waitForExit(service);
    workspace.close();
    display.close();
    await rm(app, { recursive: true });
  } finally {
    if (service && service.child.exitCode === null) {
      service.child.kill();
      await service.exited;
    }
    await rm(temp, { recursive: true, force: true });
  }
});
