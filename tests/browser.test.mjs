import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const origin = process.env.STUDIO_BROWSER_TEST_URL;
const scriptFile = process.env.STUDIO_BROWSER_TEST_SCRIPT;

test('Escape returns to the script reader without saving and yields to contextual controls', {
  skip: !origin, timeout: 45_000,
}, async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
    await page.goto(origin);
    await page.locator('#stage-cover').waitFor({ state: 'hidden' });
    const editor = page.locator('#script-editor');
    const edit = page.locator('#toggle-edit');
    const reader = page.locator('#reader');
    const save = page.locator('#save-script');
    const get = () => page.request.get(origin + '/api/script').then(result => result.json());
    const before = await get();
    await edit.click();
    const original = await editor.inputValue();
    await page.keyboard.press('Escape');
    await reader.waitFor();
    assert.equal(await reader.evaluate(node => document.activeElement === node), true);
    assert.equal(await save.isEnabled(), false);

    await edit.click();
    const draft = 'The representations is irreducible. A bijecton. <fmt b=1 h=sage>Exact</fmt> $v_F$ and $\\mathbbm{1}_A$.';
    await editor.fill(draft);
    await page.locator('#find-replace').click();
    await page.locator('#replace-dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#replace-dialog').waitFor({ state: 'hidden' });
    assert.equal(await editor.isVisible(), true);

    await editor.press('Control+Home');
    await editor.press('Shift+ArrowRight');
    await page.locator('#format-bar').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#format-bar').waitFor({ state: 'hidden' });
    assert.equal(await editor.isVisible(), true);

    const spelling = page.locator('.spelling-underline').filter({ hasText: /^bijecton$/ });
    await spelling.waitFor();
    const mark = await spelling.boundingBox();
    await page.mouse.click(mark.x + mark.width / 2, mark.y + mark.height / 2, { button: 'right' });
    const menu = page.getByRole('menu', { name: 'Spelling suggestions' });
    await menu.waitFor();
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    assert.equal(await editor.isVisible(), true);
    const grammar = page.locator('.grammar-underline').filter({ hasText: /^is$/ }).first();
    await grammar.waitFor();
    const word = await grammar.boundingBox();
    await page.mouse.click(word.x + word.width / 2, word.y + word.height / 2, { button: 'right' });
    const grammarMenu = page.getByRole('menu', { name: 'Grammar suggestions' });
    await grammarMenu.waitFor();
    await page.keyboard.press('Escape');
    await grammarMenu.waitFor({ state: 'hidden' });
    assert.equal(await editor.inputValue(), draft);

    await editor.evaluate(node => node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
    await page.keyboard.press('Escape');
    assert.equal(await editor.isVisible(), true);
    await editor.evaluate(node => node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
    await editor.press('End');
    await page.keyboard.press('Escape');
    await reader.getByText('Exact', { exact: true }).waitFor();
    assert.equal(await editor.isVisible(), false);
    assert.ok(await reader.locator('.katex').count() >= 2);
    assert.equal(await save.isEnabled(), true);
    assert.equal((await get()).revision, before.revision);

    await edit.click();
    assert.equal(await editor.inputValue(), draft);
    await editor.press('Control+z');
    assert.equal(await editor.inputValue(), original);
    await editor.press('Control+y');
    assert.equal(await editor.inputValue(), draft);
    await editor.press('Escape');
    await save.click();
    await page.waitForFunction(() => document.getElementById('file-status').textContent === 'Saved to file');
    assert.notEqual((await get()).revision, before.revision);
    await edit.click();
    assert.equal(await editor.inputValue(), draft);
    const slide = await page.locator('.stage-image:not([hidden])').getAttribute('src');
    await page.locator('#timer-toggle').click();
    await page.locator('#open-presenter').click();
    assert.equal(await editor.isVisible(), false, 'Independent controls exit editing');
    const opened = page.context().waitForEvent('page');
    await page.locator('#audience-window').click();
    const audience = await opened;
    await audience.locator('body > img:not([hidden])').waitFor();
    await page.bringToFront();
    await page.getByRole('button', { name: 'Public ink', exact: true }).click();
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const surface = await page.locator('#public-annotation-layer').boundingBox();
    await page.mouse.click(surface.x + surface.width * .45, surface.y + surface.height * .72);
    const annotation = page.getByLabel('Public annotation text');
    await annotation.fill('Cancel this mark');
    assert.equal(await edit.getAttribute('aria-pressed'), 'false');
    await annotation.press('Escape');
    await annotation.waitFor({ state: 'detached' });
    assert.equal(await edit.getAttribute('aria-pressed'), 'false', 'Cancelling public text must leave the reader open');
    await edit.click();
    assert.equal(await editor.inputValue(), draft);
    assert.equal(await audience.getByText('Cancel this mark').count(), 0);
    await editor.press('Escape');
    await reader.waitFor();
    assert.equal(await audience.locator('body > img:not([hidden])').getAttribute('src'), slide);
    assert.equal(await page.locator('#timer-toggle').getAttribute('aria-label'), 'Pause timer');
    await audience.close();
    await edit.click();
    await editor.fill(original);
    await save.click();
    await page.waitForFunction(async revision => (await (await fetch('/api/script')).json()).revision === revision, before.revision);
  } finally { await browser.close(); }
});
async function launchBrowser() {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  return chromium.launch({ executablePath: process.env.STUDIO_BROWSER_PATH });
}

