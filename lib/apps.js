// Apps: the services that are installed directly on a machine (usually one Proxmox LXC per app) instead of in Docker.
// Finds out where each configured service runs, its installed and newest version, and installs updates –
// through the app's own updater (Radarr, Sonarr, Prowlarr, Bazarr, NZBGet) or over SSH (qBittorrent, Seerr).
'use strict';

const fs = require('fs');
const dns = require('dns').promises;
const crypto_ = require('crypto');
const { spawn, execFile } = require('child_process');
const { T } = require('./i18n');
const config = require('./config');
const { SERVICES, CONFIG_FILE, readFileConfig, MASK } = config;
const { json, enabled } = require('./net');
const { arr, makeQb, makeNzb, makeSeerr, makeProwlarr, makeBazarr } = require('./services');
const { friendlyError } = require('./about');
const { dockerOn, dockerApi, sshArgs, sshKeyFile, sshKeygen } = require('./docker/api');
const dockerHosts = require('./docker/hosts');
const { npmState, npmRefresh, serviceOf, dockerWebHost } = require('./docker/web');
const { sleep } = require('./util');

const NAMES = { radarr: 'Radarr', sonarr: 'Sonarr', prowlarr: 'Prowlarr', bazarr: 'Bazarr', nzbget: 'NZBGet', qbittorrent: 'qBittorrent', seerr: 'Seerr' };
const ORDER = ['radarr', 'sonarr', 'prowlarr', 'bazarr', 'nzbget', 'qbittorrent', 'seerr'];

// ---------- settings of this page: config.json → apps: { ssh: { <host>: 'root@host:22' }, sshKey } ----------
const appsConf = () => { try { return readFileConfig().apps || {}; } catch { return {}; } };
function saveAppsConf(fn) {
  const file = readFileConfig();
  const a = file.apps && typeof file.apps === 'object' ? file.apps : {};
  fn(a);
  if (a.ssh && !Object.keys(a.ssh).length) delete a.ssh;
  if (Object.keys(a).length) file.apps = a; else delete file.apps;
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(file, null, 2) + '\n', { mode: 0o600 });
}
// installing software over SSH can do anything on that machine – like Docker control it needs an ArrHub login
const appsLocked = () => !config.cfg.auth?.user && !config.cfg.docker?.noAuth;
const lockErr = () => Object.assign(new Error(T('apNeedsLogin')), { status: 403 });

