import { defaultStyle, displayStart, escaped, inlinePieces, mathAt, protectedMathRanges, sizes } from './script-syntax.js';

const structural = /^(?:\s*>\s?)*(?:\s*(?:#{1,6}\s+|[-+*]\s+|\d+[.)]\s+))?/;
const fenceAt = /^(?:[\t ]*>[\t ]?)*[\t ]*(\x60{3,}|~{3,})/;
const rule = /^(?:\s*[-*_]){3,}\s*$/;
const textFields = ['b', 'i', 'u', 's'];

function* blocks(source) {
  const lines = source.split('\n');
  let offset = 0;
  let fence = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const start = offset;
    offset += line.length + 1;
    const marker = fenceAt.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = '';
      continue;
    }
    if (marker) { fence = marker; continue; }
    const skip = Math.max(structural.exec(line)[0].length, line.length - line.trimStart().length);
    const body = line.slice(skip);
    if (!body.trim() || rule.test(body)) continue;
    let finish = offset - 1;
    const display = displayStart(body);
    const math = display >= 0 && mathAt(source, start + skip + display);
    if (math && math.end > finish) {
      while (i + 1 < lines.length && finish < math.end) {
        finish += 1 + lines[++i].length;
        offset = finish + 1;
      }
    } else if (display < 0 && !structural.exec(line)[0]) {
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (!next.trim() || structural.exec(next)[0] || rule.test(next) || fenceAt.test(next) || displayStart(next) >= 0) break;
        finish += 1 + lines[++i].length;
        offset = finish + 1;
      }
    }
    yield [start + skip, finish];
  }
}

function* runs(source, start, end, inherited = defaultStyle, enclosing = null, depth = 0) {
  if (depth > 16) return;
  const children = [...inlinePieces(source, start, end)];
  for (const token of children) {
    if (token.type === 'format') {
      yield* runs(source, token.from, token.to, { ...inherited, ...token.style },
        { token, inherited }, depth + 1);
    } else yield { ...token, style: inherited, depth, enclosing: children.length === 1 ? enclosing : null };
  }
}

export function selectedFormatting(source, start, end) {
  const picked = [];
  let partial = false;
  const raw = protectedMathRanges(source).some(range => range.type === 'raw' && start < range.end && end > range.start);
  let nesting = false;
  for (const [from, to] of blocks(source)) {
    if (from >= end || to <= start) continue;
    for (const run of runs(source, from, to)) {
      const left = Math.max(start, run.start);
      const right = Math.min(end, run.end);
      if (left >= right || !source.slice(left, right).trim()) continue;
      if (run.type !== 'text' && (left !== run.start || right !== run.end)) partial = true;
      if (escaped(source, left) || escaped(source, right)) partial = true;
      if (run.depth >= 16 && (!run.enclosing || run.enclosing.token.tag || left !== run.start || right !== run.end)) nesting = true;
      picked.push({ ...run, left, right });
    }
  }
  const state = {};
  for (const field of Object.keys(defaultStyle)) {
    const values = new Set(picked.filter(run => run.type !== 'math' || !textFields.includes(field))
      .map(run => run.style[field]));
    state[field] = values.size > 1 ? 'mixed' : values.values().next().value ?? defaultStyle[field];
  }
  return { picked, state, issue: partial ? 'Select the complete equation, code span, or escaped symbol to format it.' :
    raw ? 'Close or delimit the LaTeX expression before formatting this passage.' :
    nesting ? 'This passage has deeply nested formatting. Select the full formatted span or edit its source.' :
    !picked.length ? 'Select text or a complete equation to format it.' : '' };
}

function serialize(style, text) {
  const fields = Object.keys(defaultStyle).filter(key => Object.hasOwn(style, key));
  if (!fields.length) return { prefix: '', suffix: '', text };
  const prefix = '<fmt ' + fields.map(key => key + '=' + style[key]).join(' ') + '>';
  return { prefix, suffix: '</fmt>', text };
}

export function applyFormatting(source, selection, field, value) {
  if (selection.issue) return null;
  const { picked, state } = selection;
  if (textFields.includes(field)) value = state[field] === '1' ? '0' : '1';
  const edits = [];
  for (const run of picked) {
    const requested = field === 'clear' ? defaultStyle : run.type === 'math' && textFields.includes(field) ? {} : {
      [field]: field === 'z' && typeof value === 'number' ?
        String(Math.max(-2, Math.min(4, Number(run.style.z) + value))) : value,
    };
    const changed = Object.entries(requested).filter(([key, val]) => run.style[key] !== val);
    const exact = run.enclosing && !run.enclosing.token.tag &&
      run.left === run.start && run.right === run.end;
    const start = exact ? run.enclosing.token.start : run.left;
    const end = exact ? run.enclosing.token.end : run.right;
    if (!changed.length) {
      edits.push({ start: run.left, end: run.right, ...serialize({}, source.slice(run.left, run.right)) });
      continue;
    }
    const properties = exact ? { ...run.enclosing.token.style } : {};
    for (const [key, next] of changed) {
      if (exact && next === run.enclosing.inherited[key]) delete properties[key];
      else properties[key] = next;
    }
    edits.push({ start, end, ...serialize(properties, source.slice(run.left, run.right)) });
  }
  let valueOut = '';
  let consumed = 0;
  let startOut;
  let endOut;
  for (const edit of edits) {
    valueOut += source.slice(consumed, edit.start) + edit.prefix;
    startOut ??= valueOut.length;
    valueOut += edit.text;
    endOut = valueOut.length;
    valueOut += edit.suffix;
    consumed = edit.end;
  }
  valueOut += source.slice(consumed);
  if (valueOut === source) return null;
  return { value: valueOut, start: startOut, end: endOut };
}

export function sizeLabel(value) {
  return value === 'mixed' ? 'Mixed' : Math.round(sizes[value] * 100) + '%';
}