test('external Markdown edits preserve the cursor and protect drafts until manual Save', {
  skip: !origin || !scriptFile, timeout: 40_000,
}, async () => {
  const initial = await readFile(scriptFile, 'utf8');
  const temp = scriptFile + '.editor-test-' + randomUUID();
  const atomicSave = async source => { await writeFile(temp, source); await rename(temp, scriptFile); };
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(origin);
    await page.locator('#slide-title:not(:empty)').waitFor();
    await page.locator('#toggle-edit').click();
    const editor = page.locator('#script-editor');
    const before = await editor.inputValue();
    const currentDisk = async () => (await page.request.get(origin + '/api/script')).json();
    const { frames } = await currentDisk();
    const deck = await (await page.request.get(origin + '/api/deck')).json();
    const [first, second] = deck.frames;
    assert.ok(frames[first.id].body && frames[second.id].body);
    const firstBody = frames[first.id].body;
    const secondBody = frames[second.id].body;
    assert.ok(initial.includes(firstBody) && initial.includes(secondBody));
    await editor.press('Control+End');
    const prefix = 'An external copy edit. ';
    const compatible = initial.replace(firstBody, prefix + firstBody);
    await atomicSave(compatible);
    await page.waitForFunction(value => document.querySelector('#script-editor').value === value, prefix + before);
    assert.equal(await editor.evaluate(node => node.selectionStart), prefix.length + before.length);

    const draft = prefix + before + '\n\nA pending rehearsal sentence.';
    await editor.fill(draft);
    const other = compatible.replace(secondBody, 'Another external edit. ' + secondBody);
    await atomicSave(other);
    await page.locator('#next-frame').click();
    await page.locator('#reader').waitFor();
    await page.locator('#toggle-edit').click();
    await page.waitForFunction(() => document.querySelector('#script-editor').value.startsWith('Another external edit. '));
    await page.locator('#previous-frame').click();
    await page.locator('#reader').waitFor();
    await page.locator('#toggle-edit').click();
    assert.equal(await editor.inputValue(), draft);
    assert.equal(await page.locator('#review-script').isVisible(), false);
    assert.equal(await readFile(scriptFile, 'utf8'), other);

    const overlap = other.replace(prefix + firstBody, 'The overlapping file version.');
    await atomicSave(overlap);
    await page.locator('#review-script').click();
    assert.equal(await editor.inputValue(), draft);
    await page.locator('#keep-local').click();
    await page.locator('#save-script').click();
    await page.waitForFunction(() => document.querySelector('#file-status').textContent === 'Saved to file');
    const saved = await currentDisk();
    assert.equal(saved.frames[first.id].body.replace(/\r\n/g, '\n'), draft);
    assert.equal(saved.frames[second.id].body, 'Another external edit. ' + secondBody);
  } finally {
    await browser.close();
    await atomicSave(initial).finally(() => rm(temp, { force: true }));
  }
});

