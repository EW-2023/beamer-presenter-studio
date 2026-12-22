export class DiskDocument {
  constructor(kind, request, onChange) {
    this.kind = kind;
    this.request = request;
    this.onChange = onChange;
    this.revision = '';
    this.external = '';
    this.issue = '';
    this.sync = '';
    this.busy = false;
  }

  async read() {
    return this.request('/api/' + this.kind);
  }

  diskStatus(current) {
    if (this.busy) return;
    this.sync = typeof current === 'object' ? current.error : '';
    this.external = typeof current === 'string' && current !== this.revision ? current : '';
  }

  async write(payload) {
    if (this.busy || !this.dirty || this.external || this.sync) return false;
    this.busy = true;
    this.issue = '';
    const snapshot = this.snapshot();
    this.onChange();
    try {
      const data = await this.request('/api/' + this.kind, { revision: this.revision, ...payload });
      this.adopt(data, snapshot);
      return true;
    } catch (error) {
      if (error.status === 409) this.external = 'conflict';
      this.issue = error.message;
      return false;
    } finally {
      this.busy = false;
      this.onChange();
    }
  }

  accept(data, keep) {
    this.adopt(data, keep ? null : undefined);
    this.onChange();
  }

  status() {
    if (this.busy) return ['Saving to file…', 'warning'];
    if (this.sync) return ['Synchronisation failed', 'error'];
    if (this.external) return [this.dirty ? 'File conflict' : 'External change detected', 'warning'];
    if (this.issue) return ['Save failed', 'error'];
    if (this.dirty) return ['Unsaved changes', 'warning'];
    return this.revision ? ['Saved to file', 'ok'] : ['File unavailable', 'error'];
  }
}

const normalize = text => text.replace(/\r\n?/g, '\n');

