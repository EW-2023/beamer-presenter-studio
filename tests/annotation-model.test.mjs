import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ANNOTATION_LIMITS, annotationStepKey, createAnnotationStore,
  validateAnnotationObject, validateAnnotationSnapshot,
} from '../web/annotation-model.js';
import {
  annotationPointFromClient, fitAnnotationBounds, renderAnnotationLayer,
} from '../web/annotation-layer.js';

const key = (overlay = 1, generation = 'current', frameId = 'f-first') =>
  annotationStepKey({ generation, frameId, overlay });
const pen = (id = 'first', points = [[0.25, 0.5], [0.4, 0.5]]) =>
  ({ id, type: 'pen', color: '#1245ef', width: 0.01, points });
const line = (id = 'second') =>
  ({ id, type: 'line', color: '#004411', width: 0.005, x: 0.1, y: 0.3, x2: 0.9, y2: 0.6 });
const entries = (store, step = key()) => store.snapshot(step).objects;

test('annotations stay with their generation, logical frame, and overlay', () => {
  const store = createAnnotationStore();
  assert.equal(store.add(key(), pen()), true);
  assert.deepEqual(entries(store, key(2)), []);
  assert.deepEqual(entries(store, key(1, 'next')), []);
  assert.deepEqual(entries(store, key(1, 'current', 'f-second')), []);
  assert.deepEqual(entries(store), [pen()]);
  assert.ok(key(0));
  assert.notEqual(key(0), key(1));
  assert.equal(annotationStepKey({ generation: 'current', frameId: '', overlay: 1 }), null);
  assert.equal(annotationStepKey({ generation: 'current', frameId: 'f-first', overlay: -1 }), null);
});

test('undo and redo operate per step and encompass editing, erasing and clearing', () => {
  const store = createAnnotationStore();
  const edited = { ...pen(), color: '#ff0000' };
  assert.equal(store.add(key(), pen()), true);
  assert.equal(store.add(key(2), line()), true);
  assert.equal(store.update(key(), 'first', edited), true);
  assert.equal(store.remove(key(), 'first'), true);
  assert.deepEqual(entries(store), []);
  assert.equal(store.undo(key()), true);
  assert.deepEqual(entries(store), [edited]);
  assert.equal(store.undo(key()), true);
  assert.deepEqual(entries(store), [pen()]);
  assert.equal(store.canRedo(key()), true);
  assert.equal(store.redo(key()), true);
  assert.deepEqual(entries(store), [edited]);
  assert.equal(store.clear(key()), true);
  assert.equal(store.canRedo(key()), false);
  assert.equal(store.undo(key()), true);
  assert.deepEqual(entries(store), [edited]);
  assert.deepEqual(entries(store, key(2)), [line()]);
});

test('no-op edits preserve redo, and clear-all resets all step histories', () => {
  const store = createAnnotationStore();
  store.add(key(), pen());
  store.add(key(), line());
  store.undo(key());
  assert.equal(store.add(key(), pen()), false);
  assert.equal(store.update(key(), 'first', pen()), false);
  assert.equal(store.remove(key(), 'unknown'), false);
  assert.equal(store.setHidden(true), true);
  assert.equal(store.canRedo(key()), true);
  assert.deepEqual(store.snapshot(key()), { hidden: true, objects: [pen()], laser: null });
  assert.equal(store.clearAll(), true);
  assert.deepEqual(store.keys(), []);
  assert.equal(store.canUndo(key()), false);
  assert.equal(store.canRedo(key()), false);
  assert.equal(store.clearAll(), false);
});

test('revision copies require explicit matching identities and preserve an already-edited destination', () => {
  const store = createAnnotationStore();
  const destination = key(1, 'next');
  store.add(key(), pen());
  assert.equal(store.copyStep(key(), key(2, 'next')), false);
  assert.equal(store.copyStep(key(), destination), true);
  assert.deepEqual(entries(store, destination), [pen()]);
  assert.equal(store.canUndo(destination), false);
  store.clear(destination);
  assert.equal(store.copyStep(key(), destination), false);
  assert.deepEqual(entries(store, destination), []);
  assert.deepEqual(entries(store), [pen()]);
});

