import { createHash } from 'node:crypto';
import { mathAt } from '../web/script-syntax.js';
import { frameIdPattern } from './presenter-identity.mjs';

const whitespace = (source, at) => at + /^\s*/.exec(source.slice(at))[0].length;

function argument(source, start) {
  const closer = { '{': '}', '[': ']', '<': '>' }[source[start]];
  if (!closer) return null;
  const stack = [closer];
  for (let i = start + 1; i < source.length; i++) {
    const letter = source[i];
    if (letter === '\\') { i++; continue; }
    if (letter === stack.at(-1)) {
      stack.pop();
      if (!stack.length) return { value: source.slice(start + 1, i), end: i + 1 };
      continue;
    }
    if (letter === '{') stack.push('}');
    if (letter === '[' && stack.at(-1) === ']') stack.push(']');
  }
  throw new Error('Unbalanced ' + source[start] + ' argument in a Beamer declaration.');
}

const markerPrefix = /^[ \t]*%[ \t]*presenter-frame-id\b/;
const markerLine = /^[ \t]*%[ \t]*presenter-frame-id\b[^\r\n]*/gm;

export function stripComments(text, { preserveIds = false, mask = false } = {}) {
  // TeX consumes the line ending of a comment. An escaped percent is literal.
  return text.replace(/\\(?:[A-Za-z@]+|[^\r\n])|%[^\r\n]*(?:\r?\n|\r|$)/g,
    (token, index) => {
      if (!token.startsWith('%')) return token;
      if (preserveIds && markerPrefix.test(token)) {
        const lineStart = Math.max(text.lastIndexOf('\n', index - 1), text.lastIndexOf('\r', index - 1)) + 1;
        if (/[^ \t]/.test(text.slice(lineStart, index))) {
          throw new Error('Use a standalone presenter-frame-id comment immediately before its Beamer frame.');
        }
        return token;
      }
      if (mask) return token.replace(/[^\r\n]/g, ' ');
      // Keep a source annotation on its own line when removing an ordinary comment above it.
      if (preserveIds && markerPrefix.test(text.slice(index + token.length))) return token.match(/[\r\n]+$/)?.[0] ?? '';
      return '';
    });
}

export function frameLineOffsets(text) {
  const source = stripComments(text, { mask: true });
  return [...source.matchAll(/^[ \t]*\\begin\s*\{frame\}/gm)].map(match => match.index);
}

export const hasFrameIds = text => /^[ \t]*%[ \t]*presenter-frame-id\b/m.test(text);

const accents = { "'": '\u0301', '`': '\u0300', '"': '\u0308', '^': '\u0302', '~': '\u0303',
  '=': '\u0304', '.': '\u0307', c: '\u0327', v: '\u030c', u: '\u0306', H: '\u030b', r: '\u030a' };
const symbols = { '&': '&', '#': '#', '%': '%', _: '_', '{': '{', '}': '}', '$': '\\$', ' ': ' ',
  '\\': ' ', LaTeX: 'LaTeX', TeX: 'TeX', ae: 'æ', AE: 'Æ', o: 'ø', O: 'Ø', ss: 'ß', i: 'ı', j: 'ȷ' };
const wrappers = new Set(['texorpdfstring', 'textbf', 'textit', 'emph', 'textnormal', 'textsf', 'texttt',
  'textup', 'textsc', 'mbox', 'MakeUppercase', 'MakeLowercase']);
const titleStyles = { textbf: 'b', textit: 'i', emph: 'i' };

function readTitle(text, formatted, depth = 0) {
  if (depth > 16) return '';
  let result = '';
  for (let i = 0; i < text.length;) {
    const math = mathAt(text, i);
    if (math) {
      result += text.slice(i, math.end).replace(/\s*\r?\n\s*/g, ' ');
      i = math.end;
      continue;
    }
    if (text[i] === '{') {
      const group = argument(text, i);
      result += readTitle(group.value, formatted, depth + 1);
      i = group.end;
      continue;
    }
    const control = /^\\([A-Za-z@]+|.)/.exec(text.slice(i));
    if (!control) {
      if (text.startsWith('---', i)) { result += '\u2014'; i += 3; }
      else if (text.startsWith('--', i)) { result += '\u2013'; i += 2; }
      else { result += text[i] === '~' ? ' ' : text[i]; i++; }
      continue;
    }
    const name = control[1];
    i += control[0].length;
    if (Object.hasOwn(symbols, name)) {
      result += symbols[name];
      if (/^[A-Za-z]+$/.test(name)) i = whitespace(text, i);
      continue;
    }
    const start = whitespace(text, i);
    const value = text[start] === '{' ? argument(text, start) : null;
    if (Object.hasOwn(accents, name)) {
      const base = value ? readTitle(value.value, false, depth + 1) : text[start] ?? '';
      result += (base + accents[name]).normalize('NFC');
      i = value?.end ?? start + 1;
    } else if (value && wrappers.has(name)) {
      const caseChange = name === 'MakeUppercase' || name === 'MakeLowercase';
      const content = readTitle(value.value, formatted && !caseChange, depth + 1);
      if (formatted && Object.hasOwn(titleStyles, name)) result += '<fmt ' + titleStyles[name] + '=1>' + content + '</fmt>';
      else if (name === 'MakeUppercase') result += content.toUpperCase();
      else if (name === 'MakeLowercase') result += content.toLowerCase();
      else result += content;
      i = value.end;
      if (name === 'texorpdfstring' && text[whitespace(text, i)] === '{') i = argument(text, whitespace(text, i)).end;
    } else result += control[0];
  }
  return result.replace(/\s+/g, ' ');
}

