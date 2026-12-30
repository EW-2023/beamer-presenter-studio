export function setupNavigatorVisibility(panel, toggle, list) {
  let position = 0;
  let changed = false;
  let save;
  let opened;

  function expand(open) {
    if (!open && !panel.hidden) position = list.scrollTop;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    const action = open ? 'Hide' : 'Show';
    toggle.title = action + ' slide navigator';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.querySelector('span').textContent = action + ' navigator';
    if (open) {
      list.scrollTop = position;
      opened?.();
    }
  }

  toggle.addEventListener('click', () => {
    changed = true;
    expand(panel.hidden);
    save?.(!panel.hidden);
  });

  return {
    onOpen(callback) { opened = callback; },
    restore(read, write) {
      save = write;
      if (changed) save(!panel.hidden);
      else expand(read());
    },
  };
}

export function setupSlideNavigator({ panel, list, search, locate, inline, go, url, visibility }) {
  const entries = new Map();
  const closedGroups = new Set();
  let generation;
  let current;
  let browsingUntil = 0;
  let selectionChangedWhileHidden = false;

  function showCurrent(force = false) {
    if (panel.hidden || (!force && performance.now() < browsingUntil)) return;
    const key = current?.dataset.page;
    if (!key) return;
    for (let parent = current.parentElement; parent && parent !== list; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    if (!current.getClientRects().length) return;
    const viewport = list.getBoundingClientRect();
    const bounds = current.getBoundingClientRect();
    if (bounds.top < viewport.top) list.scrollTop += bounds.top - viewport.top - 5;
    else if (bounds.bottom > viewport.bottom) list.scrollTop += bounds.bottom - viewport.bottom + 5;
  }

  function element(tag, className, text = '') {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  function build(deck) {
    const focusedPage = list.contains(document.activeElement) ? document.activeElement.dataset.page : null;
    const position = list.scrollTop;
    generation = deck;
    entries.clear();
    const contents = document.createDocumentFragment();
    let group;
    let groupName;
    let groupIndex = 0;
    const grouped = new Set(deck.frames.map(frame => frame.group).filter(Boolean)).size > 0;
    for (const [index, frame] of deck.frames.entries()) {
      if (!group || groupName !== frame.group) {
        groupName = frame.group;
        group = grouped ? element('details', 'navigator-section') : contents;
        if (grouped) {
          const key = (groupName ?? '') + '\0' + groupIndex++;
          group.open = !closedGroups.has(key);
          group.addEventListener('toggle', event => groupIsClosed(event.currentTarget, key));
          const heading = element('summary', '');
          inline(heading, groupName ?? 'Presentation');
          group.append(heading);
          contents.append(group);
        }
      }
      for (const [reveal, page] of frame.pages.entries()) {
        const position = frame.pages.length > 1 ? (index + 1) + ' · ' + (reveal + 1) + '/' + frame.pages.length : String(index + 1);
        const button = element('button', 'navigator-slide');
        button.type = 'button';
        button.dataset.page = page;
        const img = element('img', 'navigator-image');
        img.src = url(page);
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        const title = element('span', 'navigator-title');
        if (frame.media) title.textContent = frame.subtitle + ' · ' + frame.title;
        else inline(title, frame.titleMarkup ?? frame.title);
        const label = 'Frame ' + (index + 1) + (frame.pages.length > 1 ? ', reveal ' + (reveal + 1) + ' of ' + frame.pages.length : '');
        const readable = title.querySelector('.katex-html') ? accessibleTitle(title) : title.textContent;
        button.setAttribute('aria-label', label + '. ' + readable);
        button.title = label + '. ' + readable;
        button.append(img, element('span', 'navigator-position', position), title);
        button.addEventListener('click', () => { browsingUntil = 0; go(index, reveal); });
        group.append(button);
        entries.set(page, button);
      }
    }
    list.replaceChildren(contents);
    list.scrollTop = position;
    if (focusedPage) entries.get(Number(focusedPage))?.focus({ preventScroll: true });
  }

  function groupIsClosed(group, key) {
    if (group.open) closedGroups.delete(key);
    else closedGroups.add(key);
  }

  function accessibleTitle(title) {
    const copy = title.cloneNode(true);
    copy.querySelectorAll('.katex-html, annotation').forEach(node => node.remove());
    return copy.textContent;
  }

  locate.addEventListener('click', () => { browsingUntil = 0; showCurrent(true); });
  visibility.onOpen(() => {
    if (selectionChangedWhileHidden) showCurrent(true);
    selectionChangedWhileHidden = false;
  });
  panel.querySelector('[data-navigator-search]').addEventListener('click', search);
  list.addEventListener('wheel', () => { browsingUntil = performance.now() + 1800; }, { passive: true });
  list.addEventListener('pointerdown', () => { browsingUntil = performance.now() + 1800; });
  list.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.stopPropagation();
    if (event.target.tagName === 'SUMMARY') return;
    const visible = [...entries.values()].filter(row => row.getClientRects().length);
    const index = visible.indexOf(document.activeElement);
    const target = { ArrowDown: index + 1, ArrowUp: index - 1, PageDown: index + 4, PageUp: index - 4,
      Home: 0, End: visible.length - 1 }[event.key];
    if (target === undefined || !visible.length) return;
    event.preventDefault();
    browsingUntil = performance.now() + 1800;
    visible[Math.max(0, Math.min(target, visible.length - 1))].focus();
  });

  return function update(deck, page) {
    const changed = generation !== deck;
    if (changed) build(deck);
    const next = entries.get(page);
    if (next === current) return;
    current?.removeAttribute('aria-current');
    current = next;
    current?.setAttribute('aria-current', 'page');
    if (panel.hidden) selectionChangedWhileHidden = true;
    showCurrent();
  };
}
