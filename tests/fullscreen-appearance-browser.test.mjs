import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const origin = process.env.STUDIO_BROWSER_TEST_URL;
const options = { skip: !origin, timeout: 55_000 };

async function withBrowser(run) {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
  try { await run(browser); }
  finally { await browser.close(); }
}

async function workspace(browser, settings) {
  const context = await browser.newContext(settings);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(origin);
  await page.locator('#slide-title:not(:empty)').waitFor();
  const deck = await (await page.request.get(origin + '/api/deck')).json();
  return { page, context, deck };
}

const stepIs = (page, number) => page.waitForFunction(number =>
  document.querySelector('#reveal-position').textContent.includes('PDF page ' + number + ' of'), number);

async function edge(page, side) {
  const box = await page.locator('#slide-stage').boundingBox();
  return { x: side === 'left' ? box.x + 6 : box.x + box.width - 6, y: box.y + Math.round(box.height * 0.49) };
}

test('private fullscreen edges use the same reveal controller and stay inert outside slide-only mode', options, async () => {
  await withBrowser(async browser => {
    const { page, deck, context } = await workspace(browser, { viewport: { width: 1360, height: 850 } });
    assert.ok(deck.count >= 5);
    await page.locator('#timer-toggle').click();
    await page.locator('#open-presenter').click();
    const nextPage = context.waitForEvent('page');
    await page.locator('#audience-tab').click();
    const audience = await nextPage;
    const projected = audience.locator('img:not([hidden])');
    await projected.waitFor();
    await page.locator('#audience-black').click();
    await projected.waitFor({ state: 'hidden' });

    const privateSurface = page.locator('#studio');
    await page.bringToFront();
    await page.locator('#enter-fullscreen').click();
    await page.waitForFunction(() => document.querySelector('#studio').dataset.mode === 'slides' &&
      document.fullscreenElement?.id === 'slide-stage');
    assert.equal(await page.locator('#edge-prev').isDisabled(), true);
    const left = await edge(page, 'left');
    const right = await edge(page, 'right');
    await page.mouse.click(left.x, left.y);
    await page.mouse.click((left.x + right.x) / 2, left.y);
    await stepIs(page, 1);
    await page.mouse.move(right.x, right.y);
    await page.mouse.down();
    await page.mouse.move(right.x, right.y + 50, { steps: 4 });
    await page.mouse.up();
    await stepIs(page, 1);
    await page.mouse.click(right.x, right.y);
    await stepIs(page, 2);
    await page.mouse.click(right.x, right.y);
    await page.mouse.click(right.x, right.y);
    await stepIs(page, 4);
    assert.equal(await projected.count(), 0);
    await page.mouse.click(left.x, left.y);
    await stepIs(page, 3);
    await page.locator('#edge-next').press('Enter');
    await stepIs(page, 4);
    await page.locator('#edge-prev').press('Space');
    await stepIs(page, 3);
    await page.locator('#exit-fullscreen').click();
    assert.equal(await privateSurface.getAttribute('data-mode'), 'standard');
    assert.equal(await page.locator('#edge-next').isVisible(), false);
    assert.match(await page.locator('#timer-toggle').getAttribute('aria-label'), /pause/i);

    await page.locator('#audience-black').click();
    await audience.waitForFunction(() => Array.from(document.images).some(image =>
      !image.hidden && image.complete && image.getAttribute('src')?.endsWith('/3.svg')));
    await audience.keyboard.press('ArrowRight');
    await stepIs(page, 3);
    assert.equal(await audience.locator('#edge-next, #edge-prev').count(), 0);

    await page.locator('#enter-fullscreen').click();
    const rightAgain = await edge(page, 'right');
    for (let number = 4; number <= deck.count; number++) await page.mouse.click(rightAgain.x, rightAgain.y);
    await stepIs(page, deck.count);
    assert.equal(await page.locator('#edge-next').isDisabled(), true);
    await page.mouse.click(rightAgain.x, rightAgain.y);
    await stepIs(page, deck.count);
    await page.locator('#exit-fullscreen').click();
    await audience.close();
  });
});

test('direct appearance preserves the active deck, timer, panel split and draft across toggles', options, async () => {
  await withBrowser(async browser => {
    const { page, deck } = await workspace(browser, { viewport: { width: 1200, height: 760 } });
    const toggle = page.getByRole('button', { name: 'Dark appearance' });
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    const navigator = page.locator('#toggle-navigator');
    if (await navigator.getAttribute('aria-expanded') !== 'true') await navigator.click();
    await page.locator('#divider').press('ArrowLeft');
    const ratio = await page.locator('#divider').getAttribute('aria-valuenow');
    await page.locator('#timer-toggle').click();
    await page.locator('#next-frame').click();
    const selected = await page.locator('#reveal-position').textContent();
    await page.locator('#toggle-edit').click();
    const editor = page.locator('#script-editor');
    const original = await editor.inputValue();
    const draft = original + '\n\nA temporary draft with $v_F$.';
    await editor.fill(draft);
    const imageSource = await page.locator('.stage-image:not([hidden])').getAttribute('src');
    await toggle.focus();
    await page.keyboard.press('Space');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    assert.equal(await editor.inputValue(), draft);
    assert.match(await page.locator('#timer-toggle').getAttribute('aria-label'), /pause/i);
    assert.equal(await page.locator('#divider').getAttribute('aria-valuenow'), ratio);
    assert.equal(await navigator.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#reveal-position').textContent(), selected);
    assert.equal(await page.locator('.stage-image:not([hidden])').getAttribute('src'), imageSource);
    assert.equal((await (await page.request.get(origin + '/api/deck')).json()).generation, deck.generation);

    await toggle.click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
    await toggle.click();
    await page.locator('#reader').waitFor();
    await page.locator('#toggle-edit').click();
    assert.equal(await editor.inputValue(), draft);
    await editor.fill(original);
    await page.reload();
    await page.locator('#slide-title:not(:empty)').waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await page.locator('#open-settings').click();
    assert.equal(await page.locator('#settings-dialog #setting-theme').count(), 0);
    await page.locator('#settings-dialog [data-close]').click();
    await page.locator('#rehearsal-mode').click();
    assert.equal(await toggle.isVisible(), true);
  });
});

test('slide-only fallback accepts edge taps at narrow widths without fullscreen permission', options, async () => {
  await withBrowser(async browser => {
    const { page } = await workspace(browser, { viewport: { width: 360, height: 740 }, hasTouch: true });
    await page.getByRole('button', { name: 'Dark appearance' }).tap();
    await page.locator('#slide-stage').evaluate(stage => {
      stage.requestFullscreen = () => Promise.reject(new DOMException('Fullscreen unavailable', 'NotAllowedError'));
    });
    await page.locator('#enter-fullscreen').tap();
    await page.waitForFunction(() => document.querySelector('#studio').dataset.mode === 'slides');
    assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), false);
    const right = await edge(page, 'right');
    await page.touchscreen.tap(right.x, right.y);
    await stepIs(page, 2);
    const left = await edge(page, 'left');
    await page.touchscreen.tap(left.x, left.y);
    await stepIs(page, 1);
    await page.locator('#exit-fullscreen').tap();
    assert.equal(await page.locator('#edge-next').isVisible(), false);
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  });
});
