import { buildRehearsalSelection, snapshotRehearsal } from './rehearsal-export-model.js';

const exportByteLimit = 192 * 1024 * 1024;

function awaitPreview(popup, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => finish(signal.reason);
    const timeout = setTimeout(() => finish(new Error('The preview did not open. Try again or allow pop-ups for the studio.')), 15000);
    const receive = event => {
      if (event.origin === location.origin && event.source === popup && event.data?.type === 'rehearsal-print-ready') finish();
    };
    function finish(error) {
      clearTimeout(timeout);
      window.removeEventListener('message', receive);
      signal.removeEventListener('abort', stop);
      if (error) reject(error);
      else resolve();
    }
    window.addEventListener('message', receive);
    signal.addEventListener('abort', stop, { once: true });
  });
}

async function collectSlides(document, generation, sessionId, signal, progress) {
  // Use the same presenter client ID so the export does not become another workspace.
  const lease = new EventSource('/api/session/presenter/' + sessionId + '/' + generation);
  try {
    await new Promise((resolve, reject) => {
      const aborted = () => finish(signal.reason);
      const ready = () => finish();
      const failed = () => finish(new Error('Could not keep this slide revision open. Return to the deck and try again.'));
      const timer = setTimeout(failed, 5000);
      function finish(error) {
        clearTimeout(timer);
        signal.removeEventListener('abort', aborted);
        lease.removeEventListener('ready', ready);
        lease.removeEventListener('error', failed);
        if (error) reject(error);
        else resolve();
      }
      signal.addEventListener('abort', aborted, { once: true });
      lease.addEventListener('ready', ready);
      lease.addEventListener('error', failed);
    });
    let size = 0;
    for (const [index, entry] of document.entries.entries()) {
      progress(index + 1, document.entries.length);
      if (entry.poster) {
        const poster = await fetch('/media/'+entry.poster,{signal});
        if (poster.ok) {
          entry.bytes = await poster.arrayBuffer();
          entry.jpeg = true;
        } else {
          entry.bytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#eee"/><text x="230" y="180" font-size="20">Preview unavailable</text></svg>').buffer;
        }
        size += entry.bytes.byteLength;
        if (size > exportByteLimit) throw Error('Choose a smaller export range.');
        continue;
      }
      const response = await fetch(`/slides/${generation}/${entry.sourcePage ?? entry.page}.svg`, { signal });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/svg+xml')) {
        throw new Error('Compiled page ' + entry.page + ' could not be read. Check Slide build and try again.');
      }
      entry.bytes = await response.arrayBuffer();
      size += entry.bytes.byteLength;
      if (size > exportByteLimit) throw new Error('These slides are too large for one export. Choose a smaller range.');
    }
  } finally {
    lease.close();
  }
}

