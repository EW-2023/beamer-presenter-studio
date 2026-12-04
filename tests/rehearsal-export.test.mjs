import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRehearsalSelection, rehearsalRange, snapshotRehearsal } from '../web/rehearsal-export-model.js';

const deck = {
  generation: 'bdbbf0a6-1899-409b-b66c-10aaf970791f', count: 5, size: [160, 90], stableIds: true,
  frames: [
    { id: 'f-first', scriptId: 's-one', title: 'First', pages: [1, 2, 3] },
    { id: 'f-middle', scriptId: 's-two', title: 'Middle', pages: [4] },
    { id: 'f-last', title: 'Last', pages: [5] },
  ],
};
const script = {
  frames: { 'f-first': { sectionId: 's-one', title: 'Authored', body: 'Saved', planned: '0:35' },
    'f-middle': { sectionId: 's-two', title: 'Authored empty', body: '' } },
  drafts: { 'f-first': 'Draft' },
  frame(id) { return this.frames[id]; },
};
const choice = { range: 'all', unit: 'frames', overlay: 'all', custom: '', layout: 'side-by-side', slideShare: 50 };

test('ranges are sorted and duplicates are reported without repeated selections', () => {
  assert.deepEqual(rehearsalRange('5, 2–4, 2, 4-5', 5), { numbers: [2, 3, 4, 5], duplicates: 3 });
  for (const [input, error] of [['', /enter/i], ['2,', /syntax/i], ['3-1', /reversed/i], ['7', /between/i],
    ['z', /syntax/i], ['2.1', /syntax/i], ['0', /between/i], ['1-9007199254740993', /between/i]]) {
    assert.throws(() => rehearsalRange(input, 5), error);
  }
});

test('logical frames and compiled pages keep distinct overlay semantics', () => {
  const pages = settings => buildRehearsalSelection(deck, 0, 1, { ...choice, ...settings }).items.map(entry => entry.page);
  assert.deepEqual(pages({ overlay: 'final' }), [3, 4, 5]);
  assert.deepEqual(pages({ overlay: 'first' }), [1, 4, 5]);
  assert.deepEqual(pages({ overlay: 'all' }), [1, 2, 3, 4, 5]);
  assert.deepEqual(pages({ range: 'current', unit: 'pages' }), [2]);
  assert.deepEqual(pages({ range: 'custom', custom: '4, 2', unit: 'pages' }), [2, 4]);
  assert.deepEqual(pages({ range: 'custom', custom: '3,1', overlay: 'final' }), [3, 5]);
});

test('snapshot preserves authored headings, empty and missing scripts and privacy', () => {
  const notes = { 'f-first': { private: 'Secret', pronunciation: 'Sounds', annotation: 'Private reminder' } };
  const ink = () => ({ hidden: false, objects: [{ id: 'pen', type: 'line', color: '#123456', width: .01,
    x: 0, x2: 1, y: 0, y2: 1 }], laser: { x: .4, y: .7, color: '#123456' } });
  const selected = buildRehearsalSelection(deck, 0, 0, choice);
  const saved = snapshotRehearsal(deck, selected, choice, script, notes, ink);
  assert.equal(saved.entries[0].body, 'Saved');
  assert.equal(saved.entries[0].heading, 'Authored');
  assert.equal(saved.entries[0].planned, '');
  assert.equal(saved.entries[1].scriptReference, true);
  assert.equal(saved.entries[3].body, '');
  assert.equal(saved.entries[4].body, null);
  assert.equal(saved.missing, 1);
  assert.doesNotMatch(JSON.stringify(saved), /Secret|Private reminder|Sounds|#123456|Draft/);
  const current = snapshotRehearsal(deck, selected, { ...choice, drafts: true, timing: true, notes: true, ink: true },
    script, notes, ink);
  assert.equal(current.entries[0].body, 'Draft');
  assert.equal(current.entries[0].planned, '0:35');
  assert.equal(current.entries[0].notes.private, 'Secret');
  assert.equal(current.entries[1].notes, undefined);
  assert.equal(current.entries[1].ink.laser, null);
  assert.equal(script.frames['f-first'].body, 'Saved');
  const stale = { ...deck, frames: [{ ...deck.frames[0], scriptId: 's-other' }, ...deck.frames.slice(1) ] };
  assert.equal(snapshotRehearsal(stale, selected, choice, script, notes, ink).entries[0].body, null);
});
