// Saving the settings from the UI and the "Test connection" buttons
'use strict';

const fs = require('fs');
const crypto = require('crypto');
const { T } = require('./i18n');
const config = require('./config');
const { mergeInput, validate, readFileConfig, FIELDS, envSet, getF, setF, SERVICES, CONFIG_FILE, parseCa } = config;
const { originOf, tlsStore } = require('./net');
const { qb, arr, makeQb, makeSeerr, makeProwlarr, makeBazarr, makeNzb } = require('./services');
const { mediaCache, coverFail, iconCache } = require('./media');
const { aboutCache } = require('./about');
const { AGENT_PORT } = require('./docker/link');
const { npmState } = require('./docker/web');
const { dockerTest, jobs } = require('./docker/containers');
const { stackPark } = require('./docker/stacks');

function saveSettings(values) {
  const merged = mergeInput(values);
  validate(merged);
  // fields set via environment variables are not written to the file – keep whatever the file already has
  const existing = readFileConfig();
  const file = {};
  for (const [sec, f, env] of FIELDS) {
    const v = envSet(env) ? getF(existing, sec, f) : getF(merged, sec, f);
    if (v !== undefined && v !== '') setF(file, sec, f, v);
  }
  if (existing.apps) file.apps = existing.apps;   // LXC apps page: SSH addresses and key (saved from that page)
  for (const k of SERVICES) if (file[k] && !file[k].url) delete file[k];
  if (merged.qbExtra?.length) file.qbExtra = merged.qbExtra;   // more qBittorrent servers (only in the file)
  if (merged.dockerExtra?.length) file.dockerExtra = merged.dockerExtra;   // more Docker servers (only in the file)
  if (file.ui && !Object.keys(file.ui).length) delete file.ui;
  mediaCache.at = 0; mediaCache.data = null; coverFail.clear(); iconCache.clear();
  const oldPort = config.cfg.port;
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(file, null, 2) + '\n', { mode: 0o600 });
  config.reload();
  qb.reset();
  mediaCache.at = 0; aboutCache.at = 0; npmState.at = 0;   // offline mode / service URLs / NPM may have changed
  console.log('Settings saved' + (config.cfg.net?.offline ? ' (offline mode)' : ''));
  return { ok: true, restartRequired: config.cfg.port !== oldPort };
}
async function testService(service, values, server) {
  if (!SERVICES.includes(service)) throw new Error(T('unknownService'));
  const c = mergeInput(values);
  validate(c);
  // another qBittorrent server: its own block of the form
  const s = service === 'qbittorrent' && server && server !== config.QB_MAIN ? c.qbExtra?.find(x => x.id === server) : c[service];
  if (!s?.url) throw new Error(T('urlMissing'));
  // the test follows the form's checkbox, not what is saved
  const o = originOf(s.url);
  const ca = c.tls?.ca ? parseCa(c.tls.ca) : null;
  return tlsStore.run({ allow: new Set(s.insecure ? [o] : []), deny: new Set(s.insecure ? [] : [o]), origin: o, ca }, () => runServiceTest(service, s));
}
async function runServiceTest(service, s) {
  if (service === 'radarr' || service === 'sonarr') {
    const st = await arr(service, s).call('/system/status');
    if (st.appName && st.appName.toLowerCase() !== service) throw new Error(T('wrongApp', { app: st.appName, svc: service }));
    return { message: `${st.appName || service} ${st.version}` };
  }
  if (service === 'qbittorrent') {
    const client = makeQb(() => s);
    return { message: `qBittorrent ${await client.call('/app/version')}` };
  }
  if (service === 'seerr') {
    const client = makeSeerr(() => s);
    const [st, me] = await Promise.all([client.call('/status'), client.call('/auth/me')]);
    return { message: `Seerr ${st.version || ''} · ${me.displayName || me.username || me.email || T('user')}` };
  }
  if (service === 'prowlarr') {
    const st = await makeProwlarr(s).call('/system/status');
    if (st.appName && st.appName.toLowerCase() !== 'prowlarr') throw new Error(T('wrongApp', { app: st.appName, svc: 'Prowlarr' }));
    const idx = await makeProwlarr(s).call('/indexer').catch(() => []);
    return { message: `Prowlarr ${st.version} · ${T('nIndexers', { n: Array.isArray(idx) ? idx.length : 0 })}` };
  }
  if (service === 'bazarr') {
    const st = await makeBazarr(s).call('/system/status');
    const v = st?.data?.bazarr_version;
    if (!v) throw new Error(T('wrongApp', { app: '?', svc: 'Bazarr' }));
    return { message: `Bazarr ${v}` };
  }
  return { message: `NZBGet ${await makeNzb(() => s).rpc('version')}` };
}

