import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const origin = process.env.STUDIO_BROWSER_TEST_URL;

async function inStudio(run, { hasTouch = false } = {}) {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch });
    context.setDefaultTimeout(6_000);
    const page = await context.newPage();
    await page.goto(origin);
    await page.locator('#slide-a:not([hidden]), #slide-b:not([hidden])').waitFor();
    await run(page, context);
  } finally {
    await browser.close();
  }
}

async function openAudience(page, context) {
  await page.locator('#open-presenter').click();
  const [audience] = await Promise.all([context.waitForEvent('page'), page.locator('#audience-window').click()]);
  await audience.locator('body > img:not([hidden])').waitFor();
  return audience;
}

test('the script lock preserves drafts and prevents editor activation and mutation', { skip: !origin, timeout: 55_000 }, async () => {
  await inStudio(async (page, context) => {
    const lock = page.getByRole('button', { name: 'Lock script editing', exact: true });
    const editor = page.locator('#script-editor');
    const reader = page.locator('#reader');
    const edit = page.locator('#toggle-edit');
    const sourceRevision = async () => (await (await page.request.get(origin + '/api/script')).json()).revision;
    const before = await sourceRevision();
    await edit.click();
    const original = await editor.inputValue();
    const draft = original + '\n\nA retained script lock draft.';
    await editor.fill(draft);
    await lock.focus();
    await lock.press('Enter');
    await reader.waitFor();
    assert.equal(await lock.getAttribute('aria-pressed'), 'true');
    assert.equal(await edit.isDisabled(), true);
    assert.equal(await page.locator('#save-script').isEnabled(), true);
    assert.match(await reader.innerText(), /A retained script lock draft/);
    await reader.click();
    await page.keyboard.type('Unwanted text');
    for (const key of ['Delete', 'Backspace', 'Control+v', 'Control+x', 'Control+b', 'Control+z', 'Control+y']) {
      await page.keyboard.press(key);
    }
    await page.locator('#find-replace').dispatchEvent('click');
    await page.locator('#replace-all').dispatchEvent('click');
    await editor.evaluate(element => {
      element.value = 'Unwanted input';
      element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromDrop' }));
    });
    assert.equal(await page.locator('#replace-dialog').isVisible(), false);
    assert.equal(await sourceRevision(), before);
    await lock.click();
    await reader.waitFor();
    await edit.click();
    assert.equal(await editor.inputValue(), draft);
    await editor.press('Escape');
    await reader.waitFor();
    assert.equal(await lock.getAttribute('aria-pressed'), 'false');
    const audience = await openAudience(page, context);
    await edit.click();
    await lock.click();
    assert.equal(await edit.isDisabled(), true);
    assert.equal(await audience.locator('#toggle-script-lock, #edit-panel').count(), 0);
    await page.locator('#next-page').click();
    assert.equal(await lock.getAttribute('aria-pressed'), 'true');
    await audience.close();
    const reopened = await context.newPage();
    await reopened.goto(origin);
    await reopened.locator('#script-content p').first().waitFor();
    assert.equal(await reopened.locator('#toggle-script-lock').getAttribute('aria-pressed'), 'true');
  });
});

test('the floating ink toolbar dismisses on the first outside gesture and keeps the selected tool', { skip: !origin, timeout: 55_000 }, async () => {
  await inStudio(async (page, context) => {
    const audience = await openAudience(page, context);
    const toggle = page.locator('.public-ink-toggle');
    const panel = page.locator('#public-ink-panel');
    const surface = page.locator('#public-annotation-layer');
    await toggle.tap();
    await panel.getByRole('button', { name: 'Pen', exact: true }).tap();
    await panel.getByRole('button', { name: 'Red', exact: true }).tap();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    const before = await surface.boundingBox();
    const x = before.x + before.width * .44;
    const y = before.y + before.height * .73;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await panel.waitFor({ state: 'hidden' });
    assert.deepEqual(await surface.boundingBox(), before);
    await page.mouse.move(x + before.width * .12, y + 14, { steps: 6 });
    await page.mouse.up();
    const mark = audience.locator('svg [data-annotation-id]');
    await mark.waitFor();
    assert.equal(await mark.count(), 1);
    assert.equal(await page.locator('#slide-stage').getAttribute('data-ink-mode'), 'pen');
    await toggle.tap();
    assert.equal(await panel.getByRole('button', { name: 'Red', exact: true }).getAttribute('aria-pressed'), 'true');
    const undo = panel.getByRole('button', { name: 'Undo', exact: true });
    await undo.tap();
    await mark.waitFor({ state: 'hidden' });
    await panel.getByRole('button', { name: 'Redo', exact: true }).tap();
    await mark.waitFor();
    await panel.getByRole('button', { name: 'Pen', exact: true }).press('Escape');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await toggle.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator('#slide-stage').getAttribute('data-ink-mode'), 'pen');
    await toggle.tap();
    await page.locator('#toggle-script-lock').tap();
    await panel.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#toggle-edit').isDisabled(), true);
    assert.equal(await mark.count(), 1);
    await toggle.tap();
    const initial = await audience.locator('body > img:not([hidden])').getAttribute('src');
    await page.locator('#next-page').tap();
    await panel.waitFor({ state: 'hidden' });
    await audience.waitForFunction(previous => document.querySelector('body > img:not([hidden])')?.getAttribute('src') !== previous, initial);
    assert.equal(await page.locator('#slide-stage').getAttribute('data-ink-mode'), 'pen');
  }, { hasTouch: true });
});

