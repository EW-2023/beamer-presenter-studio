import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createPresentationStates } from '../tools/presentation-state.mjs';

const owner = randomUUID();
const generation = randomUUID();
const other = randomUUID();
const pageCount = id => id === generation || id === other ? 3 : undefined;
const annotation = { id: 'mark-one', type: 'text', color: '#aabbcc', x: .4, y: .6, size: .03, text: 'Public' };
const snapshot = {
  owner, generation, page: 1, ratio: 16 / 9, seq: 1, order: 1, annotationVersion: 1,
  black: false, ended: false, annotations: { hidden: false, objects: [annotation], laser: null },
};

test('presentation snapshots reject earlier writes, discard private fields and protect the selected revision', () => {
  const registry = createPresentationStates();
  const id = randomUUID();
  assert.equal(registry.id('/api/presentation/' + id), id);
  assert.equal(registry.id('/api/presentation/' + id + '/notes'), undefined);
  assert.equal(registry.put(id, { ...snapshot, notes: 'Private', script: 'Private',
    annotations: { hidden: true, objects: [annotation], laser: { x: .5, y: .5, color: '#abcdef' } },
  }, pageCount), true);
  assert.deepEqual(Object.keys(registry.get(id)).sort(), [
    'annotationVersion', 'annotations', 'black', 'ended', 'generation', 'page', 'ratio', 'seq',
  ]);
  assert.deepEqual(registry.get(id).annotations, { hidden: true, laser: null, objects: [annotation] });
  assert.equal(registry.holdsGeneration(generation), true);
  assert.equal(registry.put(id, { ...snapshot, order: 2, owner: randomUUID() }, pageCount), false);
  assert.equal(registry.put(id, { ...snapshot, order: 2, page: 4 }, pageCount), false);
  assert.equal(registry.put(id, { ...snapshot, generation: other, page: 3, order: 3, seq: 3,
    annotationVersion: 8, black: true }, pageCount), true);
  assert.equal(registry.put(id, { ...snapshot, order: 2, seq: 2 }, pageCount), true);
  assert.equal(registry.put(id, { ...snapshot, order: 4, seq: 3, annotationVersion: 7 }, pageCount), true);
  assert.equal(registry.get(id).page, 3);
  assert.equal(registry.get(id).annotations, null);
  assert.equal(registry.holdsGeneration(generation), false);
  assert.equal(registry.holdsGeneration(other), true);
});

test('temporary presenter disconnection keeps the snapshot; ending or expiry releases it', () => {
  const registry = createPresentationStates();
  const id = randomUUID();
  const ended = randomUUID();
  registry.put(id, snapshot, pageCount);
  registry.put(ended, { ...snapshot, generation: other, black: true, ended: true }, pageCount);
  const now = Date.now();
  registry.expire(() => false, now + 30_000);
  assert.equal(registry.holdsGeneration(generation), true);
  assert.equal(registry.holdsGeneration(other), false);
  assert.equal(registry.get(ended).ended, true);
  assert.equal(registry.put(ended, { ...snapshot, order: 2, seq: 2 }, pageCount), true);
  assert.equal(registry.get(ended).ended, true);
  registry.expire(client => client === owner, now + 45_000);
  registry.expire(() => false, now + 90_000);
  assert.equal(registry.holdsGeneration(generation), true);
  assert.equal(registry.get(ended), undefined);
  registry.expire(() => false, now + 106_000);
  assert.equal(registry.get(id), undefined);
});
