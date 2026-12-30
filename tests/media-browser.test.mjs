import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const origin = process.env.STUDIO_BROWSER_TEST_URL;
const clip = process.env.STUDIO_DISPOSABLE_MEDIA_TEST_VIDEO;

// Use an empty disposable installation and a local, seekable clip longer than 3 s.
// This writes the fixture's media library. Never point it at an authored installation.
test('private media cues survive reload and playback follows the presenter', {
  skip: !origin || !clip, timeout: 90000,
}, async () => {
  const module = process.env.STUDIO_PLAYWRIGHT_MODULE;
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright');
  const browser = await chromium.launch({executablePath:process.env.STUDIO_BROWSER_PATH});
  try {
    const ctx = await browser.newContext({viewport:{width:1360,height:890}});
    ctx.setDefaultTimeout(12000);
    const page = await ctx.newPage();
    const find = selector => page.locator(selector);
    const click = selector => find(selector).click();
    await page.goto(origin);
    await find('#stage-cover').waitFor({state:'hidden'});
    const library = async () => (await page.request.get(origin+'/api/media')).json();
    assert.deepEqual((await library()).items,[]);
    await click('#open-settings');
    await click('#settings-media');
    await find('.media-dialog input[type=file]').setInputFiles(clip);
    await find('.media-dialog p').filter({hasText:'Preview muted'}).waitFor();
    await find('[name=caption]').fill('Private demo title');
    await find('[name=position]').selectOption({label:'Beginning'});
    await click('.media-dialog .primary');
    await find('video.media-stage').waitFor();
    const video = find('video.media-stage');
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    assert.equal(await video.evaluate(v=>v.paused),false, 'holding Space toggles only once');
    await find('#slide-stage').click({position:{x:4,y:4}});
    assert.ok(await video.evaluate(v=>v.paused), 'the margin also pauses playback');
    const initial = (await library()).items[0];
    await click('#toggle-edit');
    const editor = find('#script-editor');
    const cue = 'Private cue 0oO $v_F$';
    await editor.press('Space');
    assert.equal(await editor.inputValue(),' ');
    assert.ok(await video.evaluate(v=>v.paused));
    await editor.fill(cue);
    await editor.press('Control+a');
    await click('#format-bar [data-color=h]');
    await click('.format-palette button:last-child');
    const colour = find('.colour-picker input[type=text]');
    await colour.fill('rgb(999,0,0)');
    assert.equal(await colour.evaluate(el=>el.validity.valid),false);
    await colour.fill('rgb(40,100,186)');
    await click('.colour-picker .primary');
    assert.match(await editor.inputValue(),/x2864ba/);
    await editor.press('Control+z');
    assert.equal(await editor.inputValue(),cue);
    await editor.press('Control+y');
    assert.match(await editor.inputValue(),/x2864ba/);
    await click('#slide-title');
    await find('#reader').waitFor();
    assert.equal((await library()).items[0].body,'');
    await click('#save-script');
    await page.waitForFunction(()=>document.querySelector('#save-script').disabled);
    await page.reload();
    await find('#reader [class*=fmt-h-x]').first().waitFor();
    assert.equal((await library()).items[0].id,initial.id);

    await click('#open-presenter');
    const popup = ctx.waitForEvent('page');
    await click('#audience-window');
    const audience = await popup;
    await audience.locator('video').waitFor();
    await page.bringToFront();
    await click('#slide-mount');
    await audience.waitForFunction(()=>document.querySelector('video')?.currentTime > .1);
    await page.keyboard.press('Space');
    await audience.waitForFunction(()=>document.querySelector('video')?.paused);
    assert.ok(await video.evaluate(v=>v.paused));
    await click('#audience-black');
    await click('#slide-mount');
    await page.keyboard.press('Space');
    assert.ok(await video.evaluate(v=>v.paused));
    await click('#audience-black');
    await audience.locator('video').waitFor();
    await click('.public-ink-toggle');
    await click('[data-tool=pen]');
    await click('#public-annotation-layer');
    await audience.locator('[data-annotation-id]').first().waitFor();
    assert.ok(await video.evaluate(v=>v.paused), 'drawing must not play the video');
    await click('.public-ink-toggle');
    await click('[data-tool=navigate]');
    await click('.public-ink-toggle');
    await find('[aria-label=Seek]').evaluate(el=>{
      el.value = '2';
      el.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await audience.waitForFunction(()=>{
      const v = document.querySelector('video');
      return v?.paused && Math.abs(v.currentTime-2)<.15;
    });
    await click('.media-controls button:nth-of-type(3)');
    assert.equal(await video.evaluate(v=>v.muted),false);
    assert.equal(await audience.locator('video').evaluate(v=>v.muted && !v.controls),true);
    assert.doesNotMatch(await audience.content(),/Private cue|Private demo title/);
    await click('.media-controls button:nth-of-type(2)');
    await audience.waitForFunction(()=>{
      const v = document.querySelector('video');
      return v && !v.paused && v.currentTime < 1.5;
    });
    await click('#next-page');
    await audience.locator('body > img:not([hidden])').first().waitFor();
    assert.equal(await video.count(),0);
    await click('#previous-page');
    await audience.locator('video').waitFor();
    assert.ok(await video.evaluate(v=>v.paused && v.muted));
    await page.keyboard.press('Space');
    await audience.waitForFunction(()=>document.querySelector('video')?.currentTime > .1);
    await click('.media-controls button:first-child');
    assert.ok(await video.evaluate(v=>v.paused));
    await click('.media-controls button:first-child');
    await click('#audience-status');
    await click('#end-presenter');
    await click('#confirm-end-presenter');
    await page.waitForFunction(()=>document.querySelector('video.media-stage')?.paused);
  } finally { await browser.close(); }
});
