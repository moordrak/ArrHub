// Container backups: how the container was made (manifest.json) plus its volumes and settings folder (.tar.gz), kept in
// backups/<id>/ next to config.json. A backup can be restored into a complete container, also after it was deleted.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto_ = require('crypto');
const zlib = require('zlib');
const { Transform, Writable } = require('stream');
const { pipeline } = require('stream/promises');
const { T } = require('../i18n');
const { CONFIG_FILE, DOCKER_MAIN } = require('../config');
const { friendlyError } = require('../about');
const { dockerApi, enc, isSelf, dockerErr, parseRef } = require('./api');
const hosts = require('./hosts');
const { ANON_VOLUME, jobs, newJob, jlog, pullImage, createBody, recreate, checkStarted, imageInfo } = require('./containers');

const fsp = fs.promises;
const DATA_DIR = path.dirname(path.resolve(CONFIG_FILE));
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const LONG = 60 * 60e3;
const within = (p, dir) => p === dir || p.startsWith(dir.replace(/\/+$/, '') + '/');
const cname = c => (c.Names?.[0] || c.Name || c.Id.slice(0, 12)).replace(/^\//, '');
const inspect = id => dockerApi('GET', `/containers/${enc(id)}/json`);
const orNull = p => p.catch(e => { if (e.dockerStatus === 404) return null; throw e; });

// ---- what belongs to a container ----
// a folder is taken for the app's settings by where it is mounted: /config, /app/config, … – never /data, /movies, /downloads
const SETTINGS_PATH = /(^|\/)\.?(config|conf|settings|appdata)$/i;
// places that are too close to the system, or to a person's whole home, to ever delete
const tooBroad = p => {
  const s = p.split('/').filter(Boolean);
  return s.length < 2 || /^(etc|usr|s?bin|lib\w*|boot|proc|sys|dev|run)$/.test(s[0]) || (s[0] === 'home' && s.length < 3);
};
const usesVolume = name => c => (c.Mounts || []).some(x => x.Type === 'volume' && x.Name === name);
// the folder itself, something in it, or a folder above it (unless that one is read-only, e.g. monitoring that mounts /)
const usesFolder = dir => c => (c.Mounts || []).some(x => x.Type === 'bind' && (within(x.Source, dir) || (x.RW !== false && within(dir, x.Source))));
// usedBy = other containers (also stopped ones) that use the same thing, why = another reason to leave it alone
async function relatedOf(ins) {
  const others = (await dockerApi('GET', '/containers/json?all=1')).filter(c => c.Id !== ins.Id);
  const usedBy = fn => others.filter(fn).map(cname);
  const mounts = ins.Mounts || [];
  const nested = m => mounts.some(x => x !== m && (within(x.Destination, m.Destination) || (m.Type === 'bind' && x.Type === 'bind' && within(x.Source, m.Source))));
  const img = await dockerApi('GET', `/images/${enc(ins.Image)}/json`).catch(() => null);
  return {
    image: { id: ins.Image, name: ins.Config?.Image || img?.RepoTags?.[0] || ins.Image.slice(7, 19), size: img?.Size || 0, why: '', usedBy: usedBy(c => c.ImageID === ins.Image) },
    volumes: mounts.filter((m, i) => m.Type === 'volume' && m.Name && mounts.findIndex(x => x.Name === m.Name) === i).map(m => ({
      name: m.Name, anonymous: ANON_VOLUME.test(m.Name), path: m.Destination, why: nested(m) ? 'nested' : '', usedBy: usedBy(usesVolume(m.Name)) })),
    networks: Object.keys(ins.NetworkSettings?.Networks || {}).filter(n => !/^(bridge|host|none|ingress)$/.test(n))
      .map(name => ({ name, usedBy: usedBy(c => !!c.NetworkSettings?.Networks?.[name]) })),
    folders: mounts.filter((m, i) => m.Type === 'bind' && mounts.findIndex(x => x.Source === m.Source) === i).map(m => ({
      name: m.Source, path: m.Destination, usedBy: usedBy(usesFolder(m.Source)),
      why: !SETTINGS_PATH.test(m.Destination) || m.RW === false ? 'notSettings' : tooBroad(m.Source) || within(DATA_DIR, m.Source) ? 'system' : nested(m) ? 'nested' : '' })),
  };
}
// the same, plus: an image no registry offers (built by hand, private, withdrawn) stays, or a backup could not be restored
async function relatedForDelete(ins) {
  const rel = await relatedOf(ins);
  if (!rel.image.usedBy.length) {
    try { await dockerApi('GET', `/distribution/${enc(ins.Config.Image)}/json`, { timeout: 15000 }); } catch { rel.image.why = 'noRegistry'; }
  }
  return rel;
}
async function containerRelated(id) { return relatedForDelete(await inspect(id)); }
const isFree = i => !i.usedBy.length && !i.why;

// ---- short-lived helper container without network that sees only the given folders/volumes ----
// Docker has no call to delete or empty a folder on its host. Made from the app's own image (already there); images
// without a shell fall back to busybox. Other disks mounted inside a folder are not visible to it (NonRecursive).
async function withHelper(image, script, args, mounts, fn) {
  const create = async img => (await dockerApi('POST', `/containers/create?name=arrhub-helper-${crypto_.randomBytes(4).toString('hex')}`, { timeout: 60000, body: {
    Image: img, User: '0:0', WorkingDir: '/', Entrypoint: ['/bin/sh', '-c', script], Cmd: args, Healthcheck: { Test: ['NONE'] },
    HostConfig: { NetworkMode: 'none', Mounts: mounts },
  } })).Id;
  const drop = id => dockerApi('DELETE', `/containers/${id}?force=1&v=1`).catch(() => {});
  const run = async id => {
    await dockerApi('POST', `/containers/${id}/start`, { timeout: 60000 });
    return (await dockerApi('POST', `/containers/${id}/wait`, { timeout: LONG })).StatusCode;
  };
  let id = await create(image), code, pulled = false;
  const BB = 'busybox:stable';
  try {
    try { code = await run(id); } catch (e) { if (!/\/bin\/sh|executable file|exec format/i.test(e.message)) throw e; code = 127; }
    if (code === 126 || code === 127) {
      await drop(id); id = null;
      if (!(await orNull(dockerApi('GET', `/images/${enc(BB)}/json`)))) { await pullImage(BB, { log: [] }); pulled = true; }
      id = await create(BB); code = await run(id);
    }
    return await fn(code, id, () => run(id));
  } finally {
    if (id) await drop(id);
    if (pulled) await dockerApi('DELETE', `/images/${enc(BB)}`).catch(() => {});
  }
}
const bindMount = (Source, Target, more) => ({ Type: 'bind', Source, Target, BindOptions: { NonRecursive: true, ...more } });
// empties exactly this folder, then removes it; a folder that is itself a mount point is only emptied
const DELETE_FOLDER = `cd /arrhub-dir || exit 3
rm -rf -- ..?* .[!.]* *
cd / && [ -z "$(ls -A /arrhub-dir)" ] || exit 4
if [ "$(stat -c %d:%i "/arrhub-parent/$0")" = "$(stat -c %d:%i /arrhub-dir)" ]; then rmdir "/arrhub-parent/$0" || exit 5; fi`;
const deleteFolder = (folder, image) => withHelper(image, DELETE_FOLDER, [path.posix.basename(folder)],
  [bindMount(path.posix.dirname(folder), '/arrhub-parent'), bindMount(folder, '/arrhub-dir')],
  code => { if (code !== 0) throw new Error(T('folderFailed', { code })); });

// ---- save ----
// one folder of a container as .tar.gz. A tar ends with 1024 zero bytes: without them it was cut off.
const tarEnd = () => {
  let tail = Buffer.alloc(0);
  return { add: c => { tail = Buffer.concat([tail, c.subarray(-1024)]).subarray(-1024); }, ok: () => tail.length === 1024 && !tail.some(b => b) };
};
async function saveDir(cid, dir, file) {
  const end = tarEnd();
  const watch = new Transform({ transform(c, e, cb) { end.add(c); cb(null, c); } });
  await dockerApi('GET', `/containers/${cid}/archive?path=${enc(dir)}`, { timeout: LONG, pipe: [watch, zlib.createGzip(), fs.createWriteStream(file, { mode: 0o600 })] });
  if (!end.ok()) throw new Error(T('backupCut'));
  return (await fsp.stat(file)).size;
}
// asked before a container is stopped: a socket proxy may not allow reading its files
const canArchive = (ins, items) => (items.length ? dockerApi('HEAD', `/containers/${ins.Id}/archive?path=${enc(items[0].path)}`) : null);
async function checkFile(file) {
  const end = tarEnd();
  await pipeline(fs.createReadStream(file), zlib.createGunzip(), new Writable({ write(c, e, cb) { end.add(c); cb(); } }));
  if (!end.ok()) throw new Error(T('backupCut'));
}
const slug = s => s.replace(/[^\w.-]+/g, '_').replace(/^[_.]+|_+$/g, '') || 'x';
// writes into a hidden folder first and renames it at the end: a half-made backup is never listed
async function writeSet(manifest, items) {
  const now = new Date();
  const id = `${slug(manifest.name)}-${now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}-${crypto_.randomBytes(2).toString('hex')}`;
  const tmp = path.join(BACKUP_DIR, '.' + id);
  await fsp.mkdir(tmp, { recursive: true, mode: 0o700 });
  try {
    const files = [];
    for (const [i, it] of items.entries()) {
      const file = `${i + 1}-${slug(it.path)}.tar.gz`;
      files.push({ file, type: it.type, name: it.name, path: it.path, volume: it.volume, size: await saveDir(it.cid, it.from || it.path, path.join(tmp, file)) });
    }
    const m = { ...manifest, version: 1, id, createdAt: now.toISOString(), files };
    await fsp.writeFile(path.join(tmp, 'manifest.json'), JSON.stringify(m, null, 1), { mode: 0o600 });
    await fsp.rename(tmp, path.join(BACKUP_DIR, id));
    return m;
  } catch (e) { await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {}); throw e; }
}
// everything needed to make the container again, without its data
async function describe(ins, reason) {
  const img = await imageInfo(ins.Image).catch(() => null);
  const networks = [];
  for (const name of Object.keys(ins.NetworkSettings?.Networks || {})) {
    if (/^(bridge|host|none|ingress)$/.test(name)) continue;
    const n = await dockerApi('GET', `/networks/${enc(name)}`).catch(() => null);
    networks.push({ Name: name, ...(n ? { Driver: n.Driver, Internal: n.Internal, Attachable: n.Attachable, EnableIPv6: n.EnableIPv6, IPAM: n.IPAM, Options: n.Options, Labels: n.Labels } : {}) });
  }
  const shared = /^container:(.+)$/.exec(ins.HostConfig?.NetworkMode || '')?.[1];
  return { host: { id: hosts.currentId(), name: hosts.current().name }, name: cname(ins), reason, image: ins.Config.Image, imageConfig: img?.config || {}, container: ins, networks,
    networkOf: shared ? await inspect(shared).then(cname, () => shared) : '' };
}
// items = the free volumes and folders to save (from relatedOf). The caller stops the container if needed.
async function saveContainer(ins, reason, volumes, folders) {
  const m = await describe(ins, reason);
  const items = folders.map(f => ({ type: 'folder', name: f.name, path: f.path, cid: ins.Id }));
  for (const v of volumes) {
    const i = await dockerApi('GET', `/volumes/${enc(v.name)}`).catch(() => null);
    items.push({ type: 'volume', name: v.name, path: v.path, cid: ins.Id, volume: i ? { Driver: i.Driver, DriverOpts: i.Options || {}, Labels: i.Labels || {} } : null });
  }
  return writeSet(m, items);
}

