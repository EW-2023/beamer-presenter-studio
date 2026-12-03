const idleTime = 175;
const distanceNeeded = 45;

export function bindSlideWheel(stage, enabled, navigate) {
  let last = -Infinity;
  let lastDelta = 0;
  let sent = -Infinity;
  let direction = 0;
  let distance = 0;
  let locked = false;
  stage.addEventListener('wheel', event => {
    if (!enabled() || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        event.target.closest('button,input,select,a,[contenteditable]') ||
        Math.abs(event.deltaY) <= 1.25 * Math.abs(event.deltaX) || !event.deltaY) return;
    const now = performance.now();
    const unit = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? stage.clientHeight : 1;
    const delta = Math.abs(event.deltaY) * unit;
    const sign = Math.sign(event.deltaY);
    const renewed = now - sent >= 180 && lastDelta < 20 && delta >= 65 && delta > lastDelta * 3;
    if (now - last >= idleTime || renewed) {
      distance = 0;
      locked = false;
    } else if (sign !== direction && delta >= distanceNeeded && now - sent >= 90) {
      distance = 0;
      locked = false;
    }
    last = now;
    lastDelta = delta;
    if (event.cancelable) event.preventDefault();
    if (locked) return;
    if (sign !== direction) distance = 0;
    direction = sign;
    distance += delta;
    if (distance < distanceNeeded) return;
    locked = true;
    sent = now;
    navigate(direction);
  }, { passive: false });
}