// Docker → Add server: tests the agent and saves it. `replace` = the id of a server that gets this connection instead of
// its present one (e.g. a socket proxy) and keeps its stacks and backups; empty = a new server.
async function addDockerAgent({ replace, name, url, token } = {}) {
  url = config.agentUrl(url); token = String(token || '').trim(); name = String(name || '').trim();
  const id = replace || '';
  let values;
  if (id === config.DOCKER_MAIN) {
    if (['ARRHUB_DOCKER_URL', 'ARRHUB_DOCKER_TOKEN'].some(envSet)) throw new Error(T('dockerEnvLocked'));
    values = { 'docker.url': url, 'docker.token': token, ...(name ? { 'docker.name': name } : {}) };
  } else {
    const list = config.cfg.dockerExtra;
    if (id && !list.some(x => x.id === id)) throw new Error(T('dockerNoHost'));
    values = { dockerExtra: id ? list.map(x => (x.id === id ? { ...x, url, token, ...(name ? { name } : {}) } : x)) : [...list, { id: serverId(url), name, url, token }] };
  }
  if (!/^agent:\/\//i.test(url)) throw new Error(T('agentBadUrl', { name: name || url }));
  if (!/:\d+$/.test(url)) url += `:${AGENT_PORT}`;
  if (values['docker.url']) values['docker.url'] = url; else (values.dockerExtra.find(x => x.id === id) || values.dockerExtra.at(-1)).url = url;
  const dup = config.dockerHosts().find(h => h.id !== id && h.url.toLowerCase() === url.toLowerCase());
  if (dup) throw new Error(T('agentExists', { name: dup.name }));
  const r = await dockerTest(values, id || 'new');
  saveSettings(values);
  const saved = config.dockerHosts().find(h => h.url === url);
  console.log(`docker: agent ${url} ${replace ? 'set for' : 'added as'} ${saved?.name}`);
  return { ...r, id: saved?.id };
}

// Docker → Remove server: ArrHub forgets the server; nothing on the server itself changes. Its backups stay, and its
// saved stacks come back when a server with the same address is added again (see serverId).
function removeDockerServer(id) {
  const h = config.dockerHosts().find(x => x.id === id);
  if (!h) throw Object.assign(new Error(T('dockerNoHost')), { status: 404 });
  if ([...jobs.values()].some(j => j.host === id && j.state === 'running')) throw Object.assign(new Error(T('dockerHostBusy', { name: h.name })), { status: 409 });
  if (id === config.DOCKER_MAIN) {
    if (envSet('ARRHUB_DOCKER_URL')) throw new Error(T('dockerEnvLocked'));
    saveSettings({ 'docker.url': '', 'docker.token': '', 'docker.name': '', 'docker.webHost': '' });
  } else saveSettings({ dockerExtra: config.cfg.dockerExtra.filter(x => x.id !== id) });
  try { stackPark(id, serverId(h.url)); } catch (e) { console.warn(`docker: could not put the stacks of ${h.name} aside – ${e.message}`); }
  console.log(`docker: server ${h.name} removed from ArrHub`);
  return { ok: true };
}
// the same address always gets the same id, so a server that is removed and added again finds its stacks and backups
function serverId(url) {
  let host = url; try { host = new URL(url).hostname || url; } catch {}
  return crypto.createHash('sha256').update(host.toLowerCase()).digest('hex').slice(0, 8);
}

module.exports = { saveSettings, testService, addDockerAgent, removeDockerServer };
