import { projection, publicPlayback } from './media-player.js';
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
  const media = projection(layer);
  let sequence = -1;
  let applied = -1;
  let painted = -1;
  let renderTicket = 0;
  let loading;
  let lastState;
  let paintFrame;
  let failed = false;
  let rendering = false;
  let ended = false;
  let ready = false;
  let minimumAnnotationVersion = 0;
  let displayed;
  let latestAnnotations;
  let visibleAnnotations;
  let laserTimer;
  let recovery;
  let needsRecovery = true;
  let knownSnapshot = false;
  let deferredState;
  let deferredInk;
  let retryAt = 0;
  let retryDelay = 1000;
  let lastHeartbeat = performance.now();
  let requestedOrder = 0;
  let receivedOrder = 0;
  const session = connectStudioSession('audience', () => {
    finish();
  }, { reconnected: recover, presentation: id, changed: snapshotChanged });

  function acknowledge() {
    channel.postMessage({ type: 'display', peer, ready, painted, failed: failed ? sequence : -1,
      hidden: document.hidden, fullscreen: Boolean(document.fullscreenElement), left: window.screenX, top: window.screenY });
  }

  function drawAnnotations(entry) {
    clearTimeout(laserTimer);
    const hadAnnotations = Boolean(visibleAnnotations);
    visibleAnnotations = entry;
    if (!entry || !displayed) {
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
    return displayed && entry && entry.version >= minimumAnnotationVersion && entry.seq === displayed.seq &&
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
    if (state.seq === applied) {
      if (state.media && !state.black) media.sync();
      if (painted === applied) acknowledge();
      else confirmPaint(renderTicket);
      return;
    }
    lastState = state;
    const ticket = ++renderTicket;
    loading?.abort();
    loading = new AbortController();
    sequence = state.seq;
    rendering = true;
    failed = false;
    if (visibleAnnotations?.snapshot.laser) drawAnnotations({ ...visibleAnnotations, expires: 0 });
    try {
      if (state.ended) return finish(state.seq);
      if (uuid.test(state.generation)) session.open(state.generation);
      if (state.black || !state.media) media.clear();
      if (state.black || state.ended) {
        front.hidden = back.hidden = true;
        displayed = undefined;
        drawAnnotations();
      } else if (state.media) {
        const playback = publicPlayback(state.media);
        if (!playback) throw Error('Invalid media');
        front.hidden = back.hidden = true;
        displayed = undefined;
        drawAnnotations();
        await media.show(playback,loading.signal);
        if (ticket !== renderTicket) return;
        displayed = state;
        drawAnnotations(matchesDisplayed(latestAnnotations) ? latestAnnotations : undefined);
      } else {
        const src = '/slides/' + state.generation + '/' + state.page + '.svg';
        if (front.getAttribute('src') !== src || !front.naturalWidth) {
          await loadSlide(back, src, loading.signal);
          if (ticket !== renderTicket) return;
          front.hidden = true;
          [front, back] = [back, front];
        }
        front.hidden = false;
        displayed = state;
        drawAnnotations(matchesDisplayed(latestAnnotations) ? latestAnnotations : undefined);
      }
      applied = state.seq;
    } catch {
      if (ticket !== renderTicket) return;
      failed = true;
    }
    rendering = false;
    if (failed) acknowledge();
    else confirmPaint(ticket);
  }

  function confirmPaint(ticket) {
    if (paintFrame !== undefined) cancelAnimationFrame(paintFrame);
    paintFrame = undefined;
    if (document.hidden) {
      acknowledge();
      return;
    }
    // Painting is optional while hidden. Never block accepting or decoding state on animation frames.
    paintFrame = requestAnimationFrame(() => {
      paintFrame = requestAnimationFrame(() => {
        paintFrame = undefined;
        if (ticket !== renderTicket || document.hidden || ended) return;
        painted = applied;
        acknowledge();
      });
    });
  }

  function finish(seq = sequence) {
    if (ended) return;
    ended = true;
    media.clear();
    renderTicket++;
    loading?.abort();
    if (paintFrame !== undefined) cancelAnimationFrame(paintFrame);
    front.hidden = back.hidden = true;
    drawAnnotations();
    painted = seq;
    acknowledge();
    clearInterval(heartbeat);
    session.close();
    channel.close();
  }

  function newerInk(data, previous) {
    return !previous || data.seq > previous.seq || (data.seq === previous.seq && data.version > previous.version);
  }

  function snapshotChanged(order) {
    if (!Number.isSafeInteger(order) || order < 0 || ended) return;
    if (order === 0 && knownSnapshot) {
      recover(true);
      return;
    }
    requestedOrder = Math.max(requestedOrder, order);
    if (requestedOrder > receivedOrder && performance.now() >= retryAt) recover(true);
  }

  function recover(background = false) {
    if (ended || (document.hidden && background !== true) || recovery) return;
    if (background !== true) needsRecovery = true;
    if (background !== true && visibleAnnotations?.snapshot.laser) {
      drawAnnotations({ ...visibleAnnotations, expires: 0 });
    }
    const startedOrder = requestedOrder;
    recovery = fetch('/api/presentation/' + id, { cache: 'no-store', signal: AbortSignal.timeout(2500) })
      .then(async response => {
        if (!response.ok) throw new Error('Presentation snapshot unavailable');
        const { snapshot, order } = await response.json();
        if (ended) return;
        receivedOrder = Math.max(receivedOrder, order ?? 0);
        if (snapshot && order < requestedOrder) return; // A newer publication arrived during this request.
        if (!snapshot && knownSnapshot) { finish(); return; }
        if (snapshot) {
          knownSnapshot = true;
          ready = true;
          if (snapshot.seq >= sequence) {
            minimumAnnotationVersion = Math.max(minimumAnnotationVersion, snapshot.annotationVersion);
            if (snapshot.annotations && (!latestAnnotations || latestAnnotations.seq !== snapshot.seq ||
                latestAnnotations.version <= snapshot.annotationVersion)) {
              latestAnnotations = undefined;
              receiveAnnotations({ ...snapshot, version: snapshot.annotationVersion, expires: 0, snapshot: snapshot.annotations });
            }
            void show(snapshot);
          }
        }
        if (!rendering && applied < sequence && lastState) void show(lastState);
        needsRecovery = false;
        retryDelay = 1000;
        retryAt = 0;
        if (deferredInk && (snapshot?.seq !== deferredInk.seq || deferredInk.version > snapshot.annotationVersion)) {
          receiveAnnotations(deferredInk);
        }
        if (deferredState && (!snapshot || deferredState.seq > snapshot.seq)) void show(deferredState);
      }).catch(() => {
        // The existing display heartbeat retries with backoff while the audience can render.
        retryAt = performance.now() + retryDelay;
        retryDelay = Math.min(retryDelay * 2, 15_000);
      }).finally(() => {
        recovery = undefined;
        if (!needsRecovery) deferredState = deferredInk = undefined;
        if (requestedOrder > Math.max(receivedOrder, startedOrder) && performance.now() >= retryAt) recover(true);
      });
  }

  channel.onmessage = async ({ data: packet }) => {
    if (ended) return;
    const data = await verify(packet);
    if (ended) return;
    if (data?.type === 'annotations') {
      if (!needsRecovery) receiveAnnotations(data);
      else if (newerInk(data, deferredInk)) deferredInk = data;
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
      if (!needsRecovery) void show(data);
      else if (!deferredState || data.seq >= deferredState.seq) deferredState = data;
    }
  };
  acknowledge();
  const heartbeat = setInterval(() => {
    const now = performance.now();
    // Some window managers resume timers without a visibility or focus notification.
    const resumedWithoutEvent = now - lastHeartbeat > 2500;
    lastHeartbeat = now;
    if (now >= retryAt) {
      if (requestedOrder > receivedOrder || (needsRecovery && !knownSnapshot)) recover(true);
      else if (resumedWithoutEvent || needsRecovery) recover();
    }
    if (failed && !document.hidden && lastState) void show(lastState);
    acknowledge();
  }, 1000);
  document.addEventListener('fullscreenchange', () => { if (!ended) acknowledge(); });
  document.addEventListener('visibilitychange', () => {
    if (ended) return;
    acknowledge();
    if (!document.hidden) recover();
  });
  document.addEventListener('resume', recover);
  document.addEventListener('freeze', () => {
    needsRecovery = true;
    rendering = false;
    renderTicket++;
    loading?.abort();
  });
  for (const event of ['focus', 'pageshow', 'online']) window.addEventListener(event, recover);
  window.addEventListener('pagehide', event => {
    if (ended) return;
    needsRecovery = true;
    if (!event.persisted) channel.postMessage({ type: 'leaving', peer });
  });
  recover(true); // A background popup can start without ever receiving an initial focus event.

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

function loadSlide(image, src, signal) {
  return new Promise((resolve, reject) => {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(2800)]);
    const listeners = new AbortController();
    const done = error => {
      listeners.abort();
      if (error) reject(error);
      else resolve();
    };
    const options = { signal: listeners.signal };
    limit.addEventListener('abort', () => done(limit.reason), options);
    image.addEventListener('load', loaded, options);
    image.addEventListener('error', () => done(new Error('Compiled slide unavailable')), options);
    image.src = src;
    loaded();
    function loaded() {
      if (image.getAttribute('src') === src && image.complete && image.naturalWidth > 0) done();
    }
  });
}
