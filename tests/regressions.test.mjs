import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { boundFrames, sourceFrames, titleMarkup, titleText } from '../tools/deck.mjs';
import { assembleScript, parseScript } from '../tools/script-format.mjs';
import { PreparationDocument, ScriptDocument } from '../web/documents.js';
import { exportPage, vectorPage } from '../tools/slide-export.mjs';
import katex from '../web/bbm.js';
import { mathRanges } from '../web/script-syntax.js';
import { analyse, applySuggestion, defaults, proseRanges } from '../web/language-rules.js';

test('preparation tracks reverted notes, questions and edits during a save against the correct baseline', async () => {
  let finish;
  const prep = new PreparationDocument('notes', (_, payload) => new Promise(resolve => {
    finish = () => resolve({ revision: 'two', content: payload.content });
  }), () => {});
  const original = { frames: { f01: { annotation: '', private: 'A', pronunciation: '' } },
    questions: [{ id: 'question1', question: 'Why?', answer: 'Because.' }] };
  prep.accept({ revision: 'one', content: original }, false);
  prep.note('f02', 'annotation', 'temporary');
  assert.ok(prep.dirty);
  prep.note('f02', 'annotation', '');
  assert.ok(!prep.dirty);
  prep.data.questions[0].answer = 'New';
  assert.ok(prep.dirty);
  prep.data.questions[0].answer = 'Because.';
  assert.ok(!prep.dirty);
  prep.note('f01', 'private', 'B');
  const saving = prep.save();
  prep.note('f01', 'private', 'A');
  finish();
  assert.ok(await saving);
  assert.equal(prep.original.frames.f01.private, 'B');
  assert.equal(prep.notes('f01').private, 'A');
  assert.ok(prep.dirty);
  prep.note('f01', 'private', 'B');
  assert.ok(!prep.dirty);
  prep.accept({ revision: 'three', content: original }, true);
  assert.ok(prep.dirty);
  prep.accept({ revision: 'three', content: original }, false);
  assert.ok(!prep.dirty);
});