test('complete formulas scale in the editable preview and retain mathematical script styles', {
  skip: !origin, timeout: 35_000,
}, async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(origin);
    await page.locator('#slide-title:not(:empty)').waitFor();
    await page.locator('#toggle-edit').click();
    const editor = page.locator('#script-editor');
    const nested = String.raw`\( \mathbbm{1}^{\mathbbm{1}_{\mathbbm{1}}} \)`;
    const sample = nested + '\n\n' + String.raw`$\mathbbm{1}$, $\mathbbm{1}_A$, $v_F$, $v_{F'}$, $a_{ij}$, $a_{i_j}$, $x_i^n$,
$x^{n^2}$, $\mathfrak{o}_F$, $\mathfrak{p}_F$, $\varpi_F$, $\mathrm{GL}_2(F)$,
$\overline{\mathbb{Q}}_{\ell}$, $\operatorname{Hom}_G(V,W)$, $\dfrac{v_F(x)}{v_F(y)}$.`;
    await editor.fill(sample);
    const preview = page.locator('#editor-preview');
    const math = preview.locator('.katex').first();
    const allSizes = () => math.locator('.katex-html [class*="studio-bbm"]').evaluateAll(elements =>
      elements.map(element => parseFloat(getComputedStyle(element).fontSize)));
    await preview.locator('.studio-bbm5').waitFor();
    assert.equal(await preview.locator('.katex').count(), 16);
    assert.equal(await preview.locator('.math-error').count(), 0);
    const base = await allSizes();
    assert.equal(base.length, 3);
    assert.ok(base[0] > base[1] && base[1] > base[2]);
    assert.ok(Math.abs(base[1] / base[0] - 0.7) < 0.01);
    assert.ok(Math.abs(base[2] / base[0] - 0.5) < 0.01);
    const fonts = await math.locator('.katex-html [class*="studio-bbm"]').evaluateAll(elements =>
      elements.map(element => getComputedStyle(element).fontFamily));
    assert.deepEqual(fonts, ['"Studio BBM 10"', '"Studio BBM 7"', '"Studio BBM 5"']);
    await editor.evaluate((node, end) => node.setSelectionRange(0, end), nested.length);
    await page.locator('#format-bar [data-value="+1"]').click();
    assert.ok((await editor.inputValue()).startsWith('<fmt z=1>' + nested + '</fmt>'));
    await preview.locator('.fmt-z-1 .studio-bbm5').waitFor();
    const larger = await allSizes();
    assert.ok(larger.every((size, index) => Math.abs(size / base[index] - 1.1) < 0.01));
    assert.equal(await editor.evaluate(node => node.value.slice(node.selectionStart, node.selectionEnd)), nested);
    await page.locator('#toggle-edit').click();
    await page.locator('#toggle-theme').click();
    await page.locator('#open-settings').click();
    await page.locator('#setting-font').press('End');
    await page.locator('#settings-dialog [data-close]').click();
    assert.equal(await page.locator('#script-content .katex').count(), 16);
    assert.equal(await page.locator('#script-content .math-error').count(), 0);
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  } finally { await browser.close(); }
});
test('navigator, BBM rendering, draft review and Audience View in a browser', { skip: !origin, timeout: 40_000 }, async () => {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1350, height: 800 } });
    const page = await context.newPage();
    const external = [];
    page.on('request', request => {
      if (!request.url().startsWith(origin + '/')) external.push(request.url());
    });
    await page.goto(origin);
    await page.locator('#slide-title:not(:empty)').waitFor();
    const navigator = page.locator('#slide-navigator');
    const toggle = page.locator('#toggle-navigator');
    if (!await navigator.isVisible()) await toggle.click();
    const active = navigator.locator('[aria-current="page"]');
    const first = await active.getAttribute('data-page');
    const stage = page.locator('#slide-stage');
    const width = (await stage.boundingBox()).width;
    for (let repeat = 0; repeat < 2; repeat++) {
      await toggle.click();
      assert.equal(await navigator.isVisible(), false);
      assert.equal(await toggle.getAttribute('aria-label'), 'Show slide navigator');
      assert.ok((await stage.boundingBox()).width > width);
      await toggle.focus();
      await toggle.press('Enter');
      assert.equal(await navigator.isVisible(), true);
      assert.equal(await toggle.getAttribute('aria-label'), 'Hide slide navigator');
      assert.equal(await active.getAttribute('data-page'), first);
    }
    await toggle.click();
    await page.reload();
    await page.locator('#slide-title:not(:empty)').waitFor();
    assert.equal(await navigator.isVisible(), false);
    await toggle.click();
    await navigator.locator('#navigator-list').dispatchEvent('wheel', { deltaY: 99 });
    assert.equal(await active.getAttribute('data-page'), first);
    await page.locator('#next-page').click();
    assert.notEqual(await active.getAttribute('data-page'), first);
    await navigator.locator('[data-page="' + first + '"]').click();
    assert.equal(await active.getAttribute('data-page'), first);

    await page.setViewportSize({ width: 520, height: 780 });
    const stackedLayout = await page.evaluate(() => {
      const reader = document.getElementById('reader');
      const content = document.getElementById('script-content');
      const stage = document.getElementById('slide-stage');
      const image = [...stage.querySelectorAll('img')].find(node => !node.hidden);
      const original = Array.from(content.childNodes);
      const paragraph = document.createElement('p');
      paragraph.textContent = 'One short line.';
      content.replaceChildren(paragraph);
      const short = {
        article: content.offsetHeight,
        paragraph: paragraph.offsetHeight,
        stageGap: stage.clientHeight - image.clientHeight,
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
      const paragraphs = Array.from({ length: 60 }, (_, i) => {
        const item = document.createElement('p');
        item.textContent = 'Speaking line ' + (i + 1);
        return item;
      });
      content.replaceChildren(...paragraphs);
      window.scrollTo(0, document.documentElement.scrollHeight);
      const end = paragraphs.at(-1).getBoundingClientRect().bottom;
      const readerGap = reader.getBoundingClientRect().bottom - end;
      content.replaceChildren(...original);
      window.scrollTo(0, 0);
      return { ...short, readerGap, end, viewport: innerHeight };
    });
    assert.equal(stackedLayout.article, stackedLayout.paragraph);
    assert.ok(stackedLayout.stageGap < 48, 'Stacked stage should follow the slide aspect ratio');
    assert.equal(stackedLayout.horizontalOverflow, 0);
    assert.ok(stackedLayout.end <= stackedLayout.viewport + 1 && stackedLayout.readerGap < 36);
    await page.setViewportSize({ width: 1350, height: 800 });

    await page.locator('#toggle-edit').click();
    const sample = String.raw`Teh function is an unique operator. It have $\mathbbm{1}_A$. <fmt b=1>Teh word</fmt>.`;
    await page.locator('#script-editor').fill(sample);
    await page.locator('#editor-preview .studio-bbm10').waitFor();
    const fonts = await page.evaluate(async () => {
      const loaded = await document.fonts.load('16px "Studio BBM 10"', '1');
      return loaded.length > 0;
    });
    assert.ok(fonts);
    await page.locator('#open-language').click();
    await page.locator('#language-current').click();
    await page.getByRole('button', { name: 'Accept “The”', exact: true }).first().click();
    assert.equal(await page.locator('#reader').isVisible(), true);
    assert.match(await page.locator('#script-content').textContent(), /^The function/);
    await page.locator('[data-language-history="undo"]').click();
    assert.match(await page.locator('#script-content').textContent(), /^Teh function/);
    await page.keyboard.press('Escape');
    await page.locator('#toggle-edit').click();
    assert.equal(await page.locator('#script-editor').inputValue(), sample);
    assert.equal(await page.locator('#save-script').isEnabled(), true);

    const audience = await context.newPage();
    await audience.goto(origin + '/audience');
    assert.equal(await audience.locator('#slide-navigator, #language-dialog, #script-editor').count(), 0);
    assert.deepEqual(external, []);
  } finally { await browser.close(); }
});

