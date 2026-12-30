import { composeDeck } from './media-sequence.js';
import { setupMedia } from './media-manager.js';
import { createPlayer } from './media-player.js';
import { ScriptDocument, PreparationDocument, remapSelection } from './documents.js';
import { connectStudioSession } from './studio-session.js';
import { setupNavigatorVisibility, setupSlideNavigator } from './slide-navigator.js';
import { setupAnnotationTools } from './annotation-tools.js';
import { setupRehearsalExport } from './rehearsal-export.js';

const $ = id => document.getElementById(id);
const studio = $('studio');
const editor = $('script-editor');
const reader = $('reader');
const stage = $('slide-stage');
const navigatorVisibility = setupNavigatorVisibility($('slide-navigator'), $('toggle-navigator'), $('navigator-list'));
const root = document.documentElement;
const defaults = Object.freeze({ theme: 'light', ratio: 55, font: 20, line: 1.62, paragraph: 15,
  width: 65, previews: true, progress: true, timing: true, status: true, annotations: true, rehearsalControls: false, slideWheel: true, duration: 20, scriptLocked: false });
const savedKeys = { ratio: [29, 71], font: [15, 29], line: [1.2, 2.2], paragraph: [6, 30], width: [44, 80], duration: [1, 720] };
const visibleKeys = ['previews', 'progress', 'timing', 'status', 'annotations', 'rehearsalControls', 'slideWheel'];
const legacyPrefKey = 'defence-studio.prefs.v1';
const scroll = new Map();
const caret = new Map();
let prefKey = legacyPrefKey;
let preferences = readPreferences();
let key = '';
let deck = null;
let framePositions = new Map();
let active = 0;
let overlay = 0;
let mode = 'standard';
let returnMode = 'standard';
let edit = false;
let noteTab = 'annotation';
let noteEditing = false;
let questionId = '';
let questionEditing = false;
let review = null;
let build = { phase: 'ready', message: '' };
let image = $('slide-a');
let renderTicket = 0;
let idleHandle;
let connectionIssue = '';
let updatingScript = false;
let noteFrame = null;
let presenter;
let annotationTools;
let formattingBar;
let navigateSlides;
let language;
let inline, renderMarkdown, findHits;
let standalone = false;
let exitRequested = false;
let exited = false;
let exitInProgress = false;
let statusPoll;
const session = connectStudioSession('presenter', () => {
  if (exitRequested) finishExit();
  else {
    clearInterval(statusPoll);
    connectionIssue = 'The local studio has stopped. Keep this tab open if you have unsaved work.';
    renderFileStatus();
  }
});

let library = {items:[],version:''};
const player = createPlayer($('slide-mount'), () => presenter?.playback(), () => step(1), () => annotationTools?.layout());
function attachScripts(data) {
  for (const {id,title,body} of library.items) data.frames[id] = {title,body,planned:''};
  return data;
}
// Keep media passages out of the authored Markdown, including Save and exit.
async function scriptRequest(path, payload) {
  if (!payload) return attachScripts(await request(path));
  const changes = {};
  for (const id of Object.keys(payload.changes)) {
    if (!library.items.some(item => item.id === id)) continue;
    changes[id] = payload.changes[id];
    delete payload.changes[id];
    delete payload.bases[id];
    delete payload.restored[id];
  }
  if (Object.keys(changes).length) {
    try { library = await request('/api/media',{version:library.version,changes}); }
    catch (error) { throw new Error(error.message); }
  }
  const saved = Object.keys(payload.changes).length ? await request(path,payload) :
    {frames:{...script.frames},revision:script.revision,reference:script.reference};
  return attachScripts(saved);
}
const script = new ScriptDocument('script', scriptRequest, renderFileStatus);
const prep = new PreparationDocument('notes', request, renderPrepStatus);
const currentFrame = () => deck.frames[active];
const id = () => currentFrame().id;
const frameTitle = frame => frame.titleMarkup ?? frame.title;
const countLabel = n => String(n).padStart(2, '0');

async function request(path, body, signal) {
  let response;
  try {
    response = await fetch(path, body === undefined ? {
      headers: path === '/api/status' && deck ? { 'X-Studio-Generation': deck.generation } : {},
    } : {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'X-Studio-Key': key },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('The local studio is unreachable. Reopen the launcher and retry.');
  }
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error ?? 'The request could not be completed.'), { status: response.status });
  return result;
}

function on(id, event, fn) { $(id).addEventListener(event, fn); }
function text(id, value) {
  if ($(id).textContent !== value) $(id).textContent = value;
}
function svgButton(id, symbol, label) {
  const button = $(id);
  if (button.getAttribute('aria-label') === label && button.title === label) return;
  button.querySelector('use').setAttribute('href', '#i-' + symbol);
  button.setAttribute('aria-label', label);
  button.title = label;
}
function show(id, visible = true) {
  const element = $(id);
  if (element.hidden !== !visible) element.hidden = !visible;
}
function node(tag, className = '', value = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value) element.textContent = value;
  return element;
}

function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(prefKey) ?? localStorage.getItem(legacyPrefKey) ?? '{}');
    const result = { ...defaults, scriptLocked: saved.scriptLocked === true };
    if (['light', 'dark'].includes(saved.theme)) result.theme = saved.theme;
    for (const field of visibleKeys) if (typeof saved[field] === 'boolean') result[field] = saved[field];
    for (const [field, [min, max]] of Object.entries(savedKeys)) {
      if (Number.isFinite(saved[field]) && saved[field] >= min && saved[field] <= max) result[field] = saved[field];
    }
    return result;
  } catch { return { ...defaults }; }
}

function persist() {
  try { localStorage.setItem(prefKey, JSON.stringify(preferences)); } catch {}
}
function ratio(value, save = true) {
  const [min, max] = savedKeys.ratio;
  preferences.ratio = Math.max(min, Math.min(max, value));
  $('workspace').style.setProperty('--left', preferences.ratio + 'fr');
  $('workspace').style.setProperty('--right', (100 - preferences.ratio) + 'fr');
  $('divider').setAttribute('aria-valuenow', preferences.ratio.toFixed(1));
  if (save) persist();
}

function applyAppearance() {
  const dark = preferences.theme === 'dark';
  root.dataset.theme = preferences.theme;
  const toggle = $('toggle-theme');
  toggle.setAttribute('aria-pressed', String(dark));
  toggle.title = dark ? 'Switch to light appearance' : 'Switch to dark appearance';
  toggle.querySelector('use').setAttribute('href', dark ? '#i-sun' : '#i-moon');
}

function applyPreferences(syncControls = true) {
  applyAppearance();
  renderScriptLock();
  for (const field of visibleKeys) {
    root.dataset[field] = preferences[field];
    if (syncControls) $('setting-' + field).checked = preferences[field];
  }
  const units = { font: 'px', line: '', paragraph: 'px', width: 'ch' };
  const settings = { font: 'size', line: 'line', paragraph: 'paragraph', width: 'width' };
  for (const [field, unit] of Object.entries(units)) {
    root.style.setProperty('--reading-' + settings[field], preferences[field] + unit);
    text('value-' + field, preferences[field] + (unit ? ' ' + unit : ''));
    if (syncControls) $('setting-' + field).value = preferences[field];
  }

  ratio(preferences.ratio, false);
  renderAnnotation();
}

const divider = $('divider');
divider.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  divider.setPointerCapture(event.pointerId);
  divider.classList.add('dragging');
});
divider.addEventListener('pointermove', event => {
  if (!divider.hasPointerCapture(event.pointerId)) return;
  const bounds = $('workspace').getBoundingClientRect();
  ratio((event.clientX - bounds.left - divider.offsetWidth / 2) / (bounds.width - divider.offsetWidth) * 100, false);
});
divider.addEventListener('lostpointercapture', () => {
  divider.classList.remove('dragging');
  persist();
});
divider.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  ratio(event.key === 'Home' ? defaults.ratio : preferences.ratio + (event.key === 'ArrowLeft' ? -2 : 2));
});