export const titleText = text => readTitle(text, false).trim();
export const titleMarkup = text => readTitle(text, true).trim();

function declaration(source, at) {
  let end = whitespace(source, at);
  if (source[end] === '*') end = whitespace(source, end + 1);
  const options = [];
  while (source[end] === '<' || source[end] === '[') {
    const option = argument(source, end);
    if (source[end] === '[') options.push(option.value);
    end = whitespace(source, option.end);
  }
  return { end, options };
}

function frameContent(body) {
  const declarations = /\\(?:[A-Za-z@]+|[^\r\n])|[{}]/g;
  let depth = 0;
  let title;
  let subtitle;
  let content = '';
  let from = 0;
  for (const match of body.matchAll(declarations)) {
    if (match.index < from) continue;
    const token = match[0];
    if (token === '{') depth++;
    if (token === '}') depth--;
    if (depth || (token !== '\\frametitle' && token !== '\\framesubtitle')) continue;
    const value = argument(body, declaration(body, match.index + token.length).end);
    if (!value) continue;
    if (token === '\\frametitle') title = value.value.trim();
    else subtitle = value.value.trim();
    content += body.slice(from, match.index);
    from = value.end;
  }
  return { title, subtitle, content: content + body.slice(from) };
}

const digest = value => createHash('sha256').update(value.replace(/\s+/g, ' ').trim()).digest('hex');

export function sourceFrames(text) {
  const source = stripComments(text, { preserveIds: true });
  const titlepage = /\\title\b/g.exec(source);
  const documentTitle = titlepage ? argument(source, declaration(source, titlepage.index + titlepage[0].length).end)?.value : '';
  const subtitlepage = /\\subtitle\b/g.exec(source);
  const documentSubtitle = subtitlepage ? argument(source, declaration(source, subtitlepage.index + subtitlepage[0].length).end)?.value : '';
  const matches = /\\(?:section\b|begin\s*\{frame\})/g;
  const markers = [...source.matchAll(markerLine)];
  let markerIndex = 0;
  let section = '';
  const frames = [];
  for (let match; (match = matches.exec(source));) {
    const { end, options } = declaration(source, matches.lastIndex);
    if (match[0] === '\\section') {
      if (source[end] !== '{') continue;
      const group = argument(source, end);
      section = group.value.trim();
      matches.lastIndex = group.end;
      continue;
    }
    let sourceId = '';
    const marker = markers[markerIndex];
    if (marker && marker.index < match.index) {
      const parsed = /^[ \t]*%[ \t]*presenter-frame-id:[ \t]*(\S+)[ \t]*$/.exec(marker[0]);
      if (!parsed || !frameIdPattern.test(parsed[1]) ||
          source.slice(marker.index + marker[0].length, match.index).trim()) {
        throw new Error('Place one valid presenter-frame-id comment immediately before its Beamer frame.');
      }
      sourceId = parsed[1];
      markerIndex++;
    }
    const close = /\\end\s*\{frame\}/g;
    close.lastIndex = end;
    const closing = close.exec(source);
    if (!closing) throw new Error('A Beamer frame is missing its end.');
    matches.lastIndex = close.lastIndex;
    const body = source.slice(end, closing.index);
    const title = body[0] === '{' ? argument(body, 0) : null;
    const rest = title ? body.slice(title.end) : body;
    const subtitleAt = whitespace(rest, 0);
    const subtitle = title && rest[subtitleAt] === '{' ? argument(rest, subtitleAt) : null;
    const parsed = frameContent(subtitle ? rest.slice(subtitle.end) : rest);
    const isTitlepage = /\\titlepage\b/.test(parsed.content);
    const isSectionpage = /\\(?:sectionpage|insertsectionhead)\b/.test(parsed.content);
    const label = options.join(',').match(/(?:^|,)\s*label\s*=\s*\{?([\w:.-]{1,100})\}?\s*(?:,|$)/)?.[1] ?? '';
    frames.push({
      title: parsed.title ?? title?.value.trim() ?? (isTitlepage ? documentTitle : isSectionpage ? section : '') ?? '',
      subtitle: parsed.subtitle ?? subtitle?.value.trim() ?? (isTitlepage ? documentSubtitle : '') ?? '',
      ...(sourceId ? { sourceId } : {}), label, section, body: digest(parsed.content), previousBody: digest(frameContent(rest).content),
      terms: [...new Set((parsed.content.replace(/\\[A-Za-z@]+/g, ' ').toLowerCase().match(/[\p{L}][\p{L}\p{N}-]{2,}/gu) ?? [])
        .map(word => digest(word).slice(0, 12)))].slice(0, 200),
    });
  }
  if (markerIndex !== markers.length) throw new Error('A presenter-frame-id comment has no Beamer frame.');
  return frames;
}
