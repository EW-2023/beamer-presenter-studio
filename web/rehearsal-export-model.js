import { validateAnnotationSnapshot } from './annotation-model.js';

export function rehearsalRange(input, maximum) {
  if (!input.trim()) throw new Error('Enter at least one number or range.');
  const numbers = new Set();
  let duplicates = 0;
  for (const item of input.split(',')) {
    const match = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(item);
    if (!match) throw new Error('Check the range syntax. Use numbers and ranges separated by commas.');
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 1 || end < 1 || start > maximum || end > maximum) {
      throw new Error('Choose numbers between 1 and ' + maximum + '.');
    }
    if (end < start) throw new Error('A range is reversed. Put its smaller number first.');
    for (let number = start; number <= end; number++) {
      if (numbers.has(number)) duplicates++;
      numbers.add(number);
    }
  }
  return { numbers: [...numbers].sort((a, b) => a - b), duplicates };
}

export function buildRehearsalSelection(deck, active, reveal, settings) {
  const frames = settings.unit === 'frames';
  const maximum = frames ? deck.frames.length : deck.count;
  const current = frames ? active + 1 : deck.frames[active].pages[reveal];
  const selection = settings.range === 'custom' ? rehearsalRange(settings.custom, maximum) :
    { numbers: settings.range === 'current' ? [current] : Array.from({ length: maximum }, (_, i) => i + 1), duplicates: 0 };
  const selected = new Set(selection.numbers);
  const items = [];
  for (const [index, frame] of deck.frames.entries()) {
    if (frames && !selected.has(index + 1)) continue;
    const overlayCount = frame.pages.length;
    for (const [position, page] of frame.pages.entries()) {
      if (!frames && !selected.has(page)) continue;
      if (frames && settings.overlay === 'first' && position !== 0) continue;
      if (frames && settings.overlay === 'final' && position !== overlayCount - 1) continue;
      items.push({ frameNumber: index + 1, page, overlay: position + 1, overlayCount });
    }
  }
  return { items, duplicates: selection.duplicates };
}

export function snapshotRehearsal(deck, selection, settings, script, notes, readInk) {
  const seen = new Set();
  let missing = 0;
  let drafts = 0;
  const entries = selection.items.map(item => {
    const frame = deck.frames[item.frameNumber - 1];
    const { id } = frame;
    const repeated = seen.has(id);
    const section = settings.drafts ? script.frame(id) : script.frames[id];
    const linked = section && (!frame.scriptId || frame.scriptId === section.sectionId);
    const hasDraft = Object.hasOwn(script.drafts, id);
    if (!repeated) {
      if (!linked) missing++;
      if (hasDraft) drafts++;
    }
    seen.add(id);
    const step = deck.steps?.[item.page];
    const entry = { ...item,
      ...(step?.media ? {poster:step.media.poster,mediaLabel:frame.subtitle} : {}),
      ...(step?.frame ? {sourcePage:step.page,overlay:step.reveal+1,overlayCount:step.frame.pages.length} : {}),
      ...(step ? {scriptKey:id,scriptFrame:deck.frames.findIndex(f=>f.id===id)+1} : {}),
      frameTitle: frame.titleMarkup ?? frame.title,
      heading: !repeated && linked ? section.title : '',
      planned: settings.timing && linked ? section.planned ?? '' : '',
      body: !repeated && linked ? (settings.drafts && hasDraft ? script.drafts[id] : section.body) : null,
      scriptReference: repeated,
    };
    if (!repeated && settings.notes && notes[id]) {
      const { private: note, pronunciation, annotation } = notes[id];
      if (note || pronunciation || annotation) entry.notes = { private: note, pronunciation, annotation };
    }
    if (settings.ink) {
      const raw = readInk({ generation: frame.media?.file ?? deck.generation, frameId: id, overlay: entry.overlay - 1 });
      const clean = raw && validateAnnotationSnapshot({ hidden: false, objects: raw.objects, laser: null });
      if (clean?.objects.length) entry.ink = clean;
    }
    return entry;
  });
  const first = (deck.base ?? deck).frames[0];
  const title = (first?.titleMarkup ?? first?.title)?.trim() || 'Presentation';
  return { title, entries, ratio: deck.size[0] / deck.size[1],
    layout: settings.layout, slideShare: settings.slideShare, timing: settings.timing === true, missing, drafts };
}