const timer = { bank: 0, started: null, frames: new Map() };
function elapsed(now = performance.now()) { return timer.bank + (timer.started === null ? 0 : now - timer.started); }
function frameTime(frame, now = performance.now()) {
  return (timer.frames.get(frame) ?? 0) + (timer.started === null ? 0 : now - timer.started);
}
function settle(now = performance.now()) {
  if (timer.started === null) return;
  if (deck) timer.frames.set(id(), frameTime(id(), now));
  timer.bank = elapsed(now);
  timer.started = now;
}
let clockTick;
function pause() {
  settle();
  clearInterval(clockTick);
  timer.started = null;
  renderClock();
}
function timeText(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return countLabel(Math.floor(seconds / 60)) + ':' + countLabel(seconds % 60);
}
function renderClock() {
  const total = elapsed();
  text('total-time', timeText(total));
  text('frame-time', timeText(deck ? frameTime(id()) : 0));
  const target = (standalone ? preferences.duration : 45) * 60 * 1000;
  $('total-time').parentElement.dataset.overtime = total >= target;
  text('time-target', '/ ' + timeText(target));
  const running = timer.started !== null;
  svgButton('timer-toggle', running ? 'pause' : 'play',
    running ? 'Pause timer' : timer.bank ? 'Resume timer' : 'Start timer');
  $('timer-reset').disabled = !timer.bank && !running;
}
on('timer-toggle', 'click', () => {
  if (timer.started !== null) return pause();
  timer.started = performance.now();
  clockTick = setInterval(renderClock, 250);
  renderClock();
});
on('timer-reset', 'click', () => {
  clearInterval(clockTick);
  timer.frames.clear();
  timer.bank = 0;
  timer.started = null;
  renderClock();
});

function slideUrl(page) {
  const step = deck.steps?.[page];
  return step?.media ? '/media/'+step.media.poster : '/slides/'+deck.generation+'/'+(step?.page ?? page)+'.svg';
}
function inkIdentity() {
  const frame = currentFrame();
  return {generation:frame.media?.file ?? deck.generation, frameId:id(), overlay:overlay+(frame.offset ?? 0)};
}
function currentRatio() { return currentFrame().media?.ratio ?? deck.size[0]/deck.size[1]; }
function updateStage() {
  const frame = currentFrame();
  const page = frame.pages[overlay];
  player.show(frame.media);
  if (frame.media) {
    renderTicket++;
    image.hidden = true;
    show('stage-cover',false);
    return;
  }
  const src = slideUrl(page);
  if (image.getAttribute('src') === src && image.naturalWidth) { image.hidden = false; renderTicket++; return; }
  const ticket = ++renderTicket;
  const next = image.id === 'slide-a' ? $('slide-b') : $('slide-a');
  next.src = src;
  next.decode().then(() => {
    if (ticket !== renderTicket) return;
    next.alt = 'Frame ' + (active + 1) + ', reveal ' + (overlay + 1) + '. ' + frame.title;
    image.hidden = true;
    next.hidden = false;
    image = next;
    show('stage-cover', false);
    annotationTools?.layout();
  }).catch(() => {
    if (ticket !== renderTicket) return;
    text('stage-cover', 'This slide page could not be displayed. Try returning to it or rebuilding the deck.');
    show('stage-cover');
  });
}

function preview(buttonId, index) {
  const button = $(buttonId);
  const frame = deck.frames[index];
  button.disabled = !frame;
  if (!frame) return;
  const previous = index < active;
  const img = button.querySelector('img');
  const url = slideUrl(frame.pages[0]);
  if (img.getAttribute('src') !== url) img.src = url;
  button.setAttribute('aria-label', 'Go to ' + (previous ? 'previous' : 'next') + ' frame, ' + (index + 1));
}

let preloadTicket;
function preloadNearby() {
  clearTimeout(preloadTicket);
  preloadTicket = setTimeout(() => {
    const page = currentFrame().pages[overlay];
    for (const nearby of [page + 1, page - 1, page + 2]) {
      if (nearby > 0 && nearby <= deck.count) new Image().src = slideUrl(nearby);
    }
  }, 65);
}

function renderNavigation(frameChanged = true) {
  const frame = currentFrame();
  if (frameChanged) {
    renderSlideTitle(frame);
    preview('previous-preview', active - 1);
    preview('next-preview', active + 1);
  }
  const total = deck.frames.length;
  const position = countLabel(active + 1) + ' / ' + countLabel(total);
  text('frame-position', position);
  text('full-position', position + (frame.pages.length > 1 ? ' · ' + (overlay + 1) + '/' + frame.pages.length : ''));
  const original = deck.steps?.[frame.pages[overlay]];
  text('reveal-position',frame.media ? frame.subtitle : 'Reveal ' + (overlay + (frame.offset ?? 0) + 1) + ' of ' +
    (original?.frame.pages.length ?? frame.pages.length) + ' · PDF page ' + (original?.page ?? frame.pages[overlay]) + ' of ' + (deck.base ?? deck).count);
  const progress = ((active + 1) / total) * 100;
  $('progress-fill').style.width = progress + '%';
  $('progress-track').setAttribute('aria-valuenow', Math.round(progress));
  $('progress-track').setAttribute('aria-valuetext', 'Frame ' + (active + 1) + ' of ' + total);
  $('previous-frame').disabled = active === 0;
  $('next-frame').disabled = active === total - 1;
  $('edge-prev').disabled = $('full-prev').disabled = $('previous-page').disabled = active === 0 && overlay === 0;
  $('edge-next').disabled = $('full-next').disabled = $('next-page').disabled = active === total - 1 && overlay === frame.pages.length - 1;
  updateStage();
  preloadNearby();
  navigateSlides?.(deck, frame.pages[overlay]);
  presenter.update();
  annotationTools?.update();
  language?.refresh();
}

function renderSlideTitle(frame) {
  const group = $('slide-group');
  group.replaceChildren();
  inline(group, frame.group ?? 'Presentation');
  const title = $('slide-title');
  title.replaceChildren();
  if (frame.media) title.textContent = frame.title;
  else inline(title, frameTitle(frame));
  title.title = title.textContent;
  const subtitle = $('slide-subtitle');
  subtitle.replaceChildren();
  if (frame.subtitle) inline(subtitle, frame.subtitleMarkup ?? frame.subtitle);
  subtitle.hidden = !frame.subtitle;
}

function rememberPosition() {
  if (!deck) return;
  if (edit) caret.set(id(), { ...editorSnapshot(), scroll: editor.scrollTop });
  else scroll.set(id(), reader.scrollTop);
}

function go(index, reveal = 0) {
  if (!deck || !deck.frames[index]) return;
  const changed = active !== index;
  if (changed) {
    rememberPosition();
    settle();
  }
  active = index;
  overlay = Math.max(0, Math.min(deck.frames[index].pages.length - 1, reveal));
  renderNavigation(changed);
  if (changed) renderScript(true);
  renderClock();
}
function step(direction) {
  if (!deck) return;
  const target = overlay + direction;
  if (target >= 0 && target < currentFrame().pages.length) go(active, target);
  else if (direction > 0) go(active + 1);
  else if (active > 0) go(active - 1, deck.frames[active - 1].pages.length - 1);
}
for (const [name, direction] of [['previous', -1], ['next', 1]]) {
  on(name + '-page', 'click', () => step(direction));
  on(name + '-frame', 'click', () => go(active + direction));
  on(name + '-preview', 'click', () => go(active + direction));
}
on('full-prev', 'click', () => step(-1));
on('full-next', 'click', () => step(1));

// Include the margins around a fitted video. Controls and ink own their clicks.
stage.addEventListener('click', event => {
  if (!player.videoActive || !annotationTools.navigating() || event.defaultPrevented) return;
  if (event.target === stage || event.target === $('slide-mount') || event.target === player.visual) player.toggle();
});

