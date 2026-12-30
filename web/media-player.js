import { clock } from './media-sequence.js';

function dispose(element) {
  if (!element) return;
  element.remove();
  element.removeAttribute('src');
  if (element.load) element.load();
}

export function createPlayer(mount, publish, advance, layout) {
  const bar = document.createElement('div');
  bar.className = 'media-controls';
  bar.hidden = true;
  bar.innerHTML = `<button type="button">Play</button><button type="button">Restart</button>
    <input aria-label="Seek" type="range" min="0" step=".05" value="0">
    <output></output><button type="button">Unmute</button>
    <input aria-label="Volume" type="range" min="0" max="1" step=".05" value="1">
    <span role="status"></span>`;
  mount.after(bar);
  const [play,restart,mute] = bar.querySelectorAll('button');
  const [seek,volume] = bar.querySelectorAll('input');
  const time = bar.querySelector('output'), status = bar.querySelector('span');
  let item, visual, moving = false, black = false, run = 0;
  bar.onwheel = e=>e.stopPropagation();
  bar.onkeydown = e=>{ if (e.key !== 'Escape') e.stopPropagation(); };
  function pause() {
    moving = false;
    visual?.pause?.();
    play.textContent = 'Play';
  }
  function start() {
    if (!visual?.play || black) return;
    const video = visual;
    video.play().catch(e=>{
      if (visual === video && e.name !== 'AbortError') status.textContent = 'Press Play or replace this video in Media.';
    });
  }
  function toggle() {
    if (!visual?.play || black) return;
    if (visual.paused) start();
    else pause();
  }
  play.onclick = toggle;
  play.title = 'Play or pause (Space)';
  play.setAttribute('aria-keyshortcuts', 'Space');
  restart.onclick = () => {
    if (black) return;
    if (visual.play) { visual.currentTime = 0; start(); }
    else { const current = item; item = null; show(current); publish(); }
  };
  seek.oninput = () => { if (visual?.duration) visual.currentTime = Number(seek.value); };
  volume.oninput = () => { visual.volume = Number(volume.value); };
  mute.onclick = () => {
    visual.muted = !visual.muted;
    mute.textContent = visual.muted ? 'Unmute' : 'Mute';
  };
  function show(next) {
    if (next && item === next) return visual;
    pause();
    dispose(visual);
    visual = null;
    item = next;
    bar.hidden = !next;
    if (!item) return;
    run++;
    const gif = item.file.endsWith('.gif');
    const node = visual = document.createElement(gif?'img':'video');
    node.className = 'media-stage';
    node.style.setProperty('--media-ratio',item.ratio);
    for (const el of [play,seek,time,mute,volume]) el.hidden = gif;
    status.textContent = 'Loading…';
    node.onerror = () => {
      if (visual !== node) return;
      pause();
      status.textContent = 'Unavailable. Replace the file in Media.';
      publish();
    };
    if (gif) node.onload = () => {
      if (node === visual) { status.textContent = ''; layout(); }
    };
    else {
      node.muted = true;
      node.playsInline = true;
      node.loop = item.end === 'loop';
      node.volume = Number(volume.value);
      mute.textContent = 'Unmute';
      time.textContent = '';
      seek.value = 0;
      const progress = () => {
        if (node !== visual || !Number.isFinite(node.duration)) return;
        seek.max = node.duration;
        seek.value = node.currentTime;
        time.textContent = clock(node.currentTime)+' / −'+clock(Math.max(0,node.duration-node.currentTime));
      };
      node.ontimeupdate = progress;
      node.ondurationchange = progress;
      node.onloadedmetadata = () => {
        if (node === visual && node.duration === Infinity && node.seekable.length) {
          node.addEventListener('seeked', () => { if (node === visual) node.currentTime = 0; }, {once:true});
          node.currentTime = 1e9;
        }
      };
      node.onloadeddata = () => {
        if (node !== visual) return;
        status.textContent = '';
        progress();
        layout();
        if (!black && item.start === 'auto') start();
      };
      for (const name of ['playing','pause','waiting','seeking','seeked','ended']) {
        node.addEventListener(name,()=>{
          if (visual !== node) return;
          if (black) pause();
          moving = !node.paused && !node.seeking && !black && name !== 'waiting' && node.readyState >= 3;
          play.textContent = node.paused ? 'Play' : 'Pause';
          status.textContent = name === 'waiting' ? 'Buffering…' : '';
          if (name !== 'seeking') publish();
          if (name === 'ended' && item.end === 'advance' && !black) advance();
        });
      }
    }
    node.src = '/media/'+item.file;
    mount.prepend(node);
    return node;
  }
  return {
    show, pause, toggle, get visual() { return visual; },
    get videoActive() { return Boolean(visual?.play) && !black; },
    blackout(value) { black = value; bar.hidden = value || !item; if (black) pause(); },
    snapshot() {
      if (!item) return null;
      return {file:item.file,run,time:visual.currentTime || 0,at:Date.now(),playing:moving && !black,
        loop:item.end === 'loop'};
    },
  };
}

