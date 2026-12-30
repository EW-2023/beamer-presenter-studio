import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const origin = process.env.STUDIO_BROWSER_TEST_URL;
const projected = 'body > img:not([hidden])';

async function painted(page, source) {
  await page.waitForFunction(({ projected, source }) => {
    const image = document.querySelector(projected);
    return image?.getAttribute('src') === source && image.complete && image.naturalWidth > 0;
  }, { projected, source });
}

test('audience follows navigation, holds the last slide during a render failure, and recovers privately', {
  skip: !origin, timeout: 60_000,
}, async () => {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 780 } });
    const presenter = await context.newPage();
    await presenter.goto(origin);
    const image = presenter.locator('.stage-image:not([hidden])');
    await image.waitFor();
    const deck = await (await presenter.request.get(origin + '/api/deck')).json();
    const pages = deck.frames.flatMap(frame => frame.pages);
    const source = index => '/slides/' + deck.generation + '/' + pages[index] + '.svg';
    assert.ok(pages.length >= 4, 'The browser fixture should provide at least four slide pages');
    await presenter.waitForFunction(initial => document.querySelector('.stage-image:not([hidden])')?.getAttribute('src') === initial, source(0));
    let injectFailure = true;
    let failedAttempt;
    const attemptedFailure = new Promise(resolve => { failedAttempt = resolve; });
    await context.route(origin + source(1), route => {
      if (!injectFailure || route.request().frame().page() === presenter) return route.continue();
      failedAttempt();
      return route.fulfill({ status: 503, body: 'Temporary slide-render failure' });
    });
    const requests = [];
    context.on('request', request => {
      try {
        if (request.frame().page() !== presenter) requests.push(request.url());
      } catch {
        // Navigation can precede creation of the popup's main frame.
        if (request.isNavigationRequest()) requests.push(request.url());
      }
    });

    await presenter.locator('#timer-toggle').click();
    await presenter.locator('#open-presenter').click();
    const popup = context.waitForEvent('page');
    await presenter.locator('#audience-window').click();
    const audience = await popup;
    const audienceUrl = audience.url();
    await painted(audience, source(0));
    await presenter.getByText('Audience synchronised', { exact: true }).waitFor();
    assert.equal(await audience.locator('body > :not(img, svg#audience-annotations[aria-hidden="true"])').count(), 0);
    assert.equal(await audience.locator('#audience-annotations').evaluate(layer => getComputedStyle(layer).pointerEvents), 'none');
    assert.equal(await audience.evaluate(() => window.opener), null);

    await audience.evaluate(async ({ generation, page }) => {
      const { audienceChannel, createPresentationSigner } = await import('/presentation-channel.js');
      const [session] = location.hash.slice(1).split('.');
      const channel = audienceChannel(session);
      const otherSigner = await createPresentationSigner();
      const state = { type: 'state', seq: Number.MAX_SAFE_INTEGER, generation, page, black: true, ended: false };
      channel.postMessage(state);
      channel.postMessage(await otherSigner.sign(state));
      channel.postMessage(await otherSigner.sign({ type: 'annotations', seq: 0, generation, page,
        version: Number.MAX_SAFE_INTEGER, expires: 0,
        snapshot: { hidden: false, laser: null, objects: [{ id: 'foreign-mark', type: 'text', color: '#aabbcc',
          x: 0.5, y: 0.5, size: 0.03, text: 'Foreign mark' }] } }));
      channel.close();
    }, { generation: deck.generation, page: pages[0] });
    assert.equal(await audience.locator('[data-annotation-id="foreign-mark"]').count(), 0);

    // The projection alone fails to load the next slide. It should keep the last good image.
    await presenter.locator('#next-page').click();
    await attemptedFailure;
    await presenter.getByText('Audience render failed', { exact: true }).waitFor();
    await painted(audience, source(0));
    assert.equal(await presenter.locator('#timer-toggle').getAttribute('aria-label'), 'Pause timer');
    injectFailure = false;
    await painted(audience, source(1));
    await presenter.getByText('Audience synchronised', { exact: true }).waitFor();

    await presenter.locator('#next-page').press('ArrowRight');
    await painted(audience, source(2));
    const sidebar = presenter.locator('#slide-navigator');
    if (!await sidebar.isVisible()) await presenter.locator('#toggle-navigator').click();
    const list = presenter.locator('#navigator-list');
    await list.focus();
    await list.press('End');
    await painted(audience, source(2));
    await presenter.locator('#locate-current').click();
    await painted(audience, source(2));
    await list.locator('[data-page="' + pages[0] + '"]').click();
    await painted(audience, source(0));
    const stage = await presenter.locator('#slide-stage').boundingBox();
    await presenter.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
    await presenter.mouse.wheel(0, 100);
    await painted(audience, source(1));

    await presenter.locator('#audience-black').click();
    await audience.locator(projected).waitFor({ state: 'hidden' });
    await presenter.getByText('Audience black', { exact: true }).waitFor();
    await audience.reload();
    await presenter.getByText('Audience black', { exact: true }).waitFor();
    assert.equal(await audience.locator(projected).count(), 0);
    await presenter.locator('#audience-black').click();
    await painted(audience, source(1));
    await audience.keyboard.press('f');
    await audience.waitForFunction(() => Boolean(document.fullscreenElement));
    await audience.evaluate(() => document.exitFullscreen());

    await audience.close();
    await presenter.getByText('Audience closed', { exact: true }).waitFor();
    await presenter.locator('#audience-status').click();
    const reopened = context.waitForEvent('page');
    await presenter.locator('#audience-window').click();
    const restored = await reopened;
    assert.equal(restored.url(), audienceUrl);
    await painted(restored, source(1));
    await presenter.getByText('Audience synchronised', { exact: true }).waitFor();
    assert.equal(await presenter.locator('#timer-toggle').getAttribute('aria-label'), 'Pause timer');

    const allowed = /^\/(?:audience(?:\.css|\.js)?|presentation-channel\.js|media-(?:player|sequence)\.js|annotation-(?:model|layer)\.js|studio-session\.js|slides\/[a-f0-9-]+\/\d+\.svg|api\/(?:presentation\/[a-f0-9-]+|session\/audience\/[a-f0-9-]+\/[a-f0-9-]+\/[a-f0-9-]+))$/;
    assert.ok(requests.some(url => new URL(url).pathname.startsWith('/slides/')));
    assert.ok(requests.some(url => new URL(url).pathname.startsWith('/api/session/audience/')));
    for (const url of requests) {
      const target = new URL(url);
      assert.equal(target.origin, origin);
      assert.match(target.pathname, allowed);
    }

    await presenter.locator('#audience-status').click();
    await presenter.locator('#end-presenter').click();
    await presenter.locator('#confirm-end-presenter').click();
    await restored.locator(projected).waitFor({ state: 'hidden' });
    await presenter.locator('#presenter-controls').waitFor({ state: 'hidden' });
  } finally {
    await browser.close();
  }
});
