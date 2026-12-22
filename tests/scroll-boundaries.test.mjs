import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const origin = process.env.STUDIO_BROWSER_TEST_URL;

async function withStudio(run) {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.goto(origin);
    await page.locator('#slide-title:not(:empty)').waitFor();
    await run(page);
  } finally {
    await browser.close();
  }
}

async function sidebar(page, expanded) {
  const toggle = page.locator('#toggle-navigator');
  if (await page.locator('#navigator-list').isVisible() !== expanded) await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), String(expanded));
}

async function geometry(page) {
  return page.evaluate(() => {
    const root = document.scrollingElement;
    const footer = document.querySelector('.statusbar');
    const reader = document.querySelector('#reader');
    const end = document.querySelector('#script-content > :last-child');
    const rect = reader.getBoundingClientRect();
    const padding = parseFloat(getComputedStyle(reader).paddingBottom);
    const thumbnails = document.querySelector('#navigator-list');
    return {
      root: root.scrollHeight - root.clientHeight,
      rootTop: root.scrollTop,
      expectedRoot: Math.max(0, Math.ceil(footer.getBoundingClientRect().bottom + root.scrollTop) - root.clientHeight),
      reader: reader.scrollHeight - reader.clientHeight,
      readerTop: reader.scrollTop,
      expectedReader: Math.max(0, Math.ceil(end.getBoundingClientRect().bottom + reader.scrollTop - rect.top + padding) - reader.clientHeight),
      readerTail: rect.bottom - end.getBoundingClientRect().bottom,
      endBottom: end.getBoundingClientRect().bottom,
      padding,
      thumbnails: thumbnails.scrollHeight - thumbnails.clientHeight,
      thumbnailsTop: thumbnails.scrollTop,
      viewport: root.clientHeight,
      widthOverflow: root.scrollWidth - root.clientWidth,
    };
  });
}

function rootEndsAtWorkspace(boundary) {
  assert.ok(boundary.root <= boundary.expectedRoot + 1,
    'document scroll range ' + boundary.root + ' exceeds the footer boundary ' + boundary.expectedRoot);
  assert.equal(boundary.widthOverflow, 0);
}

async function wheel(page, target, distance) {
  const box = await page.locator(target).boundingBox();
  const size = page.viewportSize();
  await page.mouse.move(box.x + Math.min(box.width / 2, 36), Math.min(box.y + 16, size.height - 8));
  await page.mouse.wheel(0, distance);
}

test('mathematical thumbnail overflow stays in the navigator in each layout', { skip: !origin, timeout: 40_000 }, async () => {
  await withStudio(async page => {
    await sidebar(page, true);
    const list = page.locator('#navigator-list');
    const mathRow = list.locator('button:has(.katex-mathml)').first();
    // Extend the real rendered thumbnail markup beyond even a full-height desktop viewport.
    await mathRow.evaluate((row) => {
      const fragment = document.createDocumentFragment();
      for (let index = 0; index < 20; index++) fragment.append(row.cloneNode(true));
      document.querySelector('#navigator-list').append(fragment);
    });
    const activeSlide = await page.locator('#slide-title').textContent();
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 520, height: 780 }]) {
      await page.setViewportSize(viewport);
      for (const expanded of [true, false, true, false]) {
        await sidebar(page, expanded);
        const boundary = await geometry(page);
        rootEndsAtWorkspace(boundary);
        if (!expanded) continue;
        assert.ok(boundary.thumbnails > 1000);
        await wheel(page, '#navigator-list', 100_000);
        await page.waitForFunction(() => {
          const list = document.querySelector('#navigator-list');
          return list.scrollTop >= list.scrollHeight - list.clientHeight - 1;
        });
        assert.equal((await geometry(page)).rootTop, boundary.rootTop);
        assert.equal(await page.locator('#slide-title').textContent(), activeSlide);
      }
    }
  });
});

