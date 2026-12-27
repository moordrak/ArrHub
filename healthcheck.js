// Health check of the Docker image: the same image runs ArrHub or (with ARRHUB_AGENT_TOKEN) the ArrHub agent
'use strict';

const token = process.env.ARRHUB_AGENT_TOKEN;
const done = ok => process.exit(ok ? 0 : 1);
if (token) {
  const { AGENT_PORT, clientTls } = require('./lib/docker/link');
  require('https').get({ host: '127.0.0.1', port: Number(process.env.ARRHUB_AGENT_PORT) || AGENT_PORT, path: '/_arrhub/health', ...clientTls(token.trim()) }, r => done(r.statusCode === 200)).on('error', () => done(false));
} else {
  // 401 also counts as healthy (login enabled)
  fetch(`http://127.0.0.1:${process.env.PORT || 8686}/api/config`).then(r => done(r.status < 500), () => done(false));
}