export function setupRehearsalExport({ dialog, state }) {
  const form = dialog.querySelector('form');
  const field = name => form.elements.namedItem(name);
  const selectionSummary = dialog.querySelector('#rehearsal-export-count');
  const status = dialog.querySelector('#rehearsal-export-status');
  const submit = dialog.querySelector('[type=submit]');
  const cancel = dialog.querySelector('#rehearsal-export-cancel');
  let operation;

  const settings = () => ({
    range: field('range').value, custom: field('custom').value, unit: field('unit').value,
    overlay: field('overlay').value, layout: field('layout').value,
    slideShare: Number(field('slideShare').value), drafts: field('scripts').value === 'drafts',
    timing: field('timing').checked, notes: field('notes').checked, ink: field('ink').checked,
  });

  function update() {
    const choices = settings();
    const { deck, active, reveal, script, live } = state();
    dialog.querySelector('#rehearsal-custom-row').hidden = choices.range !== 'custom';
    field('custom').disabled = choices.range !== 'custom';
    field('unit').options[0].text = deck?.steps ? 'Navigator groups' : 'Logical frames';
    field('unit').options[1].text = deck?.steps ? 'Sequence steps' : 'Compiled pages';
    field('overlay').disabled = choices.unit === 'pages';
    field('slideShare').disabled = choices.layout === 'stacked';
    field('ink').disabled = !live;
    if (!live) field('ink').checked = false;
    field('range').options[1].text = deck?.steps ? 'Current selection' : choices.unit === 'frames' ? 'Current logical frame' : 'Current compiled page';
    dialog.querySelector('#rehearsal-export-layout-sample').dataset.layout = choices.layout;
    dialog.querySelector('#rehearsal-export-layout-sample').style.setProperty('--sample-slide-share', choices.slideShare + '%');
    try {
      if (!deck) throw new Error('Wait for the presentation to finish loading.');
      const { items, duplicates } = buildRehearsalSelection(deck, active, reveal, choices);
      const numbers = new Set(items.map(item => item.frameNumber));
      const drafts = [...numbers].filter(number => Object.hasOwn(script.drafts, deck.frames[number - 1].id)).length;
      const frames = numbers.size;
      selectionSummary.textContent = `${deck.frames.length} ${deck.steps ? 'groups' : 'logical frames'} · ${deck.count} ${deck.steps ? 'steps' : 'compiled pages'} available. ` +
        `Selected ${frames} ${frames === 1 ? 'frame' : 'frames'}, ${items.length} ${items.length === 1 ? 'slide' : 'slides'}.` +
        (duplicates ? ' Repeated selections are included once.' : '') +
        (drafts ? ` ${drafts} selected ${drafts === 1 ? 'frame has' : 'frames have'} unsaved edits.` : '');
      submit.disabled = Boolean(operation) || items.length === 0;
      if (!operation) status.textContent = '';
      field('custom').removeAttribute('aria-invalid');
      return { choices: settings(), items, duplicates };
    } catch (error) {
      selectionSummary.textContent = deck ? `${deck.frames.length} ${deck.steps ? 'groups' : 'logical frames'} · ${deck.count} ${deck.steps ? 'steps' : 'compiled pages'} available.` : '';
      status.textContent = error.message;
      field('custom').setAttribute('aria-invalid', 'true');
      submit.disabled = true;
      return null;
    }
  }

  function stop() { operation?.abort(); }
  dialog.addEventListener('close', stop);
  cancel.addEventListener('click', () => { if (operation) stop(); else dialog.close(); });
  form.addEventListener('input', () => { if (!operation) update(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (operation) return;
    const selection = update();
    if (!selection) return;
    const { deck, script, notes, readInk, sessionId } = state();
    const printDocument = snapshotRehearsal(deck, selection, selection.choices, script, notes, readInk);
    const popup = window.open('/rehearsal-print', '_blank');
    if (!popup) { status.textContent = 'Allow pop-ups for the studio, then open the preview again.'; return; }
    const controller = operation = new AbortController();
    const { signal } = controller;
    form.querySelector('fieldset').disabled = true;
    submit.disabled = true;
    cancel.textContent = 'Cancel preparation';
    status.textContent = 'Preparing the selected slides…';
    const monitor = setInterval(() => { if (popup.closed) controller.abort(); }, 300);
    try {
      await Promise.all([
        awaitPreview(popup, signal),
        collectSlides(printDocument, deck.generation, sessionId, signal,
          (current, total) => { status.textContent = `Preparing slide ${current} of ${total}…`; }),
      ]);
      signal.throwIfAborted();
      popup.postMessage({ type: 'rehearsal-print-document', ...printDocument }, location.origin,
        printDocument.entries.map(({ bytes }) => bytes));
      operation = undefined;
      dialog.close();
    } catch (error) {
      const cancelled = signal.aborted;
      controller.abort();
      popup.close();
      operation = undefined;
      if (dialog.open) status.textContent = cancelled ? 'Export preparation cancelled.' : error.message;
    } finally {
      clearInterval(monitor);
      form.querySelector('fieldset').disabled = false;
      submit.disabled = false;
      cancel.textContent = 'Cancel';
    }
  });

  return { open() {
    form.reset();
    dialog.showModal();
    update();
  } };
}
