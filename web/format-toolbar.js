import { applyFormatting, selectedFormatting, sizeLabel } from './formatting.js';
import { chooseColour } from './colour.js';
import { colors } from './script-syntax.js';

const typography = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing',
  'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'];
const labels = { champagne: 'Champagne', sage: 'Sage', glacier: 'Glacier', lavender: 'Lavender',
  rose: 'Dusty rose', peach: 'Soft peach', slate: 'Mineral slate' };
const shortcuts = { b: 'b', i: 'i', u: 'u' };

export function setupFormatting({ editor, bar, currentFrame, change, annotate }) {
  const panel = editor.closest('.script-panel');
  const palette = bar.querySelector('[data-palette]');
  const paletteLabel = bar.querySelector('[data-palette-label]');
  const message = bar.querySelector('[data-format-message]');
  const row = bar.querySelector('[role="toolbar"]');
  const mirror = document.createElement('div');
  mirror.className = 'selection-mirror';
  mirror.setAttribute('aria-hidden', 'true');
  document.body.append(mirror);
  let active = null;
  let dismissed = null;
  let pending = 0;
  let colorField = '';

  const snapshot = () => {
    const frame = currentFrame();
    return frame && editor.selectionStart !== editor.selectionEnd ? {
      frame, value: editor.value, start: editor.selectionStart, end: editor.selectionEnd,
    } : null;
  };
  const equal = (a, b) => a && b && a.frame === b.frame && a.value === b.value && a.start === b.start && a.end === b.end;

  function hide() {
    bar.hidden = true;
    palette.hidden = true;
    colorField = '';
    for (const button of row.querySelectorAll('[data-color]')) button.setAttribute('aria-expanded', 'false');
  }
  function dismiss() {
    dismissed = snapshot();
    active = null;
    hide();
  }

  function position() {
    const box = editor.getBoundingClientRect();
    const edge = panel.getBoundingClientRect();
    const style = getComputedStyle(editor);
    for (const key of typography) mirror.style[key] = style[key];
    mirror.style.width = editor.clientWidth + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth) + 'px';
    const first = document.createElement('span');
    const last = document.createElement('span');
    first.textContent = last.textContent = '\u200b';
    mirror.replaceChildren(active.value.slice(0, active.start), first,
      active.value.slice(active.start, active.end), last, active.value.slice(active.end));
    const mirrorBox = mirror.getBoundingClientRect();
    const a = first.getBoundingClientRect();
    const b = last.getBoundingClientRect();
    const top = box.top + a.top - mirrorBox.top - editor.scrollTop;
    const bottom = box.top + b.bottom - mirrorBox.top - editor.scrollTop;
    if (bottom < box.top || top > box.bottom) { bar.hidden = true; return; }
    bar.hidden = false;
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const gap = 8;
    bar.style.maxWidth = Math.max(160, Math.min(width, edge.width) - 2 * gap) + 'px';
    const toolbar = bar.getBoundingClientRect();
    const left = Math.max(gap, edge.left + gap);
    const right = Math.min(width - gap, edge.right - gap);
    // Keep the toolbar in the editing area so header actions remain clickable.
    const firstTop = Math.max(gap, box.top + gap);
    const lastTop = Math.min(height, edge.bottom, box.bottom) - toolbar.height - gap;
    if (lastTop < firstTop) { bar.hidden = true; return; }
    const above = Math.max(box.top, top) - toolbar.height - gap;
    const below = Math.min(box.bottom, bottom) + gap;
    const preferred = above >= firstTop ? above : below;
    bar.style.left = Math.max(left, Math.min(right - toolbar.width, box.left + a.left - mirrorBox.left - editor.scrollLeft)) + 'px';
    bar.style.top = Math.max(firstTop, Math.min(lastTop, preferred)) + 'px';
  }

  function update() {
    if (document.querySelector('.colour-picker[open]')) { pending = 0; return; }
    pending = 0;
    const next = snapshot();
    if (!next || equal(next, dismissed) || document.querySelector('dialog[open]') ||
        (document.activeElement !== editor && !bar.contains(document.activeElement))) {
      active = null;
      hide();
      return;
    }
    if (!equal(next, active)) active = { ...next, ...selectedFormatting(next.value, next.start, next.end) };
    const { state, issue, picked } = active;
    const hasProse = picked.some(run => run.type !== 'math');
    for (const button of row.querySelectorAll('[data-format]')) {
      const field = button.dataset.format;
      button.disabled = Boolean(issue || (['b', 'i', 'u', 's'].includes(field) && !hasProse));
      if (['b', 'i', 'u', 's'].includes(field)) {
        button.setAttribute('aria-pressed', state[field] === 'mixed' ? 'mixed' : String(state[field] === '1'));
      }
    }
    for (const button of row.querySelectorAll('[data-color]')) {
      const field = button.dataset.color;
      const color = state[field];
      const title = (field === 'h' ? 'Highlight' : 'Text colour') + ' · ' +
        (labels[color] || (color.startsWith('x') && '#' + color.slice(1)) || (color === 'mixed' ? 'Mixed' : color === 'base' ? 'Standard highlight' : 'Default'));
      button.title = title;
      button.setAttribute('aria-label', title);
      button.dataset.swatch = colors.includes(color) ? color : color === 'base' ? 'champagne' : '';
      button.disabled = Boolean(issue);
      button.setAttribute('aria-expanded', String(colorField === field));
    }
    const size = sizeLabel(state.z);
    const resetSize = row.querySelector('[data-value="0"]');
    resetSize.textContent = size;
    resetSize.setAttribute('aria-label', 'Reset local size, current size ' + size);
    message.hidden = !issue;
    if (message.textContent !== issue) message.textContent = issue;
    position();
  }

  function schedule() {
    if (!pending) pending = requestAnimationFrame(update);
  }
  function apply(field, value) {
    if (!equal(snapshot(), active)) return dismiss();
    const next = applyFormatting(active.value, active, field, value);
    colorField = '';
    palette.hidden = true;
    if (next) change(next);
    if (field === 'h' || field === 'c') editor.focus({ preventScroll: true });
    schedule();
  }
  function chooseColor(field) {
    if (!equal(snapshot(), active)) return dismiss();
    colorField = colorField === field ? '' : field;
    palette.hidden = !colorField;
    if (colorField) {
      const heading = field === 'h' ? 'Highlight' : 'Text colour';
      paletteLabel.textContent = heading;
      palette.dataset.field = field;
      palette.setAttribute('aria-label', heading);
      for (const button of palette.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(active.state[field] === button.dataset.value));
      }
    }
    schedule();
  }
  for (const color of colors) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = color;
    button.dataset.swatch = color;
    button.className = 'fmt-c-' + color;
    button.title = labels[color];
    button.setAttribute('aria-label', labels[color]);
    palette.insertBefore(button, palette.querySelector('[data-value="0"]'));
  }

  const more = document.createElement('button');
  more.type = 'button';
  more.textContent = 'More colours…';
  palette.append(more);
  bar.addEventListener('pointerdown', event => {
    // Mouse activation keeps the source selection. Buttons remain reachable by keyboard.
    if (event.target.closest('button')) event.preventDefault();
  });
  bar.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button === more) {
      const field = colorField;
      const selected = active;
      const value = active.state[field];
      chooseColour(field === 'h' ? 'Highlight' : 'Text colour', value.startsWith('x') ? value.slice(1) : '', colour => {
        if (currentFrame() !== selected.frame || editor.value !== selected.value || editor.readOnly) return;
        editor.setSelectionRange(selected.start, selected.end);
        active = selected;
        apply(field, 'x' + colour);
      });
    } else if (button.dataset.color) chooseColor(button.dataset.color);
    else if (palette.contains(button) && colorField) apply(colorField, button.dataset.value);
    else if (button.dataset.format === 'note') {
      if (equal(snapshot(), active)) annotate(active.picked.map(run => active.value.slice(run.left, run.right)).join(' '));
      dismiss();
    } else if (button.dataset.format) {
      const value = button.dataset.value;
      apply(button.dataset.format, value === '+1' || value === '-1' ? Number(value) : value);
    }
  });
  editor.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && shortcuts[key] && snapshot()) {
      event.preventDefault();
      dismissed = null;
      update();
      if (active) apply(shortcuts[key]);
    } else if (event.altKey && event.key === 'F10' && !bar.hidden) {
      event.preventDefault();
      row.querySelector('button:not(:disabled)')?.focus();
    }
  });
  function dismissFrom(target) {
    if (bar.hidden || (target !== editor && !bar.contains(target))) return false;
    if (bar.contains(document.activeElement)) editor.focus({ preventScroll: true });
    dismiss();
    return true;
  }
  document.addEventListener('pointerdown', event => {
    if (event.target === editor) dismissed = null;
    else if (!event.target.closest('.colour-picker') && !bar.contains(event.target) && !bar.hidden) dismiss();
  });
  document.addEventListener('focusin', schedule);
  document.addEventListener('selectionchange', schedule);
  for (const event of ['select', 'keyup', 'scroll', 'pointerup', 'input']) editor.addEventListener(event, schedule);
  window.addEventListener('resize', schedule);
  new ResizeObserver(schedule).observe(editor);
  return { dismiss, dismissFrom, schedule };
}