test('history and step limits bound accumulation without dropping existing annotations', () => {
  const store = createAnnotationStore();
  for (let index = 0; index < ANNOTATION_LIMITS.history + 6; index++) {
    const next = line('tracked');
    next.x = index / (ANNOTATION_LIMITS.history + 6);
    assert.equal(index === 0 ? store.add(key(), next) : store.update(key(), 'tracked', next), true);
  }
  for (let index = 0; index < ANNOTATION_LIMITS.history; index++) assert.equal(store.undo(key()), true);
  assert.equal(store.undo(key()), false);
  assert.equal(entries(store).length, 1);
  for (let index = 1; index < ANNOTATION_LIMITS.steps; index++) {
    assert.equal(store.add(key(1, 'current', 'f-' + index), pen()), true);
  }
  assert.equal(store.add(key(1, 'current', 'f-over-limit'), pen()), false);
  assert.equal(entries(store).length, 1);
});

test('the session history budget removes dependent redo entries together', () => {
  const store = createAnnotationStore();
  store.add(key(), pen());
  store.add(key(), line());
  store.undo(key());
  store.undo(key());
  for (let index = 0; index < ANNOTATION_LIMITS.historyPerSession; index++) {
    const next = line(`line-${index}`);
    const overlay = 2 + Math.floor(index / ANNOTATION_LIMITS.history);
    assert.equal(store.add(key(overlay), next), true);
  }
  assert.equal(store.canRedo(key()), false);
  assert.deepEqual(entries(store), []);
  assert.equal(entries(store, key(2)).length, ANNOTATION_LIMITS.history);
});

test('validation discards private fields and isolates mutable inputs from session state', () => {
  const raw = pen();
  raw.privateNotes = 'PRIVATE_REHEARSAL';
  const snapshot = validateAnnotationSnapshot({ hidden: false, objects: [raw], laser: null, script: 'PRIVATE_SCRIPT' });
  assert.deepEqual(snapshot, { hidden: false, objects: [pen()], laser: null });
  const store = createAnnotationStore();
  store.add(key(), raw);
  raw.points[0][0] = 1;
  store.snapshot(key()).objects.push(line());
  assert.deepEqual(entries(store), [pen()]);
});

test('validation rejects unsupported paint, malformed geometry, large input, and duplicate IDs', () => {
  const normal = pen();
  const snapshot = (objects, laser = null) => ({ hidden: false, objects, laser });
  const text = { id: 'text', type: 'text', color: '#666', size: 0.03, x: 0.5, y: 0.5 };
  assert.equal(validateAnnotationObject({ ...normal, color: 'url(https://invalid.invalid/x)' }), null);
  assert.equal(validateAnnotationObject({ ...normal, points: [[0, Number.NaN]] }), null);
  assert.equal(validateAnnotationObject({ ...line(), x2: -0.05 }), null);
  assert.equal(validateAnnotationObject({ ...normal, points: [undefined] }), null);
  assert.equal(validateAnnotationObject({ ...normal, points: Array(ANNOTATION_LIMITS.pointsPerStroke + 1).fill([0, 0]) }), null);
  assert.equal(validateAnnotationObject({ ...text, text: 'x'.repeat(ANNOTATION_LIMITS.textLength + 1) }), null);
  assert.equal(validateAnnotationObject({ ...text, text: '  \n ' }), null);
  assert.equal(validateAnnotationObject({ ...text, text: 'π α 𝔽\n<script>x</script>' }).color, '#666666');
  assert.equal(validateAnnotationSnapshot(snapshot([normal, normal])), null);
  assert.equal(validateAnnotationSnapshot(snapshot([], { x: 1.1, y: 0.5, color: '#fff' })), null);
  assert.equal(validateAnnotationSnapshot(snapshot(Array(ANNOTATION_LIMITS.objects + 1).fill(normal))), null);
  const longStroke = Array(ANNOTATION_LIMITS.pointsPerStroke).fill([0, 0]);
  const oversized = Array.from({ length: Math.floor(ANNOTATION_LIMITS.pointsPerStep / longStroke.length) + 1 },
    (_, index) => pen('long-' + index, longStroke));
  assert.equal(validateAnnotationSnapshot(snapshot(oversized)), null);
});

