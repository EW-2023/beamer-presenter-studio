import { renderAnnotationLayer } from './annotation-layer.js';
import { inline, renderMarkdown } from './markdown.js';

const book = document.querySelector('#rehearsal-book');
const status = document.querySelector('#preview-status');
const warning = document.querySelector('#math-warning');
const help = document.querySelector('#print-help');
const printButton = document.querySelector('#print-pdf');
const slideUrls = new Map();
const formula = '.katex';
const mathAtom = '.katex, .math-display, .fmt-display';
const sectionHeading = /^H[1-6]$/;
const minColumnScale = 0.74;
const printSensitiveSvg = /<(?:mask|filter)\b/i;

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function internalLink(id, label) {
  const link = element('a', '', label);
  link.href = '#' + id;
  return link;
}

function pageId(entry) {
  return 'compiled-page-' + entry.page;
}

function figure(entry, ratio) {
  const mount = element('figure', 'paper-slide');
  mount.style.setProperty('--slide-ratio', ratio);
  const image = element('img');
  image.src = slideUrls.get(entry.page).url;
  image.alt = 'Compiled presentation page ' + entry.page;
  mount.append(image);
  if (entry.ink && !entry.ink.hidden && entry.ink.objects?.length) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    renderAnnotationLayer(svg, { ...entry.ink, laser: null }, ratio);
    mount.append(svg);
  }
  return mount;
}

function printedPage(settings, entry, part, compact = false) {
  const continuing = part > 1;
  const paper = element('section', 'paper');
  if (settings.layout === 'stacked') paper.classList.add('stacked');
  if (continuing) paper.classList.add('continuation');
  if (compact) paper.classList.add('compact');
  paper.dataset.slideShare = String(settings.slideShare ?? 50);
  paper.id = pageId(entry) + (continuing ? '-part-' + part : '');

  const head = element('header', 'paper-head');
  const presentation = element('p', 'presentation-title');
  inline(presentation, settings.title || 'Presentation');
  const title = element('h2', 'frame-title');
  inline(title, entry.frameTitle || 'Frame ' + entry.frameNumber);
  const meta = element('p', 'frame-data');
  meta.append(element('span', '', 'Frame ' + entry.frameNumber));
  meta.append(element('span', '', entry.mediaLabel || 'Compiled page ' + (entry.sourcePage ?? entry.page)));
  if (entry.overlayCount > 1) meta.append(element('span', '', 'Overlay ' + entry.overlay + ' of ' + entry.overlayCount));
  if (settings.timing && entry.planned) meta.append(element('span', '', 'Plan ' + entry.planned));
  if (continuing) meta.append(element('span', '', 'Script continued · Part ' + part));
  head.append(presentation, title, meta);

  const main = element('div', 'paper-main');
  const reading = element('article', 'reading');
  reading.setAttribute('aria-label', 'Presentation script');
  if (!compact) {
    const { image } = slideUrls.get(entry.page);
    const naturalRatio = image.naturalWidth / image.naturalHeight;
    const ratio = Math.abs(settings.ratio / naturalRatio - 1) < .005 ? settings.ratio : naturalRatio;
    main.append(figure(entry, ratio));
  }
  main.append(reading);

  const foot = element('footer', 'paper-foot');
  if (compact && continuing) foot.append(internalLink(pageId(entry), 'Back to the slide'));
  foot.append(element('span', 'page-number', 'Page 0 of 0'));
  paper.append(head, main, foot);
  return { paper, reading };
}

function scriptBlocks(entry, scriptPage) {
  const contents = element('div', 'reading');
  if (entry.scriptReference) {
    const seeScript = element('p', 'script-context', 'This overlay shares the script for frame ' + (entry.scriptFrame ?? entry.frameNumber) + '. ');
    if (scriptPage) seeScript.append(internalLink(scriptPage, 'Go to the script.'));
    contents.append(seeScript);
  } else {
    if (typeof entry.body === 'string') renderMarkdown(contents, entry.body);
    if (entry.heading && typeof entry.body === 'string') {
      const heading = element('h3', 'script-heading');
      inline(heading, entry.heading);
      contents.prepend(heading);
    }
    if (entry.body === null) contents.append(element('p', 'script-context', 'No script is associated with this frame.'));
    else if (!entry.body.trim()) contents.append(element('p', 'script-context', 'This frame’s script is empty.'));
  }

  for (const [key, label] of [
    ['private', 'Private rehearsal notes'],
    ['pronunciation', 'Pronunciation guidance'],
    ['annotation', 'Private rehearsal annotations'],
  ]) {
    const note = entry.notes?.[key];
    if (typeof note !== 'string' || !note.trim()) continue;
    const body = element('div');
    renderMarkdown(body, note);
    contents.append(element('h3', 'section-heading', label), ...body.children);
  }

  let listItem = 0;
  for (const list of contents.querySelectorAll('ul, ol')) {
    [...list.children].forEach((item, index) => {
      item.dataset.printItem = String(++listItem);
      if (list.tagName === 'OL') item.value = list.start + index;
    });
  }
  return [...contents.children];
}

