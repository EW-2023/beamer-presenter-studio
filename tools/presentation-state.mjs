import { publicPlayback } from '../web/media-player.js';
import { validateAnnotationSnapshot } from '../web/annotation-model.js';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const routePattern = new RegExp('^/api/presentation/(' + uuid.source.slice(1, -1) + ')$');
const counter = value => Number.isSafeInteger(value) && value >= 0;
const disconnectedGrace = 60_000;

export function createPresentationStates() {
  const snapshots = new Map();

  return {
    id: path => routePattern.exec(path)?.[1],
    get: id => snapshots.get(id)?.state,
    order: id => snapshots.get(id)?.order ?? 0,
    holdsGeneration(generation) {
      return [...snapshots.values()].some(({ state }) => !state.ended && state.generation === generation);
    },

    put(id, raw, pageCount) {
      const media = publicPlayback(raw?.media);
      if (raw?.media && !media) return false;
      if (!raw || !uuid.test(raw.owner) || !counter(raw.order) || !counter(raw.seq) || !counter(raw.annotationVersion) ||
          !uuid.test(raw.generation) || !counter(raw.page) || raw.page === 0 || (!pageCount(raw.generation) || (!media && raw.page > pageCount(raw.generation))) ||
          !Number.isFinite(raw.ratio) || raw.ratio < 0.01 || raw.ratio > 100 ||
          typeof raw.black !== 'boolean' || typeof raw.ended !== 'boolean' || (raw.ended && !raw.black)) return false;
      const before = snapshots.get(id);
      if (before && before.owner !== raw.owner) return false;
      if (before && (before.order >= raw.order || before.state.ended ||
          before.state.seq > raw.seq || before.state.annotationVersion > raw.annotationVersion)) return true;
      const annotations = raw.black ? null : validateAnnotationSnapshot(raw.annotations);
      if (!raw.black && !annotations) return false;
      if (annotations) annotations.laser = null;
      const { seq, generation, page, ratio, black, ended, annotationVersion } = raw;
      snapshots.set(id, { owner: raw.owner, order: raw.order, seen: Date.now(),
        state: { seq, generation, page, ratio, black, ended, annotationVersion, annotations, ...(media ? {media} : {}) } });
      return true;
    },

    expire(hasPresenter, now = Date.now()) {
      for (const [id, item] of snapshots) {
        if (!item.state.ended && hasPresenter(item.owner)) item.seen = now;
        else if (now - item.seen >= disconnectedGrace) snapshots.delete(id);
      }
    },
  };
}
