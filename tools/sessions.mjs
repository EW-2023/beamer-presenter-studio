const reconnectGraceMs = 8000;
const browserStartupMs = 60000;
const id = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const sessionRoute = new RegExp('^/api/session/(presenter|audience)/(' + id + ')(?:/(' + id + '))?$');

export function createSessions(managed, shutdown, noteGeneration) {
  const connections = new Map();
  let timeout;
  let stopped = false;

  function arm(ms) {
    clearTimeout(timeout);
    if (managed && !stopped && connections.size === 0) timeout = setTimeout(shutdown, ms);
  }

  const heartbeat = setInterval(() => {
    for (const response of connections.keys()) {
      // Never queue heartbeats behind an unwritable socket.
      if (!response.writableNeedDrain) response.write(': studio\n\n');
    }
  }, 15000).unref();

  return {
    started() { arm(browserStartupMs); },

    open(route, req, res, hasGeneration) {
      const match = sessionRoute.exec(route);
      if (!match) return false;
      const [, role, client, generation] = match;
      if (req.method !== 'GET' || req.headers['sec-fetch-site'] !== 'same-origin' ||
          !req.headers.accept?.includes('text/event-stream') ||
          (role === 'audience' && !generation) || (generation && !hasGeneration(generation))) {
        res.writeHead(403, { 'Cache-Control': 'no-store' }).end();
        return true;
      }
      clearTimeout(timeout);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write('retry: 1500\nevent: ready\ndata: ready\n\n');
      connections.set(res, { role, client, generation });
      if (generation) noteGeneration(generation);
      res.once('close', () => {
        connections.delete(res);
        if (generation) noteGeneration(generation);
        if (!connections.size) arm(reconnectGraceMs);
      });
      return true;
    },

    ownsGeneration(generation) {
      return [...connections.values()].some(session => session.generation === generation);
    },

    exitAllowed(client) {
      const presenters = [...connections.values()].filter(session => session.role === 'presenter');
      return presenters.length > 0 && presenters.every(session => session.client === client);
    },

    close() {
      stopped = true;
      clearTimeout(timeout);
      clearInterval(heartbeat);
      for (const response of connections.keys()) response.end('event: exit\ndata: exit\n\n');
    },
  };
}
