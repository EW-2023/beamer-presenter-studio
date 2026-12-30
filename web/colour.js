// Keep the stored representation independent of the browser colour input format.
const rows = [
  'ffffff e2e8f0 94a3b8 475569 1e293b 000000',
  'fecdd3 fb7185 e11d48 be123c 881337 4c0519',
  'fed7aa ff9654 f97316 c2410c 92400e 502913',
  'fef9c3 fde047 fbbf24 d97706 854d0e 422006',
  'd9f99d a3e635 22c55e 15803d 166534 052e16',
  '99f6e4 2dd4bf 10b981 0d9488 115e59 042f2e',
  'bae6fd 22d3ee 0ea5e9 0284c7 075985 082f49',
  'c7d2fe 818cf8 3b82f6 2563eb 3730a3 172554',
  'e9d5ff c084fc a855f7 7c3aed 581c87 2e1065',
  'fbcfe8 f472b6 ec4899 db2777 9d174d 500724',
];
const hex = n => Math.round(n).toString(16).padStart(2, '0');
export function parseColour(input) {
  const value = input.trim().toLowerCase();
  if (/^#?[\da-f]{6}$/.test(value)) return value.slice(-6);
  const match = /^(rgb|hsl)\(\s*(\d{1,3})\s*,\s*(\d{1,3})(%?)\s*,\s*(\d{1,3})(%?)\s*\)$/.exec(value);
  if (!match) return null;
  const [a,b,c] = [match[2],match[3],match[5]].map(Number);
  if (match[1] === 'rgb') return !match[4] && !match[6] && Math.max(a,b,c) <= 255 ? [a,b,c].map(hex).join('') : null;
  if (!match[4] || !match[6] || a > 360 || b > 100 || c > 100) return null;
  const l = c / 100;
  return [0,8,4].map(n => {
    const k = (n + a / 30) % 12;
    return hex(255 * (l - b / 100 * Math.min(l, 1-l) * Math.max(-1, Math.min(k-3, 9-k, 1))));
  }).join('');
}

export function chooseColour(kind, current, apply) {
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog colour-picker';
  dialog.dataset.owner = kind === 'Public Ink' ? 'ink' : 'script';
  dialog.setAttribute('aria-label', kind);
  dialog.innerHTML = `<form>
    <strong></strong><div class="tones"></div><div class="recent"></div>
    <label>HEX, RGB or HSL<input type="text" required maxlength="40" spellcheck="false"></label>
    <div class="colour-line"><input type="color" aria-label="Visual colour picker">
    <output aria-live="polite"></output></div>
    <label class="alpha">Highlight opacity <input type="range" min="10" max="80" value="35"></label>
    <footer><button class="button" type="button">Cancel</button><button class="button primary">Apply</button></footer>
  </form>`;
  document.body.append(dialog);
  const find = s => dialog.querySelector(s);
  find('strong').textContent = kind;
  const field = find('[type=text]'), visual = find('[type=color]'), alpha = find('[type=range]');
  const highlight = kind === 'Highlight';
  find('.alpha').hidden = !highlight;
  if (current?.length === 8) alpha.value = Math.round(parseInt(current.slice(6),16)/2.55);
  function preview() {
    const colour = parseColour(field.value);
    field.setCustomValidity(colour ? '' : 'Try #2875fa, rgb(40,117,250) or hsl(218,95%,57%).');
    if (!colour) { find('output').textContent = field.validationMessage; return; }
    visual.value = '#' + colour;
    const rgb = colour.match(/../g).map(x => parseInt(x,16));
    find('output').textContent = '#' + colour + ' · ' + rgb.join(', ') + (highlight ? ' · ' + alpha.value + '%' : '');
    visual.style.opacity = highlight ? alpha.value/100 : 1;
    for (const button of dialog.querySelectorAll('[data-tone]')) button.setAttribute('aria-pressed', button.dataset.tone === colour);
  }
  function select(value) { field.value = '#' + value; preview(); }
  let recent = [];
  try { recent = JSON.parse(localStorage.getItem('studio.colours') || '[]').filter(v => typeof v === 'string' && /^[a-f0-9]{6}$/.test(v)).slice(0,6); } catch {}
  function swatch(value, parent) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.tone = value;
    button.title = '#' + value;
    button.setAttribute('aria-label', (parent === '.recent' ? 'Recent ' : 'Colour ') + button.title);
    button.style.backgroundColor = button.title;
    button.onclick = () => select(value);
    find(parent).append(button);
  }
  for (const row of rows) for (const value of row.split(' ')) swatch(value,'.tones');
  for (const value of recent) swatch(value,'.recent');
  select(current?.slice(0,6) || (highlight ? 'fde047' : '2563eb'));
  visual.oninput = () => select(visual.value.slice(1));
  field.oninput = alpha.oninput = preview;
  find('footer button').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  find('form').onsubmit = event => {
    event.preventDefault();
    const value = parseColour(field.value);
    if (!value) return;
    try { localStorage.setItem('studio.colours', JSON.stringify([value,...recent.filter(v => v !== value)].slice(0,6))); } catch {}
    dialog.close();
    apply(value + (highlight ? hex(alpha.value * 2.55) : ''));
  };
  dialog.showModal();
}
