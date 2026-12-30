export const mediaLabel = item => item.missing ? 'Missing media' : item.file.endsWith('.gif') ? 'GIF' :
  'Video · ' + clock(item.duration);
export function clock(s) {
  return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2,'0');
}

// Place clips in gaps between original PDF pages. Only split a navigator group
// when a clip actually separates two reveals. Both parts share one script ID.
export function composeDeck(base, items) {
  if (!items.length) return base;
  const slides = base.frames.flatMap(frame => frame.pages.map((page,reveal) => ({frame,page,reveal})));
  const gaps = new Map();
  for (const item of items) {
    const a = item.anchor;
    const group = base.frames.find(f => f.id === a.frame);
    let gap = a.side === 'start' ? 0 : slides.length;
    let displaced = false;
    if (a.side === 'before' || a.side === 'after') {
      if (group) {
        displaced = a.reveal >= group.pages.length;
        gap = group.pages[Math.min(a.reveal,group.pages.length-1)] - Number(a.side === 'before');
      } else {
        displaced = true;
        const neighbour = base.frames.find(f => f.id === a.neighbour);
        if (neighbour) gap = a.side === 'after' ? neighbour.pages[0]-1 : neighbour.pages.at(-1);
      }
    }
    if (!gaps.has(gap)) gaps.set(gap,[]);
    gaps.get(gap).push({...item,displaced});
  }
  const frames = [], steps = [null];
  for (let i=0; i<=slides.length; i++) {
    for (const item of gaps.get(i) ?? []) {
      const label = mediaLabel(item) + (item.displaced ? ' · Check position' : '');
      frames.push({ id:item.id, title:item.title, subtitle:label, text:label, media:item, pages:[steps.length] });
      steps.push({media:item});
    }
    if (i===slides.length) break;
    const slide = slides[i];
    if (frames.at(-1)?.id !== slide.frame.id) frames.push({...slide.frame,offset:slide.reveal,pages:[]});
    frames.at(-1).pages.push(steps.length);
    steps.push(slide);
  }
  return {...base,base,steps,frames,count:steps.length-1};
}

export function positionAt(deck, at, side) {
  const step = deck.steps?.[at];
  if (step?.media) return step.media.anchor;
  const frame = step?.frame ?? deck.frames.find(f=>f.pages.includes(at));
  const neighbour = (deck.base ?? deck).frames.find(f=>f.pages.includes((step?.page ?? at)+(side==='after'?1:-1)));
  return {side,frame:frame?.id ?? '',neighbour:neighbour?.id ?? '',reveal:step?.reveal ?? Math.max(0,frame?.pages.indexOf(at) ?? 0)};
}