// After mouse navigation, Space should play the clip instead of repeating
// the last navigation click. Keep keyboard focus on controls reached by Tab.
stage.tabIndex = -1;
document.addEventListener('click', event => {
  if (event.detail && player.videoActive && !document.querySelector('dialog[open]') &&
      event.target.closest('.transport button, .navigator-slide, .fullscreen-edge, .fullscreen-controls button, #audience-window')) {
    stage.focus({ preventScroll: true });
  }
});

for (const [buttonId, direction] of [['edge-prev', -1], ['edge-next', 1]]) {
  let press;
  on(buttonId, 'pointerdown', event => {
    press = event.isPrimary && event.button === 0 ?
      { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  });
  on(buttonId, 'pointermove', event => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) press = null;
  });
  on(buttonId, 'pointerleave', event => { if (event.pointerType === 'mouse') press = null; });
  on(buttonId, 'pointercancel', () => { press = null; });
  on(buttonId, 'click', event => {
    const activation = event.detail === 0 ||
      (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 8);
    press = null;
    if (mode === 'slides' && activation && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) step(direction);
  });
}

function setMode(next) {
  formattingBar?.dismiss();
  mode = next;
  studio.dataset.mode = next;
  for (const kind of ['standard', 'rehearsal']) $(kind + '-mode').setAttribute('aria-pressed', String(kind === next));
  for (const selector of ['.topbar', '.slide-heading', '.transport', '.divider', '.script-panel', '.statusbar']) {
    studio.querySelector(selector).inert = next === 'slides';
  }
  if (next === 'rehearsal' && !preferences.rehearsalControls) toggleEdit(false);
  language?.refresh();
}
function revealControls() {
  stage.dataset.idle = 'false';
  clearTimeout(idleHandle);
  idleHandle = setTimeout(() => { stage.dataset.idle = 'true'; }, 2000);
}
async function fullscreen() {
  if (!deck) return;
  if (mode === 'slides') {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    restoreMode();
    return;
  }
  returnMode = mode;
  setMode('slides');
  revealControls();
  stage.focus();
  if (stage.requestFullscreen) await stage.requestFullscreen().catch(() => {});
}
function restoreMode() {
  if (mode !== 'slides') return;
  setMode(returnMode);
  $('enter-fullscreen').focus();
}
on('standard-mode', 'click', () => setMode('standard'));
on('rehearsal-mode', 'click', () => setMode('rehearsal'));
on('enter-fullscreen', 'click', fullscreen);
on('exit-fullscreen', 'click', fullscreen);
on('slide-stage', 'pointermove', () => { if (mode === 'slides') revealControls(); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) restoreMode(); });

function editorSnapshot() { return { value: editor.value, start: editor.selectionStart, end: editor.selectionEnd }; }
let previewTimer;
let previewSource;
function updateEditorPreview(immediate = true) {
  clearTimeout(previewTimer);
  const render = () => {
    if (!edit || previewSource === editor.value) return;
    previewSource = editor.value;
    renderMarkdown($('editor-preview'), previewSource, 0, true);
  };
  if (immediate) render(); else previewTimer = setTimeout(render, 90);
}
on('script-editor', 'scroll', () => {
  const preview = $('editor-preview-scroll');
  const end = editor.scrollHeight - editor.clientHeight;
  if (end > 0) preview.scrollTop = (editor.scrollTop / end) * (preview.scrollHeight - preview.clientHeight);
});

function applyEditorFormatting(next) {
  if (!deck || !edit || preferences.scriptLocked) return;
  const top = editor.scrollTop;
  const direction = editor.selectionDirection;
  script.record(id(), editorSnapshot());
  editor.value = next.value;
  editor.focus({ preventScroll: true });
  editor.setSelectionRange(next.start, next.end, direction);
  editor.scrollTop = top;
  script.update(id(), editor.value);
  historyState();
  renderFileStatus();
  language?.refresh(true);
  updateEditorPreview();
  const firstLine = editor.value.slice(0, next.start).split('\n').length - 1;
  const block = [...$('editor-preview').children].findLast(element => Number(element.dataset.sourceLine) <= firstLine);
  if (block) {
    const preview = $('editor-preview-scroll');
    preview.scrollTop += block.getBoundingClientRect().top - preview.getBoundingClientRect().top - 3;
  }
}

function historyState() {
  if (!deck) return;
  const entry = script.history(id());
  $('undo').disabled = !entry.past.length;
  $('redo').disabled = !entry.future.length;
}
function displayEditor(restore) {
  const value = script.text(id());
  const changed = editor.value !== value;
  if (restore) {
    const location = caret.get(id());
    if (changed) editor.value = value;
    editor.setSelectionRange(location?.start ?? 0, location?.end ?? 0);
    editor.scrollTop = location?.scroll ?? 0;
  } else if (changed) {
    const selection = remapSelection(editor.value, value, editor.selectionStart, editor.selectionEnd);
    const { scrollTop, scrollLeft, selectionDirection } = editor;
    editor.value = value;
    editor.setSelectionRange(...selection, selectionDirection);
    editor.scrollTop = scrollTop;
    editor.scrollLeft = scrollLeft;
  }
  if (changed || restore) formattingBar?.dismiss();
  historyState();
  updateEditorPreview();
}
function renderScript(frameChanged = false) {
  if (!deck) return;
  const frame = script.frame(id());
  text('planned-time', frame?.planned ? 'Plan ' + frame.planned : '');
  if (frame) {
    renderMarkdown($('script-content'), script.text(id()));
    if (!script.text(id()).trim()) $('script-content').append(node('p', 'muted', currentFrame().media ? 'Choose Edit to add a private explanation.' : 'This frame has an empty script.'));
  } else {
    $('script-content').replaceChildren(node('p', 'muted', script.revision
      ? 'No script is associated with this slide. See Slide build for the mapping details.'
      : 'The speaking script is unavailable. Review the file status to continue.'));
  }
  if (frameChanged) reader.scrollTop = scroll.get(id()) ?? 0;
  if (edit) displayEditor(frameChanged);
  renderScriptLock();
  renderFileStatus();
  renderAnnotation();
  language?.refresh();
}
function renderScriptLock() {
  const locked = preferences.scriptLocked;
  const button = $('toggle-script-lock');
  button.setAttribute('aria-pressed', String(locked));
  button.title = locked ? 'Unlock script editing' : 'Lock script editing';
  button.querySelector('use').setAttribute('href', locked ? '#i-lock' : '#i-unlock');
  $('toggle-edit').disabled = locked || !deck || !script.frame(id());
  editor.readOnly = locked;
}

