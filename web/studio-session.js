export function connectStudioSession(role, stopped) {
  const id = crypto.randomUUID();
  let events;
  let selected;
  let finished = false;

  function connect() {
    if (finished || events || selected === undefined) return;
    events = new EventSource('/api/session/' + role + '/' + id + (selected ? '/' + selected : ''));
    events.addEventListener('exit', () => {
      close();
      stopped();
    });
  }

  function disconnect() {
    events?.close();
    events = undefined;
  }

  function close() {
    finished = true;
    disconnect();
    window.removeEventListener('pagehide', disconnect);
    window.removeEventListener('pageshow', connect);
  }

  window.addEventListener('pagehide', disconnect);
  window.addEventListener('pageshow', connect);

  return {
    id,
    open(generation = '') {
      if (generation !== selected) {
        disconnect();
        selected = generation;
      }
      connect();
    },
    close,
  };
}
