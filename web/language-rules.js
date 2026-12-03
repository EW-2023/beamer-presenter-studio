import { codeAt, dollarPriceAt, escaped, formattingMarkers, inlinePieces, latexCommandEnd, latexGroupEnd, mathAt } from './script-syntax.js';

export const defaults = Object.freeze({
  locale: 'en-GB', spelling: true, grammar: true, punctuation: true, style: false,
  liveSpelling: true, liveGrammar: true, livePunctuation: true, automatic: false, suppressLive: true, indicators: true,
});

const academic = new Set(('admissibility archimedean bernstein bijection bijections bijective categorical ' +
  'characteristic contragredient contragredients cuspidal deligne endomorphism endomorphisms equicharacteristic ' +
  'frobenius functor functorial functoriality galois intertwiner intertwiners isotypic jacquet langlands ' +
  'nonarchimedean parametrisation parametrisations parametrization parametrizations quasicharacter ' +
  'rectifier semisimple semisimplicity semisimplification supercuspidal supercuspidals surjection surjective ' +
  'tate unramified ultrametric uniformiser uniformizer weil whittaker').split(' '));
const gb = new Map();
const us = new Map();
for (const [british, american, endings] of [
  ['normalis', 'normaliz', ['e','ed','es','ing','ation','ations']],
  ['characteris', 'characteriz', ['e','ed','es','ing','ation','ations']],
  ['organis', 'organiz', ['e','ed','es','ing','ation','ations','er','ers']],
  ['generalis', 'generaliz', ['e','ed','es','ing','ation','ations']],
  ['recognis','recogniz',['e','ed','es','ing','able']],
  ['realis', 'realiz', ['e','ed','es','ing','ation']],
  ['colour','color',['','s','ed','ing','ful']],
  ['behaviour','behavior',['','s','al']], ['centre','center',['','s','d']],
  ['uniformiser','uniformizer',['','s']], ['analyse','analyze',['','s','d']],
  ['analysing','analyzing',['']], ['modelling','modeling',['']], ['labelled','labeled',['']],
  ['labelling','labeling',['']], ['cancelled','canceled',['']], ['travelling','traveling',['']],
  ['favour','favor',['','s','ed','ing','ite','ites','able']], ['neighbour','neighbor',['','s','hood']],
  ['theatre','theater',['','s']], ['litre','liter',['','s']],
  ['metre','meter',['','s']], ['defence','defense',['','s']], ['offence','offense',['','s']],
  ['grey','gray',['']], ['aluminium','aluminum',['']], ['catalogue','catalog',['','s']],
]) {
  for (const suffix of endings) {
    gb.set(american + suffix, british + suffix);
    us.set(british + suffix, american + suffix);
  }
}

