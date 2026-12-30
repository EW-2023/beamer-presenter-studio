const delimiters = [['$$', '$$', true], ['\\[', '\\]', true], ['\\(', '\\)', false], ['$', '$', false]];
const environment = /^\\begin\{(align\*?|gather\*?|alignat\*?|equation\*?|multline\*?)\}/;

export function escaped(source, i) {
  let count = 0;
  while (source[--i] === '\\') count++;
  return count % 2 === 1;
}

export function latexGroupEnd(source, at, end) {
  const pairs = { '{': '}', '[': ']' };
  if (!Object.hasOwn(pairs, source[at])) return at;
  const stack = [pairs[source[at]]];
  for (let i = at + 1; i < end; i++) {
    if (source[i] === '\\') { i++; continue; }
    if (source[i] === stack.at(-1)) {
      stack.pop();
      if (!stack.length) return i + 1;
    } else if (source[i] === '{' || (source[i] === '[' && stack.at(-1) === ']')) stack.push(pairs[source[i]]);
  }
  return end;
}

export function latexCommandEnd(source, at, end) {
  if (source[at] !== '\\' || escaped(source, at)) return at;
  const tail = source.slice(at, end);
  const command = /^\\(?:[A-Za-z@]+\*?|[^\r\n])/.exec(tail);
  if (!command) return at;
  const opening = /^\\begin\s*\{([^{}]+)\}/.exec(tail);
  if (opening) {
    const close = '\\end{' + opening[1] + '}';
    const boundary = source.indexOf(close, at + opening[0].length);
    return boundary < 0 ? end : Math.min(end, boundary + close.length);
  }
  if (['\\(', '\\['].includes(command[0])) return end;
  let next = at + command[0].length;
  while (next < end) {
    let argument = next;
    while (source[argument] === ' ' || source[argument] === '\t') argument++;
    if (argument >= end) break;
    const after = latexGroupEnd(source, argument, end);
    if (argument === after) break;
    next = after;
  }
  return next;
}

export function dollarPriceAt(source, at) {
  return /^\$\d+(?:[,.]\d+)*(?![\p{L}\p{N}_^])/u.exec(source.slice(at))?.[0] ?? '';
}

export function mathAt(source, start) {
  if (source[start] !== '$' && source[start] !== '\\') return null;
  if (escaped(source, start)) return null;
  const opener = delimiters.find(([token]) => source.startsWith(token, start));
  if (!opener) {
    if (source[start] !== '\\') return null;
    const match = environment.exec(source.slice(start));
    if (!match) return null;
    const closing = '\\end{' + match[1] + '}';
    const closingAt = source.indexOf(closing, start + match[0].length);
    if (closingAt < 0) return null;
    const end = closingAt + closing.length;
    return { type: 'math', tex: source.slice(start, end), display: true, start, end };
  }
  const [opening, closing, display] = opener;
  if (opening === '$' && source[start - 1] === '$' && !escaped(source, start - 1)) return null;
  const from = start + opening.length;
  let end = source.indexOf(closing, from);
  while (end >= 0 && escaped(source, end)) end = source.indexOf(closing, end + closing.length);
  if (opening === '$' && source[end + 1] === '$') return null;
  if (end <= from) return null;
  const tex = source.slice(from, end);
  if (!tex.trim() || (!display && /[\r\n][ \t]*[\r\n]/.test(tex.replace(/\r\n/g, '\n'))) ||
      (opening === '$' && /^\s|\s$/.test(tex))) return null;
  return { type: 'math', tex, display, start, end: end + closing.length };
}

export function codeAt(source, start) {
  if (source[start] !== '\x60' || escaped(source, start)) return null;
  const ticks = /^\x60+/.exec(source.slice(start))[0];
  const from = start + ticks.length;
  const to = source.indexOf(ticks, from);
  return to < 0 ? null : { type: 'code', start, from, to, end: to + ticks.length };
}

export const colors = ['champagne', 'sage', 'glacier', 'lavender', 'rose', 'peach', 'slate'];
export const sizes = { '-2': 0.82, '-1': 0.91, 0: 1, 1: 1.1, 2: 1.22, 3: 1.36, 4: 1.52 };
export const defaultStyle = Object.freeze({ b: '0', i: '0', u: '0', s: '0', h: '0', c: '0', z: '0' });
const accepted = {
  b: ['0', '1'], i: ['0', '1'], u: ['0', '1'], s: ['0', '1'],
  h: ['0', 'base', ...colors], c: ['0', ...colors], z: Object.keys(sizes),
};

function directive(source, start) {
  if (!source.startsWith('<fmt ', start) || escaped(source, start)) return null;
  const match = /^<fmt ((?:[biushcz]=[a-z0-9-]+ ?){1,7})>/.exec(source.slice(start, start + 110));
  if (!match) return null;
  const entries = match[1].trim().split(' ').map(part => part.split('='));
  const style = Object.fromEntries(entries);
  if (Object.keys(style).length !== entries.length || entries.some(([key, value]) => !accepted[key]?.includes(value) &&
    !(key === 'c' && /^x[a-f0-9]{6}$/.test(value)) && !(key === 'h' && /^x[a-f0-9]{8}$/.test(value)))) return null;
  return { style, from: start + match[0].length };
}