// ---------- every configured service (all qBittorrent servers when there are more) ----------
function instances() {
  const out = [];
  for (const svc of ORDER) {
    if (svc === 'qbittorrent' && typeof config.qbServers === 'function') {
      for (const s of config.qbServers()) out.push({ key: s.id === 'main' ? 'qbittorrent' : `qbittorrent:${s.id}`, svc, name: s.name || NAMES[svc], conf: s });
      continue;
    }
    if (enabled(svc)) out.push({ key: svc, svc, name: NAMES[svc], conf: config.cfg[svc] });
  }
  return out;
}
const hostOf = url => { try { return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { return ''; } };
const portOf = url => { try { const u = new URL(url); return Number(u.port) || (u.protocol === 'https:' ? 443 : 80); } catch { return 0; } };
const linkOf = c => { try { const u = new URL(c.link || c.url); u.username = ''; u.password = ''; return u.toString().replace(/\/+$/, '') + '/'; } catch { return ''; } };

// ---------- versions ----------
const clean = v => String(v || '').trim().replace(/^v(?=\d)/i, '').replace(/^release-/i, '');
function cmpVer(a, b) {
  const pa = clean(a).split(/[^0-9]+/).filter(Boolean).map(Number), pb = clean(b).split(/[^0-9]+/).filter(Boolean).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}
const isVer = v => /^\d+(\.\d+)+/.test(clean(v));
// newest release on GitHub, cached for 6 hours (not in offline mode)
const ghCache = new Map();
function ghLatest(repo, pick = t => t) {
  if (config.cfg.net?.offline) return Promise.resolve(null);
  const hit = ghCache.get(repo);
  if (hit && (hit.run || Date.now() - hit.at < (hit.v ? 6 * 3600e3 : 15 * 60e3))) return hit.run || Promise.resolve(hit.v);
  const e = { v: null, at: 0 };
  e.run = (async () => {
    try {
      const r = await json(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ArrHub' }, timeout: 8000 });
      e.v = pick(r.tag_name || r.name || '') || null;
    } catch {}
    e.at = Date.now(); e.run = null;
    return e.v;
  })();
  ghCache.set(repo, e);
  return e.run;
}

// ---------- one service: version, newest version, how it can be updated ----------
async function probe(inst) {
  const { svc, conf } = inst;
  const o = { version: '', latest: '', update: false, method: null, why: '', docker: null, os: '', branch: '' };
  if (svc === 'radarr' || svc === 'sonarr' || svc === 'prowlarr') {
    const call = svc === 'prowlarr' ? makeProwlarr(conf).call : arr(svc, conf).call;
    const st = await call('/system/status');
    o.version = st.version || '';
    o.docker = st.isDocker === true ? true : st.isDocker === false ? false : null;
    o.os = [st.osName, st.osVersion].filter(Boolean).join(' ');
    o.branch = st.branch || '';
    const mech = String(st.packageUpdateMechanism || '').toLowerCase();
    const ups = await call('/update').catch(() => []);
    const latest = (Array.isArray(ups) ? ups : []).find(u => u.latest) || (Array.isArray(ups) ? ups[0] : null);
    if (latest) { o.latest = latest.version; o.update = !latest.installed && cmpVer(latest.version, o.version) > 0; }
    if (mech === 'builtin' || mech === '') o.method = 'api';
    else o.why = T('apMechanism', { m: st.packageUpdateMechanism });
    if (o.update && latest && latest.installable === false && o.method === 'api') { o.method = null; o.why = T('apNotInstallable'); }
  } else if (svc === 'bazarr') {
    const b = makeBazarr(conf);
    const st = await b.call('/system/status');
    const d = st?.data || {};
    o.version = d.bazarr_version || '';
    o.os = d.operating_system || '';
    if (d.bazarr_config_directory === '/config') o.docker = true;
    const rel = await b.call('/system/releases').catch(() => null);
    const first = (rel?.data || [])[0];
    o.latest = clean(first?.name) || clean(await ghLatest('morpheus65535/bazarr'));
    o.update = !!o.latest && isVer(o.version) && cmpVer(o.latest, o.version) > 0;
    o.method = 'api';
  } else if (svc === 'nzbget') {
    const n = makeNzb(() => conf);
    o.version = String(await n.rpc('version'));
    // NZBGet asks its own update server (installer builds only); otherwise GitHub
    let info = null;
    try { const raw = await n.rpc('checkupdates'); info = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch {}
    o.latest = clean(info?.['stable-version']) || clean(await ghLatest('nzbgetcom/nzbget'));
    o.update = !!o.latest && cmpVer(o.latest, o.version) > 0;
    if (info && info['stable-version']) o.method = 'api';
    else o.why = T('apNzbNoUpdater');
  } else if (svc === 'qbittorrent') {
    const q = makeQb(() => conf);
    o.version = clean(await q.call('/app/version'));
    o.latest = await ghLatest('userdocs/qbittorrent-nox-static', t => (/(\d+\.\d+\.\d+)/.exec(t) || [])[1] || '');
    o.update = !!o.latest && cmpVer(o.latest, o.version) > 0;
    o.method = 'ssh';
  } else if (svc === 'seerr') {
    const st = await makeSeerr(() => conf).call('/status');
    o.version = isVer(st.version) ? clean(st.version) : '';
    o.rawVersion = st.version || '';
    o.latest = clean(await ghLatest('seerr-team/seerr'));
    o.update = o.version ? (!!o.latest && cmpVer(o.latest, o.version) > 0) : !!st.updateAvailable;
    o.method = 'ssh';
  }
  return o;
}

// ---------- Docker or not: the app tells us, or a container of that app answers on the service's address ----------
const dockerCache = { at: 0, hosts: [] };   // hosts: the containers and addresses of each Docker server
async function lookupAll(host) {
  if (!host) return [];
  if (/^[\d.]+$|:/.test(host)) return [host];
  try { return (await dns.lookup(host, { all: true })).map(a => a.address); } catch { return []; }
}
async function dockerContainersRaw() {
  if (!dockerOn()) return null;
  if (Date.now() - dockerCache.at < 60e3) return dockerCache;
  const found = await Promise.all(dockerHosts.hosts().map(h => dockerHosts.runOn(h.id, async () => {
    const web = String(dockerWebHost() || '').toLowerCase();
    try { const [list, ips] = await Promise.all([dockerApi('GET', '/containers/json?all=1', { timeout: 6000 }), lookupAll(web)]); return { list, ips, web }; }
    catch { return null; }
  })));
  await Promise.race([npmRefresh(), sleep(3000)]);
  Object.assign(dockerCache, { at: Date.now(), hosts: found.filter(Boolean) });
  return dockerCache;
}
async function dockerMatch(inst, d) {
  for (const h of d?.hosts || []) { const name = await dockerMatchOn(inst, h); if (name) return name; }
  return null;
}
async function dockerMatchOn(inst, d) {
  if (!d?.list?.length) return null;
  const mine = d.list.filter(c => serviceOf(c) === inst.svc);
  if (!mine.length) return null;
  const host = hostOf(inst.conf.url), port = portOf(inst.conf.url);
  const ips = await lookupAll(host);
  for (const c of mine) {
    const name = (c.Names?.[0] || '').replace(/^\//, '');
    const pub = (c.Ports || []).filter(p => p.PublicPort && p.Type === 'tcp').map(p => p.PublicPort);
    const cIps = Object.values(c.NetworkSettings?.Networks || {}).map(n => n.IPAddress).filter(Boolean);
    // the address is the container itself (name / container IP) or a published port on the Docker host
    if (host === name.toLowerCase() || ips.some(ip => cIps.includes(ip))) return name;
    if (ips.some(ip => d.ips.includes(ip)) && pub.includes(port)) return name;
    // a Nginx Proxy Manager host for this domain forwards to the container
    const h = npmState.hosts.find(x => x.domain === host);
    if (h && (h.host === name.toLowerCase() || cIps.includes(h.host) || h.ips.some(ip => cIps.includes(ip)) ||
      ((h.ips.some(ip => d.ips.includes(ip)) || h.host === d.web) && pub.includes(h.port)))) return name;
  }
  return null;
}

// ---------- SSH into the machine of an app ----------
function parseTarget(s) {
  const m = /^(?:([a-z_][\w.-]{0,31})@)?(\[[0-9a-f:]+\]|[\w.-]+)(?::(\d{1,5}))?$/i.exec(String(s || '').trim());
  if (!m) return null;
  return { user: m[1] || 'root', host: m[2].replace(/^\[|\]$/g, ''), port: m[3] || '' };
}
const sshKey = () => { const k = appsConf().sshKey; return k && k !== MASK ? k : ''; };
function sshTargetFor(host) {
  const t = parseTarget((appsConf().ssh || {})[host]);
  return t ? { ...t, key: sshKey() } : null;
}
// runs a shell script on the machine (as root: sudo -n when the SSH user is someone else); output goes to onLine.
// The script is sent only after the remote shell has answered (READY). A machine that takes the connection but never
// finishes the login (overloaded, blocked on disk or network) would otherwise keep ssh waiting for 90 seconds and then
// end with a bare "error 255"; nothing has run there by then, so an install (onLine) safely tries once more.
const READY = '@@arrhub-ready@@', LOGIN_WAIT = 30e3;
async function sshRun(t, script, opts = {}) {
  try { return await sshOnce(t, script, opts); } catch (e) {
    if (!e.noLogin || !opts.onLine) throw e;
    opts.onLine(T('apSshRetry'));
    return sshOnce(t, script, opts);
  }
}
function sshOnce(t, script, { onLine, timeout = 60e3 } = {}) {
  return new Promise((resolve, reject) => {
    const cmd = t.user === 'root' ? ['bash', '-s'] : ['sudo', '-n', 'bash', '-s'];
    let child;
    try { child = spawn('ssh', sshArgs(t, { shared: false, cmd }), { stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return reject(e); }
    let out = '', err = '', ready = false, stopped = '', pend = { o: '', e: '' };
    const stop = why => { stopped = stopped || why; try { child.kill(); } catch {} };
    const feed = (k, chunk) => {
      let s = chunk.toString(); if (k === 'o') out += s; else err += s;
      if (!ready) {
        const i = out.indexOf(READY + '\n');
        if (i < 0) return;
        ready = true; clearTimeout(loginTimer);
        s = out = out.slice(i + READY.length + 1); err = ''; k = 'o';
        child.stdin.end(script);
      }
      if (out.length > 2e6) out = out.slice(-1e6);
      if (!onLine) return;
      const lines = (pend[k] + s).split(/\r?\n|\r/); pend[k] = lines.pop();
      for (const l of lines) if (l.trim()) onLine(l.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, ''));
    };
    child.stdout.on('data', c => feed('o', c));
    child.stderr.on('data', c => feed('e', c));
    const loginTimer = setTimeout(() => stop('login'), Math.min(timeout, LOGIN_WAIT));
    const timer = setTimeout(() => stop('time'), timeout);
    child.on('error', e => { clearTimeout(timer); clearTimeout(loginTimer); reject(new Error(e.code === 'ENOENT' ? T('sshMissing') : e.message)); });
    child.on('close', code => {
      clearTimeout(timer); clearTimeout(loginTimer);
      if (onLine) for (const k of ['o', 'e']) if (pend[k].trim()) onLine(pend[k]);
      if (code === 0 && ready) return resolve(out);
      const s = err.trim();
      let msg = s.split('\n').filter(Boolean).pop() || (code === 255 ? T('apSshLost') : T('apExit', { code }));
      if (stopped === 'login') msg = T('apSshStall', { s: Math.round(Math.min(timeout, LOGIN_WAIT) / 1000) });
      else if (stopped === 'time') msg = T('apTooLong', { min: Math.max(1, Math.round(timeout / 60e3)) });
      else if (/Permission denied \(/i.test(s)) msg = T('apSshAuth');
      else if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(s)) msg = T('sshHostKey', { file: 'docker_known_hosts' });
      else if (/Could not resolve hostname/i.test(s)) msg = T('netNotFound');
      else if (/Connection refused/i.test(s)) msg = T('netRefused');
      else if (/timed out/i.test(s)) msg = T('netTimeout');
      else if (/sudo: a (password|terminal) is required/i.test(s)) msg = T('apSudo');
      reject(Object.assign(new Error(msg), { output: out, noLogin: stopped === 'login' }));
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`echo ${READY}\n`);
  });
}
const sshInfo = new Map();   // host -> { hostname, at, error }
async function sshProbe(host, force) {
  const t = sshTargetFor(host);
  if (!t) return null;
  const hit = sshInfo.get(host);
  if (!force && hit && Date.now() - hit.at < 10 * 60e3) return hit;
  let r;
  try {
    const out = await sshRun(t, 'hostname; (grep -qa container=lxc /proc/1/environ 2>/dev/null || [ -e /dev/.lxc-boot-id ] || systemd-detect-virt -c 2>/dev/null | grep -q lxc) && echo lxc || echo -; git -C /opt/seerr describe --tags 2>/dev/null || true', { timeout: 20000 });
    const [hostname, kind, seerrTag] = out.split('\n').map(s => s.trim());
    r = { ok: true, hostname, lxc: kind === 'lxc', seerrTag: seerrTag || '', at: Date.now() };
  } catch (e) { r = { ok: false, error: e.message, at: Date.now() }; }
  sshInfo.set(host, r);
  return r;
}

// ---------- the page ----------
let last = null;
async function appsList(force) {
  if (force) { ghCache.clear(); dockerCache.at = 0; sshInfo.clear(); }
  const list = instances();
  const d = await dockerContainersRaw();
  const ssh = appsConf().ssh || {};
  const rows = await Promise.all(list.map(async inst => {
    const base = { key: inst.key, svc: inst.svc, name: inst.name, url: inst.conf.url, link: linkOf(inst.conf), host: hostOf(inst.conf.url) };
    let p;
    try { p = await probe(inst); } catch (e) { return { ...base, error: friendlyError(e), runtime: 'unknown' }; }
    let container = null;
    if (p.docker !== false) container = await dockerMatch(inst, d);
    const runtime = p.docker === true || container ? 'docker' : 'native';
    return { ...base, ...p, container, runtime };
  }));
  // apps outside Docker, grouped by machine (the host name in the service address)
  const hosts = new Map();
  for (const r of rows.filter(r => r.runtime !== 'docker')) {
    if (!hosts.has(r.host)) hosts.set(r.host, { host: r.host, ssh: ssh[r.host] || '', apps: [] });
    hosts.get(r.host).apps.push(r);
  }
  await Promise.all([...hosts.values()].map(async h => {
    const info = h.ssh ? await sshProbe(h.host) : null;
    h.sshInfo = info ? { ok: info.ok, hostname: info.hostname || '', lxc: !!info.lxc, error: info.error || '' } : null;
    h.os = h.apps.map(a => a.os).find(Boolean) || '';
    for (const a of h.apps) {
      if (a.svc === 'seerr' && !a.version && info?.seerrTag) { a.version = clean(info.seerrTag); a.update = !!a.latest && cmpVer(a.latest, a.version) > 0; }
      a.canInstall = !a.error && (a.method === 'api' || (a.method === 'ssh' && !!h.ssh && !appsLocked()));
      if (a.method === 'ssh' && !h.ssh && !a.why) a.why = T('apNeedsSsh');
      if (a.method === 'ssh' && h.ssh && appsLocked()) a.why = T('apNeedsLogin');
      a.job = [...jobs.values()].reverse().find(j => j.key === a.key && (j.state === 'running' || Date.now() - j.finishedAt < 120e3)) || null;
    }
  }));
  last = { at: Date.now(), keys: rows.map(r => `${r.key}:${r.runtime}`) };
  return {
    hosts: [...hosts.values()].sort((a, b) => a.host.localeCompare(b.host)),
    docker: rows.filter(r => r.runtime === 'docker').map(r => ({ key: r.key, svc: r.svc, name: r.name, version: r.version, container: r.container, link: r.link })),
    offline: !!config.cfg.net?.offline, locked: appsLocked(), sshKey: !!sshKey(), dockerOn: dockerOn(),
    updates: rows.filter(r => r.runtime !== 'docker' && r.update).length, checkedAt: new Date().toISOString(),
  };
}

// ---------- installing an update ----------
const jobs = new Map();
function newJob(inst) {
  const job = { id: crypto_.randomBytes(6).toString('hex'), key: inst.key, name: inst.name, state: 'running', log: [], startedAt: Date.now(), finishedAt: 0, from: '', to: '' };
  jobs.set(job.id, job);
  if (jobs.size > 30) jobs.delete(jobs.keys().next().value);
  return job;
}
const jlog = (job, msg) => { job.log.push(`${new Date().toISOString().slice(11, 19)} ${msg}`); if (job.log.length > 400) job.log.splice(0, job.log.length - 400); };

const SCRIPTS = {
  qbittorrent: `set -e
bin=$(command -v qbittorrent-nox || true)
[ -n "$bin" ] || { echo "qbittorrent-nox not found"; exit 1; }
old=$("$bin" --version 2>/dev/null | head -1)
echo "installed: $old"
arch=$(uname -m)
echo "downloading the static build for $arch (userdocs/qbittorrent-nox-static)"
curl -fsSL "https://github.com/userdocs/qbittorrent-nox-static/releases/latest/download/\${arch}-qbittorrent-nox" -o /tmp/qbittorrent-nox.new
chmod 755 /tmp/qbittorrent-nox.new
new=$(/tmp/qbittorrent-nox.new --version 2>/dev/null | head -1)
[ -n "$new" ] || { rm -f /tmp/qbittorrent-nox.new; echo "the downloaded build does not run on this machine"; exit 1; }
echo "downloaded: $new"
real=$(readlink -f "$bin")
if dpkg -S "$real" >/dev/null 2>&1; then
  # Debian package (its repository is behind): keep the package and its systemd service, but move its binary
  # aside with dpkg-divert so apt never puts the old one back, and put the static build in its place
  echo "Debian package found – replacing its binary $real with the static build (dpkg-divert, apt will not overwrite it)"
  [ -e "$real.distrib" ] || dpkg-divert --local --rename --divert "$real.distrib" --add "$real"
  install -m 755 /tmp/qbittorrent-nox.new /usr/local/bin/qbittorrent-nox
  ln -sfn /usr/local/bin/qbittorrent-nox "$real"
else
  install -m 755 /tmp/qbittorrent-nox.new "$real"
fi
rm -f /tmp/qbittorrent-nox.new
units=$(systemctl list-units --type=service --all --no-legend --plain 'qbittorrent*' | awk '{print $1}')
[ -n "$units" ] || { echo "no qbittorrent systemd service found – restart qBittorrent yourself"; exit 1; }
for u in $units; do
  echo "restarting $u"; systemctl restart "$u"
  sleep 2
  systemctl is-active --quiet "$u" || { echo "$u did not start:"; journalctl -u "$u" -n 15 --no-pager 2>/dev/null || true; exit 1; }
done
echo "now: $("$bin" --version 2>/dev/null | head -1)"
`,
  seerr: `set -e
dir=/opt/seerr
[ -d "$dir/.git" ] || { echo "$dir is not a git checkout – reinstall Seerr with the ArrHub LXC script"; exit 1; }
tag=$(curl -fsSL https://api.github.com/repos/seerr-team/seerr/releases/latest | grep -o '"tag_name": *"[^"]*"' | head -1 | cut -d'"' -f4)
[ -n "$tag" ] || { echo "could not read the newest release"; exit 1; }
echo "installing $tag (this takes 10–20 minutes and needs about 4 GB of RAM)"
cd "$dir"
own=$(stat -c %U:%G "$dir")
git fetch -q --depth 1 origin tag "$tag"
git checkout -q -f "$tag"
git clean -fdq -e node_modules -e .next
export CYPRESS_INSTALL_BINARY=0 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NODE_OPTIONS=--max-old-space-size=3072
corepack enable
node -e 'const f="package.json",p=require("./"+f);p.version=process.argv[1];require("fs").writeFileSync(f,JSON.stringify(p,null,2)+"\\n")' "\${tag#v}"
pnpm install --frozen-lockfile
pnpm build
chown -R "$own" "$dir"
echo "restarting seerr"; systemctl restart seerr
`,
};

function findInst(key) {
  const inst = instances().find(i => i.key === key);
  if (!inst) throw Object.assign(new Error(T('notFound')), { status: 404 });
  return inst;
}
async function startInstall(key) {
  const inst = findInst(key);
  if ([...jobs.values()].some(j => j.key === key && j.state === 'running')) throw Object.assign(new Error(T('apBusy')), { status: 409 });
  const p = await probe(inst);
  const host = hostOf(inst.conf.url);
  const job = newJob(inst);
  job.from = p.version; job.to = p.latest;
  if (p.method === 'ssh') {
    if (appsLocked()) { jobs.delete(job.id); throw lockErr(); }
    if (!sshTargetFor(host)) { jobs.delete(job.id); throw new Error(T('apNeedsSsh')); }
  } else if (p.method !== 'api') { jobs.delete(job.id); throw new Error(p.why || T('apNoInstall')); }
  runInstall(inst, p, job).catch(e => { job.state = 'failed'; job.error = e.message; jlog(job, '✗ ' + e.message); }).finally(() => { job.finishedAt = Date.now(); });
  return { job: job.id };
}
async function runInstall(inst, p, job) {
  const { svc, conf, name } = inst;
  jlog(job, T('apStart', { app: name, from: p.version || '?', to: p.latest || '?' }));
  if (p.method === 'ssh') {
    const t = sshTargetFor(hostOf(conf.url));
    jlog(job, `ssh ${t.user}@${t.host}${t.port ? ':' + t.port : ''}`);
    await sshRun(t, SCRIPTS[svc], { onLine: l => jlog(job, l), timeout: svc === 'seerr' ? 45 * 60e3 : 10 * 60e3 });
  } else if (svc === 'radarr' || svc === 'sonarr' || svc === 'prowlarr') {
    const call = svc === 'prowlarr' ? makeProwlarr(conf).call : arr(svc, conf).call;
    await call('/command', { method: 'POST', body: JSON.stringify({ name: 'ApplicationUpdate' }) });
    jlog(job, T('apCommandSent'));
  } else if (svc === 'bazarr') {
    await makeBazarr(conf).call('/system/tasks', { method: 'POST', body: new URLSearchParams({ taskid: 'update_bazarr' }).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    jlog(job, T('apCommandSent'));
  } else if (svc === 'nzbget') {
    const ok = await makeNzb(() => conf).rpc('startupdate', ['stable']);
    if (ok === false) throw new Error(T('apNzbRefused'));
    jlog(job, T('apCommandSent'));
  }
  // wait until the app answers with the new version (it restarts on the way)
  jlog(job, T('apWaiting'));
  // after an SSH script the app is already restarted: a short wait is enough, then report instead of waiting forever
  const until = Date.now() + (p.method === 'ssh' ? 90e3 : 10 * 60e3);
  let seen = '';
  while (Date.now() < until) {
    await sleep(5000);
    try {
      const q = await probe(inst);
      if (svc === 'seerr' && !q.version) { const info = await sshProbe(hostOf(conf.url), true); q.version = clean(info?.seerrTag); }
      if (q.version && q.version !== seen) { seen = q.version; }
      if (q.version && (!p.latest ? q.version !== p.version : cmpVer(q.version, p.latest) >= 0)) {
        job.state = 'done'; job.to = q.version; jlog(job, '✓ ' + T('apDone', { app: name, v: q.version })); return;
      }
    } catch {}
  }
  if (seen && seen !== p.version) { job.state = 'done'; job.to = seen; jlog(job, '✓ ' + T('apDone', { app: name, v: seen })); return; }
  throw new Error(T('apNoChange', { v: seen || p.version || '?' }));
}
function jobGet(id) {
  const j = jobs.get(id);
  if (!j) throw Object.assign(new Error(T('notFound')), { status: 404 });
  return j;
}

// ---------- SSH settings from the page ----------
async function setSsh(host, target) {
  if (appsLocked()) throw lockErr();
  host = String(host || '').toLowerCase();
  if (!instances().some(i => hostOf(i.conf.url) === host)) throw Object.assign(new Error(T('notFound')), { status: 404 });
  const v = String(target || '').trim();
  if (v && !parseTarget(v)) throw new Error(T('apBadSsh'));
  saveAppsConf(a => { a.ssh = a.ssh || {}; if (v) a.ssh[host] = v; else delete a.ssh[host]; });
  sshInfo.delete(host);
  if (!v) return { ok: true };
  if (!sshKey()) return { ok: true, test: { ok: false, error: T('apNoKey') } };
  const info = await sshProbe(host, true);
  return { ok: true, test: { ok: info.ok, hostname: info.hostname || '', lxc: !!info.lxc, error: info.error || '' } };
}
async function genKey() {
  if (appsLocked()) throw lockErr();
  const k = await sshKeygen();
  saveAppsConf(a => { a.sshKey = k.privateKey; });
  sshInfo.clear();
  return { publicKey: k.publicKey };
}
function publicKey() {
  if (appsLocked()) return Promise.resolve({ publicKey: null, locked: true });
  return new Promise(resolve => {
    const key = sshKey();
    if (!key) return resolve({ publicKey: null });
    let f; try { f = sshKeyFile(key); } catch { return resolve({ publicKey: null }); }
    execFile('ssh-keygen', ['-y', '-f', f], (err, out) => resolve({ publicKey: (!err && String(out).trim()) || null }));
  });
}

module.exports = { appsList, startInstall, jobGet, setSsh, genKey, publicKey, cmpVer, parseTarget };
