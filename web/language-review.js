import { analyse, applySuggestion, defaults, dictionaryWord, normaliseWord } from './language-rules.js';
import { setupEditorLanguage } from './spelling-editor.js';

export function setupLanguageReview({ instance, dialog, settings, button, open, inline, documents,
  current, live, editPassage, change, history, locate, canChange, editor, dismissFormatting }) {
  const key = 'studio.language.v1.' + instance;
  const byId = new Map();
  const ignored = new Map();
  let config = { ...defaults };
  let personal = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (['en-GB', 'en-US'].includes(saved.config?.locale)) config.locale = saved.config.locale;
    for (const name of Object.keys(defaults)) {
      if (typeof saved.config?.[name] === 'boolean' && name !== 'locale') config[name] = saved.config[name];
    }
    if (saved.config?.liveGrammar === undefined && saved.config?.grammar === false) config.liveGrammar = false;
    if (saved.config?.livePunctuation === undefined && saved.config?.punctuation === false) config.livePunctuation = false;
    if (Array.isArray(saved.personal)) personal = new Set(saved.personal.filter(word => typeof word === 'string' && dictionaryWord.test(word)));
  } catch { /* Review also works when browser storage is unavailable. */ }

  const results = dialog.querySelector('[data-language-results]');
  const status = dialog.querySelector('[data-language-status]');
  const personalList = settings.querySelector('[data-language-dictionary]');
  let dictionary;
  let ticket = 0;
  let timer;
  let scope = 'frame';
  let checked = false;
  let checking = false;
  let message = '';
  const editorLanguage = setupEditorLanguage({ editor, current, loadWords, storeWord, change, dismissFormatting,
    enabled: () => editPassage() && (config.liveSpelling || config.liveGrammar || config.livePunctuation) &&
      !(live() && config.suppressLive),
    settings: () => ({ config, personal }), onIgnore: render });

  function loadWords() {
    dictionary ??= fetch('/vendor/spelling-words.txt', { cache: 'force-cache' }).then(async response => {
      if (!response.ok) throw new Error('Spelling vocabulary unavailable.');
      const words = (await response.text()).trim().split(/\r?\n/);
      if (words.length < 100_000) throw new Error('Spelling vocabulary incomplete.');
      return new Set(words);
    }).catch(error => { dictionary = null; throw error; });
    return dictionary;
  }

  function persist() {
    try { localStorage.setItem(key, JSON.stringify({ config, personal: [...personal] })); } catch {}
  }

  function labelNode(tag, value, className = '') {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = value;
    return node;
  }

  function action(value, run) {
    const button = labelNode('button', value);
    button.type = 'button';
    button.addEventListener('click', run);
    return button;
  }

  function renderDictionary() {
    personalList.replaceChildren(...[...personal].sort().map(word => {
      const remove = action(word + ' ×', () => { personal.delete(word); syncSettings(); });
      remove.setAttribute('aria-label', 'Remove ' + word + ' from personal dictionary');
      return remove;
    }));
  }

  const personalInput = settings.querySelector('[data-language-word]');
  function storeWord(word) {
    const normalized = normaliseWord(word.trim());
    if (!dictionaryWord.test(normalized) || personal.size >= 5000) return false;
    personal.add(normalized);
    syncSettings();
    return true;
  }

  function syncSettings() {
    persist();
    renderDictionary();
    byId.clear();
    ignored.clear();
    cancel();
    editorLanguage.refresh(0, true);
    if (dialog.open && checked) void check(scope);
    else notify();
  }

  for (const input of settings.querySelectorAll('[data-language-setting]')) {
    const name = input.dataset.languageSetting;
    if (input.type === 'checkbox') input.checked = config[name];
    else input.value = config[name];
    input.addEventListener('change', () => {
      config[name] = input.type === 'checkbox' ? input.checked : input.value;
      syncSettings();
    });
  }
  settings.querySelector('[data-language-add]').addEventListener('click', () => {
    if (storeWord(personalInput.value)) {
      personalInput.value = '';
      personalInput.setCustomValidity('');
    } else {
      personalInput.setCustomValidity('Enter one word with letters, apostrophes or hyphens.');
      personalInput.reportValidity();
    }
  });
  personalInput.addEventListener('input', () => personalInput.setCustomValidity(''));
  renderDictionary();

  function currentResults() {
    return documents(scope === 'frame' ? current() : null).flatMap(doc => {
      const entry = byId.get(doc.id);
      if (entry?.source !== doc.source) return [];
      const hidden = ignored.get(doc.id);
      return [{ ...doc, entry, issues: entry.issues.filter(issue =>
        !(hidden?.source === doc.source && hidden.issues.has(issue.rule + ':' + issue.start)) &&
        !editorLanguage.ignored(doc.id, doc.source, issue)) }];
    });
  }

  function notify() {
    const id = current();
    if (!id) return;
    const doc = documents(id)[0];
    const entry = byId.get(id);
    const dismissed = ignored.get(id);
    const show = config.indicators && (!live() || !config.suppressLive) && entry?.source === doc?.source &&
      entry?.issues.some(issue => !(dismissed?.source === doc?.source && dismissed.issues.has(issue.rule + ':' + issue.start)) &&
        !editorLanguage.ignored(id, doc.source, issue));
    button.dataset.issues = String(Boolean(show));
    button.title = show ? 'Language review has suggestions for this frame' : 'Review script language';
  }

  function render() {
    notify();
    if (!dialog.open) return;
    const editable = canChange();
    for (const button of dialog.querySelectorAll('[data-language-history], [data-language-redo]')) button.disabled = !editable;
    const report = currentResults();
    const count = report.reduce((total, doc) => total + doc.issues.length, 0);
    status.textContent = message || (checking ? 'Checking script vocabulary and language…' :
      !checked ? 'Choose a script to check.' : count + (count === 1 ? ' suggestion' : ' suggestions') +
      ' across ' + report.length + (report.length === 1 ? ' checked section.' : ' checked sections.')) +
      (editable ? '' : ' Unlock the script to apply suggestions.');
    const items = document.createDocumentFragment();
    let rendered = 0;
    for (const doc of report) {
      if (!doc.issues.length || rendered >= 250) continue;
      const heading = labelNode('h3', '', 'language-frame');
      inline(heading, doc.position ? doc.position + '. ' + doc.title : doc.title);
      if (!doc.matched) heading.prepend('Unmatched · ');
      items.append(heading);
      for (const issue of doc.issues) {
        if (rendered++ >= 250) break;
        const card = labelNode('section', '', 'language-issue');
        const excerpt = labelNode('p', '');
        excerpt.append(labelNode('strong', issue.category[0].toUpperCase() + issue.category.slice(1) + ' · '),
          labelNode('del', issue.original.trim() ? issue.original : 'extra space'));
        if (issue.suggestions.length) excerpt.append(' → ', labelNode('ins', issue.suggestions[0] || 'remove'));
        const explanation = labelNode('p', issue.explanation);
        const context = labelNode('p', doc.source.slice(Math.max(0, issue.start - 42), Math.min(doc.source.length, issue.end + 42)), 'muted');
        const controls = labelNode('div', '', 'language-issue-actions');
        for (const replacement of issue.suggestions) {
          const button = action(replacement ? 'Accept “' + replacement + '”' : 'Remove', () => accept(doc, issue, replacement));
          button.disabled = !editable;
          controls.append(button);
        }
        if (doc.matched) controls.append(action('Go to text', () => {
          if (!fresh(doc, issue)) return;
          dialog.close();
          locate(doc.id, issue.start, issue.end);
        }));
        if (issue.category === 'spelling' && dictionaryWord.test(issue.original)) {
          controls.append(action('Add to dictionary', () => storeWord(issue.original)));
        }
        controls.append(action('Ignore', () => {
          if (!fresh(doc, issue)) return;
          if (ignored.get(doc.id)?.source !== doc.source) ignored.set(doc.id, { source: doc.source, issues: new Set() });
          ignored.get(doc.id).issues.add(issue.rule + ':' + issue.start);
          render();
        }));
        card.append(excerpt, explanation, context, controls);
        items.append(card);
      }
    }
    if (count > 250) items.append(labelNode('p', 'Showing the first 250 suggestions. Check an individual section for the rest.', 'muted'));
    results.replaceChildren(items);
  }

  function fresh(doc, issue) {
    if (byId.get(doc.id) === doc.entry && doc.entry.issues.includes(issue) && documents(doc.id)[0]?.source === doc.source) return true;
    message = 'This section changed. Check it again before applying a suggestion.';
    render();
    return false;
  }

  function accept(doc, issue, replacement) {
    if (!canChange() || !fresh(doc, issue)) return;
    const next = applySuggestion(doc.source, issue, replacement);
    if (next === null) return;
    change(doc.id, next, issue.start, issue.end, replacement.length);
    message = '';
    void check(scope);
  }

  function cancel() {
    ticket++;
    checking = false;
    clearTimeout(timer);
  }

  async function check(nextScope, automatic = false) {
    cancel();
    if (automatic && (dialog.open || (live() && config.suppressLive))) return;
    if (!automatic) scope = nextScope;
    const revision = ticket;
    const frames = documents(nextScope === 'frame' ? current() : null);
    const settingsSnapshot = automatic ? { ...config, spelling: false, style: false } : { ...config };
    let words;
    checking = true;
    message = '';
    if (!automatic) checked = true;
    if (dialog.open) render();
    try {
      words = settingsSnapshot.spelling ? await loadWords() : new Set();
    } catch {
      words = new Set();
      message = 'The spelling vocabulary is unavailable. Grammar and punctuation checking can continue.';
    }
    if (revision !== ticket) return;
    for (const [index, doc] of frames.entries()) {
      if (revision !== ticket) return;
      const previous = byId.get(doc.id);
      if (documents(doc.id)[0]?.source === doc.source &&
          (previous?.source !== doc.source || (!automatic && previous.automatic))) {
        byId.set(doc.id, { source: doc.source, automatic, issues: analyse(doc.source, settingsSnapshot, words, personal) });
      }
      if (index % 4 === 3) await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (revision !== ticket) return;
    checking = false;
    render();
  }

  button.addEventListener('click', () => { open(dialog.id, 'language-current'); render(); });
  dialog.querySelector('#language-current').addEventListener('click', () => { void check('frame'); });
  dialog.querySelector('[data-language-all]').addEventListener('click', () => { void check('all'); });
  dialog.querySelector('[data-language-history]').addEventListener('click', event => {
    const id = current();
    if (!id) return;
    if (history(id, event.currentTarget.dataset.languageHistory)) void check(scope);
  });
  dialog.querySelector('[data-language-redo]').addEventListener('click', () => {
    if (current() && history(current(), 'redo')) void check(scope);
  });
  settings.querySelector('[data-language-clear-ignored]').addEventListener('click', () => {
    ignored.clear(); editorLanguage.clearIgnored(); render();
  });

  return {
    refresh(edited = false) {
      editorLanguage.refresh(edited ? 200 : 0);
      for (const [id, entry] of byId) {
        if (documents(id)[0]?.source !== entry.source) byId.delete(id);
      }
      if (dialog.open) render(); else notify();
      if (edited && config.automatic && editPassage() && !(live() && config.suppressLive)) {
        clearTimeout(timer);
        const frame = current();
        timer = setTimeout(() => {
          if (frame === current() && editPassage()) void check('frame', true);
        }, 550);
      }
    },
  };
}
