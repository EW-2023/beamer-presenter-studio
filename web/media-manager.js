import { mediaLabel, positionAt } from './media-sequence.js';

export function setupMedia({ state, key, changed }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog media-dialog';
  dialog.setAttribute('aria-label','Presentation media');
  dialog.innerHTML = `<form>
    <header class="dialog-heading"><h2>Presentation media</h2><button class="button" type="button">Close</button></header>
    <div class="media-fields">
      <label>Item<select name="item"></select></label>
      <label>Video or animation<input name="source" type="file" accept="video/mp4,video/webm,image/gif,.mp4,.webm,.gif"></label>
      <div class="media-preview"></div>
      <label>Title<input name="caption" maxlength="140" required></label>
      <label>Position<select name="position"></select></label>
      <div class="media-prefs">
        <label>Start<select name="start"><option value="manual">Wait for Play</option><option value="auto">Automatically</option></select></label>
        <label>At the end<select name="end"><option value="hold">Hold final frame</option><option value="loop">Loop</option><option value="advance">Next item</option></select></label>
      </div>
      <p role="status"></p>
      <footer><button type="button" class="button media-remove">Remove…</button>
      <button class="button primary">Insert</button></footer>
    </div></form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const item = form.elements.namedItem('item');
  const { source, caption, position, start, end } = form.elements;
  const preview = form.querySelector('.media-preview'), note = form.querySelector('p');
  const remove = form.querySelector('.media-remove'), submit = form.querySelector('.primary');
  const prefs = form.querySelector('.media-prefs');
  let url, visual, ready, busy, positions, opened;
  const selected = () => opened.items.find(m=>m.id===item.value);
  function release() {
    if (visual?.pause) { visual.pause(); visual.removeAttribute('src'); visual.load(); }
    if (url) URL.revokeObjectURL(url);
    visual = url = null;
    preview.replaceChildren();
  }
  function load() {
    release();
    const file = source.files[0], existing = selected();
    note.textContent = 'The studio keeps a local copy. Original files are unchanged.';
    ready = false;
    prefs.hidden = true;
    if (!file && !existing) return;
    if (file && (!/\.(webm|gif|mp4)$/i.test(file.name) || file.size > 2**31)) {
      note.textContent = 'Choose an MP4, WebM or GIF up to 2 GiB.'; return;
    }
    const gif = /\.gif$/i.test(file?.name ?? existing.file);
    const media = visual = document.createElement(gif?'img':'video');
    if (file && !caption.value) caption.value = file.name.replace(/\.[^.]+$/,'').slice(0,140);
    if (!gif) {
      media.controls = true;
      media.muted = true;
      // Some camera and MediaRecorder files omit the container duration.
      media.onloadedmetadata = () => {
        if (media.duration === Infinity && media.seekable.length) {
          media.addEventListener('seeked', () => { media.currentTime = 0; }, {once:true});
          media.currentTime = 1e9;
        }
      };
    }
    prefs.hidden = gif;
    media.addEventListener(gif?'load':'loadeddata',()=>{
      if (media !== visual) return;
      ready = true;
      note.textContent = gif ? 'GIF timing and looping follow the original file.' : 'Preview muted. Only the presenter plays sound.';
    });
    media.onerror = () => {
      if (media !== visual) return;
      ready = false;
      note.textContent = 'Missing or unsupported file. Choose a replacement. Try an H.264 MP4 or VP9 WebM that plays in this browser.';
    };
    media.src = file ? (url = URL.createObjectURL(file)) : '/media/'+existing.file;
    preview.append(media);
  }
  function configure() {
    const {deck,page} = opened;
    const old = selected();
    source.value = '';
    caption.value = old?.title ?? '';
    start.value = old?.start ?? 'manual';
    end.value = old?.end ?? 'hold';
    remove.hidden = !old;
    submit.textContent = old ? 'Save item' : 'Insert';
    positions = [];
    position.replaceChildren();
    function add(label,anchor,before,chosen) {
      position.add(new Option(label,String(positions.length),false,chosen));
      positions.push({anchor,before});
    }
    const rows = deck.frames.flatMap(f=>f.pages.map(n=>({n,f}))).filter(row=>row.f.id!==old?.id);
    if (old) add('Keep current position',old.anchor,opened.items[opened.items.indexOf(old)+1]?.id,true);
    const boundary = side => ({side,frame:'',neighbour:'',reveal:0});
    add('Beginning',boundary('start'),rows[0]?.f.media?.id);
    for (const [index,{f,n}] of rows.entries()) {
      const label = n+' · '+f.title;
      const next = rows[index+1]?.f.media;
      add('Before '+label,positionAt(deck,n,'before'),f.media?.id);
      add('After '+label,positionAt(deck,n,'after'),next?.id,!old && n===page);
    }
    add('End',boundary('end'));
    load();
  }
  function show() {
    opened = state();
    if (opened.live) { alert('End Presenter Mode before changing the sequence.'); return; }
    opened.pause();
    item.replaceChildren(new Option('Insert new media',''));
    for (const m of opened.items) item.add(new Option(mediaLabel(m)+' — '+m.title,m.id));
    configure();
    dialog.showModal();
  }
  for (const id of ['open-media','settings-media']) document.getElementById(id).onclick = () => {
    if (id==='settings-media') document.getElementById('settings-dialog').close();
    show();
  };
  item.onchange = configure;
  source.onchange = load;
  form.querySelector('header button').onclick = () => dialog.close();
  dialog.onclose = release;
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  async function save(removing) {
    if (busy) return;
    const old = selected(), file = source.files[0];
    if (state().deck !== opened.deck) { note.textContent = 'Slides have changed. Close and reopen Media to review the position.'; return; }
    if (removing) {
      if (state().hasDraft(old.id)) { note.textContent = 'Save the item script before removing it.'; return; }
      if (!confirm('Remove this item and its script from the sequence? The imported file and original will stay on disk.')) return;
    } else if ((!old || file) && !ready) { note.textContent = 'Wait for a playable preview or choose a compatible MP4, WebM or GIF.'; return; }
    const action = {id:old?.id,version:opened.version,remove:removing,title:caption.value.trim(),start:start.value,end:end.value,
      ...positions[position.selectedIndex]};
    busy = true;
    for (const element of form.elements) element.disabled = true;
    note.textContent = 'Saving locally…';
    try {
      const headers = {'X-Studio-Key':key()};
      let body;
      if (file && !removing) {
        const width = visual.videoWidth || visual.naturalWidth, height = visual.videoHeight || visual.naturalHeight;
        action.ratio = width/height;
        action.duration = Number.isFinite(visual.duration) ? visual.duration : 0;
        const scale = Math.min(1,960/width,720/height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1,Math.round(width*scale));
        canvas.height = Math.max(1,Math.round(height*scale));
        canvas.getContext('2d').drawImage(visual,0,0,canvas.width,canvas.height);
        const poster = await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.86));
        headers['X-Poster-Size'] = poster.size;
        headers['X-Media-Action'] = encodeURIComponent(JSON.stringify(action));
        body = new Blob([poster,file]);
      } else {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(action);
      }
      const response = await fetch('/api/media',{method:'POST',headers,body});
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      const target = old?.id ?? result.items.find(i=>!opened.items.some(m=>m.id===i.id))?.id;
      changed(result,target,removing);
      dialog.close();
      if (document.querySelector('video.media-stage')) document.getElementById('slide-stage').focus({preventScroll:true});
    } catch (e) { note.textContent = e.message; }
    finally { busy = false; for (const element of form.elements) element.disabled = false; }
  }
  form.onsubmit = e => { e.preventDefault(); void save(false); };
  remove.onclick = () => save(true);
}