function toggleEdit(value = !edit, focus = false) {
  if (value && (preferences.scriptLocked || !deck || !script.frame(id()))) return;
  if (value === edit) return;
  rememberPosition();
  edit = value;
  $('toggle-edit').setAttribute('aria-pressed', String(edit));
  $('toggle-edit').querySelector('span').textContent = edit ? 'Read' : 'Edit';
  show('reader', !edit);
  show('edit-panel', edit);
  formattingBar?.dismiss();
  renderScript(true);
  if (focus) (edit ? editor : reader).focus();
}
on('toggle-edit', 'click', () => toggleEdit(!edit, true));
on('toggle-script-lock', 'click', () => {
  preferences.scriptLocked = !preferences.scriptLocked;
  if (preferences.scriptLocked && edit) toggleEdit(false);
  renderScriptLock();
  persist();
});
on('reader', 'click', event => {
  if (getSelection()?.toString() || event.target.closest('a,button') ||
      (mode === 'rehearsal' && !preferences.rehearsalControls)) return;
  toggleEdit(true, true);
});
let composingScript = false;
// The live preview shares the editor grid but is a reading surface. Include
// only the source input and its own tools, even when a tool floats elsewhere.
function editingTarget(target) {
  return target.closest('.script-input, .editor-tools, #format-bar, .spelling-menu, #replace-dialog, .colour-picker[data-owner="script"]');
}
let outsidePress;
document.addEventListener('pointerdown', event => {
  outsidePress = null;
  if (!edit || !event.isPrimary || event.button !== 0 || editingTarget(event.target)) return;
  outsidePress = { x: event.clientX, y: event.clientY };
}, true);
document.addEventListener('pointercancel', () => { outsidePress = null; }, true);
document.addEventListener('click', event => {
  const press = outsidePress;
  outsidePress = null;
  // Wait for a completed click. Don't interrupt selection, dragging or an IME.
  // Read has its own toggle handler and must not toggle twice.
  if (!press || !event.detail || !edit || composingScript || editingTarget(event.target) ||
      event.target.closest('#toggle-edit') || Math.hypot(event.clientX-press.x, event.clientY-press.y) > 8) return;
  const preview = event.target.closest('.editor-preview') && $('editor-preview-scroll');
  const span = preview && preview.scrollHeight - preview.clientHeight;
  const position = span > 0 ? preview.scrollTop / span : 0;
  toggleEdit(false);
  if (preview) reader.scrollTop = position * (reader.scrollHeight - reader.clientHeight);
}, true);
on('script-editor', 'compositionstart', () => { composingScript = true; });
on('script-editor', 'compositionend', () => { composingScript = false; });
on('script-editor', 'blur', () => { composingScript = false; });
on('script-editor', 'beforeinput', event => {
  if (!edit || preferences.scriptLocked) { event.preventDefault(); return; }
  if (['historyUndo', 'historyRedo'].includes(event.inputType)) {
    event.preventDefault();
    editHistory(event.inputType === 'historyUndo' ? 'undo' : 'redo');
  } else script.record(id(), editorSnapshot(), event.inputType);
});
on('script-editor', 'input', () => {
  if (!edit || preferences.scriptLocked) return;
  script.update(id(), editor.value);
  historyState();
  renderFileStatus();
  language?.refresh(true);
  updateEditorPreview(false);
});
function editHistory(direction) {
  if (!deck || !edit || preferences.scriptLocked) return;
  const next = script.navigateHistory(id(), editorSnapshot(), direction);
  if (!next) return;
  editor.value = next.value;
  editor.setSelectionRange(next.start, next.end);
  editor.focus();
  historyState();
  renderFileStatus();
  language?.refresh(true);
  updateEditorPreview();
  formattingBar?.schedule();
}
on('undo', 'click', () => editHistory('undo'));
on('redo', 'click', () => editHistory('redo'));

function renderFileStatus() {
  const [status, tone] = script.status();
  const prepStatus = prep.dirty ? ' · Unsaved preparation' : '';
  text('file-status', (connectionIssue || (updatingScript && !script.busy ? 'Updating scripts…' : status)) + prepStatus);
  $('file-status').title = connectionIssue || script.sync || script.issue || status;
  $('file-dot').dataset.state = connectionIssue ? 'error' : tone;
  $('file-dot').parentElement.dataset.quiet = !connectionIssue && !prepStatus && tone === 'ok';
  const issue = connectionIssue || script.sync || (script.external ? status + '.' : script.issue);
  show('script-alert', Boolean(issue));
  const alert = $('script-alert').querySelector('span');
  if (alert.textContent !== issue) alert.textContent = issue;
  show('review-script', Boolean(script.external));
  $('save-script').disabled = !script.dirty || script.busy || Boolean(script.sync);
  text('save-script', script.busy ? 'Saving…' : 'Save');
}
async function saveScript() {
  if (script.external === 'conflict') await poll(true);
  if (script.external) { await showReview(script); return; }
  if (await script.save()) refreshScriptView();
  else if (script.external === 'conflict') {
    await poll(true);
    if (script.conflicts.size) await showReview(script);
  }
}
on('save-script', 'click', saveScript);
on('review-script', 'click', () => showReview(script));

function modal(id, focus) {
  const dialog = $(id);
  if (!dialog.open) dialog.showModal();
  if (focus) $(focus).focus();
}
document.querySelectorAll('[data-close]').forEach(button =>
  button.addEventListener('click', () => button.closest('dialog').close()));
function switchDialog(from, to) { $(from).close(); modal(to); }

function finishExit() {
  player.show(null);
  if (exited) return;
  exited = true;
  session.close();
  clearInterval(statusPoll);
  presenter?.end();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  studio.inert = true;
  modal('studio-exited-dialog');
}

on('open-exit-studio', 'click', () => {
  const dirty = script.dirty || prep.dirty;
  text('exit-studio-message', dirty ? 'Save or discard your unsaved changes before exiting.' :
    'Exit the studio and blank any connected Audience View?');
  text('exit-studio-status', '');
  text('discard-exit-studio', dirty ? 'Discard and exit' : 'Exit Application');
  show('save-exit-studio', dirty);
  switchDialog('settings-dialog', 'exit-studio-dialog');
});

async function exitStudio(saveChanges) {
  if (exitInProgress) return;
  if (script.busy || prep.busy) {
    text('exit-studio-status', 'A save is in progress. Wait for it to finish and try again.');
    return;
  }
  exitInProgress = true;
  const controls = ['cancel-exit-studio', 'save-exit-studio', 'discard-exit-studio'];
  for (const control of controls) $(control).disabled = true;
  try {
    if (saveChanges && script.dirty) {
      if (script.external) {
        $('exit-studio-dialog').close();
        await saveScript();
        return;
      }
      await saveScript();
      if (script.external && $('review-dialog').open) $('exit-studio-dialog').close();
      if (script.dirty) throw new Error('The script could not be saved. Review its status before exiting.');
    }
    if (saveChanges && prep.dirty && !await prep.save()) {
      throw new Error('Preparation notes could not be saved. Review their status before exiting.');
    }
    if (!$('exit-studio-dialog').open) return;
    exitRequested = true;
    await request('/api/exit', { client: session.id });
    finishExit();
  } catch (error) {
    if (!$('studio-exited-dialog').open) {
      exitRequested = false;
      text('exit-studio-status', error.message);
    }
  } finally {
    exitInProgress = false;
    for (const control of controls) $(control).disabled = false;
  }
}
on('discard-exit-studio', 'click', () => exitStudio(false));
on('save-exit-studio', 'click', () => exitStudio(true));
$('exit-studio-dialog').addEventListener('cancel', event => { if (exitInProgress) event.preventDefault(); });

