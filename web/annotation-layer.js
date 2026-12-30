import { equalAnnotationObjects, validateAnnotationSnapshot } from './annotation-model.js';

const namespace = 'http://www.w3.org/2000/svg';
const slideWidth = 1000;
const defaultRatio = 16 / 9;
const layers = new WeakMap();
let nextClipId = 0;

function validRatio(ratio) {
  return Number.isFinite(ratio) && ratio >= 0.01 && ratio <= 100;
}

export function fitAnnotationBounds(bounds, ratio) {
  const { left, top, width, height } = bounds ?? {};
  if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0 || !validRatio(ratio)) return null;
  const fittedWidth = Math.min(width, height * ratio);
  const fittedHeight = Math.min(height, width / ratio);
  return {
    left: left + (width - fittedWidth) / 2,
    top: top + (height - fittedHeight) / 2,
    width: fittedWidth,
    height: fittedHeight,
  };
}

export function annotationPointFromClient(svg, clientX, clientY, { clamp = false } = {}) {
  const bounds = fitAnnotationBounds(svg.getBoundingClientRect(), layers.get(svg)?.ratio ?? defaultRatio);
  if (!bounds || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const x = (clientX - bounds.left) / bounds.width;
  const y = (clientY - bounds.top) / bounds.height;
  const edgeTolerance = 1e-9;
  if (!clamp && (x < -edgeTolerance || x > 1 + edgeTolerance || y < -edgeTolerance || y > 1 + edgeTolerance)) return null;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
}

function attributes(element, values) {
  for (const [name, value] of Object.entries(values)) {
    element.setAttribute(name, typeof value === 'number' ? rounded(value) : value);
  }
  return element;
}

function rounded(value) {
  return String(Math.round(value * 1000) / 1000);
}

function element(document, name, values = {}) {
  return attributes(document.createElementNS(namespace, name), values);
}

function initialize(svg) {
  const document = svg.ownerDocument;
  const id = `annotation-slide-clip-${++nextClipId}`;
  const marks = element(document, 'g', { 'clip-path': `url(#${id})` });
  const laser = element(document, 'g', { 'clip-path': `url(#${id})`, 'pointer-events': 'none' });
  const clip = element(document, 'clipPath', { id, clipPathUnits: 'userSpaceOnUse' });
  const viewport = element(document, 'rect', { x: 0, y: 0, width: slideWidth });
  const defs = element(document, 'defs');
  clip.append(viewport);
  defs.append(clip);
  svg.replaceChildren(marks, laser, defs);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const layer = { marks, laser, viewport, ratio: 0, hidden: false, objects: new Map(), laserNode: null };
  layers.set(svg, layer);
  return layer;
}

function pair(x, y) {
  return `${rounded(x)} ${rounded(y)}`;
}

function closeTo(x, y, towardX, towardY) {
  const distance = Math.hypot(towardX - x, towardY - y);
  const fraction = distance > 0 ? Math.min(0.25, 3 / distance) : 0;
  return pair(x + (towardX - x) * fraction, y + (towardY - y) * fraction);
}

function stroke(document, points, height, color, width, isHighlighter, opacity) {
  const ink = { 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  if (isHighlighter) ink.opacity = opacity ?? 0.33;
  const [firstX, firstY] = points[0];
  if (points.length === 1 || points.every(([x, y]) => x === firstX && y === firstY)) {
    return element(document, 'circle', { ...ink, cx: firstX * slideWidth, cy: firstY * height, r: width / 2, fill: color });
  }

  const path = [`M${pair(firstX * slideWidth, firstY * height)}`];
  for (let index = 1; index < points.length - 1; index++) {
    const previous = points[index - 1];
    const corner = points[index];
    const next = points[index + 1];
    const x = corner[0] * slideWidth;
    const y = corner[1] * height;
    // Round sampling corners while keeping the curve within three slide units of the sampled points.
    path.push(`L${closeTo(x, y, previous[0] * slideWidth, previous[1] * height)}`,
      `Q${pair(x, y)} ${closeTo(x, y, next[0] * slideWidth, next[1] * height)}`);
  }
  const [lastX, lastY] = points[points.length - 1];
  path.push(`L${pair(lastX * slideWidth, lastY * height)}`);
  return element(document, 'path', { ...ink, d: path.join(' '), fill: 'none', stroke: color, 'stroke-width': width });
}

function drawText(document, object, height) {
  const x = object.x * slideWidth;
  const y = object.y * height;
  const size = object.size * slideWidth;
  const node = element(document, 'text', {
    fill: object.color, 'font-size': size, 'font-family': 'system-ui, sans-serif',
    'dominant-baseline': 'hanging', style: 'white-space: pre',
  });
  for (const [index, line] of object.text.split('\n').entries()) {
    const span = element(document, 'tspan', { x, y: y + index * size * 1.2 });
    span.textContent = line;
    node.append(span);
  }
  return node;
}

function drawShape(document, object, height) {
  const x = object.x * slideWidth;
  const y = object.y * height;
  const x2 = object.x2 * slideWidth;
  const y2 = object.y2 * height;
  const width = object.width * slideWidth;
  const outline = {
    stroke: object.color, 'stroke-width': width, 'stroke-linecap': 'round',
    'stroke-linejoin': 'round', fill: object.fill ?? 'none',
  };
  if (object.fill) outline['fill-opacity'] = object.fillOpacity;
  if (object.type === 'line') return element(document, 'line', { ...outline, x1: x, y1: y, x2, y2 });
  if (object.type === 'arrow') {
    const length = Math.hypot(x2 - x, y2 - y);
    if (!length) return element(document, 'circle', { cx: x, cy: y, r: width / 2, fill: object.color });
    const dx = (x2 - x) / length;
    const dy = (y2 - y) / length;
    const back = Math.min(length * 0.45, Math.max(width * 3.5, 12));
    const headX = x2 - dx * back;
    const headY = y2 - dy * back;
    const side = back * 0.5;
    const d = `M${pair(x, y)} L${pair(x2, y2)} M${pair(headX + dy * side, headY - dx * side)} ` +
      `L${pair(x2, y2)} L${pair(headX - dy * side, headY + dx * side)}`;
    return element(document, 'path', { ...outline, d });
  }

  const spanX = Math.abs(x2 - x);
  const spanY = Math.abs(y2 - y);
  if (object.type === 'rectangle') {
    return element(document, 'rect', { ...outline, x: Math.min(x, x2), y: Math.min(y, y2), width: spanX, height: spanY });
  }
  const cx = (x + x2) / 2;
  const cy = (y + y2) / 2;
  if (object.type === 'circle') return element(document, 'circle', { ...outline, cx, cy, r: Math.min(spanX, spanY) / 2 });
  return element(document, 'ellipse', { ...outline, cx, cy, rx: spanX / 2, ry: spanY / 2 });
}

function drawObject(document, object, height) {
  let node;
  if (object.points) {
    node = stroke(document, object.points, height, object.color, object.width * slideWidth, object.type === 'highlighter', object.opacity);
  } else if (object.type === 'text') {
    node = drawText(document, object, height);
  } else {
    node = drawShape(document, object, height);
  }
  node.setAttribute('data-annotation-id', object.id);
  return node;
}

export function renderAnnotationLayer(svg, raw, ratio = defaultRatio) {
  const snapshot = validateAnnotationSnapshot(raw);
  const layer = layers.get(svg) ?? initialize(svg);
  const document = svg.ownerDocument;
  const safeRatio = validRatio(ratio) ? ratio : defaultRatio;
  const height = slideWidth / safeRatio;
  const ratioChanged = safeRatio !== layer.ratio;
  if (ratioChanged) {
    layer.ratio = safeRatio;
    svg.setAttribute('viewBox', `0 0 ${slideWidth} ${height}`);
    layer.viewport.setAttribute('height', String(height));
  }

  const objects = snapshot?.objects ?? [];
  const previousIds = [...layer.objects.keys()];
  let marksChanged = ratioChanged || previousIds.length !== objects.length;
  const rendered = new Map();
  for (const [index, object] of objects.entries()) {
    const previous = layer.objects.get(object.id);
    const unchanged = !ratioChanged && previous && equalAnnotationObjects(object, previous.object);
    const node = unchanged ? previous.node : drawObject(document, object, height);
    if (!unchanged || previousIds[index] !== object.id) marksChanged = true;
    rendered.set(object.id, { object, node });
  }
  if (marksChanged) layer.marks.replaceChildren(...Array.from(rendered.values(), ({ node }) => node));
  layer.objects = rendered;

  const hidden = snapshot?.hidden ?? false;
  if (hidden !== layer.hidden) {
    if (hidden) layer.marks.setAttribute('display', 'none');
    else layer.marks.removeAttribute('display');
    layer.hidden = hidden;
  }

  const laser = snapshot?.laser;
  if (laser) {
    if (!layer.laserNode) {
      layer.laserNode = element(document, 'circle', { r: 6.5, stroke: '#ffffff', 'stroke-width': 2 });
      layer.laser.append(layer.laserNode);
    }
    attributes(layer.laserNode, { cx: laser.x * slideWidth, cy: laser.y * height, fill: laser.color });
  } else if (layer.laserNode) {
    layer.laser.replaceChildren();
    layer.laserNode = null;
  }
}