// ---- list, download, delete ----
const setDir = id => {
  if (!/^\w[\w.-]*$/.test(id)) throw dockerErr(T('notFound'), { status: 404 });
  return path.join(BACKUP_DIR, id);
};
async function readSet(id) {
  const dir = setDir(id);
  try { return JSON.parse(await fsp.readFile(path.join(dir, 'manifest.json'), 'utf8')); }
  catch { throw dockerErr(T('notFound'), { status: 404 }); }
}
const onHost = m => m.host?.id || DOCKER_MAIN;
const brief = m => ({ id: m.id, host: hosts.hosts().some(h => h.id === onHost(m)) ? '' : m.host?.name || 'Docker', name: m.name, image: m.image, createdAt: m.createdAt, reason: m.reason, project: m.container.Config?.Labels?.['com.docker.compose.project'] || '',
  files: m.files.map(({ file, type, name, path: p, size }) => ({ file, type, name, path: p, size })), size: m.files.reduce((a, f) => a + f.size, 0) });
// the current server's backups, and those of servers that are no longer in Settings (`host` = their name)
async function backupList() {
  const names = await fsp.readdir(BACKUP_DIR).catch(() => []);
  const all = await Promise.all(names.filter(n => /^\w/.test(n)).map(n => readSet(n).then(m => ({ ...m, id: n }), () => null)));
  const known = hosts.hosts().map(h => h.id);
  const list = all.filter(m => m && (onHost(m) === hosts.currentId() || !known.includes(onHost(m)))).map(brief).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { backups: list, dir: BACKUP_DIR, size: list.reduce((a, b) => a + b.size, 0) };
}
async function backupFile(id, file) {
  const m = await readSet(id);
  if (!m.files.some(f => f.file === file)) throw dockerErr(T('notFound'), { status: 404 });
  return { __file: path.join(setDir(id), file), name: `${id}-${file}` };
}
async function backupDelete(id) {
  await readSet(id);
  if (busySets.has(id)) throw dockerErr(T('dockerBusy'), { status: 409 });
  await fsp.rm(setDir(id), { recursive: true });
  console.log(`docker: deleted backup ${id}`);
  return { ok: true };
}

