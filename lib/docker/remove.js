// Delete a container and what only it uses: image, volumes, networks and its settings folder on the Docker host.
// A backup is made first (see backup.js) – when it fails, nothing is deleted.
'use strict';

const { T } = require('../i18n');
const { friendlyError } = require('../about');
const { dockerApi, enc, isSelf, dockerErr } = require('./api');
const { imgCache, jlog } = require('./containers');
const { relatedOf, relatedForDelete, isFree, isUp, cname, inspect, stopContainer, deleteFolder, canArchive, saveContainer, runJob, brief } = require('./backup');

// opts: { image: true, volumes: [names], networks: [names], folders: [paths] } – the things the user ticked. Anything
// another container uses is skipped, checked again right before deleting.
async function removeContainer(ins, opts, job) {
  const name = cname(ins);
  const want = k => (Array.isArray(opts[k]) ? opts[k] : []);
  const rel = await relatedForDelete(ins);
  const volumes = rel.volumes.filter(v => want('volumes').includes(v.name) && isFree(v));
  const folders = rel.folders.filter(f => want('folders').includes(f.name) && isFree(f));
  const running = isUp(ins), vanishes = !!ins.HostConfig?.AutoRemove;
  // stopped first, so that databases are complete in the backup; a --rm container would be gone then, so it is paused
  const pause = vanishes && running && !ins.State.Paused;
  let backup;
  try { await canArchive(ins, [...volumes, ...folders]); } catch (e) { throw new Error(T('backupFailed', { msg: friendlyError(e) })); }
  try {
    if (pause) await dockerApi('POST', `/containers/${ins.Id}/pause`); else if (running && !vanishes) await stopContainer(ins, job);
    job.step = 'backup'; jlog(job, `backup ${name}`);
    backup = await saveContainer(ins, 'delete', volumes, folders);
  } catch (e) {
    if (running && !vanishes) await dockerApi('POST', `/containers/${ins.Id}/start`, { timeout: 60000 }).catch(() => {});
    throw new Error(T('backupFailed', { msg: friendlyError(e) }));
  } finally { if (pause) await dockerApi('POST', `/containers/${ins.Id}/unpause`).catch(() => {}); }
  if (running && vanishes) await stopContainer(ins, job);
  job.step = 'removing'; jlog(job, `delete ${name}`);
  // 404/409: a container started with --rm is already gone, or Docker is removing it right now
  try { await dockerApi('DELETE', `/containers/${ins.Id}?force=1&v=0`, { timeout: 60000 }); }
  catch (e) { if (e.dockerStatus !== 404 && !(e.dockerStatus === 409 && vanishes)) throw e; }
  console.log(`docker: removed ${name} (backup ${backup.id})`);
  // the container is gone from here on, so problems are part of the result
  const result = { backup: brief(backup), removed: [], failed: [] };
  let now;
  try { now = await relatedOf(ins); } catch (e) { result.failed.push({ name: '', error: friendlyError(e) }); return result; }
  const drop = async (kind, item, fn) => {
    if (item.usedBy.length) { result.failed.push({ kind, name: item.name, error: T('dockerInUse', { names: item.usedBy.join(', ') }) }); return; }
    jlog(job, `delete ${kind} ${item.name}`);
    try { await fn(); result.removed.push({ kind, name: item.name }); console.log(`docker: removed ${kind} ${item.name} (was used by ${name})`); }
    catch (e) {
      if (e.dockerStatus === 404 && kind !== 'folder') return;
      result.failed.push({ kind, name: item.name, error: friendlyError(e) });
      console.warn(`docker: ${kind} ${item.name} not removed – ${e.message}`);
    }
  };
  // only what was backed up above; the image goes last because deleteFolder uses it
  for (const f of now.folders) if (folders.some(x => x.name === f.name)) await drop('folder', f, () => deleteFolder(f.name, ins.Image));
  for (const v of now.volumes) if (volumes.some(x => x.name === v.name)) await drop('volume', v, () => dockerApi('DELETE', `/volumes/${enc(v.name)}`, { timeout: 120000 }));
  for (const n of now.networks) if (want('networks').includes(n.name)) await drop('network', n, () => dockerApi('DELETE', `/networks/${enc(n.name)}`));
  // force only untags an image that has several tags – no container uses it (checked above)
  if (opts.image === true && !rel.image.why) { await drop('image', now.image, () => dockerApi('DELETE', `/images/${enc(now.image.id)}?force=1`, { timeout: 120000 })); imgCache().delete(now.image.id); }
  return result;
}
async function startRemove(id, opts) {
  const ins = await inspect(id);
  if (isSelf(ins.Id)) throw dockerErr(T('dockerSelf'), { status: 400 });
  return runJob(cname(ins), 'remove', job => removeContainer(ins, opts || {}, job));
}

module.exports = { startRemove };
