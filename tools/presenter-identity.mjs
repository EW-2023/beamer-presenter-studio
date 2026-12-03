export const frameIdPattern = /^(?:f\d{2,}|f-[a-zA-Z0-9][\w.-]{0,95}|label:[\w:.-]{1,100})$/;
export const sectionIdPattern = /^s-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function validateScriptLinks(scripts, deck, exact = false) {
  if (!deck?.stableIds) return;
  const established = (deck.identities ?? []).filter(entry => entry.scriptId);
  const owners = new Map(established.map(({ scriptId, id }) => [scriptId, id]));
  const sections = new Map(established.map(({ id, scriptId }) => [id, scriptId]));
  for (const [id, script] of Object.entries(scripts)) {
    const owner = owners.get(script.sectionId);
    if (owner && owner !== id) throw new Error('Script section ' + script.sectionId + ' belongs to frame ' + owner + '. Restore its presenter comment.');
    if (sections.has(id) && sections.get(id) !== script.sectionId) {
      throw new Error('The established script reference for frame ' + id + ' changed. Restore its presenter-script-id comment.');
    }
  }
  for (const { id, scriptId } of deck.frames) {
    const section = scripts[id];
    if ((section && !section.sectionId) || (scriptId && section?.sectionId !== scriptId) ||
        (exact && (scriptId ?? null) !== (section?.sectionId ?? null))) {
      throw new Error('The established script reference for frame ' + id + ' changed. Restore its presenter-script-id comment.');
    }
  }
}

export function bindStableFrames(frames, configured, previous, scripts) {
  const identities = new Map((previous?.identities ?? []).map(entry => [entry.id, entry]));
  const used = new Set();
  const bound = frames.map(frame => {
    const id = frame.sourceId || (frame.label ? 'label:' + frame.label : '');
    if (!frameIdPattern.test(id)) {
      throw new Error('A frame lacks a persistent ID. Restore its presenter-frame-id comment, or give the new frame a unique ID.');
    }
    if (used.has(id)) throw new Error('Duplicate presenter frame ID ' + id + '. Give the copied frame a new ID.');
    used.add(id);
    return { ...frame, id, group: frame.section || configured.find(binding => binding.id === id)?.group,
      scriptId: identities.get(id)?.scriptId };
  });
  validateScriptLinks(scripts, { stableIds: true, frames: bound, identities: [...identities.values()] });
  for (const frame of bound) {
    frame.scriptId ??= scripts[frame.id]?.sectionId;
    identities.set(frame.id, { ...frame });
  }
  return { stableIds: true, frames: bound, identities: [...identities.values()] };
}