// ---- jobs: a backup can take longer than a reverse proxy waits for an answer ----
function runJob(name, kind, fn) {
  if ([...jobs.values()].some(j => j.host === hosts.currentId() && j.name === name && j.state === 'running')) throw dockerErr(T('dockerBusy'), { status: 409 });
  const job = newJob(name);
  job.kind = kind;
  fn(job).then(
    r => { job.result = r; job.state = 'done'; job.step = 'done'; },
    e => { job.error = friendlyError(e); job.state = 'error'; console.warn(`docker: ${kind} of ${name} failed – ${e.message}`); },
  ).finally(() => { job.finishedAt = Date.now(); });
  return job;
}
const isUp = ins => !!(ins.State?.Running || ins.State?.Restarting);
async function stopContainer(ins, job) {
  job.step = 'stopping'; jlog(job, `stop ${cname(ins)}`);
  try { await dockerApi('POST', `/containers/${ins.Id}/stop?t=30`, { timeout: 90000 }); }
  catch (e) { if (e.dockerStatus !== 304 && e.dockerStatus !== 404) throw e; }
}
// a backup on request: the container is stopped for it, so that databases are complete, and started again after it.
// A --rm container would be gone when stopped and is only paused.
async function startBackup(id) {
  const ins = await inspect(id), name = cname(ins);
  if (isSelf(ins.Id)) throw dockerErr(T('backupSelf'), { status: 400 });
  return runJob(name, 'backup', async job => {
    const rel = await relatedOf(ins);
    const volumes = rel.volumes.filter(isFree), folders = rel.folders.filter(isFree);
    await canArchive(ins, [...volumes, ...folders]);
    const paused = !!ins.State.Paused, quiet = isUp(ins) && !paused && (volumes.length || folders.length), pause = !!ins.HostConfig?.AutoRemove;
    if (quiet) { if (pause) await dockerApi('POST', `/containers/${ins.Id}/pause`); else await stopContainer(ins, job); }
    let m, failed = null;
    try { job.step = 'backup'; m = await saveContainer(ins, 'manual', volumes, folders); }
    finally {
      if (quiet) await dockerApi('POST', `/containers/${ins.Id}/${pause ? 'unpause' : 'start'}`, { timeout: 60000 })
        .catch(e => { if (e.dockerStatus !== 304) { failed = friendlyError(e); console.warn(`docker: ${name} was not started again after the backup – ${e.message}`); } });
    }
    console.log(`docker: backup of ${name} saved (${m.id})`);
    return { backup: brief(m), skipped: [...rel.volumes, ...rel.folders].filter(i => (i.why ? i.why === 'nested' : i.usedBy.length)).map(i => i.name), startError: failed };
  });
}