function search() {
  if (!deck) return;
  const query = $('search-input').value.trim().toLocaleLowerCase();
  const matches = deck.frames.flatMap((frame, i) => {
    const fields = [['Title', frame.title + ' ' + (script.frame(frame.id)?.title ?? '') + ' ' + (frame.subtitle ?? '')],
      ['Section', frame.group ?? ''], ['Slide text', frame.text], ['Speaking script', script.text(frame.id)]];
    const frameQuery = /^(?:frame\s+)?(\d+)$/.exec(query);
    const pageQuery = /^(?:slide|page)\s+(\d+)$/.exec(query);
    const from = frameQuery ? (Number(frameQuery[1]) === i + 1 && ['Frame', i + 1]) :
      pageQuery ? (frame.pages.some(n => (deck.steps ? deck.steps[n].page : n) === Number(pageQuery[1])) && ['PDF page', Number(pageQuery[1])]) :
      query && fields.find(([, body]) => body.toLocaleLowerCase().includes(query));
    return !query || from ? [{ frame, i, from }] : [];
  });
  const results = $('search-results');
  const focused = results.contains(document.activeElement) ? document.activeElement.dataset.frameId : '';
  const priorScroll = results.scrollTop;
  const rows = matches.map(({ frame, i, from }) => {
    const button = node('button', 'result-row');
    button.type = 'button';
    button.dataset.frameId = frame.id;
    button.setAttribute('aria-current', String(i === active));
    const title = node('span', 'result-title');
    if (frame.media) title.textContent = frame.title;
    else inline(title, frameTitle(frame));
    button.append(node('span', 'result-no', countLabel(i + 1)), title);
    if (from) button.append(node('span', 'result-source', from[0]));
    button.addEventListener('click', () => {
      $('search-dialog').close();
      go(i, from?.[0] === 'PDF page' ? frame.pages.findIndex(n => (deck.steps ? deck.steps[n].page : n) === from[1]) : 0);
    });
    return button;
  });
  results.replaceChildren(...(rows.length ? rows : [node('p', 'muted', 'No frames match this search.')]));
  if (focused) (rows.find(row => row.dataset.frameId === focused) ?? $('search-input')).focus({ preventScroll: true });
  results.scrollTop = priorScroll;
}
function openSearch() {
  if (!deck) return;
  $('search-input').value = '';
  search();
  modal('search-dialog', 'search-input');
}
on('open-search', 'click', openSearch);
on('open-frames', 'click', openSearch);
on('search-input', 'input', search);
on('search-input', 'keydown', event => {
  const first = $('search-results').querySelector('button');
  if (event.key === 'ArrowDown' && first) { event.preventDefault(); first.focus(); }
  if (event.key === 'Enter' && first) { event.preventDefault(); first.click(); }
});
on('search-results', 'keydown', event => {
  const focus = document.activeElement;
  if (!['ArrowUp', 'ArrowDown'].includes(event.key) || focus.parentElement !== $('search-results')) return;
  event.preventDefault();
  const next = event.key === 'ArrowUp' ? focus.previousElementSibling : focus.nextElementSibling;
  (next ?? (event.key === 'ArrowUp' ? $('search-input') : focus)).focus();
});

function replaceHits() { return findHits(editor.value, $('find-text').value, $('replace-math').checked); }
function replacementCount() {
  const hits = replaceHits().length;
  text('replace-count', hits + (hits === 1 ? ' match' : ' matches'));
  $('replace-all').disabled = !hits;
  $('replace-next').disabled = !hits;
}
on('find-replace', 'click', () => {
  if (!edit || preferences.scriptLocked) return;
  text('replace-scope', 'Scope · Frame ' + (active + 1) + ' speaking script only');
  $('replace-math').checked = false;
  $('find-text').value = editor.value.slice(editor.selectionStart, editor.selectionEnd);
  $('replace-text').value = '';
  replacementCount();
  modal('replace-dialog', 'find-text');
});
on('find-text', 'input', replacementCount);
on('replace-math', 'change', replacementCount);
on('replace-next', 'click', () => {
  if (!edit || preferences.scriptLocked) return;
  const hits = replaceHits();
  const at = hits.find(position => position >= editor.selectionEnd) ?? hits[0];
  if (at === undefined) return;
  $('replace-dialog').close();
  editor.focus();
  editor.setSelectionRange(at, at + $('find-text').value.length);
});
on('replace-all', 'click', () => {
  if (!edit || preferences.scriptLocked) return;
  const hits = replaceHits();
  if (!hits.length) return;
  const original = editor.value;
  const length = $('find-text').value.length;
  const replacement = $('replace-text').value;
  let cursor = 0;
  const fragments = [];
  for (const at of hits) { fragments.push(original.slice(cursor, at), replacement); cursor = at + length; }
  fragments.push(original.slice(cursor));
  script.record(id(), editorSnapshot());
  editor.value = fragments.join('');
  script.update(id(), editor.value);
  replacementCount();
  $('replace-dialog').close();
  editor.focus();
  editor.setSelectionRange(hits[0], hits[0] + replacement.length);
  updateEditorPreview();
  formattingBar?.schedule();
  historyState();
  renderFileStatus();
});

on('open-settings', 'click', () => modal('settings-dialog'));
const rehearsalExport = setupRehearsalExport({
  dialog: $('rehearsal-export-dialog'),
  state: () => ({ deck, active, reveal: overlay, script, notes: prep.original.frames,
    readInk: identity => annotationTools.snapshot(identity), live: presenter?.live, sessionId: session.id }),
});
on('open-rehearsal-export', 'click', () => {
  $('settings-dialog').close();
  rehearsalExport.open();
});
on('toggle-theme', 'click', () => {
  preferences.theme = preferences.theme === 'dark' ? 'light' : 'dark';
  applyAppearance();
  persist();
});
on('setting-duration', 'change', event => {
  const value = event.target.valueAsNumber;
  if (Number.isInteger(value) && value >= 1 && value <= 720) {
    preferences.duration = value;
    persist();
    renderClock();
  }
  event.target.value = preferences.duration;
});
for (const field of ['font', 'line', 'paragraph', 'width']) {
  on('setting-' + field, 'input', event => { preferences[field] = Number(event.target.value); applyPreferences(false); persist(); });
}
for (const field of visibleKeys) {
  on('setting-' + field, 'change', event => { preferences[field] = event.target.checked; applyPreferences(false); persist(); });
}
on('reset-settings', 'click', () => {
  preferences = { ...defaults, scriptLocked: preferences.scriptLocked };
  $('setting-duration').value = preferences.duration;
  applyPreferences();
  persist();
  renderClock();
});
on('open-guide', 'click', () => {
  renderMarkdown($('guide-content'), script.reference || 'The authoritative Markdown script can include a guide before its first frame.');
  switchDialog('settings-dialog', 'guide-dialog');
});

function renderAnnotation() {
  if (!deck) return;
  const content = prep.notes(id()).annotation;
  const visible = preferences.annotations && Boolean(content.trim());
  show('annotation-preview', visible);
  if (!visible) return;
  const label = node('div', 'overline', 'Annotation');
  const body = node('div');
  renderMarkdown(body, content);
  $('annotation-preview').replaceChildren(label, body);
}

function renderPrepStatus() {
  const [status] = prep.status();
  for (const [out, save] of [['notes-status', 'save-notes'], ['qa-status', 'save-qa']]) {
    const target = $(out);
    const message = prep.sync || prep.issue || status;
    if (target.firstChild?.nodeValue !== message || Boolean(target.querySelector('button')) !== Boolean(prep.external)) {
      target.replaceChildren(document.createTextNode(message));
    }
    if (prep.external && !target.querySelector('button')) {
      const button = node('button', '', 'Review');
      button.type = 'button';
      button.addEventListener('click', () => showReview(prep));
      target.append(' ', button);
    }
    $(save).disabled = prep.busy || !prep.dirty || Boolean(prep.sync);
    text(save, prep.busy ? 'Saving…' : 'Save');
  }
  renderFileStatus();
}