test('live grammar and punctuation decorate the editor and apply explicit local corrections', { skip: !origin, timeout: 35_000 }, async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const external = [];
    page.on('request', request => { if (!request.url().startsWith(origin + '/')) external.push(request.url()); });
    await page.goto(origin);
    await page.locator('#slide-title:not(:empty)').waitFor();
    await page.locator('#toggle-edit').click();
    const editor = page.locator('#script-editor');
    const sample = String.raw`The representations is irreducible. These results provides a classification.
The theorem establish a correspondence. We will now discuss discuss the construction.
The operator has an unique form. The proof includes $\mathrm{GL}_2(F)$ and a bijecton , as shown.`;
    await editor.fill(sample);
    const grammar = page.locator('.grammar-underline');
    for (const text of ['is', 'provides', 'establish', 'discuss discuss', 'an']) {
      await grammar.filter({ hasText: new RegExp('^' + text + '$') }).first().waitFor();
    }
    const spelling = page.locator('.spelling-underline').filter({ hasText: /^bijecton$/ });
    await spelling.waitFor();
    const colour = target => target.evaluate(node => getComputedStyle(node).textDecorationColor);
    const wrong = grammar.filter({ hasText: /^is$/ });
    assert.notEqual(await colour(wrong), await colour(spelling));
    const diskRevision = async () => (await (await page.request.get(origin + '/api/script')).json()).revision;
    const diskBefore = await diskRevision();
    const documentHeight = () => page.evaluate(() => document.scrollingElement.scrollHeight);
    const before = await documentHeight();
    const rectangle = await wrong.boundingBox();
    assert.ok(rectangle);
    await page.mouse.click(rectangle.x + rectangle.width / 2, rectangle.y + rectangle.height / 2, { button: 'right' });
    const menu = page.getByRole('menu', { name: 'Grammar suggestions' });
    await menu.waitFor();
    assert.equal(await documentHeight(), before);
    assert.ok(await menu.getByText('Use the plural verb form with this subject.').isVisible());
    await menu.getByRole('menuitem', { name: 'are', exact: true }).click();
    const corrected = sample.replace('representations is', 'representations are');
    assert.equal(await editor.inputValue(), corrected);
    assert.equal(await page.locator('#save-script').isEnabled(), true);
    assert.equal(await diskRevision(), diskBefore);
    await page.locator('#undo').click();
    assert.equal(await editor.inputValue(), sample);
    await page.locator('#redo').click();
    assert.equal(await editor.inputValue(), corrected);
    await page.locator('#save-script').click();
    await page.waitForFunction(async revision => {
      const response = await fetch('/api/script');
      return response.ok && (await response.json()).revision !== revision;
    }, diskBefore);
    assert.deepEqual(external, []);
  } finally { await browser.close(); }
});

