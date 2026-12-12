import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const origin = process.env.STUDIO_BROWSER_TEST_URL;
const projected = 'body > img:not([hidden])';
const ink = 'svg [data-annotation-id]';

test('public ink follows the exact reveal and recovers privately in a second window', {
  skip: !origin, timeout: 150_000,
}, async () => {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 930 } });
    context.setDefaultTimeout(16_000);
    const presenter = await context.newPage();
    await presenter.goto(origin);
    await presenter.locator('#stage-cover').waitFor({ state: 'hidden' });
    await presenter.locator('#open-presenter').click();
    const popup = context.waitForEvent('page');
    await presenter.locator('#audience-window').click();
    const audience = await popup;
    await audience.setViewportSize({ width: 850, height: 1050 });
    await audience.locator(projected).waitFor();
    await presenter.getByText('Audience synchronised', { exact: true }).waitFor();
    await presenter.bringToFront();
    await presenter.getByRole('button', { name: 'Public ink', exact: true }).click();
    const panel = presenter.getByRole('region', { name: 'Public annotation tools' });
    const tool = name => panel.getByRole('button', { name, exact: true });
    const choose = async name => {
      if (!await panel.isVisible()) await presenter.locator('.public-ink-toggle').click();
      await tool(name).click();
    };
    const surface = presenter.locator('#public-annotation-layer');
    const audienceInk = audience.locator(ink);
    const waitInk = async count => audience.waitForFunction(({ ink, count }) =>
      Array.from(document.querySelectorAll(ink)).filter(mark => !mark.closest('[display="none"], .hidden')).length === count,
      { ink, count });
    const point = async (x, y) => {
      const area = await surface.boundingBox();
      return [area.x + area.width * x, area.y + area.height * y];
    };
    const drag = async (start, end, beforeRelease) => {
      await presenter.mouse.move(...await point(...start));
      await presenter.mouse.down();
      await presenter.mouse.move(...await point(...end), { steps: 10 });
      await beforeRelease?.();
      await presenter.mouse.up();
    };
    const slide = await audience.locator(projected).getAttribute('src');
    const original = await (await audience.request.get(origin + slide)).body();
    const { size } = await (await presenter.request.get(origin + '/api/deck')).json();
    const ratio = size[0] / size[1];

    await choose('Pen');
    await drag([.26, .53], [.53, .62], () => waitInk(1));
    const expected = [.26, .53, .53, .62];
    const inPlace = (selector, expected, center = false) => audience.waitForFunction(
      ({ selector, expected, ratio, center, projected }) => {
        const mark = document.querySelector(selector)?.getBoundingClientRect();
        const image = document.querySelector(projected)?.getBoundingClientRect();
        if (!mark || !image) return false;
        // The image box fills the viewport. Its object-fit content is the comparison rectangle.
        const width = Math.min(image.width, image.height * ratio);
        const height = width / ratio;
        const x = image.x + (image.width - width) / 2;
        const y = image.y + (image.height - height) / 2;
        const actual = center ? [(mark.x + mark.width / 2 - x) / width, (mark.y + mark.height / 2 - y) / height] :
          [(mark.x - x) / width, (mark.y - y) / height, (mark.right - x) / width, (mark.bottom - y) / height];
        return actual.every((value, index) => Math.abs(value - expected[index]) < .012);
      }, { selector, expected, ratio, center, projected });
    await inPlace(ink, expected);
    await audience.setViewportSize({ width: 1330, height: 560 });
    await inPlace(ink, expected);
    await choose('Undo');
    await waitInk(0);
    await choose('Redo');
    await waitInk(1);
    await choose('Highlighter');
    await drag([.28, .72], [.61, .72]);
    await waitInk(2);

    for (const shape of ['Rectangle', 'Circle', 'Ellipse', 'Line', 'Arrow']) {
      await choose('Shape');
      await panel.getByLabel('Shape type').selectOption({ label: shape });
      await drag([.62, .50], [.78, .66]);
    }
    await waitInk(7);
    await choose('Text');
    await presenter.mouse.click(...await point(.42, .82));
    await presenter.getByLabel('Public annotation text').fill('∀ x ∈ ℝ  <b>literal</b>');
    assert.equal(await audience.getByText(/literal/).count(), 0);
    await presenter.getByLabel('Public annotation text').press('Enter');
    await audience.getByText('∀ x ∈ ℝ <b>literal</b>', { exact: true }).waitFor();
    assert.equal(await audience.locator('b,input,button,[contenteditable]').count(), 0);
    await waitInk(8);

    await choose('Laser');
    await presenter.mouse.move(...await point(.54, .48));
    const laserSelector = '#audience-annotations circle[stroke="#ffffff"]';
    const dot = audience.locator(laserSelector);
    await inPlace(laserSelector, [.54, .48], true);
    await presenter.mouse.move(1, 1);
    await dot.waitFor({ state: 'hidden' });

    await choose('Eraser');
    await presenter.mouse.click(...await point(.43, .59));
    await waitInk(7);
    await choose('Undo');
    await waitInk(8);
    await choose('Hide ink');
    await waitInk(0);
    await choose('Show ink');
    await waitInk(8);

    await choose('Navigate');
    await presenter.locator('#next-page').click();
    await audience.waitForFunction(slide => document.querySelector('body > img:not([hidden])')?.getAttribute('src') !== slide, slide);
    await waitInk(0);
    await presenter.locator('#previous-page').click();
    await waitInk(8);
    await presenter.locator('#enter-fullscreen').click();
    await presenter.waitForFunction(() => document.fullscreenElement?.id === 'slide-stage');
    await choose('Pen');
    await drag([.02, .54], [.12, .62]);
    await waitInk(9);
    assert.equal(await audience.locator(projected).getAttribute('src'), slide);
    await surface.press('Control+z');
    await waitInk(8);
    await choose('Navigate');
    await presenter.locator('#edge-next').click();
    await waitInk(0);
    await presenter.locator('#edge-prev').click();
    await waitInk(8);
    await presenter.locator('#exit-fullscreen').click();
    await presenter.locator('#audience-black').click();
    await audience.locator(projected).waitFor({ state: 'hidden' });
    await waitInk(0);
    await presenter.locator('#audience-black').click();
    await waitInk(8);
    await audience.reload();
    await waitInk(8);
    assert.equal(await audienceInk.count(), 8);
    assert.deepEqual(await (await audience.request.get(origin + slide)).body(), original);

    await choose('Clear slide');
    await waitInk(0);
    await choose('Undo');
    await waitInk(8);
    await choose('Clear session');
    await choose('Keep marks');
    await waitInk(8);
    await choose('Clear session');
    await choose('Clear all marks');
    await waitInk(0);
    await presenter.locator('#audience-status').click();
    await presenter.locator('#end-presenter').click();
    await presenter.locator('#confirm-end-presenter').click();
    await presenter.getByRole('button', { name: 'Public ink', exact: true }).waitFor({ state: 'hidden' });
  } finally {
    await browser.close();
  }
});