// The audience never receives titles, local paths, preferences or script content.
export function publicPlayback(raw) {
  if (!raw || typeof raw.file !== 'string' || !/^[0-9a-f]{64}\.(gif|mp4|webm)$/.test(raw.file) ||
      !Number.isSafeInteger(raw.run) || !Number.isSafeInteger(raw.at) || !Number.isFinite(raw.time) ||
      raw.time < 0 || typeof raw.playing !== 'boolean' || typeof raw.loop !== 'boolean') return null;
  const {file,run,at,time,playing,loop} = raw;
  return {file,run,at,time,playing,loop};
}

export function projection(layer) {
  let visual, latest;
  function clear() {
    dispose(visual);
    visual = latest = null;
  }
  function sync() {
    if (!visual?.play || !visual.duration) return;
    const {time,playing,at,loop} = latest;
    const elapsed = time + (playing ? Math.max(0,Date.now()-at)/1000 : 0);
    const target = loop && Number.isFinite(visual.duration) ? elapsed % visual.duration : Math.min(elapsed,visual.duration);
    visual.loop = loop;
    if (Math.abs(target-visual.currentTime) > (playing ? .25 : .03)) visual.currentTime = target;
    if (!playing || target >= visual.duration) visual.pause();
    else if (visual.paused) void visual.play().catch(()=>{});
  }
  async function show(media,signal) {
    const fresh = !visual || latest.file !== media.file || latest.run !== media.run || visual.error;
    if (fresh) clear();
    latest = media;
    if (!visual) {
      visual = document.createElement(media.file.endsWith('.gif')?'img':'video');
      visual.className = 'projection';
      visual.muted = true;
      visual.playsInline = true;
      layer.before(visual);
      visual.src = '/media/'+media.file;
    }
    const node = visual;
    if (node.play && node.readyState < 2) {
      await new Promise((resolve,reject)=>{
        const limit = AbortSignal.any([signal,AbortSignal.timeout(15000)]);
        // A seek can drop readyState to HAVE_METADATA after loadeddata has
        // already fired. Wait for a usable frame, including subsequent seeks.
        const events = ['loadeddata','seeked','canplay','error'];
        const finish = () => {
          const failed = limit.aborted || node.error;
          if (!failed && node.readyState < 2) return;
          for (const name of events) node.removeEventListener(name,finish);
          limit.removeEventListener('abort',finish);
          if (failed) reject(Error('Playback unavailable'));
          else resolve();
        };
        for (const name of events) node.addEventListener(name,finish);
        limit.addEventListener('abort',finish);
        finish();
      });
    } else if (!node.play) await node.decode();
    if (node === visual && !signal.aborted) sync();
  }
  return {clear,show,sync};
}