function renderNotes() {
  if (!noteFrame) return;
  const index = framePositions.get(noteFrame.id) ?? -1;
  $('note-context').replaceChildren(document.createTextNode(index < 0 ? 'Removed frame · ' : 'Frame ' + (index + 1) + ' · '));
  inline($('note-context'), frameTitle(deck.frames[index] ?? noteFrame));
  document.querySelectorAll('[data-note]').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.note === noteTab)));
  const content = prep.notes(noteFrame.id)[noteTab];
  if (noteEditing) {
    $('note-editor').value = content;
  } else {
    renderMarkdown($('note-reading'), content);
    if (!content.trim()) {
      const empty = { annotation: 'No rehearsal annotation for this frame.',
        private: 'No private notes for this frame.', pronunciation: 'No pronunciation guidance for this frame.' };
      $('note-reading').append(node('p', 'muted', empty[noteTab]));
    }
  }
  show('note-editor', noteEditing);
  show('note-reading', !noteEditing);
  text('edit-note', noteEditing ? 'Read' : 'Edit');
  $('edit-note').disabled = !prep.revision;
}
on('open-notes', 'click', () => {
  if (!deck) return;
  noteFrame = currentFrame();
  noteEditing = false;
  renderNotes();
  renderPrepStatus();
  modal('notes-dialog');
});
function annotateSelection(excerpt) {
  if (!deck || !prep.revision || !excerpt.trim()) return;
  noteFrame = currentFrame();
  noteTab = 'annotation';
  noteEditing = true;
  const prior = prep.notes(noteFrame.id).annotation;
  const quote = excerpt.trim().split(/\r?\n/).map(line => '> ' + line).join('\n');
  prep.note(noteFrame.id, noteTab, [prior.trimEnd(), quote].filter(Boolean).join('\n\n') + '\n\n');
  renderNotes();
  renderAnnotation();
  renderPrepStatus();
  modal('notes-dialog', 'note-editor');
  const input = $('note-editor');
  input.setSelectionRange(input.value.length, input.value.length);
}
document.querySelectorAll('[data-note]').forEach(button => button.addEventListener('click', () => {
  noteTab = button.dataset.note;
  renderNotes();
}));
on('edit-note', 'click', () => {
  noteEditing = !noteEditing;
  renderNotes();
  if (noteEditing) $('note-editor').focus();
});
on('note-editor', 'input', event => {
  prep.note(noteFrame.id, noteTab, event.target.value);
  renderAnnotation();
  renderPrepStatus();
});
async function savePreparation() {
  if (prep.external) await showReview(prep);
  else await prep.save();
}
on('save-notes', 'click', savePreparation);
on('save-qa', 'click', savePreparation);

function selectedQuestion() { return prep.data.questions.find(question => question.id === questionId); }
function renderQuestionList() {
  const rows = prep.data.questions.map(question => {
    const button = node('button', '', question.question.trim().split('\n')[0] || 'Untitled question');
    button.type = 'button';
    button.setAttribute('aria-current', String(question.id === questionId));
    button.addEventListener('click', () => {
      questionId = question.id;
      questionEditing = false;
      renderQA();
    });
    return button;
  });
  $('question-list').replaceChildren(...rows);
}
function renderQA() {
  const selected = selectedQuestion();
  renderQuestionList();
  show('qa-empty', !selected);
  show('qa-reading', selected && !questionEditing);
  show('qa-edit-form', selected && questionEditing);
  show('remove-question', Boolean(selected));
  show('edit-question', Boolean(selected));
  $('add-question').disabled = !prep.revision;
  text('edit-question', questionEditing ? 'Read' : 'Edit');
  if (selected) {
    if (questionEditing) {
      $('question-input').value = selected.question;
      $('answer-input').value = selected.answer;
    } else {
      $('qa-question').replaceChildren();
      inline($('qa-question'), selected.question || 'Untitled question');
      renderMarkdown($('qa-answer'), selected.answer);
      if (!selected.answer.trim()) $('qa-answer').append(node('p', 'muted', 'No answer entered.'));
    }
  }
}
on('open-qa', 'click', () => {
  pause();
  if (!selectedQuestion()) questionId = prep.data.questions[0]?.id;
  questionEditing = false;
  renderQA();
  renderPrepStatus();
  modal('qa-dialog');
});
on('add-question', 'click', () => {
  questionId = crypto.randomUUID();
  prep.data.questions.push({ id: questionId, question: '', answer: '' });
  questionEditing = true;
  renderQA();
  renderPrepStatus();
  $('question-input').focus();
});
on('edit-question', 'click', () => {
  questionEditing = !questionEditing;
  renderQA();
  if (questionEditing) $('question-input').focus();
});
on('remove-question', 'click', () => {
  if (!confirm('Remove this question and answer from the draft?')) return;
  prep.data.questions = prep.data.questions.filter(question => question.id !== questionId);
  questionId = prep.data.questions[0]?.id;
  questionEditing = false;
  renderQA();
  renderPrepStatus();
});
on('question-input', 'input', event => {
  selectedQuestion().question = event.target.value;
  renderQuestionList();
  renderPrepStatus();
});
on('answer-input', 'input', event => { selectedQuestion().answer = event.target.value; renderPrepStatus(); });

async function showReview(doc) {
  if ($('review-dialog').open) return;
  if (doc === script) { showScriptReview(); return; }
  review = null;
  text('review-title', 'Review preparation changes');
  text('keep-local', 'Keep my edits');
  text('import-file', 'Import file');
  show('keep-local', false);
  $('import-file').disabled = true;
  $('review-body').replaceChildren(node('p', 'muted', 'Reading the current file…'));
  modal('review-dialog');
  try {
    const incoming = await doc.read();
    review = { doc, incoming };
    const body = $('review-body');
    const description = doc.dirty
      ? 'The file has changed on disk while you have unsaved edits.'
      : 'The file has changed on disk. Import it to use the new version in this workspace.';
    body.replaceChildren(node('p', '', description));
    if (doc.dirty) {
      body.append(node('p', 'muted', 'Keep my edits retains your entire preparation draft. Saving it then replaces the preparation file.'));
    }
    if (doc.dirty) body.append(node('p', 'muted', 'Import file discards your unsaved edits for this file.'));
    show('keep-local', doc.dirty);
    $('import-file').disabled = false;
  } catch (error) {
    $('review-body').replaceChildren(node('p', '', error.message));
  }
}

function showScriptReview() {
  if (!script.conflicts.size) return;
  review = { doc: script, revision: script.revision };
  text('review-title', 'Resolve script conflicts');
  text('keep-local', 'Keep my drafts');
  text('import-file', 'Use disk versions');
  show('keep-local');
  $('import-file').disabled = false;
  const list = node('ul');
  for (const [frameId, conflict] of script.conflicts) {
    const index = framePositions.get(frameId) ?? -1;
    const title = conflict.disk?.title ?? conflict.baseline?.title ?? frameId;
    const item = node('li');
    inline(item, (index < 0 ? 'Script ' + frameId + ' · ' : 'Slide ' + (index + 1) + ' · ') + title);
    if (!conflict.disk) item.append(' (section removed on disk)');
    list.append(item);
  }
  $('review-body').replaceChildren(
    node('p', '', 'These script sections changed on disk while you had drafts.'), list,
    node('p', 'muted', 'Keep my drafts retains these edits for your next Save. Use disk versions discards only the drafts listed here.'));
  modal('review-dialog');
}

function importFile(keep) {
  if (!review) return;
  const { doc, incoming, revision } = review;
  if (doc === script) {
    if (revision !== script.revision || script.sync) {
      $('review-dialog').close();
      if (!script.sync) showScriptReview();
      return;
    }
    script.resolveConflicts(keep);
    $('review-dialog').close();
    review = null;
    refreshScriptView();
    return;
  }
  doc.accept(incoming, keep);
  $('review-dialog').close();
  renderAnnotation();
  renderNotes();
  renderQA();
  review = null;
}
on('keep-local', 'click', () => importFile(true));
on('import-file', 'click', () => importFile(false));

function renderBuild() {
  const buildMessage = build.phase === 'error'
    ? 'Build failed. The last valid deck is still available. ' + build.message
    : build.message || 'Slides are current. The studio watches the Beamer source while it runs.';
  const missing = script.revision ? deck?.frames.flatMap((frame, i) =>
    script.frames[frame.id] ? [] : [String(i + 1) + ' (' + frame.title + ')']) ?? [] : [];
  const unplaced = script.revision ? Object.keys(script.frames).filter(frameId =>
    !framePositions.has(frameId)) : [];
  const mapping = [
    missing.length ? 'Slides without a confirmed script: ' + missing.join(', ') + '.' : '',
    unplaced.length ? 'Scripts kept on disk without a matching slide: ' + unplaced.join(', ') + '.' : '',
  ].filter(Boolean).join(' ');
  text('build-message', [buildMessage, mapping].filter(Boolean).join(' '));
  show('show-build', build.phase !== 'ready' || Boolean(mapping));
  text('show-build', build.phase === 'building' ? 'Rebuilding slides…' :
    build.phase === 'validating' ? 'Validating slides.' :
    build.phase === 'pending' ? 'Slide update pending' : build.phase === 'error' ? 'Review slide build' : 'Review slide mapping');
  $('rebuild').disabled = ['building', 'pending', 'validating'].includes(build.phase);
}
on('show-build', 'click', () => { renderBuild(); modal('build-dialog'); });
on('open-build', 'click', () => { renderBuild(); switchDialog('settings-dialog', 'build-dialog'); });
on('rebuild', 'click', async () => {
  try {
    await request('/api/rebuild', {});
    build = { phase: 'building', message: 'Rebuilding Beamer slides…' };
  } catch (error) { build = { phase: 'error', message: error.message }; }
  renderBuild();
});