test('script scrolling follows the rendered content and keeps slide navigation independent', { skip: !origin, timeout: 40_000 }, async () => {
  await withStudio(async page => {
    await page.setViewportSize({ width: 1350, height: 800 });
    const activeSlide = await page.locator('#slide-title').textContent();
    const edit = page.locator('#toggle-edit');
    const source = page.locator('#script-editor');
    const long = Array.from({ length: 55 }, (_, i) => 'Speaking paragraph ' + (i + 1) + '.');
    const math = String.raw`Inline $\mathbbm{1}_{A^2}$.

\[
\frac{\frac{x_1}{x_2}}{1+\frac{1}{y^2}}
\]

<fmt b=1 i=1 u=1 s=1 h=sage c=glacier z=2>Formatted reading</fmt>.`;
    for (const expanded of [true, false]) {
      await sidebar(page, expanded);
      for (const [sample, scrolls] of [[math, false], ['', false], ['One line.', false], [[...long, math, 'Final speaking line.'].join('\n\n'), true]]) {
        await edit.click();
        await source.fill(sample);
        await edit.click();
        const start = await geometry(page);
        rootEndsAtWorkspace(start);
        assert.ok(Math.abs(start.reader - start.expectedReader) <= 1);
        if (sample.includes('Formatted reading')) {
          assert.ok(await page.locator('#script-content .studio-bbm7, #script-content .studio-bbm10').first().isVisible());
          assert.ok(await page.locator('#script-content .math-display .katex-display').isVisible());
          assert.ok(await page.locator('#script-content .fmt-b-1.fmt-i-1.fmt-u-1.fmt-s-1.fmt-h-sage.fmt-c-glacier').isVisible());
        }
        if (!scrolls) {
          assert.equal(start.reader, 0);
          continue;
        }
        assert.ok(start.reader > 500);
        await wheel(page, '#reader', 100_000);
        await page.waitForFunction(() => {
          const reader = document.querySelector('#reader');
          return reader.scrollTop >= reader.scrollHeight - reader.clientHeight - 1;
        });
        const bottom = await geometry(page);
        assert.ok(Math.abs(bottom.readerTail - bottom.padding) <= 1);
        assert.equal(bottom.rootTop, 0);
        assert.equal(await page.locator('#slide-title').textContent(), activeSlide);
      }
    }

    await page.setViewportSize({ width: 520, height: 780 });
    await page.locator('#rehearsal-mode').click();
    const stack = await geometry(page);
    rootEndsAtWorkspace(stack);
    assert.equal(stack.reader, 0);
    await wheel(page, '.script-heading', 100_000);
    await page.waitForFunction(() => window.scrollY >= document.scrollingElement.scrollHeight - innerHeight - 1);
    const bottom = await geometry(page);
    assert.ok(bottom.endBottom <= bottom.viewport);
    assert.ok(Math.abs(bottom.readerTail - bottom.padding) <= 1);
    await page.locator('#standard-mode').click();
    for (const expanded of [true, false]) {
      await sidebar(page, expanded);
      await edit.click();
      await source.fill('One line.');
      await edit.click();
      const short = await geometry(page);
      rootEndsAtWorkspace(short);
      assert.equal(short.reader, 0);
      assert.ok(Math.abs(short.readerTail - short.padding) <= 1);
    }

    await page.setViewportSize({ width: 1350, height: 800 });
    await page.evaluate(() => scrollTo(0, 0));
    await wheel(page, '#slide-stage', 100);
    await page.waitForFunction(title => document.querySelector('#slide-title').textContent !== title, activeSlide);
    await page.reload();
    await page.locator('#slide-title:not(:empty)').waitFor();
    rootEndsAtWorkspace(await geometry(page));
  });
});

test('navigation controls fit at narrow widths and throughout the divider range', { skip: !origin, timeout: 35_000 }, async () => {
  await withStudio(async page => {
    await page.locator('.stage-image:not([hidden])').waitFor();
    const divider = page.locator('#divider');
    const runway = await page.evaluate(async () => (await (await fetch('/api/deck')).json()).count);
    assert.ok(runway > 2, 'The browser fixture should provide adjacent slide previews');
    await page.locator('#next-frame').click();
    const current = await page.locator('#frame-position').textContent();

    async function fit(label) {
      const measured = await page.evaluate(() => {
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const overhang = (selector, panel) => {
          const area = bounds(selector);
          const owner = bounds(panel);
          return Math.max(0, owner.left - area.left, area.right - owner.right);
        };
        const overlap = (first, second) => {
          const a = bounds(first);
          const b = bounds(second);
          return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
            Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        };
        return {
          document: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth,
          header: overhang('.modes', '.topbar'),
          slideToolbar: overhang('.slide-heading-actions', '.slides-panel'),
          scriptToolbar: overhang('.script-tools', '.script-panel'),
          scriptButtons: Math.max(...[...document.querySelectorAll('.script-tools button')].map(button => {
            const box = button.getBoundingClientRect();
            const header = bounds('.script-heading');
            return Math.max(header.left - box.left, box.right - header.right,
              header.top - box.top, box.bottom - header.bottom, 25 - box.width, 25 - box.height);
          })),
          navigation: overhang('.transport-controls', '.slides-panel'),
          previousPreview: overlap('#previous-preview', '#previous-frame'),
          nextPreview: overlap('#next-preview', '#next-frame'),
        };
      });
      for (const [surface, overflow] of Object.entries(measured)) {
        assert.ok(overflow <= 1, label + ': ' + surface + ' overflows or overlaps by ' + overflow);
      }
      assert.equal(await page.locator('#frame-position').textContent(), current);
    }

    for (const width of [320, 360, 760, 761, 850, 1024, 1152, 1280, 1920]) {
      await page.setViewportSize({ width, height: 680 });
      await sidebar(page, true);
      await fit(width + 'px with navigator');
      await sidebar(page, false);
      await fit(width + 'px without navigator');
      if (!await divider.isVisible()) continue;

      for (const [edge, ratio] of [['left', 29], ['right', 71]]) {
        const handle = await divider.boundingBox();
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
        await page.mouse.down();
        await page.mouse.move(edge === 'left' ? 0 : width - 1, handle.y + handle.height / 2);
        await page.mouse.up();
        assert.equal(Number(await divider.getAttribute('aria-valuenow')), ratio);
        await fit(width + 'px with divider at ' + ratio + '%');
      }
      await divider.press('Home');
    }
  });
});