test('typing, right-click, correction, undo, and local dictionary use the actual editor', { skip: !origin, timeout: 35_000 }, async () => {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1120, height: 810 } });
    const page = await context.newPage();
    const external = [];
    page.on('request', request => { if (!request.url().startsWith(origin + '/')) external.push(request.url()); });
    await page.goto(origin);
    await page.locator('#slide-title:not(:empty)').waitFor();
    const edit = page.locator('#toggle-edit');
    await edit.click();
    const editor = page.locator('#script-editor');
    await editor.fill(String.raw`Let $v_F$ denote the valuation. <fmt b=1 h=sage>bijecton</fmt>. `);
    await editor.press('End');
    await editor.pressSequentially('bijecton.');
    const source = await editor.inputValue();
    const marks = page.locator('.spelling-underline').filter({ hasText: /^bijecton$/ });
    await marks.nth(1).waitFor();
    const decoration = await marks.first().evaluate(node => getComputedStyle(node).textDecorationStyle);
    assert.equal(decoration, 'wavy');
    const pageExtent = () => page.evaluate(() => document.scrollingElement.scrollHeight);
    const rightClick = async index => {
      const box = await marks.nth(index).boundingBox();
      assert.ok(box);
      const before = await pageExtent();
      await page.mouse.click(box.x + Math.min(box.width / 2, 10), box.y + box.height / 2, { button: 'right' });
      await page.getByRole('menu', { name: 'Spelling suggestions' }).waitFor();
      assert.equal(await pageExtent(), before);
    };
    const diskBefore = await (await page.request.get(origin + '/api/script')).json();
    await rightClick(0);
    await page.getByRole('menuitem', { name: 'bijection', exact: true }).click();
    assert.equal(await editor.inputValue(), source.replace('>bijecton<', '>bijection<'));
    assert.equal(await page.locator('#save-script').isEnabled(), true);
    assert.equal((await (await page.request.get(origin + '/api/script')).json()).revision, diskBefore.revision);
    await page.locator('#undo').click();
    assert.equal(await editor.inputValue(), source);
    await marks.nth(1).waitFor();
    await rightClick(1);
    await page.getByRole('menuitem', { name: 'Ignore Once' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('.spelling-underline')]
      .filter(mark => mark.textContent === 'bijecton').length === 1);
    assert.equal(await marks.count(), 1);
    await rightClick(0);
    await page.getByRole('menuitem', { name: 'Add to Dictionary' }).click();
    await marks.first().waitFor({ state: 'hidden' });
    assert.equal(await editor.inputValue(), source);
    await page.reload();
    await page.locator('#slide-title:not(:empty)').waitFor();
    await page.locator('#toggle-edit').click();
    await editor.fill(source);
    await editor.press('End');
    await editor.pressSequentially(' recieve.');
    await page.locator('.spelling-underline').filter({ hasText: /^recieve$/ }).waitFor();
    assert.equal(await marks.count(), 0);
    assert.deepEqual(external, []);
  } finally { await browser.close(); }
});


