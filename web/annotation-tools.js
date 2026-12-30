import { annotationStepKey, ANNOTATION_LIMITS, createAnnotationStore, validateAnnotationObject } from './annotation-model.js';
import { annotationPointFromClient, fitAnnotationBounds, renderAnnotationLayer } from './annotation-layer.js';

import { chooseColour } from './colour.js';

const colors = [
  ['Red', '#c42e39'], ['Blue', '#165eaf'], ['Green', '#11765a'], ['Yellow', '#f4c331'],
  ['Purple', '#713ab3'], ['Black', '#161a1d'], ['White', '#ffffff'],
];
const toolNames = ['Navigate', 'Select', 'Laser', 'Pen', 'Highlighter', 'Text', 'Shape', 'Eraser'];
const shapes = ['Rectangle', 'Circle', 'Ellipse', 'Line', 'Arrow'];
const strokeTools = ['pen', 'highlighter'];
const fillShapes = ['rectangle', 'ellipse', 'circle'];
const palette = Object.fromEntries(colors);
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const pointsOf = object => object.points ?? (
  object.type === 'text' ? [[object.x, object.y]] : [[object.x, object.y], [object.x2, object.y2]]
);

function distribute(object, transform) {
  const points = pointsOf(object).map(([x, y]) => transform(x, y));
  if (object.points) return { ...object, points };
  const [[x, y], end] = points;
  if (!end) return { ...object, x, y };
  return { ...object, x, y, x2: end[0], y2: end[1] };
}