// Common prefix and suffix offsets remain meaningful through a text revision.
export function textChange(before, after) {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start++;
  let suffix = 0;
  while (start + suffix < limit && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  return { start, end: before.length - suffix, shift: after.length - before.length };
}

export function remapSelection(before, after, start, end) {
  const change = textChange(before, after);
  function remap(offset, keepBeforeInsertion = false) {
    if (offset < change.start || (offset === change.start && keepBeforeInsertion)) return offset;
    if (offset >= change.end) return offset + change.shift;
    return Math.min(offset, change.end + change.shift);
  }
  const left = remap(start);
  return [left, Math.max(left, remap(end, start !== end))];
}

export class ScriptDocument extends DiskDocument {
  frames = {};
  drafts = {};
  reference = '';
  histories = new Map();
  conflicts = new Map();
  restored = new Map();
  writeVersion = 0;

  get dirty() { return Object.keys(this.drafts).length > 0; }
  frame(id) { return this.frames[id] ?? this.restored.get(id); }
  text(id) { return this.drafts[id] ?? this.frame(id)?.body ?? ''; }
  snapshot() { return { ...this.drafts }; }
  save() {
    this.writeVersion++;
    return this.write({ changes: this.snapshot(), bases: Object.fromEntries(Object.keys(this.drafts)
      .map(id => [id, this.frames[id]?.body ?? null])), restored: Object.fromEntries(
      [...this.restored].filter(([id]) => Object.hasOwn(this.drafts, id) && !this.frames[id])) });
  }

  reconcile(data) {
    this.sync = '';
    if (data.revision === this.revision) {
      this.external = this.conflicts.size ? data.revision : '';
      return;
    }
    const incoming = Object.fromEntries(Object.entries(data.frames).map(([id, frame]) =>
      [id, { ...frame, body: normalize(frame.body) }]));
    for (const id of new Set([...Object.keys(this.frames), ...Object.keys(incoming), ...Object.keys(this.drafts)])) {
      const old = this.frames[id];
      const next = incoming[id];
      const conflict = this.conflicts.get(id);
      const baseline = conflict ? conflict.baseline : old;
      if (Object.hasOwn(this.drafts, id) && next?.body === this.drafts[id]) delete this.drafts[id];
      const dirty = Object.hasOwn(this.drafts, id);
      if (dirty && (next?.body !== baseline?.body || Boolean(next) !== Boolean(baseline))) {
        this.conflicts.set(id, { baseline, disk: next });
        if (!next && baseline) this.restored.set(id, baseline);
      } else this.conflicts.delete(id);
      if (next || !dirty) this.restored.delete(id);
      if (!dirty && old?.body !== next?.body) this.histories.delete(id);
    }
    this.revision = data.revision;
    this.frames = incoming;
    this.reference = data.reference;
    this.external = this.conflicts.size ? data.revision : '';
    this.issue = '';
  }

  resolveConflicts(keep) {
    if (!keep) for (const id of this.conflicts.keys()) {
      delete this.drafts[id];
      this.restored.delete(id);
      this.histories.delete(id);
    }
    this.conflicts.clear();
    this.external = '';
    this.issue = '';
  }

  adopt(data, retain) {
    if (retain && typeof retain === 'object') {
      // Drafts made during a Save are reconciled against the response too. The
      // submitted content is the expected baseline for IDs just written by this tab.
      for (const [id, sent] of Object.entries(retain)) {
        if (this.drafts[id] === sent) delete this.drafts[id];
        const saved = data.frames[id];
        if (saved) this.frames[id] = { ...saved, body: normalize(saved.body) };
      }
      this.reconcile(data);
      this.issue = '';
      return;
    }
    const changes = this.drafts;
    this.revision = data.revision;
    this.frames = Object.fromEntries(Object.entries(data.frames).map(([id, frame]) =>
      [id, { ...frame, body: normalize(frame.body) }]));
    this.reference = data.reference;
    this.drafts = {};
    if (retain !== undefined) {
      for (const [id, body] of Object.entries(changes)) {
        if (this.frame(id) && body !== this.frames[id]?.body && (retain === null || retain[id] !== body)) {
          this.drafts[id] = body;
        }
      }
    } else {
      this.histories.clear();
    }
    for (const id of this.restored.keys()) if (this.frames[id] || !Object.hasOwn(this.drafts, id)) this.restored.delete(id);
    this.conflicts.clear();
    this.issue = '';
    this.external = '';
    this.sync = '';
  }

  update(id, body) {
    if (!this.frame(id)) return;
    if (this.text(id) !== body) this.issue = '';
    if (!this.busy && body === this.frames[id]?.body) {
      delete this.drafts[id];
      if (this.conflicts.delete(id) && !this.conflicts.size && this.external !== 'conflict') this.external = '';
    } else this.drafts[id] = body;
  }

  history(id) {
    if (!this.histories.has(id)) this.histories.set(id, { past: [], future: [], at: 0, type: '' });
    return this.histories.get(id);
  }

  record(id, previous, type = '', time = performance.now()) {
    const stack = this.history(id);
    const group = ['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(type);
    if (!group || type !== stack.type || time - stack.at > 700 || !stack.past.length) {
      stack.past.push(previous);
      if (stack.past.length > 100) stack.past.shift();
    }
    stack.at = time;
    stack.type = type;
    stack.future.length = 0;
  }

  navigateHistory(id, current, direction) {
    const stack = this.history(id);
    const undo = direction === 'undo';
    const from = undo ? stack.past : stack.future;
    const to = undo ? stack.future : stack.past;
    const next = from.pop();
    if (!next) return null;
    to.push(current);
    stack.at = 0;
    stack.type = '';
    this.update(id, next.value);
    return next;
  }
}

export class PreparationDocument extends DiskDocument {
  original = { frames: {}, questions: [] };
  data = structuredClone(this.original);

  #changedFrames = new Set();

  // Compare only the edited frame while typing. Q&A entries are small records
  // edited in place, so compare their fields directly without copying the text.
  #trackFrame(id) {
    if (JSON.stringify(this.original.frames[id]) === JSON.stringify(this.data.frames[id])) {
      this.#changedFrames.delete(id);
    } else this.#changedFrames.add(id);
  }

  get dirty() {
    const saved = this.original.questions;
    return this.#changedFrames.size > 0 || saved.length !== this.data.questions.length ||
      saved.some(({ id, question, answer }, i) => {
        const draft = this.data.questions[i];
        return id !== draft.id || question !== draft.question || answer !== draft.answer;
      });
  }
  snapshot() { return JSON.stringify(this.data); }
  save() { return this.write({ content: structuredClone(this.data) }); }

  adopt(data, retain) {
    const preserve = retain === null || (retain !== undefined && retain !== this.snapshot());
    this.revision = data.revision;
    this.original = data.content;
    this.#changedFrames.clear();
    if (!preserve) this.data = structuredClone(data.content);
    else {
      // Edits during a save or a retained draft now have a new disk baseline.
      for (const id of new Set([...Object.keys(this.original.frames), ...Object.keys(this.data.frames)])) {
        this.#trackFrame(id);
      }
    }
    this.issue = '';
    this.external = '';
    this.sync = '';
  }

  notes(id) {
    return this.data.frames[id] ?? { annotation: '', private: '', pronunciation: '' };
  }

  note(id, type, value) {
    const current = { ...this.notes(id), [type]: value };
    if (Object.values(current).some(Boolean)) this.data.frames[id] = current;
    else delete this.data.frames[id];
    this.#trackFrame(id);
  }
}
