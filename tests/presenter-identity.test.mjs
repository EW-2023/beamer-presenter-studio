import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boundFrames, titleText, titleMarkup } from '../tools/deck.mjs';
import { parseScript, assembleScript } from '../tools/script-format.mjs';
import { validateScriptLinks } from '../tools/presenter-identity.mjs';

const a = 'f-alpha';
const b = 'f-beta';
const s1 = 's-00000000-0000-4000-8000-000000000001';
const s2 = 's-00000000-0000-4000-8000-000000000002';
const frame = (id, title, body = 'Visible slide.') => String.raw`% presenter-frame-id: ${id}
\begin{frame}{${title}}
${body}
\end{frame}
`;
const section = (heading, id, owner, body) => `## ${heading}\r\n<!-- presenter-script-id: ${id} frame: ${owner} -->\r\n\r\n${body}\r\n\r\n`;
const first = section('Frame 1 - Original title [1:20]', s1, a, 'Original script with $v_F$.');
const second = section('Frame 2 - Other title [0:30]', s2, b, 'Independent script.');
const scripts = parseScript(first + second).frames;
const source = frame(a, 'First') + frame(b, 'Second');
const deck = boundFrames(source, [], null, scripts);

test('source comments bind script sections through complete title, body, heading and position edits', () => {
  const edited = parseScript(second + section('Revised heading [1:20]', s1, a, 'Edited script with $v_F$.'));
  const latex = String.raw`A \textit{formatted} title \& $\mathbbm{1}_A$ --- and $v_F$`;
  const revised = boundFrames(frame(b, latex) + frame(a, latex, 'A completely rewritten body.'), [], deck, edited.frames);
  assert.deepEqual(revised.frames.map(({ id, scriptId }) => [id, scriptId]), [[b, s2], [a, s1]]);
  assert.equal(edited.frames[a].planned, '1:20');
  assert.equal(edited.frames[a].body, 'Edited script with $v_F$.');
  assert.equal(titleText(latex), String.raw`A formatted title & $\mathbbm{1}_A$ — and $v_F$`);
  assert.match(titleMarkup(latex), /<fmt i=1>formatted<\/fmt>/);
  assert.equal(assembleScript(edited, {}), second + section('Revised heading [1:20]', s1, a, 'Edited script with $v_F$.'));
  const saved = parseScript(assembleScript(edited, { [a]: 'Saved replacement.' }));
  assert.equal(saved.frames[a].sectionId, s1);
  assert.equal(saved.frames[a].body, 'Saved replacement.');
});

test('duplicate or missing IDs and reassigned script sections fail without guessing', () => {
  assert.throws(() => boundFrames(source + frame(a, 'Copy'), [], deck, scripts), /Duplicate presenter frame ID/);
  assert.throws(() => boundFrames(source.replace('% presenter-frame-id: ' + a + '\n', ''), [], deck, scripts), /lacks a persistent ID/);
  assert.throws(() => boundFrames(source.replace(/^% presenter-frame-id:.*\n/gm, ''), [], null, scripts),
    /lacks a persistent ID/);
  assert.throws(() => parseScript(first + second.replace(s2, s1)), /Duplicate script section ID/);
  assert.throws(() => parseScript(first + second.replace(b, a)), /More than one script section/);
  assert.throws(() => validateScriptLinks(parseScript(second).frames, deck), /established script reference/);
  assert.throws(() => boundFrames(frame('f-new', 'Replacement') + frame(b, 'Second'), [], deck,
    parseScript(first.replace(a, 'f-new') + second).frames), /belongs to frame/);
  const reduced = boundFrames(frame(b, 'Second') + frame('f-new', 'New without script'), [], deck, scripts);
  assert.deepEqual(reduced.frames.map(({ id, scriptId }) => [id, scriptId]), [[b, s2], ['f-new', undefined]]);
  assert.ok(reduced.identities.some(({ id, scriptId }) => id === a && scriptId === s1));
  const renamedOrphan = parseScript(first.replace(s1, 's-00000000-0000-4000-8000-000000000003') + second);
  assert.throws(() => validateScriptLinks(renamedOrphan.frames, reduced, true), /established script reference/);
  validateScriptLinks(parseScript(second).frames, reduced, true);
  const restored = boundFrames(frame('f-new', 'New without script') + source, [], reduced, scripts);
  assert.deepEqual(restored.frames.map(({ id, scriptId }) => [id, scriptId]), [['f-new', undefined], [a, s1], [b, s2]]);
});

test('frame IDs are standalone TeX comments between ordinary comments and the frame', () => {
  assert.throws(() => boundFrames(String.raw`\section{Introduction} % presenter-frame-id: f-alpha
\begin{frame}{First}Visible content.\end{frame}
`, [], null, scripts), /standalone.*presenter-frame-id/);
  const complete = boundFrames(String.raw`\section{Introduction}% an inline explanation
  % presenter-frame-id: f-alpha
  % an ordinary comment between the annotation and the frame
  \begin{frame}{First}Visible content.\end{frame}
`, [], null, scripts);
  assert.equal(complete.frames[0].id, a);
  assert.equal(complete.frames[0].scriptId, s1);
});

test('title formatting keeps the visible spaces inside TeX text groups', () => {
  const title = String.raw`Grouped\textit{ spacing }with $v_F$`;
  assert.equal(titleText(title), String.raw`Grouped spacing with $v_F$`);
  assert.equal(titleMarkup(title), String.raw`Grouped<fmt i=1> spacing </fmt>with $v_F$`);
});

test('saving a genuinely empty section keeps adjacent associations and CRLF', () => {
  const blank = section('Authored empty section [1:20]', s1, a, '').replace(/\r\n\r\n$/, '');
  const original = blank + second;
  const parsed = parseScript(original);
  assert.equal(parsed.frames[a].body, '');
  assert.equal(assembleScript(parsed, {}), original);
  assert.equal(assembleScript(parsed, { [a]: '' }), original);

  const body = 'The first speaking line.\r\nThe second line keeps $v_F$.';
  const saved = assembleScript(parsed, { [a]: body.replace(/\r\n/g, '\n') });
  assert.equal(saved, section('Authored empty section [1:20]', s1, a, body) + second);
  const revised = parseScript(saved);
  assert.deepEqual(revised.frames[a], { ...parsed.frames[a], body });
  assert.deepEqual(revised.frames[b], parsed.frames[b]);
  validateScriptLinks(revised.frames, deck, true);
});

test('Markdown frame headings and association comments inside fenced examples stay literal', () => {
  const example = ['Example source.', '', '~~~markdown', '# A literal heading',
    '## Frame 1 — A literal heading', '<!-- presenter-script-id: a literal comment -->',
    '---', '~~~', '', 'More spoken text.'].join('\r\n');
  const original = section('Authored first heading [1:20]', s1, a, example) + second;
  const parsed = parseScript(original);
  assert.equal(parsed.frames[a].body, example);
  assert.deepEqual(parsed.frames[b], scripts[b]);
  assert.equal(parsed.reference, '');
  assert.equal(assembleScript(parsed, {}), original);
  validateScriptLinks(parsed.frames, deck, true);
});