function after(node, root) {
  while (node.parentNode !== root && !node.nextSibling) node = node.parentNode;
  return [node.parentNode, [...node.parentNode.childNodes].indexOf(node) + 1];
}

function blockBreaks(root, characters = false) {
  const points = [[root, 0]];
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const pattern = characters ? /[\s\S]/gu : /\S+\s*/gu;
      for (const match of node.data.matchAll(pattern)) {
        const end = match.index + match[0].length;
        points.push(end === node.length ? after(node, root) : [node, end]);
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches(mathAtom) || !node.hasChildNodes()) {
      points.push(after(node, root));
    } else {
      for (const child of node.childNodes) visit(child);
    }
  }
  for (const child of root.childNodes) visit(child);
  const end = [root, root.childNodes.length];
  if (points.at(-1)[0] !== end[0] || points.at(-1)[1] !== end[1]) points.push(end);
  return points;
}

function fragment(block, start, end) {
  const range = document.createRange();
  range.setStart(...start);
  if (end) range.setEnd(...end);
  else range.setEnd(block, block.childNodes.length);
  const copy = block.cloneNode(false);
  copy.append(range.cloneContents());
  let ancestor = start[0].nodeType === Node.TEXT_NODE ? start[0].parentElement : start[0];
  for (; ancestor !== block; ancestor = ancestor.parentElement) {
    if (ancestor.dataset.printItem) {
      const item = copy.querySelector('[data-print-item="' + ancestor.dataset.printItem + '"]');
      item?.classList.add('item-continues');
    }
  }
  return copy;
}

function fitMath(block, column) {
  let smallest = 1;
  for (const math of block.querySelectorAll(formula)) {
    const parent = math.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, article') ?? column;
    const width = Math.min(column.clientWidth, parent.clientWidth) - 1;
    const naturalWidth = math.getBoundingClientRect().width;
    if (naturalWidth <= width || width <= 0) continue;
    const scale = width / naturalWidth;
    math.style.zoom = String(scale);
    smallest = Math.min(smallest, scale);
  }
  return smallest;
}

function fits(column) {
  return column.scrollHeight <= column.clientHeight && column.scrollWidth <= column.clientWidth + 1;
}

function comparePoints(left, right) {
  const range = document.createRange();
  range.setStart(...left);
  range.collapse(true);
  return -range.comparePoint(...right);
}

function splitBlock(block, start, column, characters = false) {
  const points = blockBreaks(block, characters);
  let low = 1;
  let high = points.length - 2;
  let best = null;
  let bestCopy;
  let bestHeight = 0;
  const lineHeight = parseFloat(getComputedStyle(column).lineHeight);
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const end = points[middle];
    if (comparePoints(start, end) >= 0) { low = middle + 1; continue; }
    const copy = fragment(block, start, end);
    column.append(copy);
    fitMath(copy, column);
    const actualHeight = copy.getBoundingClientRect().height;
    if (fits(column)) {
      best = end;
      bestCopy = copy;
      bestHeight = actualHeight;
      low = middle + 1;
      if (actualHeight < lineHeight * 1.5 && block.tagName === 'P' &&
          !copy.querySelector('.math-display') && column.children.length > 1) best = null;
    } else {
      high = middle - 1;
    }
    copy.remove();
  }
  if (!best && !characters && !column.children.length) return splitBlock(block, start, column, true);
  if (!best) return null;

  const followingWord = best[0].nodeType === Node.TEXT_NODE ? best[0].data.slice(best[1]) : '';
  if (!characters && /^\S{120}/u.test(followingWord) && bestHeight < lineHeight * 2) {
    const split = splitBlock(block, start, column, true);
    if (split) return split;
  }

  // If possible, leave two lines for the continuation of a long paragraph.
  if (block.tagName === 'P' && !bestCopy.querySelector('.math-display')) {
    const remainder = fragment(block, best);
    column.append(remainder);
    fitMath(remainder, column);
    const remainderHeight = remainder.getBoundingClientRect().height;
    remainder.remove();
    if (remainderHeight < lineHeight * 1.5) {
      for (let index = high - 1; index >= 1 && comparePoints(start, points[index]) < 0; index--) {
        const earlier = fragment(block, points[index]);
        column.append(earlier);
        fitMath(earlier, column);
        const earlierHeight = earlier.getBoundingClientRect().height;
        earlier.remove();
        if (earlierHeight < lineHeight * 1.5) continue;
        const copy = fragment(block, start, points[index]);
        column.append(copy);
        fitMath(copy, column);
        if (!fits(column) || copy.getBoundingClientRect().height < lineHeight * 1.5) {
          copy.remove();
          break;
        }
        return points[index];
      }
    }
  }
  column.append(bestCopy);
  return best;
}