function limits(object) {
  const points = pointsOf(object);
  const xs = points.map(point => point[0]);
  const ys = points.map(point => point[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function setupAnnotationTools({ stage, mount, current, publish }) {
  const store = createAnnotationStore();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.id = 'public-annotation-layer';
  svg.setAttribute('tabindex', '-1');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('hidden', '');
  mount.append(svg);
  const controls = document.createElement('div');
  controls.className = 'public-ink';
  controls.hidden = true;
  controls.innerHTML = `
    <button type="button" class="public-ink-toggle" aria-label="Public ink" aria-expanded="false" aria-controls="public-ink-panel">
      <svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="m5 15 10-10 4 4L9 19H5v-4Zm8-8 4 4"/></svg>
      Public ink <span class="ink-toggle-tool" aria-hidden="true" hidden></span>
    </button>
    <section id="public-ink-panel" aria-label="Public annotation tools" hidden>
      <div class="ink-row" role="group" aria-label="Interaction mode">
        ${toolNames.map(name => `<button type="button" data-tool="${name.toLowerCase()}" aria-pressed="false">${name}</button>`).join('')}
      </div>
      <div class="ink-options" hidden>
        <fieldset class="ink-color"><legend>Colour</legend>
          ${colors.map(([name, color]) => `<button type="button" class="ink-swatch" data-color="${color}" aria-label="${name}"
            aria-pressed="false" title="${name}" style="--ink-swatch:${color}"></button>`).join('')}
          <label class="ink-custom"><span>Custom colour</span><input type="color" aria-label="Custom colour" value="#c42e39"></label>
          <button type="button" class="ink-more">More colours…</button>
        </fieldset>
        <label class="ink-shapes" hidden>Shape type
          <select>${shapes.map(name => `<option value="${name.toLowerCase()}">${name}</option>`).join('')}</select>
        </label>
        <label class="ink-size" hidden><span>Thickness</span><input type="range" step="1"><output></output></label>
        <label class="ink-fill" hidden><input type="checkbox"> Fill</label>
        <label class="ink-opacity" hidden>Opacity <input type="range" min="10" max="80" step="5" value="20"></label>
      </div>
      <div class="ink-row ink-actions" role="group" aria-label="Annotation actions">
        <button type="button" data-action="undo" title="Undo annotation (Ctrl+Z)">Undo</button>
        <button type="button" data-action="redo" title="Redo annotation (Ctrl+Shift+Z)">Redo</button>
        <button type="button" data-action="visibility">Hide ink</button>
        <button type="button" data-action="clear">Clear slide</button>
        <button type="button" data-action="clear-all">Clear session</button>
        <button type="button" data-action="delete" hidden>Delete mark</button>
        <button type="button" data-action="text" hidden>Edit text</button>
      </div>
      <div class="ink-confirm" hidden>
        <p>Clear every public mark in this session?</p>
        <button type="button" data-action="keep">Keep marks</button>
        <button type="button" data-action="confirm">Clear all marks</button>
      </div>
      <p class="ink-status" role="status">Public marks appear in Audience View for this session.</p>
    </section>`;
  stage.append(controls);
  const query = selector => controls.querySelector(selector);
  const panel = query('section');
  const toggle = query('.public-ink-toggle');
  const feedback = query('.ink-status');
  const collapsedTool = query('.ink-toggle-tool');
  const width = query('.ink-size input');
  const shape = query('.ink-shapes select');
  const fill = query('.ink-fill input');
  const opacity = query('.ink-opacity input');
  const customColor = query('input[type=color]');
  const action = name => query(`[data-action="${name}"]`);
  const defaultMessage = feedback.textContent;
  const selectionFrame = document.createElement('div');
  selectionFrame.className = 'ink-selection';
  selectionFrame.hidden = true;
  const handle = document.createElement('button');
  handle.className = 'ink-resize';
  handle.type = 'button';
  handle.title = 'Drag to resize the selected mark';
  handle.setAttribute('aria-label', handle.title);
  selectionFrame.append(handle);
  mount.append(selectionFrame);

  let live = false;
  let black = false;
  let stepKey = null;
  let tool = 'navigate';
  let selected = null;
  let pointer = null;
  let draft = null;
  let laser = null;
  let textForm = null;
  let scheduled = 0;
  let repeatLaser;
  let sessionSerial = 0;
  let shapeType = 'rectangle';
  let revisionMessage = '';
  const settings = { pen: { color: palette.Red, width: .004 },
    highlighter: { color: palette.Yellow, width: .03 }, laser: { color: palette.Red },
    shape: { color: palette.Blue, width: .004 }, text: { color: palette.Black, size: .039 } };
  const selectedObject = () => tool === 'select' &&
    (draft?.id === selected ? draft : store.snapshot(stepKey).objects.find(object => object.id === selected));
  const styleForTool = () => selectedObject() || settings[tool];
  const message = text => { feedback.textContent = text || revisionMessage || defaultMessage; };

  function updateControls() {
    const snapshot = store.snapshot(stepKey);
    const object = selectedObject();
    const style = object || settings[tool];
    const mode = object?.type || tool;
    const canFill = fillShapes.includes(object?.type ?? (tool === 'shape' ? shapeType : ''));
    controls.dataset.activeTool = tool;
    updateDisclosure();
    for (const button of controls.querySelectorAll('[data-tool]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    }
    query('.ink-options').hidden = !style;
    query('.ink-shapes').hidden = tool !== 'shape';
    query('.ink-size').hidden = !style || mode === 'laser';
    query('.ink-fill').hidden = !canFill;
    fill.checked = Boolean(style?.fill);
    query('.ink-opacity').hidden = mode !== 'highlighter' && (!canFill || !fill.checked);
    opacity.value = Math.round((mode === 'highlighter' ? style.opacity ?? .33 : style?.fillOpacity ?? .2) * 100);
    for (const swatch of controls.querySelectorAll('[data-color]')) {
      swatch.setAttribute('aria-pressed', String(swatch.dataset.color === style?.color));
    }
    if (style) {
      customColor.value = style.color;
      const isText = mode === 'text';
      const units = Math.round((isText ? style.size : style.width ?? .004) * 1000);
      width.min = isText ? '12' : '1';
      width.max = isText ? '120' : '80';
      width.value = units;
      width.setAttribute('aria-valuetext', `${units / 10}% of slide width`);
      query('.ink-size span').textContent = isText ? 'Text size' : 'Thickness';
      query('.ink-size output').value = `${units / 10}%`;
    }
    action('undo').disabled = !store.canUndo(stepKey);
    action('redo').disabled = !store.canRedo(stepKey);
    action('clear').disabled = !snapshot.objects.length;
    action('clear-all').disabled = !store.keys().length;
    action('visibility').textContent = snapshot.hidden ? 'Show ink' : 'Hide ink';
    action('delete').hidden = !object;
    action('text').hidden = object?.type !== 'text';
    stage.dataset.inkMode = acceptsPointer() ? tool : 'navigate';
  }

  function acceptsPointer() {
    return live && !black && tool !== 'navigate' && !store.snapshot(stepKey).hidden && !svg.hasAttribute('hidden');
  }

  function layout() {
    const { image, src, ratio } = current();
    const root = mount.getBoundingClientRect();
    const rect = image?.getBoundingClientRect();
    if (!live || !rect?.width || !rect.height || !(image.naturalWidth || image.videoWidth) || image.getAttribute('src') !== src) {
      svg.setAttribute('hidden', '');
      selectionFrame.hidden = true;
      stage.dataset.inkMode = 'navigate';
      if (textForm) textForm.form.hidden = true;
      return;
    }
    const bounds = fitAnnotationBounds({ left: rect.left - root.left, top: rect.top - root.top,
      width: rect.width, height: rect.height }, ratio);
    if (!bounds) return;
    Object.assign(svg.style, { left: bounds.left + 'px', top: bounds.top + 'px', width: bounds.width + 'px',
      height: bounds.height + 'px' });
    svg.removeAttribute('hidden');
    stage.dataset.inkMode = acceptsPointer() ? tool : 'navigate';
    draw(false, ratio);
  }

  function draw(send = true, ratio) {
    if (!live) return;
    const state = store.snapshot(stepKey);
    const { ratio: expectedRatio } = current();
    if (draft && !state.hidden && !black) {
      const index = state.objects.findIndex(object => object.id === draft.id);
      const preview = validateAnnotationObject(draft);
      const points = (preview?.points?.length ?? 0) - (state.objects[index]?.points?.length ?? 0);
      const total = state.objects.reduce((sum, object) => sum + (object.points?.length ?? 0), points);
      if (preview && total <= ANNOTATION_LIMITS.pointsPerStep) {
        if (index >= 0) state.objects[index] = preview;
        else if (state.objects.length < ANNOTATION_LIMITS.objects) state.objects.push(preview);
      }
    }
    state.laser = !black && !state.hidden ? laser : null;
    if (!svg.hasAttribute('hidden')) renderAnnotationLayer(svg, state, ratio ?? expectedRatio);
    if (send && stepKey) publish(state);
    renderPrivate();
  }

  function renderPrivate() {
    const mountRect = mount.getBoundingClientRect();
    const rect = svg.getBoundingClientRect();
    if (textForm) {
      const { form, object } = textForm;
      form.hidden = svg.hasAttribute('hidden');
      form.style.left = clamp(rect.left - mountRect.left + object.x * rect.width, 0,
        Math.max(0, mountRect.width - form.offsetWidth)) + 'px';
      form.style.top = clamp(rect.top - mountRect.top + object.y * rect.height, 0,
        Math.max(0, mountRect.height - form.offsetHeight)) + 'px';
    }
    const node = selected && svg.querySelector(`[data-annotation-id="${selected}"]`);
    selectionFrame.hidden = !node || !acceptsPointer() || Boolean(textForm) || tool !== 'select';
    if (!selectionFrame.hidden) {
      const bounds = node.getBoundingClientRect();
      Object.assign(selectionFrame.style, {
        left: Math.max(rect.left, bounds.left - 5) - mountRect.left + 'px',
        top: Math.max(rect.top, bounds.top - 5) - mountRect.top + 'px',
        width: Math.min(rect.right - bounds.left + 5, bounds.width + 10) + 'px',
        height: Math.min(rect.bottom - bounds.top + 5, bounds.height + 10) + 'px',
      });
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      draw();
    });
  }

  function release() {
    if (!pointer) return;
    const { id, target } = pointer;
    pointer = null;
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
  }

  function cancel({ editing = true } = {}) {
    release();
    draft = null;
    laser = null;
    clearInterval(repeatLaser);
    if (editing && textForm) finishText(false, false);
    if (scheduled) cancelAnimationFrame(scheduled);
    scheduled = 0;
  }

  function setTool(value) {
    if (tool === value) return;
    cancel();
    selected = null;
    tool = value;
    if (store.snapshot(stepKey).hidden && value !== 'navigate') {
      message('Ink is hidden. Choose Show ink to use this tool.');
    } else message();
    updateControls();
    draw();
  }

  function updateDisclosure() {
    const name = toolNames.find(name => name.toLowerCase() === tool);
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    toggle.setAttribute('aria-description', 'Active tool: ' + name);
    collapsedTool.hidden = !panel.hidden || tool === 'navigate';
    collapsedTool.textContent = name;
  }

  function showPanel(show) {
    panel.hidden = !show;
    if (!show) closeConfirmation(false);
    updateDisclosure();
  }

  function hit(event) {
    const direct = event.target.closest('[data-annotation-id]');
    if (direct) return direct.dataset.annotationId;
    const reach = event.pointerType === 'touch' ? 9 : 4;
    for (const distance of [reach / 2, reach]) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const candidate = document.elementFromPoint(event.clientX + dx * distance, event.clientY + dy * distance)
          ?.closest('[data-annotation-id]');
        if (candidate && svg.contains(candidate)) return candidate.dataset.annotationId;
      }
    }
    return null;
  }

  function activePoint(event, options) {
    return annotationPointFromClient(svg, event.clientX, event.clientY, options);
  }

  function showLaser(point) {
    laser = point ? { ...point, color: settings.laser.color } : null;
    schedule();
  }

  function dragStart(event) {
    if (!acceptsPointer() || !event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey) return;
    const initial = activePoint(event, { clamp: event.currentTarget === handle });
    if (!initial) return;
    event.preventDefault();
    event.stopPropagation();
    svg.focus({ preventScroll: true });
    if (textForm) finishText(false, false);
    if (tool === 'text') {
      beginText({ type: 'text', id: crypto.randomUUID(), ...settings.text, ...initial, text: '' });
      return;
    }
    if (tool === 'eraser') {
      if (store.remove(stepKey, hit(event))) { draw(); updateControls(); }
      return;
    }
    if (tool === 'select') {
      if (event.currentTarget !== handle) selected = hit(event);
      const object = selectedObject();
      if (!object) { updateControls(); renderPrivate(); return; }
      pointer = { action: event.currentTarget === handle ? 'resize' : 'move',
        object, bounds: limits(object), initial };
    } else {
      pointer = { action: tool, initial };
      if (tool === 'laser') {
        showLaser(initial);
        repeatLaser = setInterval(() => { if (pointer?.action === 'laser' && laser) schedule(); }, 250);
      } else {
        draft = { id: crypto.randomUUID(), type: tool === 'shape' ? shapeType : tool, ...settings[tool] };
        if (strokeTools.includes(tool)) draft.points = [[initial.x, initial.y]];
        else Object.assign(draft, initial, { x2: initial.x, y2: initial.y });
        schedule();
      }
    }
    Object.assign(pointer, { id: event.pointerId, target: event.currentTarget });
    pointer.target.setPointerCapture(pointer.id);
    updateControls();
  }

  function shapeEnd(point, event) {
    if (!event.shiftKey) return point;
    const rect = svg.getBoundingClientRect();
    const { x, y } = pointer.initial;
    const dx = (point.x - x) * rect.width;
    const dy = (point.y - y) * rect.height;
    if (fillShapes.includes(draft.type)) {
      const side = Math.min(Math.abs(dx), Math.abs(dy));
      return { x: x + Math.sign(dx) * side / rect.width, y: y + Math.sign(dy) * side / rect.height };
    }
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4;
    const length = Math.hypot(dx, dy);
    return { x: clamp(x + Math.cos(angle) * length / rect.width), y: clamp(y + Math.sin(angle) * length / rect.height) };
  }

  function moveDraft(point) {
    const { action, object, bounds: [left, top, right, bottom], initial } = pointer;
    const dx = point.x - initial.x;
    const dy = point.y - initial.y;
    if (action === 'move') {
      const tx = clamp(dx, -left, 1 - right);
      const ty = clamp(dy, -top, 1 - bottom);
      draft = distribute(object, (x, y) => [clamp(x + tx), clamp(y + ty)]);
      return;
    }
    if (object.type === 'text') {
      draft = { ...object, size: clamp(object.size * (1 + dx * 5 + dy * 3), .012, .12) };
      return;
    }
    const sx = right === left ? 1 : clamp(right + dx, left + .001) - left;
    const sy = bottom === top ? 1 : clamp(bottom + dy, top + .001) - top;
    draft = distribute(object, (x, y) => [
      right === left ? x : clamp(left + (x - left) * sx / (right - left)),
      bottom === top ? y : clamp(top + (y - top) * sy / (bottom - top)),
    ]);
  }

  function appendSample(point, last = false) {
    const points = draft.points;
    const previous = points.at(-1);
    if (Math.hypot(point.x - previous[0], point.y - previous[1]) < (last ? .00005 : .001)) return;
    if (points.length >= ANNOTATION_LIMITS.pointsPerStroke) {
      draft.points = points.filter((_, index) => index % 2 === 0 || index === points.length - 1);
    }
    draft.points.push([point.x, point.y]);
  }

  function dragMove(event, last = false) {
    if (!acceptsPointer() || !event.isPrimary) return;
    if (!pointer) {
      if (tool === 'laser' && event.pointerType === 'mouse') showLaser(activePoint(event));
      return;
    }
    if (pointer.id !== event.pointerId) return;
    const point = activePoint(event, { clamp: true });
    if (!point) return;
    if (pointer.action === 'laser') showLaser(point);
    else if (pointer.action === 'move' || pointer.action === 'resize') moveDraft(point);
    else if (draft.points) {
      for (const sample of event.getCoalescedEvents?.() ?? []) {
        const position = activePoint(sample, { clamp: true });
        if (position) appendSample(position);
      }
      appendSample(point, last);
    } else {
      const end = shapeEnd(point, event);
      draft.x2 = end.x;
      draft.y2 = end.y;
    }
    schedule();
  }

  function dragEnd(event) {
    if (pointer?.id !== event.pointerId) return;
    const { object } = pointer;
    dragMove(event, true);
    const completed = draft;
    cancel({ editing: false });
    if (completed) {
      const changed = object
        ? store.update(stepKey, completed.id, completed)
        : store.add(stepKey, completed);
      if (!changed && !object) message('This step has reached its ink limit. Clear some marks to continue.');
    }
    updateControls();
    draw();
  }

  function cancelPointer(event) {
    if (pointer?.id !== event.pointerId) return;
    cancel({ editing: false });
    draw();
  }

  function beginText(object) {
    const form = document.createElement('form');
    form.className = 'ink-text';
    form.innerHTML = '<label>Public text <input aria-label="Public annotation text" autocomplete="off"></label>' +
      '<button type="submit">Place text</button><button type="button">Cancel</button>';
    const input = form.querySelector('input');
    input.maxLength = ANNOTATION_LIMITS.textLength;
    input.value = object.text;
    form.addEventListener('submit', event => { event.preventDefault(); finishText(true); });
    form.querySelector('[type=button]').addEventListener('click', () => finishText(false));
    form.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishText(false); }
    });
    textForm = { form, input, object, key: stepKey };
    mount.append(form);
    renderPrivate();
    input.focus();
    input.select();
  }

  function finishText(commit, focus = true) {
    if (!textForm) return;
    const { form, input, object, key } = textForm;
    textForm = null;
    form.remove();
    const text = input.value.trim();
    if (commit && key === stepKey && text) {
      const edited = { ...object, text };
      const changed = object.text ? store.update(stepKey, object.id, edited) : store.add(stepKey, edited);
      if (!changed && !object.text) message('This step has reached its ink limit. Clear some marks to continue.');
      updateControls();
      draw();
    }
    renderPrivate();
    if (focus) svg.focus({ preventScroll: true });
  }

  function editStyle(change) {
    const object = selectedObject();
    if (object) store.update(stepKey, object.id, { ...object, ...change });
    else if (settings[tool]) Object.assign(settings[tool], change);
    updateControls();
    draw();
  }

  function setColor(color) {
    const style = styleForTool();
    if (!style) return;
    const change = style.fill ? { color, fill: color } : { color };
    if (laser) laser = { ...laser, color };
    editStyle(change);
  }

  function changeHistory(name) {
    cancel();
    store[name](stepKey);
    selected = null;
    updateControls();
    draw();
  }

  function closeConfirmation(focus = true) {
    query('.ink-confirm').hidden = true;
    if (focus && !action('clear-all').disabled) action('clear-all').focus();
  }

  function runAction(name) {
    if (name === 'undo' || name === 'redo') { changeHistory(name); return; }
    if (name === 'clear-all') {
      query('.ink-confirm').hidden = false;
      action('keep').focus();
      return;
    }
    if (name === 'keep') { closeConfirmation(); return; }
    if (name === 'text') {
      const object = selectedObject();
      if (object?.type === 'text') beginText(object);
      return;
    }
    cancel();
    if (name === 'delete') store.remove(stepKey, selected);
    if (name === 'visibility') store.setHidden(!store.snapshot(stepKey).hidden);
    if (name === 'clear') store.clear(stepKey);
    if (name === 'confirm') {
      closeConfirmation(false);
      store.clearAll();
      toggle.focus();
    }
    message();
    selected = null;
    updateControls();
    draw();
  }

  toggle.addEventListener('click', () => showPanel(panel.hidden));
  function dismissOutside(event) {
    if (live && !panel.hidden && !pointer && !event.target.closest('.colour-picker[data-owner="ink"], .ink-text') &&
        !panel.contains(event.target) && !toggle.contains(event.target)) showPanel(false);
  }
  for (const name of ['pointerdown', 'click']) document.addEventListener(name, dismissOutside, { capture: true, passive: true });
  panel.addEventListener('wheel', event => event.stopPropagation());
  panel.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const { tool: chosen, color, action } = button.dataset;
    if (chosen) setTool(chosen);
    if (color) setColor(color);
    if (action) runAction(action);
  });
  shape.addEventListener('change', () => {
    shapeType = shape.value;
    setTool('shape');
    updateControls();
  });
  width.addEventListener('input', () => {
    const value = Number(width.value);
    query('.ink-size output').value = `${value / 10}%`;
    width.setAttribute('aria-valuetext', `${value / 10}% of slide width`);
  });
  width.addEventListener('change', () => {
    const type = selectedObject()?.type ?? tool;
    editStyle({ [type === 'text' ? 'size' : 'width']: Number(width.value) / 1000 });
  });
  fill.addEventListener('change', () => editStyle({ fill: fill.checked ? styleForTool().color : undefined }));
  query('.ink-more').onclick = () => chooseColour('Public Ink', styleForTool()?.color.slice(1), value => setColor('#' + value));
  opacity.addEventListener('change', () => editStyle({
    [(selectedObject()?.type || tool) === 'highlighter' ? 'opacity' : 'fillOpacity']: Number(opacity.value) / 100,
  }));
  customColor.addEventListener('change', () => setColor(customColor.value));
  for (const target of [svg, handle]) {
    target.addEventListener('pointerdown', dragStart);
    target.addEventListener('pointermove', dragMove);
    target.addEventListener('pointerup', dragEnd);
    target.addEventListener('pointercancel', cancelPointer);
    target.addEventListener('lostpointercapture', cancelPointer);
  }
  svg.addEventListener('pointerleave', () => { if (!pointer && laser) showLaser(null); });
  svg.addEventListener('dblclick', () => {
    const object = selectedObject();
    if (object?.type === 'text') beginText(object);
  });
  handle.addEventListener('keydown', event => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const object = selectedObject();
    if (!object) return;
    const scale = ['ArrowUp', 'ArrowRight'].includes(event.key) ? 1.05 : .95;
    if (object.type === 'text') editStyle({ size: clamp(object.size * scale, .012, .12) });
    else {
      const [left, top] = limits(object);
      store.update(stepKey, object.id, distribute(object, (x, y) =>
        [clamp(left + (x - left) * scale), clamp(top + (y - top) * scale)]));
      draw();
    }
  });
  window.addEventListener('blur', () => {
    if (pointer || laser) { cancel({ editing: false }); draw(); }
  });
  new ResizeObserver(layout).observe(mount);
  document.addEventListener('keydown', event => {
    if (!live || event.defaultPrevented || event.isComposing || panel.hidden && tool === 'navigate' || textForm ||
        ![svg, handle].includes(event.target) && !controls.contains(event.target)) return;
    if (event.target.matches('select, input[type=color]') || event.target.matches('input') && event.key !== 'Escape') return;
    const key = event.key.toLowerCase();
    if (key === 'escape' && event.repeat) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(key)) {
      handleKeyboard(key === 'y' || event.shiftKey ? 'redo' : 'undo');
    } else if (key === 'delete' && selected) handleKeyboard('delete');
    else if (key === 'escape' && !query('.ink-confirm').hidden) handleKeyboard('keep');
    else if (key === 'escape' && !panel.hidden) {
      event.preventDefault();
      event.stopPropagation();
      showPanel(false);
      toggle.focus({ preventScroll: true });
    } else if (key === 'escape' && tool !== 'navigate') {
      event.preventDefault();
      event.stopPropagation();
      setTool('navigate');
      toggle.focus();
    }
    function handleKeyboard(name) {
      event.preventDefault();
      event.stopPropagation();
      runAction(name);
    }
  }, true);

  function update() {
    const step = current();
    const key = live ? annotationStepKey(step) : null;
    if (key !== stepKey) {
      cancel();
      stepKey = key;
      selected = null;
      message();
    }
    layout();
    updateControls();
    if (live) draw();
  }

  async function carryCompatible(previous, incoming, approved) {
    if (!live || !previous || previous.generation === incoming.generation) return;
    const serial = sessionSerial;
    const held = new Set(store.keys());
    const nextFrames = new Map(incoming.frames.map(frame => [frame.id, frame]));
    const candidates = [];
    let retained = 0;
    for (const frame of previous.frames) {
      frame.pages.forEach((page, shutter) => {
        const from = annotationStepKey({ generation: previous.generation, frameId: frame.id, overlay: shutter });
        if (!held.has(from) || !store.snapshot(from).objects.length) return;
        retained++;
        const nextPage = nextFrames.get(frame.id)?.pages[shutter];
        if (nextPage) candidates.push({ from, page, nextPage, frameId: frame.id, overlay: shutter });
      });
    }
    if (!retained) return;
    const signal = AbortSignal.timeout(1900);
    async function digest(generation, page) {
      const response = await fetch(`/slides/${generation}/${page}.svg`, { signal, cache: 'force-cache' });
      if (!response.ok) throw new Error('Slide unavailable');
      return new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()));
    }
    let copies = 0;
    // Bound work when adopting a new revision. Marks with uncertain geometry stay with the former revision.
    const batches = candidates.slice(0, 24);
    while (batches.length && !signal.aborted && approved() && serial === sessionSerial) {
      const verified = await Promise.all(batches.splice(0, 4).map(async candidate => {
        try {
          const [before, after] = await Promise.all([
            digest(previous.generation, candidate.page), digest(incoming.generation, candidate.nextPage),
          ]);
          return before.every((byte, index) => byte === after[index]) ? candidate : null;
        } catch { return null; }
      }));
      if (!approved() || serial !== sessionSerial) return;
      for (const candidate of verified) {
        if (candidate && store.copyStep(candidate.from, annotationStepKey({ ...candidate, generation: incoming.generation }))) copies++;
      }
    }
    revisionMessage = copies === retained ? 'Marks carried over on unchanged slides.' :
      `${copies} of ${retained} annotated steps carried over. Other marks stay with the earlier revision until the session ends.`;
    message();
  }

  return {
    update, layout, carryCompatible,
    snapshot: identity => store.snapshot(annotationStepKey(identity)),
    navigating: () => stage.dataset.inkMode === 'navigate',
    start() { live = true; sessionSerial++; controls.hidden = false; update(); },
    black(value) { black = value; cancel(); update(); },
    end() {
      cancel();
      live = false;
      black = false;
      sessionSerial++;
      stepKey = null;
      selected = null;
      tool = 'navigate';
      store.clearAll();
      store.setHidden(false);
      revisionMessage = '';
      showPanel(false);
      controls.hidden = true;
      layout();
    },
  };
}