function assignDeck(base, target) {
  const fresh = composeDeck(base,library.items);
  const stable = target ?? (deck && id());
  const reveal = target ? 0 : overlay + (deck && currentFrame().offset || 0);
  if (deck) rememberPosition();
  let restored = fresh.frames.findIndex(frame => frame.id === stable && (frame.offset ?? 0) <= reveal &&
    (frame.offset ?? 0) + frame.pages.length > reveal);
  if (restored < 0) restored = fresh.frames.findLastIndex(frame => frame.id === stable);
  if (target && deck && target !== id()) settle();
  if (stable && restored < 0) {
    settle();
    if ($('replace-dialog').open) $('replace-dialog').close();
  }
  deck = fresh;
  framePositions = new Map(deck.frames.map((frame, index) => [frame.id, index]));
  session.open(deck.generation);
  active = restored < 0 ? Math.min(active, deck.frames.length - 1) : restored;
  overlay = restored < 0 ? 0 : Math.max(0, Math.min(reveal - (currentFrame().offset ?? 0), currentFrame().pages.length - 1));
  if (edit && !script.frame(id())) toggleEdit(false);
  root.style.setProperty('--deck-ratio', deck.size[0] / deck.size[1]);
  renderNavigation();
  renderScript(true);
  if ($('search-dialog').open) search();
}

function refreshScriptView() {
  if (deck) {
    const readingOffset = reader.scrollTop;
    if (edit && !script.frame(id())) toggleEdit(false);
    renderSlideTitle(currentFrame());
    renderScript();
    if (!edit) reader.scrollTop = readingOffset;
    if ($('search-dialog').open) search();
  }
  if ($('guide-dialog').open) renderMarkdown($('guide-content'), script.reference);
  renderBuild();
}

let currentPoll;
function poll(resolveSaveConflict = false) {
  if (!deck) return;
  if (currentPoll) return resolveSaveConflict ? currentPoll.then(() => poll(true)) : currentPoll;
  currentPoll = pollLatest(resolveSaveConflict).finally(() => { currentPoll = null; });
  return currentPoll;
}

async function pollLatest(resolveSaveConflict) {
  const writeVersion = script.writeVersion;
  try {
    const status = await request('/api/status');
    key = status.key;
    build = status.deck;
    if (!presenter.live && build.generation && build.generation !== deck.generation) {
      const incoming = await request('/api/deck');
      if (!presenter.live) assignDeck(incoming);
    }
    const observed = status.revisions.script;
    if (!script.busy && writeVersion === script.writeVersion) {
      script.sync = observed.error ?? '';
      if (!observed.error && observed.revision !== script.revision && (!presenter.live || resolveSaveConflict === true)) {
        updatingScript = true;
        renderFileStatus();
        try {
          const incoming = await script.read();
          if (!script.busy && writeVersion === script.writeVersion && (!presenter.live || resolveSaveConflict === true)) {
            const currentId = id();
            const before = [script.frame(currentId), script.text(currentId), script.reference];
            script.reconcile(incoming);
            const after = [script.frame(currentId), script.text(currentId), script.reference];
            if (JSON.stringify(before) !== JSON.stringify(after) || $('search-dialog').open) refreshScriptView();
            else language?.refresh();
          }
        } catch (error) {
          if (!script.busy && writeVersion === script.writeVersion) script.sync = error.message;
        } finally { updatingScript = false; }
      } else if (!observed.error && observed.revision === script.revision && script.external === 'conflict') {
        script.external = script.conflicts.size ? script.revision : '';
      }
    }
    presenter.queue({ deck: build.generation !== deck.generation ? build.generation : '',
      script: !observed.error && observed.revision !== script.revision });
    prep.diskStatus(status.revisions.notes);
    connectionIssue = '';
  } catch (error) { connectionIssue = error.message; }
  finally {
    renderBuild();
    renderPrepStatus();
  }
}

function editable(target) { return target.closest('input, textarea, select, [contenteditable], [role=separator], #format-bar, .editor-preview, .spelling-menu'); }
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing || event.target.closest?.('.media-controls')) return;
  const lower = event.key.toLowerCase();
  const command = event.ctrlKey || event.metaKey;
  const opened = [...document.querySelectorAll('dialog[open]')];
  if (command && lower === 's') {
    event.preventDefault();
    if (opened.some(dialog => ['notes-dialog', 'qa-dialog'].includes(dialog.id))) void savePreparation();
    else if (!opened.length && mode !== 'slides') void saveScript();
    return;
  }
  if (event.target === editor && command && ['z', 'y'].includes(lower)) {
    event.preventDefault();
    editHistory(lower === 'y' || event.shiftKey ? 'redo' : 'undo');
    return;
  }
  if (opened.length || event.altKey || command || !deck) return;
  if (lower === 'escape') {
    if (event.repeat || event.keyCode === 229 || composingScript) return;
    if (mode === 'slides') {
      event.preventDefault();
      void fullscreen();
    } else if (!document.fullscreenElement && !event.shiftKey) {
      if (formattingBar?.dismissFrom(event.target)) {
        event.preventDefault();
      } else if (edit && event.target.closest('#edit-panel, #toggle-edit') &&
          !event.target.matches('input, select, [contenteditable]')) {
        event.preventDefault();
        toggleEdit(false, true);
      }
    }
    return;
  }
  if (editable(event.target) || getSelection()?.toString()) return;
  if (event.key === ' ' && !event.shiftKey && player.videoActive &&
      !event.target.closest('button, a, summary, [role="button"]')) {
    event.preventDefault();
    if (!event.repeat) player.toggle();
  } else if (lower === 'b' && presenter.live && mode !== 'slides') {
    event.preventDefault();
    if (!event.repeat) presenter.toggleBlack();
  } else if (lower === 'f') {
    event.preventDefault();
    void fullscreen();
  } else if (['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(event.key)) {
    event.preventDefault();
    const direction = ['ArrowLeft', 'PageUp'].includes(event.key) ? -1 : 1;
    if (event.shiftKey) go(active + direction);
    else step(direction);
  } else if (lower === '/' && mode !== 'slides') {
    event.preventDefault();
    openSearch();
  }
});
window.addEventListener('beforeunload', event => {
  if (!exited && (script.dirty || prep.dirty || script.busy || prep.busy)) {
    event.preventDefault();
    event.returnValue = '';
  }
});
window.addEventListener('focus', poll);

function languageDocuments(frameId) {
  if (frameId) {
    const section = script.frame(frameId);
    if (!section) return [];
    const index = framePositions.get(frameId) ?? -1;
    return [{ id: frameId, source: script.text(frameId), title: deck?.frames[index]?.title ?? section.title,
      position: index + 1, matched: index >= 0 }];
  }
  const candidates = [...new Set([...framePositions.keys(), ...Object.keys(script.frames), ...Object.keys(script.drafts)])];
  return candidates.flatMap(id => {
    const section = script.frame(id);
    if (!section) return [];
    const index = framePositions.get(id) ?? -1;
    return [{ id, source: script.text(id), title: deck?.frames[index]?.title ?? section.title,
      position: index + 1, matched: index >= 0 }];
  });
}

