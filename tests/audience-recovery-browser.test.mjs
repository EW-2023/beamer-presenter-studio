import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const origin = process.env.STUDIO_BROWSER_TEST_URL;
const projected = 'body > img:not([hidden])';

test('a resumed audience recovers the latest slide, ink and blackout when broadcasts were missed', {
  skip: !origin, timeout: 45_000,
}, async () => {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
  try {
    const context = await browser.newContext({ viewport: { width: 1340, height: 870 } });
    context.setDefaultTimeout(9500);
    let failNextSnapshot = false;
    let interruptedSnapshots = 0;
    await context.route('**/api/presentation/*', route => {
      if (failNextSnapshot && route.request().method() === 'GET') {
        failNextSnapshot = false;
        interruptedSnapshots++;
        return route.abort('connectionfailed');
      }
      return route.continue();
    });
    await context.addInitScript(() => {
      if (location.pathname !== '/audience') return;
      const now = performance.now.bind(performance);
      let missedTime = 0;
      Object.defineProperty(performance, 'now', { value: () => now() + missedTime });
      window.simulateHeartbeatGap = () => { missedTime += 4000; };
      const descriptor = Object.getOwnPropertyDescriptor(BroadcastChannel.prototype, 'onmessage');
      Object.defineProperty(BroadcastChannel.prototype, 'onmessage', {
        ...descriptor,
        set(listener) {
          descriptor.set.call(this, event => {
            const body = event.data?.body;
            const packet = body && JSON.parse(body);
            if (packet?.type === 'state' && packet.seq === 0) {
              window.replayOriginalProjection = () => listener.call(this, event);
            }
            if (!window.ignoreBroadcasts) listener?.call(this, event);
          });
        },
      });
    });
    const presenter = await context.newPage();
    await presenter.goto(origin);
    await presenter.locator('#stage-cover').waitFor({ state: 'hidden' });
    const deck = await presenter.request.get(origin + '/api/deck').then(response => response.json());
    const target = deck.frames.flatMap(frame => frame.pages)[2];
    assert.ok(target, 'The fixture needs at least three compiled pages');
    const latest = '/slides/' + deck.generation + '/' + target + '.svg';
    await presenter.locator('#open-presenter').click();
    const popup = context.waitForEvent('page');
    await presenter.locator('#audience-window').click();
    const audience = await popup;
    // Reload once before the trial so both popup and normal navigation install the fixture.
    await audience.addInitScript(() => {
      if (location.pathname === '/audience') Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    });
    await audience.reload();
    await audience.locator(projected).waitFor();
    await audience.evaluate(() => { delete document.hidden; });
    await audience.waitForFunction(() => Boolean(window.replayOriginalProjection));
    await audience.evaluate(() => { window.ignoreBroadcasts = true; });
    const original = await audience.locator(projected).getAttribute('src');
    await presenter.bringToFront();
    await presenter.locator('#next-page').click();
    await presenter.locator('#next-page').click();
    await presenter.waitForFunction(expected =>
      document.querySelector('.stage-image:not([hidden])')?.getAttribute('src') === expected, latest);
    assert.notEqual(latest, original);
    await presenter.getByRole('button', { name: 'Public ink', exact: true }).click();
    await presenter.getByRole('button', { name: 'Text', exact: true }).click();
    const area = await presenter.locator('#public-annotation-layer').boundingBox();
    await presenter.mouse.click(area.x + area.width * .42, area.y + area.height * .72);
    await presenter.getByLabel('Public annotation text').fill('Recovered public mark');
    await presenter.getByLabel('Public annotation text').press('Enter');
    const resume = () => audience.evaluate(() => document.dispatchEvent(new Event('resume')));
    const expectSlide = () => audience.waitForFunction(({ projected, latest }) => {
      const image = document.querySelector(projected);
      return image?.getAttribute('src') === latest && image.complete && image.naturalWidth > 0;
    }, { projected, latest }, { timeout: 3500 });
    // The audience stays open but artificial broadcast loss deprives it of both live messages
    // and any focus/visibility recovery event. It must still discover the authoritative change.
    await expectSlide();
    await audience.getByText('Recovered public mark', { exact: true }).waitFor();
    const staleReplay = await audience.evaluate(async () => {
      const old = document.querySelector('body > img:not([hidden])').getAttribute('src');
      const flashes = [];
      const watch = new MutationObserver(() => {
        const src = document.querySelector('body > img:not([hidden])')?.getAttribute('src');
        if (src !== old) flashes.push(src);
      });
      watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden', 'src'] });
      window.replayOriginalProjection();
      await new Promise(resolve => setTimeout(resolve, 200));
      watch.disconnect();
      return flashes;
    });
    assert.deepEqual(staleReplay, []);

    failNextSnapshot = true;
    await presenter.locator('#audience-black').click();
    await audience.evaluate(() => window.simulateHeartbeatGap());
    await audience.locator(projected).waitFor({ state: 'hidden' });
    assert.equal(interruptedSnapshots, 1);
    await presenter.locator('#audience-black').click();
    await resume();
    await expectSlide();
    await audience.getByText('Recovered public mark', { exact: true }).waitFor();

    await presenter.locator('#audience-status').click();
    await presenter.locator('#end-presenter').click();
    await presenter.locator('#confirm-end-presenter').click();
    await resume();
    await audience.locator(projected).waitFor({ state: 'hidden' });
  } finally {
    await browser.close();
  }
});

test('an older audience image completing late cannot replace the latest reveal', {
  skip: !origin, timeout: 35_000,
}, async () => {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
  try {
    const context = await browser.newContext({ viewport: { width: 1320, height: 850 } });
    const presenter = await context.newPage();
    await presenter.goto(origin);
    await presenter.locator('#stage-cover').waitFor({ state: 'hidden' });
    const deck = await presenter.request.get(origin + '/api/deck').then(response => response.json());
    const pages = deck.frames.flatMap(frame => frame.pages);
    assert.ok(pages[2], 'The fixture needs at least three compiled pages');
    const slide = index => '/slides/' + deck.generation + '/' + pages[index] + '.svg';
    let release, requested;
    const waiting = new Promise(resolve => { release = resolve; });
    const olderRequested = new Promise(resolve => { requested = resolve; });
    await context.route(origin + slide(1), async route => {
      if (route.request().frame().page() !== presenter) {
        requested();
        await waiting;
      }
      await route.continue().catch(() => {}); // Superseding the image may cancel the request.
    });
    await presenter.locator('#open-presenter').click();
    const popup = context.waitForEvent('page');
    await presenter.locator('#audience-window').click();
    const audience = await popup;
    await audience.locator(projected).waitFor();
    await presenter.locator('#next-page').click();
    await olderRequested;
    await presenter.locator('#next-page').click();
    const expectLatest = () => audience.waitForFunction(({ projected, source }) => {
      const image = document.querySelector(projected);
      return image?.getAttribute('src') === source && image.complete && image.naturalWidth > 0;
    }, { projected, source: slide(2) });
    try {
      await expectLatest();
    } finally {
      release();
    }
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(await audience.locator(projected).getAttribute('src'), slide(2));
  } finally { await browser.close(); }
});