test('normalized pointer mapping accounts for letterboxes, pillarboxes and the full slide bounds', () => {
  const svg = makeSvg();
  svg.bounds = { left: 100, top: 30, width: 800, height: 600 };
  renderAnnotationLayer(svg, { hidden: false, objects: [], laser: null }, 16 / 9);
  assert.deepEqual(fitAnnotationBounds(svg.bounds, 16 / 9), { left: 100, top: 105, width: 800, height: 450 });
  assert.deepEqual(annotationPointFromClient(svg, 300, 330), { x: 0.25, y: 0.5 });
  assert.equal(annotationPointFromClient(svg, 300, 90), null);
  assert.deepEqual(annotationPointFromClient(svg, 300, 90, { clamp: true }), { x: 0.25, y: 0 });
  svg.bounds = { left: 25, top: 100, width: 1000, height: 400 };
  renderAnnotationLayer(svg, { hidden: false, objects: [], laser: null }, 4 / 3);
  const fitted = fitAnnotationBounds(svg.bounds, 4 / 3);
  assert.deepEqual(annotationPointFromClient(svg, fitted.left + fitted.width / 2, 300), { x: 0.5, y: 0.5 });
  assert.equal(annotationPointFromClient(svg, 25, 300), null);
  assert.equal(fitAnnotationBounds({ ...svg.bounds, width: 0 }, 4 / 3), null);
});

test('the SVG layer preserves physical circles, renders text literally and updates a laser independently', () => {
  const svg = makeSvg();
  const objects = [
    { ...line('circle'), type: 'circle', x: 0.2, y: 0.2, x2: 0.8, y2: 0.6, fill: '#ffa500', fillOpacity: 0.4 },
    { ...pen('highlight'), type: 'highlighter' },
    { id: 'text', type: 'text', color: '#ffffff', size: 0.04, x: 0.2, y: 0.3, text: 'α\n<svg onload="example">' },
  ];
  renderAnnotationLayer(svg, { hidden: false, objects, laser: { x: 0.7, y: 0.2, color: '#ff8822' } }, 16 / 10);
  const [marks, laser] = svg.children;
  const [circle, highlighter, annotationText] = marks.children;
  assert.equal(svg.getAttribute('viewBox'), '0 0 1000 625');
  assert.equal(circle.getAttribute('r'), '125');
  assert.equal(circle.getAttribute('fill-opacity'), '0.4');
  assert.ok(Number(highlighter.getAttribute('opacity')) > 0 && Number(highlighter.getAttribute('opacity')) < 0.5);
  assert.deepEqual(annotationText.children.map((span) => span.textContent), ['α', '<svg onload="example">']);
  assert.equal(laser.firstChild.getAttribute('cx'), '700');
  assert.equal(svg.children[2].firstChild.firstChild.getAttribute('height'), '625');
  assert.match(marks.getAttribute('clip-path'), /^url\(#annotation-slide-clip-\d+\)$/);
  renderAnnotationLayer(svg, { hidden: false, objects, laser: null }, 16 / 10);
  assert.equal(marks.children[0], circle);
  assert.equal(laser.children.length, 0);
  renderAnnotationLayer(svg, { hidden: true, objects, laser: { x: 0, y: 0, color: '#ff8822' } }, 16 / 10);
  assert.equal(marks.getAttribute('display'), 'none');
  assert.equal(laser.children.length, 1);
});

// The renderer's DOM output also runs in the real presenter and audience browser tests.
function makeSvg() {
  const ownerDocument = { createElementNS: (_, localName) => makeElement(localName) };
  function makeElement(localName) {
    const attributes = new Map();
    return {
      ownerDocument, localName, children: [],
      setAttribute: (name, value) => attributes.set(name, String(value)),
      getAttribute: (name) => attributes.get(name) ?? null,
      removeAttribute: (name) => attributes.delete(name),
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      get firstChild() { return this.children[0] ?? null; },
      getBoundingClientRect() { return this.bounds; },
    };
  }
  return makeElement('svg');
}