const marks = [
  ['***', '***', 'strong', { b: '1', i: '1' }], ['___', '___', 'strong', { b: '1', i: '1' }],
  ['**', '**', 'strong', { b: '1' }], ['__', '__', 'strong', { b: '1' }],
  ['*', '*', 'em', { i: '1' }], ['_', '_', 'em', { i: '1' }],
  ['++', '++', 'u', { u: '1' }], ['<u>', '</u>', 'u', { u: '1' }],
  ['==', '==', 'mark', { h: 'base' }], ['<mark>', '</mark>', 'mark', { h: 'base' }],
  ['~~', '~~', 's', { s: '1' }],
];

function formatAt(source, start, limit) {
  if (source[start] !== '<' || escaped(source, start)) return null;
  const opening = directive(source, start);
  if (!opening) return null;
  let depth = 1;
  for (let at = opening.from; at < limit;) {
    const opaque = codeAt(source, at) ?? mathAt(source, at);
    if (opaque && opaque.end <= limit) { at = opaque.end; continue; }
    if (source.startsWith('</fmt>', at) && !escaped(source, at)) {
      if (--depth === 0) return { type: 'format', start, ...opening, to: at, end: at + 6 };
      at += 6;
      continue;
    }
    const nested = directive(source, at);
    if (nested) { depth++; at = nested.from; } else at++;
  }
  return null;
}

function markAt(source, start, limit) {
  const match = marks.find(([opening]) => source.startsWith(opening, start) &&
    (opening !== '_' || !/[\p{L}\p{N}]/u.test(source[start - 1] ?? '')));
  if (!match || escaped(source, start)) return null;
  const [opening, closing, tag, style] = match;
  const from = start + opening.length;
  let to = from;
  for (; to < limit;) {
    if (source.startsWith(closing, to) && !escaped(source, to)) break;
    const nested = codeAt(source, to) ?? mathAt(source, to) ?? formatAt(source, to, limit);
    to = nested?.end ?? to + 1;
  }
  if (to <= from || to + closing.length > limit || /^\s|\s$/.test(source.slice(from, to))) return null;
  return { type: 'format', tag, style, start, from, to, end: to + closing.length };
}

export function* inlinePieces(source, start = 0, end = source.length, formatted = true) {
  let plain = start;
  for (let i = start; i < end;) {
    let token = codeAt(source, i) ?? mathAt(source, i);
    if (!token && formatted && /[<*_=+~]/.test(source[i])) {
      token = formatAt(source, i, end) ?? markAt(source, i, end);
    }
    if (source[i] === '\\' && /[\\*_+$=\x60<~]/.test(source[i + 1] ?? '') && !token && i + 1 < end) {
      token = { type: 'escape', start: i, end: i + 2 };
    }
    if (!token || token.end > end) { i++; continue; }
    if (plain < i) yield { type: 'text', start: plain, end: i };
    yield token;
    i = plain = token.end;
  }
  if (plain < end) yield { type: 'text', start: plain, end };
}

export function mathRanges(source) {
  return [...inlinePieces(source, 0, source.length, false)].filter(piece => piece.type === 'math');
}

export function protectedMathRanges(source) {
  const ranges = [];
  let protectedUntil = 0;
  for (const piece of inlinePieces(source, 0, source.length, false)) {
    if (piece.end <= protectedUntil) continue;
    if (piece.type === 'math') ranges.push(piece);
    if (piece.type !== 'text') continue;
    for (let start = Math.max(piece.start, protectedUntil); start < piece.end; start++) {
      let end = start;
      if (source[start] === '\\' && /[A-Za-z@\[()\]]/.test(source[start + 1] ?? '')) {
        end = latexCommandEnd(source, start, source.length);
      } else if (source[start] === '$' && !escaped(source, start) && !dollarPriceAt(source, start)) {
        const newline = source.indexOf('\n', start);
        end = newline < 0 ? piece.end : Math.min(piece.end, newline);
      }
      if (end === start) continue;
      ranges.push({ type: 'raw', start, end });
      protectedUntil = end;
      start = end - 1;
    }
  }
  return ranges;
}

export function formattingMarkers(source, { includeMarkdown = false } = {}) {
  const markers = [];
  function visit(start, end, depth) {
    if (depth > 16) return;
    for (const token of inlinePieces(source, start, end)) {
      if (token.type !== 'format') continue;
      const include = !token.tag || includeMarkdown;
      if (include) markers.push({ start: token.start, end: token.from });
      visit(token.from, token.to, depth + 1);
      if (include) markers.push({ start: token.to, end: token.end });
    }
  }
  visit(0, source.length, 0);
  return markers;
}

export const codeFence = /^\s*(\x60{3,}|~{3,}).*$/;

export function displayStart(line) {
  const match = /^\s*(?:<fmt [^>\r\n]+>\s*)*/.exec(line);
  const start = match[0].length;
  return /^(?:\$\$|\\\[)/.test(line.slice(start)) || environment.test(line.slice(start)) ? start : -1;
}
