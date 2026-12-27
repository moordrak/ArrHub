// ArrHub agent – a small program that runs next to Docker on each server and lets ArrHub control that Docker.
//   node agent.js                 listens on 8687 and passes ArrHub's requests on to the Docker socket
//   node agent.js update <id>     (started by ArrHub in a helper container) replaces the agent's container by a newer one
// The connection is encrypted and only works with the token (see lib/docker/link.js). No dependencies.
'use strict';

const fs = require('fs');
const os = require('os');
const http = require('http');
const https = require('https');
const net = require('net');
const { AGENT_PORT, tokenOk, serverTls } = require('./lib/docker/link');

const VERSION = require('./package.json').version;
const SOCKET = process.env.DOCKER_SOCK || '/var/run/docker.sock';
const PORT = Number(process.env.ARRHUB_AGENT_PORT) || AGENT_PORT;
const TOKEN = String(process.env.ARRHUB_AGENT_TOKEN || '').trim();
const log = (...a) => console.log(new Date().toISOString(), ...a);

if (process.argv[2] === 'update') update(process.argv[3]);
else serve();

// the ID of the container the agent runs in, so that ArrHub does not stop or delete it by accident
function ownId() {
  try { const m = /\/containers\/([0-9a-f]{64})\//.exec(fs.readFileSync('/proc/self/mountinfo', 'utf8')); if (m) return m[1]; } catch {}
  return /^[0-9a-f]{12}$/.test(os.hostname()) ? os.hostname() : '';
}

function serve() {
  if (!tokenOk(TOKEN)) {
    console.error('ARRHUB_AGENT_TOKEN is missing or too short (32 to 128 letters, digits, - or _). ArrHub makes one for you: Docker → Add server.');
    process.exit(1);
  }
  const mark = { 'x-arrhub-agent': VERSION, 'x-arrhub-agent-id': ownId() };
  const fail = (res, e) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { ...mark, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: e.code === 'ENOENT' ? `ArrHub agent: ${SOCKET} not found – mount the Docker socket into the agent's container`
      : e.code === 'EACCES' ? `ArrHub agent: no permission for ${SOCKET} – run the agent's container as user 0:0` : `ArrHub agent: ${e.message}` }));
  };

  const server = https.createServer(serverTls(TOKEN), (req, res) => {
    if (req.url === '/_arrhub/health') { res.writeHead(200, mark); return res.end('ok'); }
    const up = http.request({ socketPath: SOCKET, method: req.method, path: req.url, headers: { ...req.headers, host: 'docker', connection: 'close' } }, r => {
      res.writeHead(r.statusCode, { ...r.headers, ...mark });
      res.flushHeaders();
      r.on('error', () => res.destroy());
      r.pipe(res);
    });
    up.on('error', e => fail(res, e));
    // ArrHub hung up: Docker must stop too (e.g. sending logs)
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  // terminal: Docker turns the request into a raw two-way stream
  server.on('upgrade', (req, socket, head) => {
    const up = net.connect(SOCKET);
    up.on('connect', () => {
      const h = req.rawHeaders, lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < h.length; i += 2) if (h[i].toLowerCase() !== 'host') lines.push(`${h[i]}: ${h[i + 1]}`);
      up.write(lines.join('\r\n') + '\r\nHost: docker\r\n\r\n');
      if (head.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
    socket.on('close', () => up.destroy());
    up.on('close', () => socket.end());
  });
  server.on('clientError', (e, socket) => socket.destroy());
  // someone without the right token (at most one line a minute)
  let warned = 0;
  server.on('tlsClientError', (e, socket) => {
    if (e.code === 'ECONNRESET' || Date.now() - warned < 60e3) return;
    warned = Date.now();
    log(`refused a connection from ${socket.remoteAddress || '?'} – wrong token, or not ArrHub (${e.code || e.message})`);
  });
  server.requestTimeout = 0;                    // restoring a big backup takes as long as it takes
  server.timeout = 0;
  server.on('error', e => { console.error(e.message); process.exit(1); });
  server.listen(PORT, () => log(`ArrHub agent ${VERSION} listening on port ${PORT}, Docker socket ${SOCKET}`));
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(0));
}

async function update(id) {
  process.env.ARRHUB_CONFIG = '/tmp/arrhub-agent.json';
  process.env.ARRHUB_DOCKER_URL = 'unix://' + SOCKET;
  const { updateContainer, newJob } = require('./lib/docker/containers');
  const job = newJob('arrhub-agent');
  try { await updateContainer(id, job); log(job.log.join('\n')); }
  catch (e) { log(job.log.join('\n')); console.error(e.message); process.exit(1); }
  process.exit(0);
}