function fillReading(blocks, state, column, compact) {
  let looseHeadings = [];
  let needsRoom = false;
  for (; state.index < blocks.length; state.index++, state.point = null) {
    const block = blocks[state.index];
    const start = state.point ?? [block, 0];
    const copy = fragment(block, start);
    column.append(copy);
    const scale = fitMath(copy, column);
    if (scale < minColumnScale && !compact && !state.point) {
      copy.remove();
      needsRoom = true;
      break;
    }
    if (fits(column)) {
      if (sectionHeading.test(block.tagName)) looseHeadings.push(copy);
      else looseHeadings = [];
      continue;
    }
    copy.remove();
    if (!sectionHeading.test(block.tagName)) {
      const split = splitBlock(block, start, column);
      if (split) {
        state.point = split;
        looseHeadings = [];
      }
    }
    break;
  }
  if (state.index < blocks.length) {
    for (const heading of looseHeadings) heading.remove();
    state.index -= looseHeadings.length;
  }
  return needsRoom;
}

function composeEntry(settings, entry, scriptPage) {
  const blocks = scriptBlocks(entry, scriptPage);
  const state = { index: 0, point: null };
  let needsRoom = false;
  for (let part = 1; ; part++) {
    const compact = needsRoom || (part > 1 && settings.layout === 'stacked');
    const { paper, reading } = printedPage(settings, entry, part, compact);
    book.append(paper);
    const previousIndex = state.index;
    const previousPoint = state.point;
    needsRoom = fillReading(blocks, state, reading, compact);
    if (state.index === blocks.length) break;
    if (state.index === previousIndex && state.point === previousPoint) {
      if (!compact && part === 1) {
        reading.append(internalLink(pageId(entry) + '-part-2', 'Continue to the script.'));
        needsRoom = true;
      } else if (!compact) {
        paper.remove();
        needsRoom = true;
        part--;
      } else {
        throw new Error('A script block on frame ' + entry.frameNumber + ' is too tall for an A4 page.');
      }
    }
  }
}

async function imageFromBlob(blob) {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    if (image.naturalWidth && image.naturalHeight) return { url, image };
    throw new Error('The slide has no image dimensions.');
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

async function bitmapSlide(image) {
  // Chromium can paint Poppler SVG masks correctly on screen and incorrectly into
  // the PDF. Flatten those slides at 300 dpi at the largest supported slide size.
  const pixelsPerMillimetre = 300 / 25.4;
  const scale = Math.min(186 * pixelsPerMillimetre / image.naturalWidth,
    136 * pixelsPerMillimetre / image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(image.naturalWidth * scale);
  canvas.height = Math.ceil(image.naturalHeight * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('The slide bitmap could not be prepared.'));
  }, 'image/png'));
}

async function preloadSlides(entries) {
  const decoder = new TextDecoder();
  // Process in small batches so that several concurrent canvas surfaces cannot
  // dominate memory during an export of a long slide deck.
  for (let start = 0; start < entries.length; start += 4) {
    await Promise.allSettled(entries.slice(start, start + 4).map(async entry => {
      if (!(entry.bytes instanceof ArrayBuffer) || !entry.bytes.byteLength) throw new Error();
      if (entry.jpeg) {
        slideUrls.set(entry.page,await imageFromBlob(new Blob([entry.bytes], {type:'image/jpeg'})));
        return;
      }
      const vector = await imageFromBlob(new Blob([entry.bytes], { type: 'image/svg+xml' }));
      if (!printSensitiveSvg.test(decoder.decode(entry.bytes))) {
        slideUrls.set(entry.page, vector);
        return;
      }
      try {
        slideUrls.set(entry.page, await imageFromBlob(await bitmapSlide(vector.image)));
      } finally {
        URL.revokeObjectURL(vector.url);
      }
    }));
    for (const entry of entries.slice(start, start + 4)) {
      if (!slideUrls.has(entry.page)) {
        throw new Error('Compiled page ' + entry.page + ' could not be prepared for printing. Reopen the export dialog and try again.');
      }
    }
  }
}

