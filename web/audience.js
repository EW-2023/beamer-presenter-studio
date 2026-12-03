import { renderAnnotationLayer } from './annotation-layer.js';
import { validateAnnotationSnapshot } from './annotation-model.js';
import { audienceChannel, createPresentationVerifier, laserLifetime, uuid } from './presentation-channel.js';
import { connectStudioSession } from './studio-session.js';

window.opener = null;
const [id, publicKey, extra] = location.hash.slice(1).split('.');
if (uuid.test(id) && publicKey && extra === undefined && 'BroadcastChannel' in window && crypto.subtle) {
  const verify = await createPresentationVerifier(publicKey);
  if (verify) connect(audienceChannel(id), verify);
}

function connect(channel, verify) {
  const peer = crypto.randomUUID();
  let front = document.getElementById('front');
  let back = document.getElementById('back');
  const layer = document.getElementById('audience-annotations');
  let sequence = -1;
  let painted = -1;
  let failed = false;
  let rendering = false;
  let ended = false;
  let ready = false;
  let minimumAnnotationVersion = 0;
  let displayed;
  let latestAnnotations;
  let visibleAnnotations;
  let laserTimer;
  const session = connectStudioSession('audience', () => {
    ended = true;
    sequence++;
    front.hidden = back.hidden = true;
    drawAnnotations();
  });

  function acknowledge() {
    channel.postMessage({ type: 'display', peer, ready, painted, failed: failed ? sequence : -1,
      fullscreen: Boolean(document.fullscreenElement), left: window.screenX, top: window.screenY });
  }

  function drawAnnotations(entry) {
    clearTimeout(laserTimer);
    const hadAnnotations = Boolean(visibleAnnotations);
    visibleAnnotations = entry;
    if (!entry || front.hidden) {
      layer.classList.add('hidden');
      if (hadAnnotations) renderAnnotationLayer(layer, null);
      return;
    }
    const remaining = entry.expires - Date.now();
    const laser = remaining > 0 && remaining <= laserLifetime ? entry.snapshot.laser : null;
    renderAnnotationLayer(layer, { ...entry.snapshot, laser }, displayed.ratio ?? front.naturalWidth / front.naturalHeight);
    layer.classList.remove('hidden');
    if (laser) laserTimer = setTimeout(() => drawAnnotations({ ...entry, expires: 0 }), remaining);
  }

  function matchesDisplayed(entry) {
    return !front.hidden && displayed && entry && entry.version >= minimumAnnotationVersion && entry.seq === displayed.seq &&
      entry.generation === displayed.generation && entry.page === displayed.page;
  }

  function receiveAnnotations(data) {
    if (!Number.isSafeInteger(data.seq) || data.seq < sequence || !Number.isSafeInteger(data.version) ||
        data.version < Math.max(1, minimumAnnotationVersion) ||
        !uuid.test(data.generation) || !Number.isSafeInteger(data.page) || data.page < 1 || !Number.isSafeInteger(data.expires)) return;
    if (latestAnnotations && (data.seq < latestAnnotations.seq ||
        (data.seq === latestAnnotations.seq && data.version <= latestAnnotations.version))) return;
    const snapshot = validateAnnotationSnapshot(data.snapshot);
    if (!snapshot) return;
    latestAnnotations = { ...data, snapshot };
    if (matchesDisplayed(latestAnnotations)) drawAnnotations(latestAnnotations);
  }

  async function show(state) {
    if (ended || state.seq < sequence || (state.seq === sequence && rendering)) return;
    if (state.seq === painted) { acknowledge(); return; }
    const ticket = sequence = state.seq;
    rendering = true;
    failed = false;
    if (visibleAnnotations?.snapshot.laser) drawAnnotations({ ...visibleAnnotations, expires: 0 });
    try {
      if (state.ended) session.close();
      else if (uuid.test(state.generation)) session.open(state.generation);
      if (state.black || state.ended) {
        front.hidden = back.hidden = true;
        displayed = undefined;
        drawAnnotations();
      } else {
        const src = '/slides/' + state.generation + '/' + state.page + '.svg';
        if (front.getAttribute('src') !== src || !front.naturalWidth) {
          back.src = src;
          await back.decode();
          if (ticket !== sequence) return;
          front.hidden = true;
          [front, back] = [back, front];
        }
        front.hidden = false;
        displayed = state;
        drawAnnotations(matchesDisplayed(latestAnnotations) ? latestAnnotations : undefined);
      }
      // A decoded image is not yet on screen. Allow a paint before acknowledging.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (ticket !== sequence) return;
      painted = sequence;
      ended = state.ended;
    } catch {
      if (ticket !== sequence) return;
      failed = true;
    }
    rendering = false;
    acknowledge();
  }

  channel.onmessage = async ({ data: packet }) => {
    if (ended) return;
    const data = await verify(packet);
    if (ended) return;
    if (data?.type === 'annotations') {
      receiveAnnotations(data);
      return;
    }
    if (data?.type !== 'state' || (data.peer !== undefined && data.peer !== peer) || (!ready && data.peer !== peer) ||
        !Number.isSafeInteger(data.seq) || data.seq < 0 ||
        (data.peer && (!Number.isSafeInteger(data.annotationVersion) || data.annotationVersion < 0)) ||
        (data.ratio !== undefined && (!Number.isFinite(data.ratio) || data.ratio < 0.01 || data.ratio > 100)) ||
        typeof data.black !== 'boolean' || typeof data.ended !== 'boolean') return;
    if (data.black || data.ended || (uuid.test(data.generation) && Number.isSafeInteger(data.page) && data.page > 0)) {
      if (!ready) minimumAnnotationVersion = data.annotationVersion;
      ready = true;
      void show(data);
    }
  };
  acknowledge();
  const heartbeat = setInterval(() => { if (ended) clearInterval(heartbeat); else acknowledge(); }, 1000);
  document.addEventListener('fullscreenchange', acknowledge);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && visibleAnnotations?.snapshot.laser) drawAnnotations(visibleAnnotations);
  });
  window.addEventListener('pageshow', acknowledge);
  window.addEventListener('pagehide', () => channel.postMessage({ type: 'leaving', peer }));

  const fullscreen = () => {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => acknowledge());
    }
  };
  document.addEventListener('click', fullscreen);
  document.addEventListener('keydown', event => {
    if (!event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && ['f', 'enter'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      fullscreen();
    }
  });
}