test('preview clicks and taps dismiss editing and ink without saving or consuming the next action', {
  skip: !origin, timeout: 45000,
}, async () => {
  await inStudio(async (page, context) => {
    const edit = page.locator('#toggle-edit');
    const editor = page.locator('#script-editor');
    const reader = page.locator('#reader');
    const ink = page.locator('.public-ink-toggle');
    const panel = page.locator('#public-ink-panel');
    const revision = async () => (await (await page.request.get(origin + '/api/script')).json()).revision;
    const before = await revision();
    await edit.click();
    const original = await editor.inputValue();
    const draft = 'Fresh preview cue $x_0$';
    await editor.fill(draft);
    await editor.click();
    assert.ok(await editor.isVisible());
    // KaTeX passes pointer input through to the enclosing paragraph.
    const formula = await page.locator('#editor-preview .katex').boundingBox();
    await page.mouse.click(formula.x + formula.width / 2, formula.y + formula.height / 2);
    await reader.waitFor();
    assert.match(await reader.innerText(), /Fresh preview cue/);
    assert.equal(await reader.locator('.katex').count(), 1);
    await edit.click();
    assert.equal(await editor.inputValue(), draft);
    await page.locator('#undo').click();
    assert.equal(await editor.inputValue(), original);
    await page.locator('#redo').click();
    assert.equal(await editor.inputValue(), draft);
    await page.locator('.editor-preview .overline').tap();
    await reader.waitFor();
    const audience = await openAudience(page, context);
    await page.bringToFront();
    await edit.tap();
    await ink.tap();
    await reader.waitFor();
    await panel.waitFor();
    await panel.locator('[data-tool="pen"]').tap();
    await edit.tap();
    await panel.waitFor({state:'hidden'});
    await editor.waitFor();
    await ink.press('Enter');
    await panel.waitFor();
    await page.locator('#editor-preview-scroll').tap();
    await reader.waitFor();
    await panel.waitFor({state:'hidden'});
    assert.equal(await page.locator('#slide-stage').getAttribute('data-ink-mode'),'pen');
    assert.match(await reader.innerText(), /Fresh preview cue/);
    assert.equal(await revision(), before);
    assert.ok(await page.locator('#save-script').isEnabled());
    assert.doesNotMatch(await audience.content(), /Fresh preview cue/);
  }, {hasTouch:true});
});

const scriptFile = process.env.STUDIO_BROWSER_TEST_SCRIPT;

test('the locked reader reconciles external changes and saves a retained draft explicitly', {
  skip: !origin || !scriptFile, timeout: 60_000,
}, async () => {
  const original = await readFile(scriptFile, 'utf8');
  const staging = scriptFile + '.lock-test-' + randomUUID();
  const replaceFile = async source => {
    await writeFile(staging, source);
    await rename(staging, scriptFile);
  };
  try {
    await inStudio(async page => {
      const lock = page.locator('#toggle-script-lock');
      const reader = page.locator('#reader');
      const editor = page.locator('#script-editor');
      const getScript = async () => (await page.request.get(origin + '/api/script')).json();
      const deck = await (await page.request.get(origin + '/api/deck')).json();
      const frameId = deck.frames[0].id;
      const originalBody = (await getScript()).frames[frameId].body;
      assert.ok(originalBody && original.includes(originalBody));
      await lock.click();
      const compatible = original.replace(originalBody, 'External update while locked. ' + originalBody);
      await replaceFile(compatible);
      await reader.getByText(/External update while locked/).waitFor();
      assert.equal(await lock.getAttribute('aria-pressed'), 'true');
      await lock.click();
      await page.locator('#toggle-edit').click();
      const draft = (await editor.inputValue()) + '\n\nThis are a bijecton.';
      await editor.fill(draft);
      await lock.click();
      await page.locator('#open-language').click();
      await page.locator('#language-current').click();
      const decisions = page.locator('.language-issue-actions').getByRole('button', { name: /^Accept/ });
      await decisions.first().waitFor();
      assert.ok(await decisions.first().isDisabled());
      assert.ok(await page.locator('[data-language-history]').isDisabled());
      await page.keyboard.press('Escape');
      const overlap = original.replace(originalBody, 'A conflicting external update.');
      await replaceFile(overlap);
      await page.locator('#review-script').click();
      await reader.getByText(/This are a bijecton/).waitFor();
      assert.equal(await readFile(scriptFile, 'utf8'), overlap);
      await page.locator('#keep-local').click();
      await page.locator('#save-script').click();
      await page.waitForFunction(() => document.getElementById('file-status').textContent === 'Saved to file');
      assert.equal((await getScript()).frames[frameId].body.replace(/\r\n/g, '\n'), draft);
      assert.equal(await lock.getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('#toggle-edit').isDisabled(), true);
    });
  } finally {
    await replaceFile(original).finally(() => rm(staging, { force: true }));
  }
});
