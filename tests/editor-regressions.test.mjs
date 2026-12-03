import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ScriptDocument } from '../web/documents.js';
import { selectedFormatting } from '../web/formatting.js';
import { analyse, applySuggestion } from '../web/language-rules.js';
import { findHits } from '../web/markdown.js';
import { mathRanges } from '../web/script-syntax.js';

const tex = String.raw;

test('inline TeX delimiters render and protect expressions with inner whitespace', () => {
  const source = tex`Write \( \mathbbm{1}_{A} \) and $v_{F'}$.`;
  assert.deepEqual(mathRanges(source).map(({ tex }) => tex), [tex` \mathbbm{1}_{A} `, tex`v_{F'}`]);
  assert.ok(selectedFormatting(source, source.indexOf('mathbbm'), source.indexOf('mathbbm') + 7).issue);
  assert.deepEqual(findHits(source, 'mathbbm', false), []);
});

test('find and replace protects undelimited LaTeX commands and nested arguments by default', () => {
  const source = tex`alpha, \alpha, \operatorname{alpha_{\mathrm{alpha}}} and alpha.`;
  assert.deepEqual(findHits(source, 'alpha', false), [0, source.lastIndexOf('alpha')]);
  assert.equal(findHits(source, 'alpha', true).length, 5);
});

test('formatting blocks changes inside a raw TeX command but allows adjacent prose', () => {
  const source = tex`Words before \alpha and \operatorname{Hom_G(V,W)} words after.`;
  const alpha = source.indexOf('alpha');
  const hom = source.indexOf('Hom');
  assert.ok(selectedFormatting(source, alpha, alpha + 5).issue);
  assert.ok(selectedFormatting(source, hom, hom + 3).issue);
  assert.equal(selectedFormatting(source, 0, 'Words before'.length).issue, '');
});

test('language review resumes after an ordinary dollar price', () => {
  const source = 'The quote is $45. We will now discuss discuss the construction.';
  const [issue] = analyse(source);
  assert.equal(issue?.rule, 'repeated-word');
  assert.equal(applySuggestion(source, issue, 'discuss'), 'The quote is $45. We will now discuss the construction.');
});

test('agreement corrections cross inline formatting and keep every formatting marker', () => {
  const source = 'The **representations** <fmt z=2>is</fmt> irreducible.';
  const [issue] = analyse(source);
  assert.equal(issue?.rule, 'agreement-plural-noun');
  assert.equal(issue.start, source.indexOf('>is') + 1);
  assert.equal(applySuggestion(source, issue, 'are'), 'The **representations** <fmt z=2>are</fmt> irreducible.');
});

test('a manual edit that resolves an external conflict clears the review state', () => {
  const data = (revision, body) => ({ revision, frames: { f01: { body } }, reference: '' });
  const script = new ScriptDocument('script', null, () => {});
  script.accept(data('before', 'Original.'));
  script.update('f01', 'Unsaved draft.');
  script.reconcile(data('after', 'Disk version.'));
  assert.equal(script.external, 'after');
  script.update('f01', 'Disk version.');
  assert.equal(script.dirty, false);
  assert.equal(script.external, '');
  assert.equal(script.conflicts.size, 0);
});
