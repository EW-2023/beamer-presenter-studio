import { frameIdPattern, sectionIdPattern } from './presenter-identity.mjs';
import { codeFence } from '../web/script-syntax.js';

const heading = /^## ([^\r\n]+)\r?$/gm;
const legacyHeading = /^Frame ([1-9]\d*|@[\w:.-]{1,100}) [-\u2013\u2014] (.+)$/;
const scriptMarker = /^[ \t]*<!--[ \t]*presenter-script-id\b[^\r\n]*/gm;
const boundary = /^# [^\r\n]+\r?$/gm;
const trailingDivider = /\r?\n---[ \t]*\r?\n(?:\r?\n)*$/;

function structuralMarkdown(source) {
  let fence;
  return source.replace(/[^\r\n]+/g, line => {
    if (!fence) {
      fence = codeFence.exec(line)?.[1];
      return line;
    }
    if (line.trim().startsWith(fence)) fence = undefined;
    return ' '.repeat(line.length);
  });
}

export const hasScriptIds = source => /^[ \t]*<!--[ \t]*presenter-script-id\b/m.test(structuralMarkdown(source));

export function frameHeadingKey(id) {
  if (/^f(?:0[1-9]|[1-9]\d+)$/.test(id)) return id.slice(1).replace(/^0/, '');
  if (/^label:[\w:.-]{1,100}$/.test(id)) return '@' + id.slice(6);
  if (frameIdPattern.test(id)) return '@' + id;
  return null;
}

// Keep untouched chunks, including original line endings and Markdown metadata.
export function parseScript(source) {
  const structure = structuralMarkdown(source);
  const heads = [];
  const markers = new Set([...structure.matchAll(scriptMarker)].map(match => match.index));
  for (const match of structure.matchAll(heading)) {
    const index = match.index;
    let after = index + match[0].length;
    const legacy = legacyHeading.exec(match[1]);
    const marker = /^\n([ \t]*<!--[ \t]*presenter-script-id:[ \t]*(\S+)[ \t]+frame:[ \t]*(\S+)[ \t]*-->[ \t]*)\r?$/
      .exec(source.slice(after).split('\n', 2).join('\n'));
    let id;
    let sectionId;
    if (marker) {
      [, , sectionId, id] = marker;
      if (!sectionIdPattern.test(sectionId) || !frameIdPattern.test(id)) throw new Error('Invalid presenter script or frame ID in a script comment.');
      markers.delete(after + 1);
      after += marker[0].length;
    } else if (legacy) {
      id = legacy[1].startsWith('@') ? 'label:' + legacy[1].slice(1) : 'f' + legacy[1].padStart(2, '0');
    } else if (/^Frame\b/.test(match[1])) {
      throw new Error('Use "## Frame N - Title" or "## Frame @label - Title", or keep the script identity comment below the heading.');
    } else continue;
    if (source[after - 1] === '\r') after--;
    const [, title, planned] = /^(.+?)(?: \[(\d+:\d{2})\])?$/.exec(legacy?.[2] ?? match[1]);
    heads.push({ index, after, id, title, planned, sectionId });
  }
  if (markers.size) throw new Error('Place each presenter-script-id comment immediately after its script heading.');
  const boundaries = [...structure.matchAll(boundary)].map(({ index }) => index);
  const frames = {};
  const sectionIds = new Set();
  const parts = [];
  let cursor = 0;
  for (const [index, { id, title, planned, index: headingAt, after, sectionId }] of heads.entries()) {
    if (Object.hasOwn(frames, id)) throw new Error('More than one script section references frame ' + id + '.');
    if (sectionId && sectionIds.has(sectionId)) throw new Error('Duplicate script section ID ' + sectionId + '.');
    if (sectionId) sectionIds.add(sectionId);
    const limit = heads[index + 1]?.index ?? source.length;
    const end = boundaries.find(position => position > after && position < limit) ?? limit;
    const divider = trailingDivider.exec(structure.slice(after, end));
    const raw = source.slice(after, divider ? after + divider.index : end);
    const prefix = raw.match(/^(?:\r?\n)*/)[0];
    const blank = prefix.length === raw.length;
    const suffix = (raw.slice(prefix.length).match(/(?:\r?\n)*$/) ?? [''])[0];
    const start = blank ? after : after + prefix.length;
    const stop = blank ? after : after + raw.length - suffix.length;
    const newline = source.startsWith('\r\n', after) || source.slice(headingAt, after).includes('\r\n') ||
      raw.includes('\r\n') ? '\r\n' : '\n';
    parts.push(source.slice(cursor, start), { id, blank, newline });
    frames[id] = { title, planned: planned ?? '', body: source.slice(start, stop), ...(sectionId ? { sectionId } : {}) };
    cursor = stop;
  }
  parts.push(source.slice(cursor));
  if (!heads.length) throw new Error('No numbered or labelled "## Frame" sections were found.');
  const preface = source.slice(0, heads[0].index).replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
  const last = heads.at(-1).index;
  const afterword = boundaries.find(position => position > last);
  return { frames, parts, afterword, reference: [preface, afterword === undefined ? '' : source.slice(afterword)].filter(Boolean).join('\n\n') };
}

export function assembleScript(parsed, changes) {
  return parsed.parts.map(part => {
    if (typeof part === 'string') return part;
    const original = parsed.frames[part.id].body;
    if (!Object.hasOwn(changes, part.id)) return original;
    const replacement = changes[part.id].replace(/\r?\n/g, part.newline);
    if (part.blank && replacement) return part.newline.repeat(2) + replacement;
    return replacement;
  }).join('');
}
