import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const origin = process.env.STUDIO_BROWSER_TEST_URL;
const output = process.env.STUDIO_REHEARSAL_PDF_PROOF;
const watchSource = process.env.STUDIO_REHEARSAL_WATCH_TEX;
const formulae = String.raw`$\mathbbm{1}$, $\mathbbm{1}_A$, $v_F$, $v_{F'}$, $a_{i_j}$, $x^{n^2}$,
$\mathfrak{o}_F$, $\varpi_F$, $\mathrm{GL}_2(F)$ and $\overline{\mathbb{Q}}_\ell$.

\[
\dfrac{v_F(x)}{v_F(y)}
\]

<fmt h=sage c=glacier z=1>A formatted expression $a_{i_j}$.</fmt>`;
const draftText = 'Unique rehearsal draft phrase.';
const finishText = 'This final continuation sentence remains intact.';
const inkText = 'Public ink PDF fixture';
const noteText = 'Private PDF fixture';

test('rehearsal export renders saved and draft PDFs through the real workspace', { skip: !origin, timeout: 125_000 },
  async () => {
    const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
    const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
    const browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
    try {
      const context = await browser.newContext({ viewport: { width: 1380, height: 885 }, acceptDownloads: true });
      context.setDefaultTimeout(16_000);
      await context.addInitScript(() => {
        window.print = () => document.documentElement.setAttribute('data-print-requested', 'true');
      });
      const studio = await context.newPage();
      await studio.goto(origin);
      await studio.locator('#stage-cover').waitFor({ state: 'hidden' });
      const get = route => studio.request.get(origin + route).then(response => response.json());
      const deck = await get('/api/deck');
      const original = await get('/api/script');
      await studio.locator('#toggle-edit').click();
      const editor = studio.locator('#script-editor');
      const authored = await editor.inputValue();
      const paragraphs = Array.from({ length: 42 }, (_, index) =>
        `Trial paragraph ${String(index + 1).padStart(2, '0')}. Read the current slide and rehearse this passage at a measured pace. The original authorship and the complete sequence matter.`);
      await editor.fill(authored + '\n\n### ' + draftText + '\n\n' + formulae + '\n\n' +
        paragraphs.join('\n\n') + '\n\n' + finishText);

      await studio.locator('#open-presenter').click();
      const audienceOpened = context.waitForEvent('page');
      await studio.locator('#audience-window').click();
      const audience = await audienceOpened;
      await audience.locator('img:not([hidden])').waitFor();
      const originalPage = await audience.locator('img:not([hidden])').getAttribute('src');
      await studio.bringToFront();
      await studio.getByRole('button', { name: 'Public ink', exact: true }).click();
      await studio.getByRole('button', { name: 'Text', exact: true }).click();
      if (!deck.frames[0].title.includes('Samples')) await studio.getByRole('button', { name: 'White', exact: true }).click();
      const slideBox = await studio.locator('#public-annotation-layer').boundingBox();
      await studio.mouse.click(slideBox.x + slideBox.width * .45, slideBox.y + slideBox.height * .76);
      const annotation = studio.getByLabel('Public annotation text');
      await annotation.fill(inkText);
      await annotation.press('Enter');
      await audience.getByText(inkText, { exact: true }).waitFor();
      await studio.getByRole('button', { name: 'Public ink', exact: true }).click();
      await studio.getByRole('button', { name: 'Navigate', exact: true }).click();

      const dialog = studio.getByRole('dialog', { name: 'Export Rehearsal PDF' });
      const choose = name => dialog.locator(`[name="${name}"]`);
      const previewButton = () => dialog.getByRole('button', { name: 'Open print preview' });
      const open = async () => {
        await studio.locator('#open-settings').click();
        await studio.getByRole('button', { name: 'Export Rehearsal PDF' }).click();
        await dialog.waitFor();
      };
      const preview = async () => {
        const popup = context.waitForEvent('page');
        await previewButton().click();
        const book = await popup;
        await book.locator('#rehearsal-book[aria-busy=false]').waitFor();
        await book.locator('.paper').first().waitFor();
        return book;
      };
      const pdf = async (book, name) => {
        await book.locator('#print-pdf').click();
        assert.equal(await book.locator('html').getAttribute('data-print-requested'), 'true');
        if (output) await mkdir(output, { recursive: true });
        const result = await book.pdf({
          ...(output ? { path: join(output, name) } : {}),
          preferCSSPageSize: true, printBackground: true, tagged: true, outline: true,
        });
        assert.ok(result.subarray(0, 5).toString() === '%PDF-' && result.length > 10_000);
      };

      await open();
      await choose('range').selectOption('custom');
      await choose('custom').fill('3-1');
      await dialog.getByText(/range is reversed/).waitFor();
      assert.equal(await previewButton().isDisabled(), true);
      await choose('custom').fill(`${deck.frames.length},1,1`);
      await dialog.getByText(/included once/).waitFor();
      await dialog.getByText(/unsaved edits/).waitFor();
      const landscape = await preview();
      const saved = await landscape.locator('#rehearsal-book').innerText();
      assert.equal(await landscape.locator('.paper.stacked').count(), 0);
      for (const excluded of [draftText, inkText, noteText]) assert.ok(!saved.includes(excluded));
      await pdf(landscape, 'landscape.pdf');
      assert.doesNotMatch(await landscape.title(), /\$|\\mathrm|- Rehearsal - Rehearsal/);
      await landscape.close();

      await studio.bringToFront();
      await open();
      await choose('range').selectOption('current');
      await choose('unit').selectOption('pages');
      assert.equal(await choose('overlay').isDisabled(), true);
      await choose('layout').selectOption('stacked');
      await choose('scripts').selectOption('drafts');
      await choose('ink').check();
      await choose('notes').check();
      await choose('timing').check();
      const portrait = await preview();
      const content = await portrait.locator('#rehearsal-book').innerText();
      assert.ok(content.includes(draftText) && content.includes(finishText));
      for (const [i] of paragraphs.entries()) assert.equal(content.split('Trial paragraph ' + String(i + 1).padStart(2, '0') + '.').length, 2);
      assert.ok(await portrait.locator('.paper.stacked.continuation').count() > 0);
      assert.equal(await portrait.locator('.math-error').count(), 0);
      assert.ok(await portrait.locator('.katex').count() >= 12);
      assert.ok(await portrait.locator('.fmt-h-sage.fmt-c-glacier .katex').count());
      await portrait.getByText(inkText, { exact: true }).waitFor();
      if (process.env.STUDIO_REHEARSAL_PRIVATE_FIXTURE === '1') await portrait.getByText(noteText, { exact: true }).waitFor();
      await pdf(portrait, 'portrait.pdf');
      await portrait.close();

      assert.deepEqual(await get('/api/script'), original);
      assert.equal(await audience.locator('img:not([hidden])').getAttribute('src'), originalPage);
      await audience.getByText(inkText, { exact: true }).waitFor();

      await studio.bringToFront();
      await open();
      await choose('range').selectOption('current');
      const failedPage = `/slides/${deck.generation}/${deck.frames[0].pages.at(-1)}.svg`;
      await studio.route(origin + failedPage, route => route.fulfill({ status: 503, contentType: 'text/plain', body: 'Unavailable' }));
      await previewButton().click();
      await dialog.getByText(/could not be read/).waitFor();
      await studio.unroute(origin + failedPage);
      const recovered = await preview();
      assert.ok(await recovered.locator('.paper').count());
      await recovered.close();
      await studio.bringToFront();

      const overlayFrame = deck.frames.findIndex(frame => frame.pages.length > 1);
      if (overlayFrame >= 0) {
        await open();
        await choose('range').selectOption('custom');
        await choose('custom').fill(String(overlayFrame + 1));
        await choose('overlay').selectOption('all');
        const overlays = await preview();
        const frame = deck.frames[overlayFrame];
        await overlays.getByText('Overlay 1 of ' + frame.pages.length, { exact: true }).first().waitFor();
        assert.equal(await overlays.getByRole('link', { name: 'Go to the script.' }).count(), frame.pages.length - 1);
        assert.equal(await overlays.getByRole('link', { name: 'Go to the script.' }).first().getAttribute('href'),
          '#compiled-page-' + frame.pages[0]);
        await pdf(overlays, 'overlays.pdf');
        await overlays.close();
        await studio.bringToFront();
      }
      await open();
      const full = await preview();
      for (const frame of deck.frames) await full.locator('#compiled-page-' + frame.pages.at(-1)).waitFor({ state: 'attached' });
      assert.equal(await full.locator('.paper:not(.continuation)').count(), deck.frames.length);
      await pdf(full, 'entire-deck.pdf');
      await full.close();
    } finally {
      await browser.close();
    }
  });