function releaseSlides() {
  for (const { url } of slideUrls.values()) URL.revokeObjectURL(url);
  slideUrls.clear();
}

async function compose(settings) {
  if (!settings.entries?.length) throw new Error('Select at least one frame or compiled page to export.');
  status.textContent = 'Preparing selected slides and script…';
  await preloadSlides(settings.entries);

  // Measure using the actual local fonts, including any families first used in notes or a late frame.
  const fontSample = element('div', 'reading');
  fontSample.style.position = 'absolute';
  fontSample.style.visibility = 'hidden';
  const titleSample = element('p', 'presentation-title');
  inline(titleSample, settings.title || 'Presentation');
  fontSample.append(titleSample);
  for (const entry of settings.entries) {
    const frame = element('h2', 'frame-title');
    inline(frame, entry.frameTitle || '');
    fontSample.append(frame, ...scriptBlocks(entry));
  }
  book.append(fontSample);
  fontSample.getBoundingClientRect();
  await document.fonts.ready;
  fontSample.remove();

  const scriptPages = new Map();
  for (const [index, entry] of settings.entries.entries()) {
    if (!entry.scriptReference) scriptPages.set(entry.scriptKey ?? entry.frameNumber, pageId(entry));
    composeEntry(settings, entry, scriptPages.get(entry.scriptKey ?? entry.frameNumber));
    if ((index + 1) % 8 === 0) {
      status.textContent = 'Composing selected slides… ' + (index + 1) + ' of ' + settings.entries.length;
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  const numbers = [...book.querySelectorAll('.page-number')];
  numbers.forEach((number, index) => { number.textContent = 'Page ' + (index + 1) + ' of ' + numbers.length; });

  const mathErrors = book.querySelectorAll('.math-error').length;
  if (mathErrors) {
    warning.textContent = 'Some authored expressions could not be typeset. The preview retains their original notation. Review the marked expressions before saving.';
    warning.hidden = false;
  }
  const paper = settings.layout === 'stacked' ? 'A4 portrait' : 'A4 landscape';
  status.textContent = paper + ' · ' + settings.entries.length + ' selected ' +
    (settings.entries.length === 1 ? 'slide' : 'slides') + ' · ' + numbers.length + ' PDF ' +
    (numbers.length === 1 ? 'page' : 'pages');
  for (const duplicate of titleSample.querySelectorAll('.katex-html, annotation')) duplicate.remove();
  const title = (settings.filename || titleSample.textContent + ' - Rehearsal')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
  document.title = title.slice(0, 140) || 'Presentation - Rehearsal';
  book.setAttribute('aria-busy', 'false');
  help.hidden = false;
  printButton.disabled = false;
}

let opener = window.opener;
async function receiveDocument(event) {
  if (event.origin !== location.origin || event.source !== opener || event.data?.type !== 'rehearsal-print-document') return;
  window.removeEventListener('message', receiveDocument);
  window.opener = null;
  try {
    await compose(event.data);
    opener?.postMessage({ type: 'rehearsal-print-rendered' }, location.origin);
  } catch (error) {
    book.replaceChildren();
    releaseSlides();
    const message = error instanceof Error ? error.message : 'The rehearsal document could not be prepared.';
    status.textContent = message;
    opener?.postMessage({ type: 'rehearsal-print-error', message }, location.origin);
  } finally {
    opener = null;
    book.setAttribute('aria-busy', 'false');
  }
}

window.addEventListener('pagehide', event => { if (!event.persisted) releaseSlides(); });
printButton.addEventListener('click', () => window.print());
if (opener) {
  window.addEventListener('message', receiveDocument);
  opener.postMessage({ type: 'rehearsal-print-ready' }, location.origin);
} else {
  status.textContent = 'Open this preview from Export Rehearsal PDF in Presenter Studio.';
  book.removeAttribute('aria-busy');
}
