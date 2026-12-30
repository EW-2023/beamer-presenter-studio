import katex from './bbm.js';
import { codeFence, defaultStyle, displayStart, formattingMarkers, inlinePieces, mathAt, protectedMathRanges, sizes } from './script-syntax.js';

export { mathAt, mathRanges } from './script-syntax.js';

const renderedMath = new Map();

function expression(source, token) {
  const key = (token.display ? 'D' : 'I') + token.tex;
  const cached = renderedMath.get(key);
  if (cached) return cached.cloneNode(true);
  const element = document.createElement('span');
  if (token.display) element.className = 'math-display';
  try {
    katex.render(token.tex, element, {
      displayMode: token.display, trust: false, throwOnError: true,
      strict: 'ignore', maxSize: 20, maxExpand: 500,
    });
    if (renderedMath.size >= 400) renderedMath.delete(renderedMath.keys().next().value);
    renderedMath.set(key, element);
    return element.cloneNode(true);
  } catch (error) {
    element.classList.add('math-error');
    element.textContent = source.slice(token.start, token.end);
    element.title = error.message;
    return element;
  }
}

function styledLeaf(parent, content, style, math = false) {
  const fields = Object.keys(defaultStyle).filter(field => style[field] !== defaultStyle[field] &&
    (!math || ['h', 'c', 'z'].includes(field)));
  if (!fields.length) { parent.append(content); return; }
  const leaf = document.createElement('span');
  for (const field of fields) leaf.classList.add('fmt-' + field + '-' + style[field]);
  if (/^x[a-f0-9]{6}$/.test(style.c)) leaf.style.color = '#' + style.c.slice(1);
  if (/^x[a-f0-9]{8}$/.test(style.h)) leaf.style.backgroundColor = '#' + style.h.slice(1);
  if (style.z !== '0') leaf.style.setProperty('--fmt-size-ratio', sizes[style.z]);
  if (math && content.classList.contains('math-display')) leaf.classList.add('fmt-display');
  leaf.classList.add('fmt-leaf');
  leaf.append(content);
  parent.append(leaf);
}

function appendInline(parent, source, start, end, depth, style = defaultStyle) {
  if (depth > 16) { parent.append(source.slice(start, end)); return; }
  for (const token of inlinePieces(source, start, end)) {
    const { type, from, to } = token;
    if (type === 'math') {
      styledLeaf(parent, expression(source, token), style, true);
    } else if (type === 'text' || type === 'escape') {
      styledLeaf(parent, source.slice(token.start + (type === 'escape' ? 1 : 0), token.end), style);
    } else {
      if (type === 'code') {
        const element = document.createElement('code');
        element.textContent = source.slice(from, to);
        styledLeaf(parent, element, style);
      } else if (token.tag) {
        const element = document.createElement(token.tag);
        element.className = 'fmt-legacy';
        appendInline(element, source, from, to, depth + 1, { ...style, ...token.style });
        parent.append(element);
      } else appendInline(parent, source, from, to, depth + 1, { ...style, ...token.style });
    }
  }
}

export function inline(parent, source) {
  appendInline(parent, source, 0, source.length, 0);
}
const heading = /^(#{1,6})\s+(.+)$/;
const listLine = /^(\s*)([-+*]|\d+[.)])\s+(.*)$/;
const divider = /^(?:\s*[-*_]){3,}\s*$/;

function list(lines, start, depth) {
  const first = lines[start].match(listLine);
  const indent = first[1].length;
  const ordered = /^\d/.test(first[2]);
  const element = document.createElement(ordered ? 'ol' : 'ul');
  if (ordered) element.start = Number.parseInt(first[2], 10);
  let i = start;
  let item;
  while (i < lines.length) {
    const line = lines[i];
    const next = line.match(listLine);
    if (next && next[1].length === indent && /^\d/.test(next[2]) === ordered) {
      item = document.createElement('li');
      inline(item, next[3]);
      element.append(item);
      i++;
    } else if (item && next && next[1].length > indent && depth < 8) {
      const child = list(lines, i, depth + 1);
      item.append(child.element);
      i = child.end;
    } else if (item && !next && line.trim() && line.length - line.trimStart().length > indent) {
      item.append(' ');
      inline(item, line.trim());
      i++;
    } else break;
  }
  return { element, end: i };
}

export function renderMarkdown(parent, source, depth = 0, trackLines = false) {
  const target = document.createDocumentFragment();
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const firstLine = i;
    const head = line.match(heading);
    if (head) {
      const element = document.createElement('h' + head[1].length);
      inline(element, head[2]);
      target.append(element);
      i++;
    } else if (divider.test(line)) {
      target.append(document.createElement('hr'));
      i++;
    } else if (listLine.test(line)) {
      const block = list(lines, i, 0);
      target.append(block.element);
      i = block.end;
    } else if (codeFence.test(line)) {
      const fence = codeFence.exec(line)[1];
      const body = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) body.push(lines[i]);
      if (i < lines.length) i++;
      const pre = document.createElement('pre');
      pre.textContent = body.join('\n');
      target.append(pre);
    } else if (/^>\s?/.test(line) && depth < 5) {
      const body = [];
      for (; i < lines.length && /^>\s?/.test(lines[i]); i++) body.push(lines[i].replace(/^>\s?/, ''));
      const quote = document.createElement('blockquote');
      renderMarkdown(quote, body.join('\n'), depth + 1);
      target.append(quote);
    } else {
      let paragraph = line;
      i++;
      if (displayStart(line) >= 0 && !mathAt(paragraph, displayStart(line))) {
        while (i < lines.length && !mathAt(paragraph, displayStart(line))) paragraph += '\n' + lines[i++];
      } else if (displayStart(line) < 0) {
        while (i < lines.length && lines[i].trim() && !heading.test(lines[i]) && !listLine.test(lines[i]) &&
               !divider.test(lines[i]) && displayStart(lines[i]) < 0 && !codeFence.test(lines[i]) &&
               !/^>\s?/.test(lines[i])) paragraph += '\n' + lines[i++];
      }
      const element = document.createElement('p');
      inline(element, paragraph);
      target.append(element);
    }
    if (trackLines) target.lastElementChild.dataset.sourceLine = String(firstLine);
  }
  parent.replaceChildren(target);
}

export function findHits(source, query, includeMath) {
  if (!query) return [];
  const ranges = [...formattingMarkers(source), ...(includeMath ? [] : protectedMathRanges(source))];
  const hits = [];
  for (let i = source.indexOf(query); i >= 0; i = source.indexOf(query, i + query.length)) {
    const end = i + query.length;
    if (!ranges.some(math => math.start < end && math.end > i)) hits.push(i);
  }
  return hits;
}