test('an export keeps its captured deck while a replacement builds', {
  skip: !origin || !watchSource, timeout: 100_000,
}, async () => {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
  const authored = await readFile(watchSource, 'utf8');
  const revised = authored.replace('From Samples to Averages', 'Changed during rehearsal export');
  assert.notEqual(authored, revised, 'Run with a disposable copy of the neutral standalone sample.');
  try {
    const context = await browser.newContext();
    const studio = await context.newPage();
    await studio.goto(origin);
    await studio.locator('#stage-cover').waitFor({ state: 'hidden' });
    async function deckWithTitle(title, differentFrom) {
      const deadline = Date.now() + 45_000;
      while (Date.now() < deadline) {
        const response = await studio.request.get(origin + '/api/deck');
        const current = await response.json();
        if (current.frames[0].title === title && current.generation !== differentFrom) return current;
        await delay(250);
      }
      throw new Error('The watcher did not publish ' + title + '.');
    }
    const before = await deckWithTitle('From Samples to Averages');
    const beforeAsset = '/slides/' + before.generation + '/' + before.frames[0].pages.at(-1) + '.svg';
    await studio.waitForFunction(id => document.querySelector('.stage-image:not([hidden])')?.src.includes(id), before.generation);

    let resumeSlide;
    let noteFetch;
    const requested = new Promise(resolve => { noteFetch = resolve; });
    const wait = new Promise(resolve => { resumeSlide = resolve; });
    const routeSlide = async route => {
      if (route.request().resourceType() !== 'fetch') { await route.continue(); return; }
      noteFetch();
      await wait;
      await route.continue();
    };
    await studio.route(origin + beforeAsset, routeSlide);
    const open = async () => {
      await studio.locator('#open-settings').click();
      await studio.locator('#open-rehearsal-export').click();
      await studio.locator('#rehearsal-export-dialog [name=range]').selectOption('current');
    };
    await open();
    const popup = context.waitForEvent('page');
    await studio.getByRole('button', { name: 'Open print preview' }).click();
    const preview = await popup;
    let after;
    try {
      await requested;
      await writeFile(watchSource, revised, 'utf8');
      after = await deckWithTitle('Changed during rehearsal export', before.generation);
    } finally { resumeSlide(); }
    await preview.locator('#rehearsal-book[aria-busy=false] .paper').first().waitFor();
    assert.match(await preview.locator('.frame-title').first().innerText(), /From Samples to Averages/);
    assert.doesNotMatch(await preview.locator('#rehearsal-book').innerText(), /Changed during rehearsal export/);
    await preview.close();
    await studio.unroute(origin + beforeAsset, routeSlide);

    const afterAsset = '/slides/' + after.generation + '/' + after.frames[0].pages.at(-1) + '.svg';
    let finishFetch;
    let startFetch;
    const started = new Promise(resolve => { startFetch = resolve; });
    const hold = new Promise(resolve => { finishFetch = resolve; });
    await studio.route(origin + afterAsset, async route => {
      // The server may publish before the workspace polls. Hold only the export
      // copy, otherwise this route can deadlock the stage image awaited below.
      if (route.request().resourceType() !== 'fetch') { await route.continue(); return; }
      startFetch();
      await hold;
      await route.abort().catch(() => {});
    });
    await studio.bringToFront();
    await studio.waitForFunction(id => document.querySelector('.stage-image:not([hidden])')?.src.includes(id), after.generation);
    await open();
    try {
      await studio.getByRole('button', { name: 'Open print preview' }).click();
      await started;
      await studio.getByRole('button', { name: 'Cancel preparation' }).click();
      await studio.getByText('Export preparation cancelled.').waitFor();
    } finally { finishFetch(); }
    await studio.locator('#rehearsal-export-cancel').click();
    await studio.locator('#open-settings').click();
    await studio.locator('#open-exit-studio').click();
    await studio.locator('#discard-exit-studio').click();
    await studio.locator('#studio-exited-dialog').waitFor();
  } finally {
    await writeFile(watchSource, authored, 'utf8');
    await browser.close();
  }
});
