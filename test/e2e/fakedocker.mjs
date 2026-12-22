// A disposable stand-in for the Docker Engine API on a Unix socket, for the
// Compose update helper (internal/updater, `akkoord updater`). The runner has
// no Docker, so images are local executables and containers are real
// processes: the app's container really stops, a new release really starts on
// the same port and database, and the health check asks its /healthz like the
// image's HEALTHCHECK does. Only the calls the helper makes are served.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';

const APP = '/usr/local/bin/akkoord'; // the binary's path inside the image

/**
 * images: { ref: { id, cmd: [executable, ...prefix args] } } the registry
 * can pull; local: refs already on the engine. Returns the engine.
 */
export function startEngine({ socket, registry, local, log = () => {} }) {
  const images = new Map(Object.entries(local));
  const containers = new Map();
  const execs = new Map();
  const id = () => randomBytes(32).toString('hex');
  const image = ref => images.get(ref) || [...images.values()].find(i => i.id === ref);
  const byName = name => [...containers.values()].find(c => c.name === name);
  const find = key => containers.get(key) || byName(key) || [...containers.values()].find(c => c.id.startsWith(key));
  const argv = (img, args) => {
    if (args[0] !== APP) throw new Error('unknown entry point ' + args[0]);
    return [img.cmd[0], [...img.cmd.slice(1), ...args.slice(1)]];
  };

  function start(c) {
    if (c.proc) return;
    const img = image(c.config.Image);
    const [file, args] = argv(img, [...(c.config.Entrypoint || []), ...(c.config.Cmd || [])]);
    const proc = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    c.proc = proc; c.running = true; c.exit = 0; c.out = []; c.started = Date.now();
    c.health = c.probe ? 'starting' : undefined; c.fails = 0;
    proc.stdout.on('data', d => c.out.push(d));
    proc.stderr.on('data', d => log(`[${c.name}] ${d}`));
    proc.on('exit', code => { c.running = false; c.exit = code ?? 137; c.proc = null; clearInterval(c.timer); c.done?.() });
    c.finished = new Promise(r => { c.done = r });
    if (c.probe) c.timer = setInterval(async () => {
      try {
        const r = await fetch(`http://${c.probe}/healthz`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { c.health = 'healthy'; c.fails = 0 } else c.fails++;
      } catch { c.fails++ }
      // As the image's HEALTHCHECK: a start period, then three failures.
      if (c.fails >= 3 && Date.now() - c.started > 4000) c.health = 'unhealthy';
    }, 500);
  }
  async function stop(c, seconds = 10) {
    if (!c.proc) return;
    const done = c.finished;
    c.proc.kill('SIGTERM');
    const t = setTimeout(() => c.proc?.kill('SIGKILL'), seconds * 1000);
    await done; clearTimeout(t);
  }
  function create(name, config) {
    if (name && byName(name)) return null;
    const c = { id: id(), name: name || 'probe-' + randomBytes(3).toString('hex'), config, running: false };
    const args = [...(config.Entrypoint || []), ...(config.Cmd || [])];
    const at = args.indexOf('-addr');
    c.probe = !config.NetworkDisabled && at >= 0 ? args[at + 1] : '';
    containers.set(c.id, c);
    return c;
  }
  const frame = (type, data) => { const h = Buffer.alloc(8); h[0] = type; h.writeUInt32BE(data.length, 4); return Buffer.concat([h, data]) };
  const inspect = c => ({
    Id: c.id, Name: '/' + c.name, Image: image(c.config.Image)?.id,
    Config: { ...c.config, Labels: c.config.Labels || {} },
    State: { Running: c.running, Status: c.running ? 'running' : 'exited', ExitCode: c.exit ?? 0, ...(c.health ? { Health: { Status: c.health } } : {}) },
    HostConfig: c.config.HostConfig || { NetworkMode: 'e2e_default' },
    NetworkSettings: { Networks: { e2e_default: { Aliases: ['akkoord'] } } },
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://docker');
    const path = url.pathname.replace(/^\/v\d+\.\d+/, '');
    const q = url.searchParams;
    let body = '';
    for await (const chunk of req) body += chunk;
    const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(value === undefined ? '' : JSON.stringify(value)) };
    const fail = (status, message) => json(status, { message });
    let m;
    try {
      if (req.method === 'GET' && path === '/containers/json') {
        const want = JSON.parse(q.get('filters') || '{}').label || [];
        const list = [...containers.values()].filter(c => want.every(l => { const [k, v] = l.split('='); return (c.config.Labels || {})[k] === v }));
        return json(200, list.map(c => ({ Id: c.id, Names: ['/' + c.name] })));
      }
      if ((m = path.match(/^\/containers\/([^/]+)\/json$/)) && req.method === 'GET') {
        const c = find(m[1]); return c ? json(200, inspect(c)) : fail(404, 'no such container');
      }
      if (path === '/containers/create' && req.method === 'POST') {
        const config = JSON.parse(body);
        if (!image(config.Image)) return fail(404, 'no such image');
        const c = create(q.get('name'), config);
        return c ? json(201, { Id: c.id }) : fail(409, 'name in use');
      }
      if ((m = path.match(/^\/containers\/([^/]+)\/(start|stop|wait|rename|logs|exec)$/))) {
        const c = find(m[1]);
        if (!c) return fail(404, 'no such container');
        switch (m[2]) {
          case 'start':
            if (c.running) return json(304);
            if (c.probe && [...containers.values()].some(o => o !== c && o.running && o.probe === c.probe)) return fail(500, 'port is already allocated');
            start(c); return json(204);
          case 'stop': await stop(c, Number(q.get('t') || 10)); return json(204);
          case 'wait': if (c.running) await c.finished; return json(200, { StatusCode: c.exit });
          case 'rename': if (byName(q.get('name'))) return fail(409, 'name in use'); c.name = q.get('name'); return json(204);
          case 'logs': res.writeHead(200); return res.end(frame(1, Buffer.concat(c.out || [])));
          case 'exec': {
            if (!c.running) return fail(409, 'container is not running');
            const e = { id: id(), container: c, cmd: JSON.parse(body).Cmd, running: false, exit: 0 };
            execs.set(e.id, e); return json(201, { Id: e.id });
          }
        }
      }
      if ((m = path.match(/^\/containers\/([^/]+)$/)) && req.method === 'DELETE') {
        const c = find(m[1]);
        if (!c) return fail(404, 'no such container');
        await stop(c, 1); containers.delete(c.id); return json(204);
      }
      if (path === '/images/create' && req.method === 'POST') {
        const ref = q.get('fromImage') + ':' + (q.get('tag') || 'latest');
        const img = registry[ref];
        if (!img) return fail(404, `manifest for ${ref} not found`);
        images.set(ref, img);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: 'Pulling from ' + q.get('fromImage') }) + '\n' + JSON.stringify({ status: 'Downloaded newer image for ' + ref }) + '\n');
      }
      if ((m = path.match(/^\/images\/(.+)\/json$/)) && req.method === 'GET') {
        const img = image(decodeURIComponent(m[1])); return img ? json(200, { Id: img.id }) : fail(404, 'no such image');
      }
      if ((m = path.match(/^\/images\/(.+)\/tag$/)) && req.method === 'POST') {
        const img = image(decodeURIComponent(m[1])); if (!img) return fail(404, 'no such image');
        images.set(q.get('repo') + ':' + q.get('tag'), img); return json(201);
      }
      if ((m = path.match(/^\/exec\/([^/]+)\/json$/)) && req.method === 'GET') {
        const e = execs.get(m[1]); return e ? json(200, { Running: e.running, ExitCode: e.exit }) : fail(404, 'no such exec');
      }
      if ((m = path.match(/^\/networks\/([^/]+)\/connect$/)) && req.method === 'POST') return json(200);
      fail(404, 'not served by the e2e engine: ' + req.method + ' ' + path);
    } catch (err) { fail(500, String(err?.message || err)) }
  });

  // exec start is hijacked: stdin and multiplexed output on the same socket.
  server.on('upgrade', (req, socket, head) => {
    const m = new URL(req.url, 'http://docker').pathname.replace(/^\/v\d+\.\d+/, '').match(/^\/exec\/([^/]+)\/start$/);
    const e = m && execs.get(m[1]);
    if (!e || !e.container.running) { socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n'); return }
    socket.write('HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n');
    const [file, args] = argv(image(e.container.config.Image), e.cmd);
    const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    e.running = true;
    // The start request's own JSON body may come first on the stream (the
    // HTTP parser hands over an upgrade at the end of the headers or of the
    // body, depending on the version).
    let skip = Number(req.headers['content-length'] || 0), first = true;
    const input = d => {
      if (first) { first = false; if (!d.subarray(0, 10).toString().startsWith('{"Detach"')) skip = 0 }
      if (skip) { const n = Math.min(skip, d.length); skip -= n; d = d.subarray(n) }
      if (d.length) child.stdin.write(d);
    };
    if (head?.length) input(head);
    socket.on('data', input);
    socket.on('end', () => child.stdin.end());
    socket.on('error', () => {});
    child.stdin.on('error', () => {});
    child.stdout.on('data', d => socket.write(frame(1, d)));
    child.stderr.on('data', d => socket.write(frame(2, d)));
    child.on('close', code => { e.exit = code ?? 1; e.running = false; socket.end() });
  });

  rmSync(socket, { force: true });
  const ready = new Promise((resolve, reject) => { server.once('error', reject); server.listen(socket, resolve) });
  return {
    ready, containers, images,
    /** Create and start a container as `docker compose up` would. */
    async up(name, labels, ref, args) {
      const c = create(name, { Image: ref, Labels: labels, Entrypoint: [APP, ...args], Cmd: [], HostConfig: { NetworkMode: 'e2e_default' } });
      start(c);
      return c;
    },
    app: () => [...containers.values()].find(c => !c.name.endsWith('-previous') && c.probe),
    async close() {
      for (const c of containers.values()) await stop(c, 2);
      await new Promise(r => server.close(r));
      rmSync(socket, { force: true });
    },
  };
}