test('appearance and panel width persist, and the formatting and replacement tools keep an unsaved draft local', {
  skip: !origin, timeout: 35000,
}, async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(origin);
    await page.locator('#slide-title:not(:empty)').waitFor();
    await page.locator('#toggle-theme').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    const divider = page.locator('#divider');
    const initialWidth = Number(await divider.getAttribute('aria-valuenow'));
    await divider.press('ArrowRight');
    const changedWidth = Number(await divider.getAttribute('aria-valuenow'));
    assert.ok(changedWidth > initialWidth);
    await page.reload();
    await page.locator('#slide-title:not(:empty)').waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    assert.equal(Number(await divider.getAttribute('aria-valuenow')), changedWidth);
    await page.locator('#toggle-theme').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');

    const before = await (await page.request.get(origin + '/api/script')).json();
    await page.locator('#toggle-edit').click();
    const editor = page.locator('#script-editor');
    const draft = 'Alpha and Alpha in prose. $\\text{Alpha}$ in mathematics.';
    await editor.fill(draft);
    await editor.press('Home');
    await editor.press('Control+Home');
    for (let i = 0; i < 5; i++) await editor.press('Shift+ArrowRight');
    await page.locator('#format-bar [data-format="b"]').click();
    assert.match(await editor.inputValue(), /<fmt b=1>Alpha/);

    await page.locator('#find-replace').click();
    await page.locator('#find-text').fill('Alpha');
    await page.locator('#replace-text').fill('Beta');
    await page.locator('#replace-all').click();
    assert.match(await editor.inputValue(), /<fmt b=1>Beta/);
    assert.match(await editor.inputValue(), /and Beta in prose/);
    assert.match(await editor.inputValue(), /\\text\{Alpha\}/);
    const after = await (await page.request.get(origin + '/api/script')).json();
    assert.equal(after.revision, before.revision);
  } finally { await browser.close(); }
});



test('private preparation is saved separately and survives reopening the studio workspace', {
  skip: !origin, timeout: 35_000,
}, async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(origin);
    await page.locator('#slide-title:not(:empty)').waitFor();
    const beforeScript = await (await page.request.get(origin + '/api/script')).json();
    await page.locator('#open-notes').click();
    for (const type of ['private', 'pronunciation', 'annotation']) {
      await page.locator('[data-note="' + type + '"]').click();
      if (!await page.locator('#note-editor').isVisible()) await page.locator('#edit-note').click();
      await page.locator('#note-editor').fill('Fixture ' + type + ' with $v_F$.');
    }
    await page.locator('#save-notes').click();
    await page.locator('#save-notes').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('#save-notes').disabled);
    await page.locator('#notes-dialog [data-close]').click();

    await page.locator('#timer-toggle').click();
    await page.locator('#open-qa').click();
    assert.match(await page.locator('#timer-toggle').getAttribute('aria-label'), /start|resume/i);
    await page.locator('#add-question').click();
    await page.locator('#question-input').fill('Why this example?');
    await page.locator('#answer-input').fill('Explain $v_F$.');
    await page.locator('#save-qa').click();
    await page.waitForFunction(() => document.querySelector('#save-qa').disabled);
    await page.locator('#qa-dialog [data-close]').click();
    await page.reload();
    await page.locator('#slide-title:not(:empty)').waitFor();
    await page.locator('#open-notes').click();
    for (const type of ['private', 'pronunciation', 'annotation']) {
      await page.locator('[data-note="' + type + '"]').click();
      assert.match(await page.locator('#note-reading').textContent(), new RegExp('Fixture ' + type));
      assert.ok(await page.locator('#note-reading .katex').count());
    }
    await page.locator('#notes-dialog [data-close]').click();
    await page.locator('#open-qa').click();
    await page.getByRole('button', { name: 'Why this example?' }).click();
    assert.match(await page.locator('#qa-answer').textContent(), /Explain/);
    assert.ok(await page.locator('#qa-answer .katex').count());
    const afterScript = await (await page.request.get(origin + '/api/script')).json();
    assert.equal(afterScript.revision, beforeScript.revision);
    const audience = await browser.newPage();
    await audience.goto(origin + '/audience');
    assert.equal(await audience.locator('#notes-dialog, #qa-dialog, #script-content').count(), 0);
  } finally { await browser.close(); }
});