export const normaliseWord = word => word.toLowerCase().normalize('NFC').replaceAll('’', "'").replace(/[‐‑]/g, '-');
export const dictionaryWord = /^[\p{L}][\p{L}\p{M}'’‐‑-]{0,69}$/u;

function protectedEnd(source, at, end) {
  const tail = source.slice(at, end);
  if (at === 0 || source[at - 1] === '\n') {
    const fence = /^ {0,3}(`{3,}|~{3,})[^\r\n]*(?:\r?\n|$)/.exec(tail);
    if (fence) {
      const start = at + fence[0].length;
      const closing = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}[ \\t]*\\r?$', 'm').exec(source.slice(start, end));
      return closing ? start + closing.index + closing[0].length : end;
    }
    const marker = /^ {0,3}(?:#{1,6}|[>+*-]|\d+[.)])\s+/.exec(tail);
    if (marker) return at + marker[0].length;
  }
  if ((source[at] === '$' || source[at] === '\\' || source[at] === '`') && !escaped(source, at)) {
    const token = mathAt(source, at) ?? codeAt(source, at);
    if (token) return Math.min(end, token.end);
    const price = source[at] === '$' && dollarPriceAt(source, at);
    if (price) return Math.min(end, at + price.length);
    if (source[at] === '$' || source[at] === '`') return end;
    return latexCommandEnd(source, at, end);
  }
  if (source[at] === '{') return latexGroupEnd(source, at, end);
  if (source[at] === '<') {
    const tag = /^<!--[^]*?-->|^<[^<>\r\n]*>/.exec(tail);
    if (tag) return at + tag[0].length;
  }
  if (source[at] === '[' || source[at] === '!') {
    const link = /^!?\[(?:[^\]\\]|\\.)*\]\s*(?=\()/.exec(tail);
    if (link) {
      const start = at + link[0].length;
      let depth = 1;
      for (let i = start + 1; i < end; i++) {
        if (source[i] === '\\') { i++; continue; }
        if (source[i] === '(') depth++;
        if (source[i] === ')' && --depth === 0) return i + 1;
      }
      return end;
    }
  }
  if (/(?:^[\s([{"']$|^$)/u.test(source[at - 1] ?? '')) {
    const token = /^(?:[a-z][a-z\d+.-]*:\/\/|www\.|mailto:|\.\.?[\\/]|[a-z]:[\\/]|[\\/]{1,2}[\p{L}\p{N}])[^\s<>]+|^[\w.+-]+@[\w.-]+\.[a-z]{2,}|^(?:[\w.-]+[\\/])+[\w.-]+|^[\w.-]+\.(?:tex|md|pdf|json|html|svg)\b|^(?:label:[\w.-]+|f\d{2,}|@[\w:.-]+)\b|^[\p{L}\p{N}]+(?:[_^][\p{L}\p{N}]+)+\b/iu.exec(tail);
    if (token) return at + token[0].length;
  }
  return at;
}

export function proseRanges(source) {
  const ranges = [];
  function visit(start, end, depth) {
    if (depth > 16) return;
    const pieces = inlinePieces(source, start, end);
    let piece = pieces.next();
    let plain = start;
    for (let at = start; at < end;) {
      while (!piece.done && piece.value.end <= at) piece = pieces.next();
      const token = piece.value;
      const protectedTo = token?.start === at && token.type === 'format' ? at : protectedEnd(source, at, end);
      if (protectedTo === at && (!token || token.start !== at || token.type === 'text')) { at++; continue; }
      if (plain < at) ranges.push({ start: plain, end: at });
      if (protectedTo > at) at = protectedTo;
      else {
        if (token.type === 'format') visit(token.from, token.to, depth + 1);
        at = token.end;
      }
      plain = at;
    }
    if (plain < end) ranges.push({ start: plain, end });
  }
  visit(0, source.length, 0);
  return ranges;
}

function* grammarContexts(source, ranges) {
  if (!ranges.length) return;
  const markers = new Map(formattingMarkers(source, { includeMarkdown: true }).map(({ start, end }) => [start, end]));
  let { start, end } = ranges[0];
  let text = source.slice(start, end);
  let prose = [ranges[0]];
  for (const range of ranges.slice(1)) {
    let markerEnd = end;
    while (markers.has(markerEnd)) markerEnd = markers.get(markerEnd);
    if (markerEnd === range.start) {
      text += ' '.repeat(range.start - end) + source.slice(range.start, range.end);
      prose.push(range);
    } else {
      yield { text, start, prose };
      start = range.start;
      text = source.slice(start, range.end);
      prose = [range];
    }
    end = range.end;
  }
  yield { text, start, prose };
}

const rules = [
  ['grammar', 'agreement', /\b(this|that|it|he|she)[ \t]+(are|have|do)\b/giu, 2,
    word => ({ are: 'is', have: 'has', do: 'does' })[word], 'Check subject–verb agreement.'],
  ['grammar', 'agreement-plural', /\b(these|those|they|we)[ \t]+(is|has|was|does)\b/giu, 2,
    word => ({ is: 'are', has: 'have', was: 'were', does: 'do' })[word], 'Check subject–verb agreement.'],
  ['grammar', 'agreement-plural-noun', /(?:^|[.!?]\s+)(?:the|these|those|both)[ \t]+(?:representations|results|examples|operators|characters|functions|theorems|proofs|conditions|statements)[ \t]+(is|has|was|does|provides|establishes|implies|gives|shows)\b/giu, 1,
    word => ({ is: 'are', has: 'have', was: 'were', does: 'do', establishes: 'establish', implies: 'imply' })[word] ?? word.slice(0, -1), 'Use the plural verb form with this subject.'],
  ['grammar', 'agreement-singular-noun', /(?:^|[.!?]\s+)(?:the|this|that|each)[ \t]+(?:representation|result|example|operator|character|function|theorem|proof|condition|statement)[ \t]+(are|have|were|provide|establish|imply|give|show)\b/giu, 1,
    word => ({ are: 'is', have: 'has', were: 'was', establish: 'establishes', imply: 'implies' })[word] ?? word + 's', 'Use the singular verb form with this subject.'],
  ['grammar', 'agreement-action', /\b(he|she|it)[ \t]+(show|give|define|imply|mean|denote|contain|follow|satisfy)\b/giu, 2,
    word => ({ imply: 'implies', satisfy: 'satisfies' })[word] ?? word + 's', 'Use the singular verb form with this subject.'],
  ['grammar', 'word-form', /\b(must|should|can|could|will|would|may|might)[ \t]+(has|is|does|shows|gives|exists)\b/giu, 2,
    word => ({ has: 'have', is: 'be', does: 'do' })[word] ?? word.slice(0,-1), 'Use the base verb form after a modal verb.'],
  ['grammar', 'article', /\b(a)[ \t]+(?:element|operator|example|irreducible|admissible|expression|argument|isomorphism|hour)\b/giu, 1,
    () => 'an', 'Use “an” before this vowel sound.'],
  ['grammar', 'article-consonant', /\b(an)[ \t]+(?:unique|universal|unit|university|uniformiser|uniformizer|vector|field|group|polynomial)\b/giu, 1,
    () => 'a', 'Use “a” before this consonant sound.'],
  ['grammar', 'repeated-word', /\b(the|a|an|of|to|in|for|discuss|consider|calculate|compute|define|observe|introduce|compare|explain|describe|verify|establish|obtain)[ \t]+\1\b/giu, 0,
    (_, match) => match[1], 'This word appears twice in succession.'],
  ['punctuation', 'space-before-punctuation', /(?<=\p{L})[ \t]+(?=[,;?!.](?:\s|$))/gu, 0,
    () => '', 'Remove the space before the punctuation mark.'],
  ['punctuation', 'doubled-punctuation', /([,;])\1+/g, 0,
    (_, match) => match[1], 'This punctuation mark appears twice in succession.'],
  ['style', 'in-order-to', /\bin order to\b/giu, 0, () => 'to', '“To” can make this phrase shorter in speech.'],
  ['style', 'at-present', /\bat this point in time\b/giu, 0, () => 'now', 'Consider a shorter spoken phrase.'],
  ['style', 'manner', /\bin a timely manner\b/giu, 0, () => 'promptly', 'Consider a shorter spoken phrase.'],
].map(([category, id, pattern, ...details]) => [category, id, new RegExp(pattern, pattern.flags + 'd'), ...details]);

function matchCase(original, replacement) {
  if (!replacement) return '';
  if (/^\p{Lu}{2,}$/u.test(original)) return replacement.toUpperCase();
  return /^\p{Lu}/u.test(original) ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;
}

function nearWords(word, valid) {
  if (word.length > 28) return [];
  const matches = new Set();
  const add = candidate => { if (candidate !== word && valid(candidate)) matches.add(candidate); };
  for (let i = 0; i < word.length - 1; i++) {
    add(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2));
  }
  for (let i = 0; i < word.length; i++) add(word.slice(0, i) + word.slice(i + 1));
  for (let i = 0; i <= word.length; i++) {
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      add(word.slice(0, i) + letter + word.slice(i));
    }
  }
  for (let i = 0; i < word.length; i++) {
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') add(word.slice(0, i) + letter + word.slice(i + 1));
  }
  return [...matches].slice(0, 6);
}

function spellingVocabulary(config, dictionary, personal) {
  const variants = config.locale === 'en-GB' ? gb : us;
  const adopted = config.locale === 'en-GB' ? us : gb;
  const valid = word => personal.has(word) || academic.has(word) || adopted.has(word) ||
    (dictionary.has(word) && !variants.has(word));
  return { variants, valid };
}

export function spellingSuggestions(issue, config, dictionary, personal) {
  const { variants, valid } = spellingVocabulary(config, dictionary, personal);
  const word = normaliseWord(issue.original);
  const candidates = variants.has(word) ? [variants.get(word)] : nearWords(word, valid);
  return candidates.map(candidate => matchCase(issue.original, candidate));
}

export function spellingIssues(source, config, dictionary, personal, ranges = proseRanges(source)) {
  if (!dictionary.size) return [];
  const { variants, valid } = spellingVocabulary(config, dictionary, personal);
  const issues = [];
  for (const range of ranges) {
    const text = source.slice(range.start, range.end);
    for (const match of text.matchAll(/[\p{L}][\p{L}\p{M}'’‐‑-]*/gu)) {
      const original = match[0].replace(/['’‐‑-]+$/, '');
      const word = normaliseWord(original);
      if (word.length < 3 || personal.has(word) || /^\p{Lu}{2,4}$/u.test(original)) continue;
      const variant = variants.has(word);
      if (!variant && (valid(word) || (word.includes('-') && word.split('-').every(valid)) ||
          (word.endsWith("'s") && valid(word.slice(0, -2))))) continue;
      const start = range.start + match.index;
      issues.push({ rule: variant ? 'dialect' : 'wordlist', category: 'spelling', start,
        end: start + original.length, original, explanation: variant
          ? 'Spelling convention for ' + (config.locale === 'en-GB' ? 'British English.' : 'American English.')
          : 'This spelling is outside the installed vocabulary.' });
    }
  }
  return issues;
}

export function analyse(source, config = defaults, dictionary = new Set(), personal = new Set()) {
  const ranges = proseRanges(source);
  const results = config.spelling ? spellingIssues(source, config, dictionary, personal, ranges).map(issue => ({
    ...issue, suggestions: spellingSuggestions(issue, config, dictionary, personal),
  })) : [];
  function issue(rule, category, start, end, replacements, explanation) {
    const original = source.slice(start, end);
    const suggestions = [...new Set(replacements)].map(word => matchCase(original, word)).filter(word => word !== original);
    results.push({ rule, category, start, end, original, suggestions, explanation });
  }
  for (const context of grammarContexts(source, ranges)) {
    const { text, prose } = context;
    for (const [category, rule, pattern, capture, replacement, message] of rules) {
      if (!config[category]) continue;
      for (const match of text.matchAll(pattern)) {
        const [first, last] = match.indices[capture];
        const start = context.start + first;
        const end = context.start + last;
        if (!prose.some(range => range.start <= start && end <= range.end)) continue;
        issue(rule, category, start, end, [replacement(normaliseWord(match[capture]), match)], message);
      }
    }
  }
  return results.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function applySuggestion(source, issue, replacement) {
  if (typeof replacement !== 'string' || !issue.suggestions.includes(replacement) || !/^[\p{L}\p{M}\p{N}'’‐‑,;.?! -]*$/u.test(replacement) ||
      source.slice(issue.start, issue.end) !== issue.original ||
      !proseRanges(source).some(({start, end}) => start <= issue.start && issue.end <= end)) return null;
  return source.slice(0, issue.start) + replacement + source.slice(issue.end);
}