test('collapsed tools retain pointer control during repeated mouse and touch input', {
  skip: !origin, timeout: 95_000,
}, async t => {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 920 }, hasTouch: true });
    context.setDefaultTimeout(16_000);
    const presenter = await context.newPage();
    await presenter.goto(origin);
    await presenter.locator('#stage-cover').waitFor({ state: 'hidden' });
    await presenter.locator('#open-presenter').click();
    const popup = context.waitForEvent('page');
    await presenter.locator('#audience-window').click();
    const audience = await popup;
    await audience.locator(projected).waitFor();
    await presenter.bringToFront();
    const toggle = presenter.getByRole('button', { name: 'Public ink', exact: true });
    await toggle.click();
    await presenter.getByRole('button', { name: 'Pen', exact: true }).click();
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.match(await toggle.innerText(), /Pen/);
    const testChrome = await context.newCDPSession(presenter);
    await testChrome.send('Performance.enable');
    const startMetrics = await testChrome.send('Performance.getMetrics');
    const area = await presenter.locator('#public-annotation-layer').boundingBox();
    const point = (x, y) => [area.x + area.width * x, area.y + area.height * y];
    const [x, y] = point(.67, .23);
    const waitCount = total => audience.waitForFunction(total =>
      document.querySelectorAll('#audience-annotations [data-annotation-id]').length === total, total);
    const stamp = performance.now();
    await testChrome.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await testChrome.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 45, y: y + 30 }] });
    await waitCount(1);
    const firstVisible = performance.now() - stamp;
    await testChrome.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    for (let index = 0; index < 28; index++) {
      const left = .22 + index % 7 * .062;
      const top = .32 + Math.floor(index / 7) * .12;
      await presenter.mouse.move(...point(left, top));
      await presenter.mouse.down();
      await presenter.mouse.move(...point(left + .044, top + .06), { steps: 4 });
      await presenter.mouse.up();
    }
    await waitCount(29);
    const surface = presenter.locator('#public-annotation-layer');
    for (let i = 0; i < 5; i++) await surface.press('Control+z');
    await waitCount(24);
    for (let i = 0; i < 5; i++) await surface.press('Control+Shift+z');
    await waitCount(29);
    await audience.reload();
    await waitCount(29);
    const finishMetrics = await testChrome.send('Performance.getMetrics');
    const metric = (summary, name) => summary.metrics.find(item => item.name === name).value;
    const heapMB = metric(finishMetrics, 'JSHeapUsedSize') / (1024 ** 2);
    const scripting = metric(finishMetrics, 'TaskDuration') - metric(startMetrics, 'TaskDuration');
    t.diagnostic('First touch mark observed in ' + Math.round(firstVisible) +
      ' ms, presenter renderer heap ' + heapMB.toFixed(1) + ' MiB, renderer tasks ' + scripting.toFixed(2) + ' s.');
    await surface.press('Escape');
    assert.equal(await presenter.locator('#slide-stage').getAttribute('data-ink-mode'), 'navigate');
  } finally {
    await browser.close();
  }
});