// ---- restore ----
const busySets = new Set();
// first run: is there anything in the folders? (10 = yes); every later run empties them
const FILL = `if [ ! -e /arrhub-r/seen ]; then
  mkdir -p /arrhub-r && : > /arrhub-r/seen
  for d in "$@"; do [ -z "$(ls -A "$d")" ] || exit 10; done; exit 0
fi
for d in "$@"; do cd "$d" || exit 3; rm -rf -- ..?* .[!.]* *; cd /; [ -z "$(ls -A "$d")" ] || exit 4; done`;
async function ensureImage(m, job) {
  if (await orNull(dockerApi('GET', `/images/${enc(m.image)}/json`))) return;
  job.step = 'pulling'; jlog(job, `pull ${m.image}`);
  await pullImage(m.image, job);
}
async function ensureNetwork(n, job) {
  if (await orNull(dockerApi('GET', `/networks/${enc(n.Name)}`))) return;
  jlog(job, `create network ${n.Name}`);
  const body = { Name: n.Name, Driver: n.Driver || 'bridge', Internal: !!n.Internal, Attachable: !!n.Attachable, EnableIPv6: !!n.EnableIPv6, Options: n.Options || {}, Labels: n.Labels || {} };
  // the old address range may be taken by a newer network – then Docker picks a free one
  try { await dockerApi('POST', '/networks/create', { body: { ...body, ...(n.IPAM ? { IPAM: n.IPAM } : {}) } }); }
  catch (e) { if (!n.IPAM || e.dockerStatus === 409) throw e; await dockerApi('POST', '/networks/create', { body }); }
}
async function startRestore(id, { replace = false } = {}) {
  const m = await readSet(id);
  if (onHost(m) !== hosts.currentId() && hosts.hosts().some(h => h.id === onHost(m))) throw dockerErr(T('notFound'), { status: 404 });
  const old = await orNull(inspect(m.name));
  if (old && isSelf(old.Id)) throw dockerErr(T('dockerSelf'), { status: 400 });
  if (old && replace !== true) throw dockerErr(T('restoreExists', { name: m.name }), { status: 409 });
  return runJob(m.name, 'restore', async job => {
    busySets.add(id);
    try { return await restore(id, m, old, job); } finally { busySets.delete(id); }
  });
}
async function restore(id, m, old, job) {
  const failed = [], dir = setDir(id);
  // everything that can go wrong without touching anything comes first
  job.step = 'checking';
  for (const f of m.files) await checkFile(path.join(dir, f.file));
  let networkMode = null;
  if (m.networkOf) {
    const n = await orNull(inspect(m.networkOf));
    if (!n) throw new Error(T('restoreNetOf', { name: m.networkOf }));
    networkMode = `container:${n.Id}`;
  }
  await ensureImage(m, job);
  const others = (await dockerApi('GET', '/containers/json?all=1')).filter(c => c.Id !== old?.Id);
  const files = m.files.filter(f => {
    const by = others.filter(f.type === 'volume' ? usesVolume(f.name) : usesFolder(f.name)).map(cname);
    if (by.length) failed.push({ kind: f.type, name: f.name, error: T('dockerInUse', { names: by.join(', ') }) });
    return !by.length;
  });
  for (const n of m.networks) await ensureNetwork(n, job);
  for (const f of files) {
    if (f.type !== 'volume' || await orNull(dockerApi('GET', `/volumes/${enc(f.name)}`))) continue;
    await dockerApi('POST', '/volumes/create', { body: { Name: f.name, ...(f.volume || {}) } });
  }
  const wasUp = !!old && isUp(old);
  if (old) await stopContainer(old, job);
  let before = null, created = null, renamed = false;
  const { body, extra } = createBody(m.container, { config: m.imageConfig }, m.image, networkMode);
  const make = async () => {
    job.step = 'creating';
    if (old) { await dockerApi('POST', `/containers/${old.Id}/rename?name=${enc(`${m.name}-arrhub-old-${Date.now().toString(36)}`)}`); renamed = true; }
    jlog(job, `create ${m.name}`);
    created = (await dockerApi('POST', `/containers/create?name=${enc(m.name)}`, { body, timeout: 60000 })).Id;
    for (const [net, ep] of extra) await dockerApi('POST', `/networks/${enc(net)}/connect`, { body: { Container: created, EndpointConfig: ep } });
  };
  try {
    if (!files.length) await make();
    else {
      const at = i => `/arrhub-r/${i}`, target = (f, i) => `${at(i)}/${path.posix.basename(f.path)}`;
      const mounts = files.map((f, i) => (f.type === 'volume' ? { Type: 'volume', Source: f.name, Target: target(f, i), VolumeOptions: { NoCopy: true } } : bindMount(f.name, target(f, i), { CreateMountpoint: true })));
      await withHelper(m.image, FILL, ['arrhub', ...files.map(target)], mounts, async (code, hid, again) => {
        if (code !== 0 && code !== 10) throw new Error(T('folderFailed', { code }));
        const fill = async (set, src) => {
          const c = await again();
          if (c !== 0) throw new Error(T('folderFailed', { code: c }));
          for (const [i, f] of files.entries()) {
            await dockerApi('PUT', `/containers/${hid}/archive?path=${enc(at(i))}`, { timeout: LONG, upload: [fs.createReadStream(path.join(setDir(src), set[i].file)), zlib.createGunzip()] });
          }
        };
        // what is there now is saved too, so that a restore can itself be undone
        if (code === 10) {
          job.step = 'backup'; jlog(job, 'backup of the current data');
          const { files: _, ...meta } = old ? await describe(old, 'restore') : { ...m, reason: 'restore', host: { id: hosts.currentId(), name: hosts.current().name } };
          before = await writeSet(meta, files.map((f, i) => ({ ...f, cid: hid, from: target(f, i) })));
        }
        job.step = 'restoring';
        try { for (const f of files) jlog(job, `restore ${f.name}`); await fill(files, id); await make(); }
        catch (e) {
          jlog(job, `failed: ${e.message}`);
          if (before) { try { await fill(before.files, before.id); jlog(job, 'the previous data was put back'); } catch (e2) { jlog(job, `previous data not put back: ${e2.message}`); throw new Error(T('restoreHalf', { msg: friendlyError(e), id: before.id })); } }
          throw e;
        }
      });
    }
  } catch (e) {
    if (created) await dockerApi('DELETE', `/containers/${created}?force=1`).catch(() => {});
    if (renamed) await dockerApi('POST', `/containers/${old.Id}/rename?name=${enc(m.name)}`).catch(() => {});
    if (wasUp) await dockerApi('POST', `/containers/${old.Id}/start`).catch(() => {});
    throw e;
  }
  if (old) await dockerApi('DELETE', `/containers/${old.Id}?force=1&v=0`).catch(e => failed.push({ kind: '', name: m.name, error: friendlyError(e) }));
  if (isUp(m.container)) {
    job.step = 'starting'; jlog(job, `start ${m.name}`);
    try {
      await dockerApi('POST', `/containers/${created}/start`, { timeout: 60000 });
      job.step = 'verifying';
      const bad = await checkStarted(created);
      if (bad) throw new Error(bad);
    } catch (e) { failed.push({ kind: '', name: m.name, error: friendlyError(e) }); }
  }
  // containers that use this one's network still point at the old container
  const ids = [old?.Id, m.container.Id].filter(Boolean).map(x => `container:${x}`);
  for (const d of others.filter(c => ids.includes(c.HostConfig?.NetworkMode))) {
    jlog(job, `recreate ${cname(d)} (shares the network of ${m.name})`);
    try { const di = await inspect(d.Id); await recreate(di, di.Config.Image, job, `container:${created}`); }
    catch (e) { failed.push({ kind: '', name: cname(d), error: friendlyError(e) }); }
  }
  console.log(`docker: restored ${m.name} from backup ${id}`);
  return { failed, before: before?.id || null };
}

module.exports = { relatedOf, relatedForDelete, containerRelated, isFree, isUp, cname, inspect, stopContainer, deleteFolder, canArchive, saveContainer, runJob, brief,
  backupList, backupFile, backupDelete, startBackup, startRestore };
