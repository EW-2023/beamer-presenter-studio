import { textChange } from './documents.js';
import { analyse, applySuggestion, dictionaryWord, normaliseWord, spellingIssues, spellingSuggestions } from './language-rules.js';

const typography = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch', 'lineHeight',
  'letterSpacing', 'tabSize', 'textAlign', 'textIndent', 'direction',
  'whiteSpace', 'overflowWrap', 'wordBreak', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];

function unchangedRanges(ranges, { start, end, shift }) {
  return ranges.flatMap(range => {
    // Touching an edit boundary can join or split the adjacent word.
    if (range.end < start) return [range];
    if (range.start > end) return [{ ...range, start: range.start + shift, end: range.end + shift }];
    return [];
  });
}

export function setupEditorLanguage({ editor, current, enabled, settings, loadWords, storeWord, change, dismissFormatting, onIgnore }) {
  const viewport = editor.parentElement.querySelector('.spelling-overlay');
  const mirror = viewport.firstElementChild;
  const menu = document.createElement('div');
  menu.className = 'spelling-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Spelling suggestions');
  menu.hidden = true;
  document.body.append(menu);

  const ignoredOnce = new Map();
  const ignoredAll = new Set();
  const wordRegions = new Map();
  new ResizeObserver(resize).observe(editor);
  let requested;
  let painted;
  let timer;
  let composing = false;

  function resize() {
    if (viewport.hidden || !editor.clientWidth) return;
    const style = getComputedStyle(editor);
    for (const property of typography) mirror.style[property] = style[property];
    viewport.style.left = editor.clientLeft + 'px';
    viewport.style.top = editor.clientTop + 'px';
    viewport.style.width = editor.clientWidth + 'px';
    viewport.style.height = editor.clientHeight + 'px';
    scroll();
  }

  function scroll() {
    mirror.style.transform = `translate(${-editor.scrollLeft}px, ${-editor.scrollTop}px)`;
  }

  function paint(frame, source, issues) {
    const wasHidden = viewport.hidden;
    viewport.hidden = !issues.length;
    wordRegions.clear();
    painted = { frame, source, issues };
    if (!issues.length) { mirror.replaceChildren(); return; }
    const content = document.createDocumentFragment();
    let start = 0;
    for (const issue of issues) {
      content.append(source.slice(start, issue.start));
      const mark = document.createElement('span');
      mark.className = issue.category === 'spelling' ? 'spelling-underline' : 'grammar-underline';
      mark.textContent = issue.original;
      content.append(mark);
      wordRegions.set(mark, issue);
      start = issue.end;
    }
    content.append(source.slice(start));
    if (source.endsWith('\n')) content.append('\u200b');
    mirror.replaceChildren(content);
    if (wasHidden) resize(); else scroll();
  }

  function issueKey(issue) {
    const category = issue.category === 'spelling' ? 'spelling' : issue.rule;
    return settings().config.locale + ':' + category + ':' + normaliseWord(issue.original);
  }

  function onceRanges(frame, source) {
    const entry = ignoredOnce.get(frame);
    if (!entry) return [];
    if (entry.source !== source) {
      entry.ranges = unchangedRanges(entry.ranges, textChange(entry.source, source));
      entry.source = source;
    }
    return entry.ranges;
  }

  function ignored(frame, source, issue) {
    const key = issueKey(issue);
    return ignoredAll.has(key) || onceRanges(frame, source).some(range =>
      range.start === issue.start && range.end === issue.end && range.key === key);
  }

  function close(restoreFocus = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    menu.replaceChildren();
    if (restoreFocus && enabled()) editor.focus({ preventScroll: true });
  }

  function refresh(delay = 0, invalidate = false) {
    const frame = current();
    const source = editor.value;
    if (!frame || !enabled() || composing) {
      clearTimeout(timer);
      requested = null;
      if (!viewport.hidden) paint(frame, source, []);
      close();
      return;
    }
    if (!invalidate && requested?.frame === frame && requested.source === source) return;
    close();
    clearTimeout(timer);
    let previous = [];
    if (!invalidate && painted?.frame === frame) {
      const before = painted.source;
      if (before === source) previous = painted.issues;
      else {
        const patch = textChange(before, source);
        const changed = before.slice(patch.start, patch.end) + source.slice(patch.start, patch.end + patch.shift);
        if (!/[$`\\<>*_~+=\[\]{}\n]/.test(changed)) previous = unchangedRanges(painted.issues, patch);
      }
    }
    if (previous.length || !viewport.hidden) paint(frame, source, previous);
    const job = { frame, source };
    requested = job;
    timer = setTimeout(async () => {
      const currentJob = () => requested === job && editor.value === source && current() === frame && enabled() && !composing;
      if (!currentJob()) return;
      const { config, personal } = settings();
      const grammar = analyse(source, {
        spelling: false, style: false, grammar: config.liveGrammar, punctuation: config.livePunctuation,
      });
      function markIssues(issues) {
        const ordered = [...grammar, ...issues].sort((a, b) => a.start - b.start || (b.end - a.end));
        let end = -1;
        paint(frame, source, ordered.filter(issue => {
          if (issue.start < end || ignored(frame, source, issue)) return false;
          end = issue.end;
          return true;
        }));
      }
      job.ready = true;
      markIssues([]);
      if (!config.liveSpelling) return;
      try { job.words = await loadWords(); }
      catch { return; } // Local grammar remains available independently of the dictionary.
      if (!currentJob()) return;
      markIssues(spellingIssues(source, config, job.words, personal));
    }, delay);
  }

  function activeIssue(event) {
    if (!requested?.ready || requested.frame !== current() || requested.source !== editor.value || !enabled()) return null;
    const keyboard = event.type === 'keydown';
    for (const [mark, issue] of wordRegions) {
      if (keyboard && (editor.selectionStart < issue.start || editor.selectionStart > issue.end)) continue;
      for (const rect of mark.getClientRects()) {
        if (keyboard || (event.clientX >= rect.left && event.clientX < rect.right &&
            event.clientY >= rect.top && event.clientY < rect.bottom + 2)) return { issue, rect };
      }
    }
    return null;
  }

  function context(event) {
    const target = activeIssue(event);
    if (!target) return;
    event.preventDefault();
    dismissFormatting();
    const { issue, rect } = target;
    const job = requested;
    const { config, personal } = settings();
    const isSpelling = issue.category === 'spelling';
    const alternatives = isSpelling ? spellingSuggestions(issue, config, job.words, personal) : issue.suggestions;
    const category = issue.category === 'punctuation' ? 'Punctuation' : 'Grammar';
    menu.setAttribute('aria-label', isSpelling ? 'Spelling suggestions' : category + ' suggestions');
    menu.replaceChildren();
    const heading = document.createElement('div');
    heading.className = 'spelling-menu-heading';
    heading.textContent = isSpelling ? (config.locale === 'en-GB' ? 'British English' : 'American English') : category;
    menu.append(heading);
    if (!isSpelling) {
      const explanation = document.createElement('p');
      explanation.className = 'grammar-explanation';
      explanation.textContent = issue.explanation;
      menu.append(explanation);
    }

    function action(label, run, group) {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.setAttribute('role', 'menuitem');
      button.textContent = label;
      if (group) button.className = group;
      button.addEventListener('click', () => {
        close(true);
        if (requested !== job || job.frame !== current() || job.source !== editor.value || !enabled()) return;
        run();
      });
      menu.append(button);
    }

    for (const word of alternatives) action(word || 'Remove extra spacing', () => {
      const updated = applySuggestion(job.source, { ...issue, suggestions: alternatives }, word);
      if (updated !== null) change(job.frame, updated, issue.start, issue.end, word.length, true);
    });
    if (isSpelling && !alternatives.length) {
      const empty = document.createElement('div');
      empty.className = 'spelling-menu-heading';
      empty.textContent = 'No nearby spelling found';
      menu.append(empty);
    }
    function ignore(all) {
      const key = issueKey(issue);
      if (all) ignoredAll.add(key);
      else ignoredOnce.set(job.frame, { source: job.source,
        ranges: [...onceRanges(job.frame, job.source), { start: issue.start, end: issue.end, key }] });
      refresh(0, true);
      onIgnore();
    }
    action('Ignore Once', () => ignore(false), 'spelling-menu-divider');
    action('Ignore All', () => ignore(true));
    if (isSpelling && dictionaryWord.test(issue.original)) action('Add to Dictionary', () => storeWord(issue.original));
    if (navigator.clipboard?.writeText) action(isSpelling ? 'Copy word' : 'Copy affected text', () => {
      void navigator.clipboard.writeText(issue.original).catch(() => {});
    }, 'spelling-menu-divider');

    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    menu.hidden = false;
    menu.style.maxHeight = Math.max(0, height - 16) + 'px';
    const size = menu.getBoundingClientRect();
    const x = event.type === 'keydown' ? rect.left : event.clientX;
    const y = event.type === 'keydown' ? rect.bottom : event.clientY;
    menu.style.left = Math.max(8, Math.min(x, width - size.width - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, height - size.height - 8)) + 'px';
    menu.querySelector('button')?.focus({ preventScroll: true });
  }

  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      close(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const actions = [...menu.querySelectorAll('button')];
    const index = actions.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? actions.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + actions.length) % actions.length;
    actions[next]?.focus();
  });
  editor.addEventListener('contextmenu', context);
  editor.addEventListener('keydown', event => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) context(event);
  });
  editor.addEventListener('compositionstart', () => { composing = true; refresh(); });
  editor.addEventListener('compositionend', () => { composing = false; refresh(180); });
  editor.addEventListener('scroll', scroll);
  document.addEventListener('pointerdown', event => { if (!menu.contains(event.target)) close(); }, true);
  document.addEventListener('focusin', event => { if (!menu.contains(event.target)) close(); });
  document.addEventListener('scroll', event => { if (!menu.contains(event.target)) close(); }, true);
  window.addEventListener('resize', () => { close(); resize(); });
  window.addEventListener('blur', () => close());

  return { refresh, ignored, clearIgnored() { ignoredOnce.clear(); ignoredAll.clear(); refresh(0, true); } };
}
