export const ANNOTATION_LIMITS = Object.freeze({
  objects: 128,
  pointsPerStroke: 1536,
  pointsPerStep: 12000,
  textLength: 480,
  history: 32,
  historyPerSession: 160,
  steps: 256,
});

const strokeTypes = new Set(['pen', 'highlighter']);
const closedShapes = new Set(['rectangle', 'ellipse', 'circle']);
const shapeTypes = new Set([...closedShapes, 'line', 'arrow']);
const acceptedObjects = new WeakSet();
const emptyObjects = Object.freeze([]);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function identifier(value) {
  return typeof value === 'string' && /^[a-z\d][a-z\d_.:-]{0,127}$/i.test(value);
}

function coordinate(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

function dimension(value, maximum) {
  return Number.isFinite(value) && value > 0 && value <= maximum;
}

function normalizeColor(color) {
  if (typeof color !== 'string' || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color)) return null;
  const lower = color.toLowerCase();
  return lower.length === 7 ? lower : `#${Array.from(lower.slice(1), (digit) => digit + digit).join('')}`;
}

export function annotationStepKey(identity) {
  if (!isRecord(identity)) return null;
  const { generation, frameId, overlay } = identity;
  if (!identifier(generation) || !identifier(frameId) || !Number.isSafeInteger(overlay) || overlay < 0) return null;
  return JSON.stringify([generation, frameId, overlay]);
}

function parseStepKey(key) {
  if (typeof key !== 'string' || key.length > 285) return null;
  try {
    const parts = JSON.parse(key);
    if (!Array.isArray(parts)) return null;
    const [generation, frameId, overlay] = parts;
    return key === annotationStepKey({ generation, frameId, overlay }) ? parts : null;
  } catch {
    return null;
  }
}

function accepted(object) {
  Object.freeze(object);
  acceptedObjects.add(object);
  return object;
}

