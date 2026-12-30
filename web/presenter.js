import { validateAnnotationSnapshot } from './annotation-model.js';
import { audienceChannel, createPresentationSigner, laserLifetime, uuid } from './presentation-channel.js';

const $ = id => document.getElementById(id);
const setText = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
const timeout = 4500;

export function setupPresenter({ current, committedAnnotations, saveAudienceState, modal, onStart, onEnd, onBlackChange, applyDeck }) {
  const supported = 'BroadcastChannel' in window && Boolean(crypto.randomUUID && crypto.subtle);
  const display = $('audience-display');
  const manual = $('audience-tab');
  const openAudience = $('audience-window');
  let session;
  let nextId;
  let signer;
  let latestAnnotations;
  let screens;
  let choices = [];
  let placement = null;
  let queued = '';
  let queuedDeck = '';
  let approval;

  function slideCoordinates() {
    const { generation, page, ratio, media } = current();
    return { generation, page, media, ratio: Number.isFinite(ratio) && ratio >= 0.01 && ratio <= 100 ? ratio : undefined };
  }

  function url() {
    const key = session?.signer ?? signer;
    if (!key) return;
    nextId ??= crypto.randomUUID();
    return '/audience#' + (session?.id ?? nextId) + '.' + key.publicKey;
  }

  function prepareSigner() {
    signer = undefined;
    openAudience.disabled = true;
    manual.removeAttribute('href');
    if (!supported) return;
    void createPresentationSigner().then(key => {
      signer = key;
      manual.href = url();
      openAudience.disabled = false;
    }).catch(() => {
      setText('display-message', 'This browser could not set up a secure Audience View.');
    });
  }

  function openSettings() {
    if (!supported) return;
    const href = url();
    if (href) manual.href = href;
    render();
    modal('presenter-dialog');
  }

  function render() {
    // A hidden attribute mutation triggers language review across the script.
    const controls = $('presenter-controls');
    if (controls.hidden !== !session) controls.hidden = !session;
    $('end-presenter').hidden = !session;
    $('presenter-queued').hidden = !session || !queued;
    $('review-live-deck').hidden = !session || !queuedDeck;
    setText('presenter-queued', queued);
    if (!session) {
      setText('presenter-detail', 'Audience View is not open.');
      return;
    }
    const { state, last, popup, opened, sent } = session;
    const recent = last && performance.now() - last.at < timeout;
    let status = 'Audience connecting';
    let tone = 'warning';
    let detail = '';
    if (popup?.closed && !recent) {
      status = 'Audience closed';
    } else if (last?.hidden && (recent || (popup && !popup.closed))) {
      status = 'Audience inactive';
      detail = 'The studio keeps the current slide ready while the audience window is hidden.';
    } else if (recent && last.failed === state.seq) {
      status = 'Audience render failed';
      detail = 'The audience keeps its last rendered image or black screen. The studio will retry.';
      tone = 'error';
    } else if (recent && last.painted === state.seq) {
      status = state.black ? 'Audience black' : 'Audience synchronised';
      tone = 'ok';
    } else if (recent) {
      status = performance.now() - sent < timeout ? 'Audience updating' : 'Audience connection interrupted';
    } else if (performance.now() - opened >= timeout) {
      status = last ? 'Audience connection interrupted' : 'Audience unreachable';
    }
    if (recent) detail = [detail, last.fullscreen ? 'Fullscreen active.' : 'Fullscreen unconfirmed.'].filter(Boolean).join(' ');
    $('audience-status').dataset.state = tone;
    $('audience-status').title = [status, detail, queued].filter(Boolean).join(' ');
    setText('audience-status-text', status);
    setText('presenter-detail', [status + '.', detail].filter(Boolean).join(' '));
    $('audience-black').setAttribute('aria-pressed', String(state.black));
    setText('audience-black', state.black ? 'Restore slide' : 'Black screen');
    setText('audience-window', popup && !popup.closed ? 'Focus audience window' : 'Open audience window');
    if (recent && placement) {
      const { left, top, width, height } = placement;
      const inside = last.left >= left && last.left < left + width && last.top >= top && last.top < top + height;
      setText('display-message', inside ? 'Audience window position matches the selected display.' :
        'The window position could not be confirmed. Move the Audience View manually if needed.');
    }
  }

  function sendState(live, peer) {
    const { state } = live;
    const packet = peer ? live.signer.sign({ ...state, peer, annotationVersion: live.annotationVersion }) :
      (live.statePacket ??= live.signer.sign(state));
    void packet.then(message => {
      if (live.state === state) live.channel.postMessage(message);
    }).catch(() => {});
  }

  function sendAnnotations(live) {
    const packet = live.annotationPacket;
    if (!packet) return;
    void packet.then(message => {
      if (session === live && live.annotationPacket === packet) live.channel.postMessage(message);
    }).catch(() => {});
  }

  function sendRecovery(live) {
    const snapshot = live.recovery;
    if (live.saving || !snapshot || snapshot === live.saved) return;
    live.saving = true;
    void saveAudienceState(live.id, snapshot).then(() => { live.saved = snapshot; }).catch(() => {})
      .finally(() => {
        live.saving = false;
        if (live.recovery !== snapshot) sendRecovery(live);
      });
  }

  function prepareRecovery(live) {
    const state = live.state;
    const annotations = state.black ? null : committedAnnotations();
    const previous = live.recovery;
    const oldInk = previous?.annotations;
    if (previous?.seq === state.seq && oldInk?.hidden === annotations?.hidden &&
        oldInk?.objects.length === annotations?.objects.length &&
        (!annotations || annotations.objects.every((object, i) => object === oldInk.objects[i]))) return;
    live.recovery = { ...state, annotations, order: (previous?.order ?? 0) + 1,
      annotationVersion: ++live.annotationVersion };
    sendRecovery(live);
  }

  function flushAnnotations(live) {
    clearTimeout(live.annotationTimer);
    live.annotationTimer = undefined;
    prepareRecovery(live);
    const { seq, generation, page, black } = live.state;
    const entry = latestAnnotations;
    if (black || !entry || entry.generation !== generation || entry.page !== page) return;
    const expires = entry.expires > Date.now() ? entry.expires : 0;
    const snapshot = expires ? entry.snapshot : { ...entry.snapshot, laser: null };
    live.annotationPacket = live.signer.sign({ type: 'annotations', seq, generation, page,
      version: ++live.annotationVersion, expires, snapshot });
    sendAnnotations(live);
  }

  function start(popup = null) {
    if (session) {
      if (popup) session.popup = popup;
      session.opened = performance.now();
      render();
      return;
    }
    const id = nextId;
    const channel = audienceChannel(id);
    const live = session = { id, channel, signer, popup, opened: performance.now(), sent: performance.now(), last: null,
      annotationVersion: 0, state: { type: 'state', seq: 0, ...slideCoordinates(), black: false, ended: false } };
    channel.onmessage = ({ data }) => {
      if (typeof data?.peer !== 'string' || !uuid.test(data.peer)) return;
      if (data.type === 'leaving' && live.last?.peer === data.peer) {
        live.last.at = -Infinity;
      } else if (data.type === 'display' && Number.isSafeInteger(data.painted) && data.painted >= -1 &&
        Number.isSafeInteger(data.failed) && data.failed >= -1 && data.painted <= live.state.seq && data.failed <= live.state.seq) {
        const { peer, ready, painted, failed, fullscreen, hidden, left, top } = data;
        const joined = live.last?.peer !== peer;
        live.last = { peer, painted, failed, fullscreen: fullscreen === true, hidden: hidden === true,
          left: Number.isFinite(left) ? left : undefined, top: Number.isFinite(top) ? top : undefined, at: performance.now() };
        if (ready === false) sendState(live, peer);
        if (joined || ready === false) sendAnnotations(live);
      }
      if (session === live) render();
    };
    live.heartbeat = setInterval(() => {
      sendRecovery(live);
      sendState(live);
      sendAnnotations(live);
      if (session === live) render();
    }, 950);
    onStart?.();
    sendState(live);
    flushAnnotations(live);
    render();
  }

  function publish(changes) {
    if (!session) return;
    session.sent = performance.now();
    session.state = { ...session.state, ...changes, seq: session.state.seq + 1 };
    session.statePacket = undefined;
    session.annotationPacket = undefined;
    sendState(session);
    flushAnnotations(session);
    render();
  }

  function toggleBlack() {
    if (!session) return;
    const black = !session.state.black;
    if (latestAnnotations?.snapshot.laser) latestAnnotations.snapshot.laser = null;
    onBlackChange?.(black);
    publish({ ...slideCoordinates(), black });
  }

  function update() {
    if (!session) return;
    const slide = slideCoordinates();
    if (slide.page !== session.state.page || slide.generation !== session.state.generation || slide.ratio !== session.state.ratio) publish(slide);
  }

  function resetDisplays() {
    const prior = choices[Number(display.value) - 1];
    choices = [...screens.screens];
    display.length = 1;
    choices.forEach((screen, index) => {
      const label = screen.label || 'Display ' + (index + 1);
      const position = screen.left + ', ' + screen.top;
      const here = screen === screens.currentScreen ? ' · studio display' : '';
      display.add(new Option(label + ' · ' + screen.width + ' × ' + screen.height + ' · ' + position + here, index + 1));
    });
    const index = choices.indexOf(prior);
    display.value = index < 0 ? '' : String(index + 1);
  }

  $('detect-displays').addEventListener('click', async () => {
    if (!window.getScreenDetails) {
      setText('display-message', 'This browser does not offer display selection. Move the audience window manually.');
      return;
    }
    try {
      if (!screens) {
        screens = await window.getScreenDetails();
        screens.addEventListener('screenschange', () => {
          placement = null;
          resetDisplays();
          setText('display-message', 'Displays changed. Check the Audience View position.');
        });
        screens.addEventListener('currentscreenchange', resetDisplays);
      }
      resetDisplays();
      setText('display-message', choices.length > 1 ? 'Select the projector before opening or moving the audience window.' :
        'The browser reports one display. Check Windows Extended Display mode.');
    } catch {
      setText('display-message', 'Display access is unavailable. Move the audience window manually.');
    }
  });
  display.addEventListener('change', () => {
    placement = null;
    const selected = choices[Number(display.value) - 1];
    setText('display-message', selected === screens?.currentScreen && selected ? 'This is the display holding the studio. Confirm your projector selection.' : '');
  });
  openAudience.addEventListener('click', () => {
    const href = url();
    if (!href) return;
    const selected = choices[Number(display.value) - 1];
    placement = selected ? { left: selected.left, top: selected.top, width: selected.width, height: selected.height } : null;
    const popup = session?.popup;
    if (popup && !popup.closed) {
      if (selected) {
        try { popup.moveTo(selected.availLeft, selected.availTop); } catch { /* browser controls placement */ }
      }
      popup.focus();
      $('presenter-dialog').close();
      return;
    }
    const bounds = selected ? ',left=' + selected.availLeft + ',top=' + selected.availTop +
      ',width=' + Math.min(selected.availWidth, 1100) + ',height=' + Math.min(selected.availHeight, 760) : ',width=1000,height=700';
    let candidate;
    try { candidate = window.open(href, 'defence-audience-' + (session?.id ?? nextId), 'popup' + bounds); }
    catch { /* browser blocked the popup */ }
    if (!candidate) {
      setText('display-message', 'The popup was blocked. Use Open as tab, then drag the tab out to move it independently.');
      return;
    }
    start(candidate);
    $('presenter-dialog').close();
  });
  manual.addEventListener('click', event => {
    if (!url()) { event.preventDefault(); return; }
    start();
    $('presenter-dialog').close();
  });
  $('audience-status').addEventListener('click', openSettings);
  $('open-presenter').addEventListener('click', openSettings);
  $('audience-black').addEventListener('click', toggleBlack);
  $('review-live-deck').addEventListener('click', () => {
    approval = { generation: queuedDeck };
    setText('apply-live-deck-message', '');
    $('presenter-dialog').close();
    modal('apply-live-deck-dialog');
  });
  $('apply-live-deck').addEventListener('click', async event => {
    const live = session;
    const selected = approval;
    const dialog = $('apply-live-deck-dialog');
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await applyDeck(selected.generation, () => session === live && approval === selected && dialog.open);
      dialog.close();
    } catch (error) {
      setText('apply-live-deck-message', error.message);
    } finally { button.disabled = false; }
  });
  $('end-presenter').addEventListener('click', () => {
    $('presenter-dialog').close();
    modal('end-presenter-dialog');
  });
  function end() {
    if (!session) return;
    publish({ black: true, ended: true });
    const previous = session;
    session = null;
    nextId = undefined;
    latestAnnotations = undefined;
    prepareSigner();
    placement = null;
    // Leave a short recovery window for a disconnected audience to request the final black frame.
    clearInterval(previous.heartbeat);
    clearTimeout(previous.annotationTimer);
    previous.channel.onmessage = ({ data }) => {
      if (data?.type !== 'display' || typeof data.peer !== 'string' || !uuid.test(data.peer)) return;
      if (data.ready === false) sendState(previous, data.peer);
      else if (data.painted !== previous.state.seq) sendState(previous);
    };
    setTimeout(() => previous.channel.close(), 45_000);
    $('end-presenter-dialog').close();
    render();
    onEnd();
  }
  $('confirm-end-presenter').addEventListener('click', end);
  prepareSigner();

  return {
    ready() {
      $('open-presenter').disabled = !supported;
      if (!supported) $('open-presenter').title = 'This browser does not support local audience synchronisation.';
    },
    get live() { return Boolean(session); },
    end,
    update,
    playback() { if (session && !session.state.black) publish(slideCoordinates()); },
    setAnnotations(snapshot) {
      const safe = validateAnnotationSnapshot(snapshot);
      if (!safe) return;
      latestAnnotations = { ...slideCoordinates(), snapshot: safe, expires: safe.laser ? Date.now() + laserLifetime : 0 };
      const live = session;
      if (!live) return;
      if (live.state.generation !== latestAnnotations.generation || live.state.page !== latestAnnotations.page) {
        update();
      } else if (!live.state.black && live.annotationTimer === undefined) {
        prepareRecovery(live);
        live.annotationTimer = setTimeout(() => flushAnnotations(live), 24);
      }
    },
    queue({ deck, script }) {
      queuedDeck = deck;
      queued = [deck && 'Slide revision', script && 'External script changes'].filter(Boolean).join(' and ');
      if (queued) queued += ' will be applied when the presentation ends.';
      render();
    },
    toggleBlack,
  };
}