test('each migration guide prompt link leads to one copyable block with documented fields', async () => {
  const guide = await readFile(new URL('../AI_Setup_and_Migration_Guide.md', import.meta.url), 'utf8');
  const links = new Set([...guide.matchAll(/\(#(prompt-\d+)\)/g)].map(match => match[1]));
  const [instructions, ...sections] = guide.split(/<a name="(?=prompt-\d+")/);
  assert.ok(sections.length >= 5);
  assert.equal(links.size, sections.length);
  for (const section of sections) {
    const anchor = section.split('"', 1)[0];
    assert.ok(links.delete(anchor), anchor);
    const blocks = [...section.matchAll(/^~~~text\r?\n([\s\S]*?)^~~~\r?$/gm)];
    assert.equal(blocks.length, 1, anchor);
    const fields = blocks[0][1].match(/\[[A-Z _,]+\]/g);
    assert.ok(fields?.length, anchor);
    for (const field of fields) assert.ok(instructions.includes('| `' + field + '` |'), field);
  }
});

const tex = String.raw;
const frame = (name, body) => tex`\begin{frame}{${name}}
${body}
\end{frame}`;
const binding = [{ id: 'f01', title: 'Original title' }, { id: 'f02', title: 'Other title' }];
const script = '## Frame 1 - Original title [0:30]\r\n\r\nOriginal speaking words.\r\n\r\n' +
  '## Frame 2 - Other title\r\n\r\nOther speaking words.\r\n';
const scriptFrames = parseScript(script).frames;

test('renamed numbered frames keep script across six rebuilds and reorder by body, even with duplicate titles', () => {
  const body = 'An independent example retains a distinctive proof.';
  const another = 'A different example features unique geometric constructions.';
  let deck = boundFrames(frame('Original title', body) + frame('Other title', another), binding, null, scriptFrames);
  assert.deepEqual(deck.frames.map(f => f.id), ['f01', 'f02']);
  for (const title of [tex`Representations of $\mathrm{GL}_2(F)$`, tex`The Normalised Valuation $v_F$`,
    tex`The Weil Group $W_F$`, tex`$\ell$-adic Representations`, tex`The Field $\overline{\mathbb{Q}}_{\ell}$`,
    tex`The Characteristic Function $\mathbbm{1}_A$`]) {
    deck = boundFrames(frame(title, body) + frame(title, another), binding, deck, scriptFrames);
    assert.equal(deck.frames[0].title, title);
    assert.deepEqual(deck.frames.map(f => f.id), ['f01', 'f02']);
    assert.equal(scriptFrames[deck.frames[0].id].body, 'Original speaking words.');
  }
  deck = boundFrames(frame('Same title', another) + frame('Same title', body), binding, deck, scriptFrames);
  assert.deepEqual(deck.frames.map(f => f.id), ['f02', 'f01']);
  assert.equal(assembleScript(parseScript(script), {}), script);
});

test('nested short titles, comments, escaped text, accented Unicode and labelled frames', () => {
  const parsed = sourceFrames(tex`\title{Document}\subtitle{Sub}
\section[Short]{Overview}
\begin{frame}[label={stable}, fragile]{Old title}{Old subtitle}
\frametitle<1->[Short {with ]} argument]{New \texorpdfstring{$\mathbbm{1}_A$}{indicator}%
  of B \& C \emph{over} \'{e}}
\framesubtitle{Unicode – Réduction}
\textbf{\frametitle{An inner command}}
\end{frame}
\begin{frame}\titlepage\end{frame}`);
  assert.equal(parsed[0].label, 'stable');
  assert.equal(parsed[0].subtitle, 'Unicode – Réduction');
  assert.equal(parsed[0].section, 'Overview');
  assert.equal(titleText(parsed[0].title), tex`New $\mathbbm{1}_A$ of B & C over é`);
  assert.equal(parsed[1].title, 'Document');
  assert.equal(parsed[1].subtitle, 'Sub');
});

test('a replacement reusing a title cannot acquire a removed frame’s script', () => {
  const original = boundFrames(frame('Original title', 'Old mathematical proof with groups and centres.'), binding, null, scriptFrames);
  const replacement = boundFrames(frame('Original title', 'A totally different construction.'), binding, original, scriptFrames);
  assert.notEqual(replacement.frames[0].id, 'f01');
  assert.ok(replacement.identities.some(identity => identity.id === 'f01'));
  const restore = boundFrames(frame('Renamed', 'Old mathematical proof with groups and centres.'), binding, replacement, scriptFrames);
  assert.equal(restore.frames[0].id, 'f01');
});

test('verified recovery restores the original script ID without changing its heading', () => {
  const earlier = boundFrames(frame('Original title', 'A short old proof.'), binding, null, scriptFrames);
  const revisedTitle = tex`A revised \textit{frame title} --- with $v_F$`;
  const revised = frame(revisedTitle, 'A fully revised proof with different mathematical arguments.');
  const unmatched = boundFrames(revised, binding, earlier, scriptFrames);
  assert.match(unmatched.frames[0].id, /^u/);
  const confirmed = [{ ...binding[0], confirmedBody: sourceFrames(revised)[0].body }];
  const repaired = boundFrames(revised, confirmed, unmatched, scriptFrames);
  assert.equal(repaired.frames[0].id, 'f01');
  assert.equal(scriptFrames[repaired.frames[0].id].planned, '0:30');
  assert.equal(titleMarkup(revisedTitle), 'A revised <fmt i=1>frame title</fmt> \u2014 with $v_F$');
  assert.equal(titleText(revisedTitle), 'A revised frame title \u2014 with $v_F$');
  assert.equal(assembleScript(parseScript(script), {}), script);
  assert.ok(boundFrames(revised + revised, confirmed, unmatched, scriptFrames)
    .frames.every(entry => entry.id !== 'f01'));
});

test('a retitled and lightly edited body retains its ID between two unchanged frames', () => {
  const left = frame('Left neighbour', 'A unique preliminary construction.');
  const right = frame('Right neighbour', 'An unrelated closing calculation.');
  const body = 'A distinctive argument uses compact subgroups, smooth representations and invariant operators.';
  const legacy = [{ id: 'f11', title: 'Left neighbour' }, { id: 'f12', title: 'Original' },
    { id: 'f13', title: 'Right neighbour' }];
  const old = boundFrames(left + frame('Original', body) + right, legacy, null);
  const changed = frame('Revised', body.replace('compact', 'open'));
  assert.equal(boundFrames(left + changed + right, legacy, old).frames[1].id, 'f12');
  assert.notEqual(boundFrames(changed + left + right, legacy, old).frames[0].id, 'f12');
});

test('explicit label introduction can retain a numbered script when the body agrees', () => {
  const old = boundFrames(frame('Original title', 'Distinct body.'), binding, null, scriptFrames);
  const edited = boundFrames(tex`\begin{frame}[label=stable]{New title}Distinct body.\end{frame}`, binding, old, scriptFrames);
  assert.equal(edited.frames[0].id, 'f01');
  const moved = boundFrames(tex`\begin{frame}[label=stable]{Other}Changed body.\end{frame}`, binding, edited, scriptFrames);
  assert.equal(moved.frames[0].id, 'f01');
});

test('genuine BBM fonts supply ordinary, script and scriptscript glyphs', async () => {
  assert.equal(katex.version, '0.18.10');
  const mixed = katex.renderToString(tex`\mathbbm{1}_A+
\dfrac{\mathbbm{1}_B}{\mu(B)}+
\mathbbm{1}^{\mathbbm{1}_{\mathbbm{1}}}+v_F+\overline{\mathbb{Q}}_{\ell}`);
  assert.match(mixed, /class="mord studio-bbm10">1<\/span>/);
  assert.match(mixed, /studio-bbm7/);
  assert.match(mixed, /studio-bbm5/);
  assert.match(mixed, /<mi mathvariant="double-struck">1<\/mi>/);
  for (const font of ['bbm10', 'bbm7', 'bbm5', 'bbmss10', 'bbmtt10']) {
    const bytes = await readFile(new URL('../web/vendor/fonts/' + font + '.woff2', import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString(), 'wOF2');
  }
});

test('inline, display and soft-wrapped BBM syntax round-trip', () => {
  const samples = [tex`\(\mathbbm{1}\)`, tex`$\mathbbm{1}$`, tex`\[
\mathbbm{1}_A(x)
\]`, tex`$$
\mathbbm{1}_A(x)
$$`, tex`$\mathbbm{1}_{A\cap B}
= \mathbbm{1}_A\mathbbm{1}_B$`];
  for (const source of samples) {
    const [math] = mathRanges(source);
    assert.equal(math.end, source.length);
    assert.match(katex.renderToString(math.tex, { displayMode: math.display }), /studio-bbm10/);
  }
  assert.equal(mathRanges(tex`\$\mathbbm{1}\$`).length, 0);
});

const words = new Set((await readFile(new URL('../web/vendor/spelling-words.txt', import.meta.url), 'utf8')).trim().split('\n'));
test('default settings distinguish dialect, grammar, punctuation and opt-in wording', () => {
  assert.deepEqual(defaults, { locale: 'en-GB', spelling: true, grammar: true, punctuation: true,
    style: false, liveSpelling: true, liveGrammar: true, livePunctuation: true, automatic: false, suppressLive: true, indicators: true });
  const source = 'The color and behavior of the theoretic centre. It have an unique form ; in order to check teh answer.';
  const results = analyse(source, defaults, words);
  assert.ok(results.some(i => i.original === 'color' && i.suggestions.includes('colour')));
  assert.ok(results.some(i => i.original === 'behavior' && i.suggestions.includes('behaviour')));
  assert.ok(results.some(i => i.original === 'have' && i.suggestions.includes('has')));
  assert.ok(results.some(i => i.original === 'an' && i.suggestions.includes('a')));
  assert.ok(results.some(i => i.rule === 'space-before-punctuation'));
  assert.ok(!results.some(i => i.category === 'style'));
  const us = analyse(source, { ...defaults, locale: 'en-US', style: true }, words, new Set(['teh']));
  assert.ok(us.some(i => i.original === 'centre' && i.suggestions.includes('center')));
  assert.ok(us.some(i => i.category === 'style'));
  assert.ok(!us.some(i => i.original === 'teh'));
  assert.deepEqual(analyse('Normalised characterise organisation behaviour colour centre uniformiser.', defaults, words), []);
});

test('math, code, identifiers and formatting survive single replacements and undo/redo', () => {
  const body = tex`😀 <fmt b=1>It have **teh** form $\mathbbm{1}_A$ and teh $\mathrm{GL}_2(F)$</fmt>.
\(v_F\) \custom{teh {wer3e}} https://example.com/teh label:teh v_F C:\\users\\teh\file.tex
\begin{equation}
\dfrac{v_F(x)}{v_F(y)} + teh
\end{equation}
` + '\n~~~js\nconst teh = "teh";\n~~~\n';
  const issues = analyse(body, defaults, words);
  assert.equal(issues.filter(i => i.original.toLowerCase() === 'teh').length, 2);
  const issue = issues.find(i => i.original === 'teh');
  const edited = applySuggestion(body, issue, 'the');
  assert.match(edited, /\*\*the\*\*/);
  assert.equal(applySuggestion(edited, issue, 'the'), null);
  const opaque = source => {
    let i = 0;
    let text = '';
    for (const range of proseRanges(source)) { text += source.slice(i, range.start); i = range.end; }
    return text + source.slice(i);
  };
  assert.equal(opaque(body), opaque(edited));
  const forged = { start: body.indexOf('mathbbm'), end: body.indexOf('mathbbm') + 7,
    original: 'mathbbm', suggestions: ['the'] };
  assert.equal(applySuggestion(body, forged, 'the'), null);
  const document = new ScriptDocument('script', null, () => {});
  document.accept({ revision: 'a', frames: { f01: { body } }, reference: '' }, false);
  document.record('f01', { value: body, start: 0, end: 0 });
  document.update('f01', edited);
  assert.ok(document.dirty);
  assert.equal(document.navigateHistory('f01', { value: edited, start: 0, end: 0 }, 'undo').value, body);
  assert.equal(document.navigateHistory('f01', { value: body, start: 0, end: 0 }, 'redo').value, edited);
});

test('legacy bitmap glyphs trigger a safer slide export', () => {
  const svg = '<svg viewBox="0 0 453.543 255.118"><defs>';
  const pixel = '<symbol><g transform="matrix(1,0,0,1,0,0)"><rect x="1" y="1"/></g></symbol>';
  assert.deepEqual(vectorPage(svg + pixel + '</defs></svg>'), { size: [453.543, 255.118], unsafeBitmap: true });
  const bitmap = '<symbol><image href="data:image/png;base64,AAAA"/></symbol>';
  assert.deepEqual(vectorPage(svg + bitmap + '</defs></svg>'), { size: [453.543, 255.118], unsafeBitmap: false });
  assert.equal(vectorPage(svg + '<image href="https://example.invalid/image.png"/></defs></svg>'), null);
});

test('a slide too large for the asset endpoint falls back to a servable compiled image', async t => {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'studio-svg-limit-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const limit = 16 * 1024 * 1024;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAASUVORK5CYII=', 'base64');
  const calls = [];
  const tool = async (command, args, cwd) => {
    assert.equal(command, 'pdftocairo');
    calls.push(args[0]);
    const output = join(cwd, args.at(-1));
    if (args[0] === '-svg') {
      await writeFile(output, Buffer.concat([Buffer.from('<svg viewBox="0 0 200 100"><!--'),
        Buffer.alloc(limit, 32), Buffer.from('--></svg>')]));
    } else await writeFile(output + '.png', png);
  };
  const rendered = await exportPage(tool, folder, 1);
  assert.deepEqual(calls, ['-svg', '-png']);
  assert.deepEqual(rendered.size, [200, 100]);
  assert.ok(rendered.bytes.length < limit);
  assert.ok(rendered.bytes.toString('utf8').includes(png.toString('base64')));
});

test('an SVG converter crash uses verified PDF geometry for the raster fallback', async t => {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'studio-pdf-fallback-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const calls = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAASUVORK5CYII=', 'base64');
  const tool = async (command, args, cwd) => {
    calls.push([command, args[0]]);
    if (command === 'pdftotext') return { stdout: '<page width="453.543307" height="255.118110">' };
    if (args[0] === '-svg') throw new Error('The vector converter exited with an error.');
    assert.equal(args[0], '-png');
    await writeFile(join(cwd, args.at(-1) + '.png'), png);
  };
  const rendered = await exportPage(tool, folder, 1);
  assert.deepEqual(calls, [['pdftocairo', '-svg'], ['pdftotext', '-f'], ['pdftocairo', '-png']]);
  assert.deepEqual(rendered.size, [453.543307, 255.118110]);
  assert.match(rendered.bytes.toString(), /viewBox="0 0 453\.543307 255\.11811"/);
  assert.ok(rendered.bytes.toString().includes(png.toString('base64')));
});