export function validateAnnotationObject(raw) {
  if (!isRecord(raw)) return null;
  if (acceptedObjects.has(raw)) return raw;

  const { id, type } = raw;
  const color = normalizeColor(raw.color);
  if (!identifier(id) || !color) return null;
  const object = { id, type, color };

  if (type === 'text') {
    const { x, y, size, text } = raw;
    if (!coordinate(x) || !coordinate(y) || !dimension(size, 0.25) || typeof text !== 'string' ||
        text.length > ANNOTATION_LIMITS.textLength || !text.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return null;
    return accepted({ ...object, x, y, size, text: text.replace(/\r\n?/g, '\n') });
  }

  const { width } = raw;
  if (!dimension(width, 0.1)) return null;
  if (type === 'highlighter' && Number.isFinite(raw.opacity) && raw.opacity >= .1 && raw.opacity <= .8) object.opacity = raw.opacity;
  if (strokeTypes.has(type)) {
    const { points } = raw;
    if (!Array.isArray(points) || points.length < 1 || points.length > ANNOTATION_LIMITS.pointsPerStroke) return null;
    const validPoints = [];
    for (const point of points) {
      if (!Array.isArray(point) || point.length !== 2 || !coordinate(point[0]) || !coordinate(point[1])) return null;
      validPoints.push(Object.freeze([point[0], point[1]]));
    }
    return accepted({ ...object, width, points: Object.freeze(validPoints) });
  }

  const { x, y, x2, y2 } = raw;
  if (!shapeTypes.has(type) || ![x, y, x2, y2].every(coordinate)) return null;
  const shape = { ...object, width, x, y, x2, y2 };
  if (closedShapes.has(type) && raw.fill !== undefined) {
    const fill = normalizeColor(raw.fill);
    const fillOpacity = raw.fillOpacity ?? 0.2;
    if (!fill || !coordinate(fillOpacity)) return null;
    Object.assign(shape, { fill, fillOpacity });
  }
  return accepted(shape);
}

export function validateAnnotationSnapshot(raw) {
  if (!isRecord(raw) || typeof raw.hidden !== 'boolean' || !Array.isArray(raw.objects) ||
      raw.objects.length > ANNOTATION_LIMITS.objects) return null;

  const objects = [];
  const ids = new Set();
  let pointCount = 0;
  for (const candidate of raw.objects) {
    const object = validateAnnotationObject(candidate);
    if (!object || ids.has(object.id)) return null;
    pointCount += object.points?.length ?? 0;
    if (pointCount > ANNOTATION_LIMITS.pointsPerStep) return null;
    ids.add(object.id);
    objects.push(object);
  }

  let laser = null;
  if (raw.laser !== null) {
    if (!isRecord(raw.laser)) return null;
    const { x, y } = raw.laser;
    const color = normalizeColor(raw.laser.color);
    if (!coordinate(x) || !coordinate(y) || !color) return null;
    laser = { x, y, color };
  }
  return { hidden: raw.hidden, objects, laser };
}

export function equalAnnotationObjects(first, second) {
  if (first === second) return true;
  if (!first || !second) return false;
  const keys = Object.keys(first);
  if (keys.length !== Object.keys(second).length) return false;
  for (const key of keys) {
    if (key === 'points') {
      const other = second.points;
      if (!other || first.points.length !== other.length ||
          !first.points.every(([x, y], index) => x === other[index][0] && y === other[index][1])) return false;
    } else if (first[key] !== second[key]) {
      return false;
    }
  }
  return true;
}

export function createAnnotationStore() {
  const steps = new Map();
  const historyEntries = new Set();
  let hidden = false;

  function addStep(key, objects = emptyObjects) {
    if (steps.size >= ANNOTATION_LIMITS.steps || !parseStepKey(key)) return null;
    const step = { objects, undo: [], redo: [] };
    steps.set(key, step);
    return step;
  }

  function forget(entry) {
    const index = entry.stack.indexOf(entry);
    if (index !== -1) entry.stack.splice(index, 1);
    historyEntries.delete(entry);
  }

  function commit(step, objects) {
    for (const entry of step.redo) historyEntries.delete(entry);
    step.redo.length = 0;
    const entry = { before: step.objects, after: objects, step, stack: step.undo };
    step.undo.push(entry);
    historyEntries.add(entry);
    step.objects = objects;
    if (step.undo.length > ANNOTATION_LIMITS.history) forget(step.undo[0]);
    if (historyEntries.size > ANNOTATION_LIMITS.historyPerSession) {
      const oldest = historyEntries.values().next().value;
      if (oldest.stack === oldest.step.redo) {
        // Any later redo operation on this step depends on this snapshot.
        for (const entry of oldest.stack) historyEntries.delete(entry);
        oldest.stack.length = 0;
      } else {
        forget(oldest);
      }
    }
    return true;
  }

  function replay(key, backwards) {
    const step = steps.get(key);
    if (!step) return false;
    const source = backwards ? step.undo : step.redo;
    const target = backwards ? step.redo : step.undo;
    const entry = source.pop();
    if (!entry) return false;
    step.objects = backwards ? entry.before : entry.after;
    entry.stack = target;
    target.push(entry);
    return true;
  }

  function canHold(objects) {
    return objects.length <= ANNOTATION_LIMITS.objects &&
      objects.reduce((count, object) => count + (object.points?.length ?? 0), 0) <= ANNOTATION_LIMITS.pointsPerStep;
  }

  return {
    snapshot: (key) => ({ hidden, objects: [...(steps.get(key)?.objects ?? emptyObjects)], laser: null }),
    keys: () => [...steps.keys()],
    canUndo: (key) => Boolean(steps.get(key)?.undo.length),
    canRedo: (key) => Boolean(steps.get(key)?.redo.length),
    undo: (key) => replay(key, true),
    redo: (key) => replay(key, false),
    setHidden(value) {
      if (typeof value !== 'boolean' || hidden === value) return false;
      hidden = value;
      return true;
    },
    add(key, raw) {
      const object = validateAnnotationObject(raw);
      if (!object) return false;
      const step = steps.get(key) ?? addStep(key);
      if (!step || step.objects.some(({ id }) => id === object.id)) return false;
      const objects = [...step.objects, object];
      return canHold(objects) && commit(step, objects);
    },
    update(key, id, raw) {
      const step = steps.get(key);
      const index = step?.objects.findIndex((object) => object.id === id) ?? -1;
      if (index < 0) return false;
      const object = validateAnnotationObject(raw);
      if (!object || object.id !== id || equalAnnotationObjects(step.objects[index], object)) return false;
      const objects = [...step.objects];
      objects[index] = object;
      return canHold(objects) && commit(step, objects);
    },
    remove(key, id) {
      const step = steps.get(key);
      if (!step) return false;
      const objects = step.objects.filter((object) => object.id !== id);
      return objects.length !== step.objects.length && commit(step, objects);
    },
    clear(key) {
      const step = steps.get(key);
      return Boolean(step?.objects.length) && commit(step, emptyObjects);
    },
    clearAll() {
      if (!steps.size) return false;
      steps.clear();
      historyEntries.clear();
      return true;
    },
    copyStep(fromKey, toKey) {
      const source = steps.get(fromKey);
      if (!source?.objects.length || steps.has(toKey)) return false;
      const from = parseStepKey(fromKey);
      const to = parseStepKey(toKey);
      if (!to || from[1] !== to[1] || from[2] !== to[2]) return false;
      // The caller verifies that these revisions render identical slide content.
      return Boolean(addStep(toKey, source.objects));
    },
  };
}