function changeLanguage(frameId, value, start, end, replacementSize, contextual = false) {
  if (preferences.scriptLocked) return;
  const selected = frameId === id();
  const previous = selected && edit ? editorSnapshot() : { value: script.text(frameId), start, end };
  script.record(frameId, previous);
  script.update(frameId, value);
  if (selected) {
    if (edit) {
      const position = { top: editor.scrollTop, left: editor.scrollLeft };
      editor.value = value;
      const after = start + replacementSize;
      editor.setSelectionRange(contextual ? after : start, after);
      if (contextual) editor.focus({ preventScroll: true });
      editor.scrollTop = position.top;
      editor.scrollLeft = position.left;
    }
    renderScript();
  } else renderFileStatus();
}

function languageHistory(frameId, direction) {
  if (preferences.scriptLocked) return false;
  const current = edit ? editorSnapshot() : { value: script.text(frameId), start: 0, end: 0 };
  const next = script.navigateHistory(frameId, current, direction);
  if (!next) return false;
  if (edit) {
    editor.value = next.value;
    editor.setSelectionRange(next.start, next.end);
  }
  renderScript();
  return true;
}

function locateLanguage(frameId, start, end) {
  const index = framePositions.get(frameId) ?? -1;
  if (index < 0) return;
  if (index !== active) go(index);
  if (preferences.scriptLocked) { reader.focus(); return; }
  toggleEdit(true);
  editor.focus();
  editor.setSelectionRange(start, end);
  const line = editor.value.slice(0, start).split('\n').length - 1;
  const height = Number.parseFloat(getComputedStyle(editor).lineHeight);
  if (Number.isFinite(height)) editor.scrollTop = Math.max(0, line * height - editor.clientHeight / 3);
}

async function start() {
  applyPreferences();
  renderClock();
  try {
    session.open();
    const initial = await request('/api/start');
    try { library = await request('/api/media'); }
    catch (error) { alert(error.message + ' Slides remain available.'); }
    if (!initial.reviewTools) throw new Error('Restart the studio service to open this version.');
    prefKey = legacyPrefKey + '.' + initial.instance;
    preferences = readPreferences();
    persist();
    applyPreferences();
    // Preserve the dictionary and navigator state from the former launcher folder.
    if (initial.previousPreferenceInstance) {
      try {
        for (const prefix of ['studio.navigator.v1.', 'studio.language.v1.']) {
          const current = prefix + initial.instance;
          const previous = localStorage.getItem(prefix + initial.previousPreferenceInstance);
          if (previous !== null && localStorage.getItem(current) === null) localStorage.setItem(current, previous);
        }
      } catch { /* Browser storage may be disabled. */ }
    }
    standalone = initial.standalone;
    $('setting-duration').value = preferences.duration;
    show('duration-setting', standalone);
    renderClock();
    const [markdown, { setupPresenter }, { setupFormatting }, { bindSlideWheel },
      { setupLanguageReview }] = await Promise.all([
      import('./markdown.js'), import('./presenter.js'), import('./format-toolbar.js'), import('./slide-wheel.js'),
      import('./language-review.js'),
    ]);
    ({ inline, renderMarkdown, findHits } = markdown);
    formattingBar = setupFormatting({ editor, bar: $('format-bar'),
      currentFrame: () => edit && deck && mode !== 'slides' ? id() : '',
      change: applyEditorFormatting, annotate: annotateSelection });
    annotationTools = setupAnnotationTools({
      stage, mount: $('slide-mount'),
      current: () => deck ? { ...inkIdentity(), image: player.visual ?? image,
        src: player.visual ? '/media/'+currentFrame().media.file : slideUrl(currentFrame().pages[overlay]), ratio:currentRatio() } : {},
      publish: snapshot => presenter.setAnnotations(snapshot),
    });
    bindSlideWheel(stage, () => preferences.slideWheel && Boolean(deck) &&
      annotationTools.navigating() && !document.querySelector('dialog[open]'), step);
    presenter = setupPresenter({
      current: () => {
        const page = currentFrame().pages[overlay];
        return {generation:deck.generation,page:currentFrame().media ? deck.base.count + page : deck.steps?.[page]?.page ?? page,
          ratio:currentRatio(),media:player.snapshot()};
      },
      committedAnnotations: () => annotationTools.snapshot(inkIdentity()),
      saveAudienceState: (id, snapshot) => request('/api/presentation/' + id,
        { ...snapshot, owner: session.id }, AbortSignal.timeout(2500)),
      modal,
      onStart: () => annotationTools.start(),
      onBlackChange: black => { player.blackout(black); annotationTools.black(black); },
      onEnd: () => { player.pause(); player.blackout(false); annotationTools.end(); void poll(); },
      applyDeck: async (revision, approved) => {
        const incoming = await request('/api/deck');
        if (incoming.generation !== revision) throw new Error('The rebuild changed while you were reviewing it. Reopen the review to confirm the latest revision.');
        if (approved() && incoming.generation !== deck.generation) {
          await annotationTools.carryCompatible(deck.base ?? deck, incoming, approved);
          if (approved()) assignDeck(incoming);
        }
      },
    });
    const navigatorKey = 'studio.navigator.v1.' + initial.instance;
    navigatorVisibility.restore(
      () => {
        try {
          const saved = localStorage.getItem(navigatorKey);
          if (saved !== null) return saved === 'true';
        } catch {}
        return matchMedia('(min-width: 1050px)').matches;
      },
      open => { try { localStorage.setItem(navigatorKey, String(open)); } catch {} },
    );
    navigateSlides = setupSlideNavigator({ panel: $('slide-navigator'), list: $('navigator-list'),
      locate: $('locate-current'), search: openSearch, inline, go, url: slideUrl, visibility: navigatorVisibility });
    language = setupLanguageReview({
      instance: initial.instance, dialog: $('language-dialog'), settings: $('language-settings'),
      button: $('open-language'), open: modal, inline, documents: languageDocuments,
      current: () => deck ? id() : null, live: () => presenter.live,
      editPassage: () => edit && mode !== 'slides', change: changeLanguage, locate: locateLanguage, history: languageHistory,
      canChange: () => !preferences.scriptLocked, editor, dismissFormatting: () => formattingBar?.dismiss(),
    });
    new MutationObserver(() => language.refresh()).observe($('presenter-controls'), {
      attributes: true, attributeFilter: ['hidden'],
    });
    key = initial.key;
    build = initial.build;
    if (initial.script) script.accept(attachScripts(initial.script), false);
    else attachScripts(script);
    setupMedia({
      key: () => key,
      state: () => ({deck,page:currentFrame().pages[overlay],...library,live:presenter.live,
        pause:player.pause,hasDraft:id=>Object.hasOwn(script.drafts,id)}),
      changed(result,target,removing) {
        library = result;
        if (removing) {
          delete script.frames[target];
          script.histories.delete(target);
          caret.delete(target);
          scroll.delete(target);
        }
        attachScripts(script);
        assignDeck(deck.base ?? deck,removing ? undefined : target);
      },
    });
    script.sync = initial.scriptStatus.error ?? '';
    assignDeck(initial.deck);
    presenter.ready();
    renderBuild();
    try { prep.accept(await prep.read(), false); }
    catch (error) { prep.sync = error.message; }
    if (initial.reference) {
      const reference = node('a', 'qa-reference', initial.reference.title);
      reference.href = initial.reference.url;
      reference.target = '_blank';
      reference.rel = 'noopener noreferrer';
      $('question-list').after(reference);
    }
    renderScript(true);
    renderPrepStatus();
    $('open-exit-studio').disabled = false;
    $('open-rehearsal-export').disabled = false;
    statusPoll = setInterval(poll, 650);
  } catch (error) {
    text('stage-cover', error.message);
    connectionIssue = error.message;
    renderFileStatus();
  }
}

void start();
