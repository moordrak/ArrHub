// ArrHub — UI logic
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const state = { cfg: {}, data: {}, err: {}, view: 'overview', addType: 'radarr', opts: {}, seerrFilter: 'pending', seerrPage: 1, seerrSize: 30 };
try { const n = Number(localStorage.getItem('arrhub-req-size')); if ([10, 20, 30, 50, 100].includes(n)) state.seerrSize = n; } catch {}
const seerrPath = () => `seerr?filter=${state.seerrFilter}&page=${state.seerrPage}&size=${state.seerrSize}`;
const COLORS = { radarr: 'var(--radarr)', sonarr: 'var(--sonarr)', nzbget: 'var(--nzb)', qbittorrent: 'var(--qb)', seerr: 'var(--seerr)', prowlarr: 'var(--prowlarr)', bazarr: 'var(--bazarr)', docker: 'var(--docker)' };
const NAMES = { radarr: 'Radarr', sonarr: 'Sonarr', nzbget: 'NZBGet', qbittorrent: 'qBittorrent', seerr: 'Seerr', prowlarr: 'Prowlarr', bazarr: 'Bazarr', docker: 'Docker' };
const SVCS = ['radarr', 'sonarr', 'nzbget', 'qbittorrent', 'seerr', 'prowlarr', 'bazarr'];

// ---- formatting ----
function size(b) { if (!b && b !== 0) return '–'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1024 && i < 4) { b /= 1024; i++; } return b.toFixed(i > 1 ? 1 : 0) + ' ' + u[i]; }
const speed = b => size(b) + '/s';
function eta(s) { if (!s || s < 0 || s >= 8640000) return '∞'; const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}h ${m}m` : m ? `${m}m` : `${Math.floor(s)}s`; }
function tleft(v) { if (!v) return ''; const p = v.split(/[.:]/).map(Number); if (p.length === 4) return eta(p[0] * 86400 + p[1] * 3600 + p[2] * 60 + p[3]); return eta(p[0] * 3600 + p[1] * 60 + p[2]); }
function ago(d) {
  const s = (Date.now() - new Date(d)) / 1000;
  if (s < 60) return t('time.now');
  if (s < 3600) return t('time.min', { n: Math.floor(s / 60) });
  if (s < 86400) return t('time.h', { n: Math.floor(s / 3600) });
  return t('time.d', { n: Math.floor(s / 86400) });
}
const fmtDay = d => new Intl.DateTimeFormat(I18N.locale, { weekday: 'long', day: 'numeric', month: 'numeric' }).format(d);
const fmtTime = d => new Intl.DateTimeFormat(I18N.locale, { hour: '2-digit', minute: '2-digit' }).format(d);
const ep = e => `S${String(e.seasonNumber).padStart(2, '0')}E${String(e.episodeNumber).padStart(2, '0')}`;

function toast(msg) { const el = $('#toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(el._h); el._h = setTimeout(() => el.classList.remove('show'), 2600); }
window.toast = toast;

// Docker calls go to the server chosen on the Docker page, or to `host`
async function api(path, body, host) {
  if (path.startsWith('docker/') && (host || dk.host)) path += `${path.includes('?') ? '&' : '?'}host=${encodeURIComponent(host || dk.host)}`;
  const headers = { 'X-Lang': I18N.lang };
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch('/api/' + path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || r.statusText);
  return d;
}

// ---- data ----
// one refresh at a time: timer ticks are skipped while one is running,
// an explicit refresh (e.g. after an action) runs once more when it finishes
let refreshing = null, refreshAgain = false;
function refresh() {
  if (refreshing) { refreshAgain = true; return refreshing; }
  refreshing = (async () => {
    try { do { refreshAgain = false; await doRefresh(); } while (refreshAgain); }
    finally { refreshing = null; }
  })();
  return refreshing;
}
async function doRefresh() {
  await Promise.all([state.view === 'history' ? loadAllHistory() : null, state.view === 'docker' ? loadDocker() : null,
    state.cfg.docker ? api('docker').then(d => { state.data.docker = d; delete state.err.docker; }, e => { state.err.docker = e.message; }) : null,
    ...SVCS.filter(k => state.cfg[k]).map(async k => {
    try { state.data[k] = await api(k === 'seerr' ? seerrPath() : k); delete state.err[k]; }
    catch (e) { state.err[k] = e.message; }
  })]);
  render();
}

// ---- rendering ----
function render() {
  renderSpeeds(); renderCards(); renderOverview();
  renderQb(); renderNzb(); renderArrQueue('radarr'); renderArrQueue('sonarr');
  renderCalendar(); renderHistory(); renderRequests();
}

// ---- tab header: download / upload with their own graph, free space for downloads ----
const speedHist = { dl: [], ul: [], at: 0 };
function spark(svg, arr, color) {
  const W = 120, H = 30, max = Math.max(...arr, 1);
  const pts = (arr.length > 1 ? arr : [arr[0] || 0, arr[0] || 0]).map((v, i, a) => `${(i / (a.length - 1) * W).toFixed(1)},${(H - 2 - v / max * (H - 5)).toFixed(1)}`).join(' ');
  svg.innerHTML = `<polygon points="0,${H} ${pts} ${W},${H}" fill="color-mix(in srgb,${color} 22%,transparent)"/><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
}
function renderTabHead(dl, ul, haveSpeed) {
  const now = Date.now();
  if (haveSpeed && now - speedHist.at > 1500) {           // one point per refresh, last ~60
    speedHist.dl.push(dl); speedHist.ul.push(ul); speedHist.at = now;
    if (speedHist.dl.length > 60) { speedHist.dl.shift(); speedHist.ul.shift(); }
  }
  $('#thDn').classList.toggle('hidden', !haveSpeed); $('#thUp').classList.toggle('hidden', !haveSpeed);
  $('#thDnV').textContent = '↓ ' + speed(dl); $('#thUpV').textContent = '↑ ' + speed(ul);
  spark($('#thDn .spark'), speedHist.dl, 'var(--ok)'); spark($('#thUp .spark'), speedHist.ul, 'var(--sonarr)');
  // free space where the download clients write; the smaller one runs out first
  const src = [];
  if (state.cfg.qbittorrent) (state.data.qbittorrent?.servers || []).forEach(s => { if (s.freeSpace != null) src.push({ name: s.name, free: s.freeSpace }); });
  const ns = state.data.nzbget?.status;
  if (state.cfg.nzbget && ns && ns.FreeDiskSpaceMB != null) src.push({ name: 'NZBGet', free: ns.FreeDiskSpaceMB * 1048576, total: ns.TotalDiskSpaceMB ? ns.TotalDiskSpaceMB * 1048576 : null });
  const box = $('#thFree');
  box.classList.toggle('hidden', !src.length);
  if (!src.length) return;
  const min = src.reduce((a, b) => (b.free < a.free ? b : a));
  $('#thFreeV').textContent = size(min.free) + (src.length > 1 ? '' : '');
  box.title = src.map(x => t('th.freeTip', { name: x.name, free: size(x.free) }) + (x.total ? ` / ${size(x.total)}` : '')).join('\n');
  const bar = $('#thFreeBar');
  bar.classList.toggle('hidden', !min.total);
  if (min.total) { const used = 1 - min.free / min.total; bar.style.setProperty('--c', used > .9 ? 'var(--err)' : 'var(--accent)'); bar.firstElementChild.style.width = used * 100 + '%'; }
  box.classList.toggle('low', min.total ? min.free / min.total < .1 : min.free < 20 * 1073741824);
}
function placeTabHead(v) {
  const sec = $('#v-' + v), h = $('#tabhead');
  if (sec && h.parentElement !== sec) sec.prepend(h);
  $('#thTitle').textContent = document.querySelector(`#nav [data-v="${v}"] span`)?.textContent || '';
}
function renderSpeeds() {
  const q = state.data.qbittorrent?.transfer, n = state.data.nzbget?.status;
  let dl = 0, ul = 0;
  if (q) { dl += q.dl_info_speed; ul += q.up_info_speed; }
  if (n) dl += n.DownloadRate;
  renderTabHead(dl, ul, !!(q || n));
  Appearance.Bg.setActivity(dl);
}

// link to the service's own web UI (opens in a new tab)
const LINK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>';
function svcLink(k) {
  const href = state.cfg.links?.[k];
  if (!href) return '';
  const label = esc(t('c.openService', { svc: NAMES[k] }));
  return `<a class="svc-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${label}" aria-label="${label}">${LINK_ICON}</a>`;
}
// static cards (Downloads, History, Requests): add/refresh the link in their title
function decorateStaticLinks() {
  document.querySelectorAll('.card[data-icon]:not(.svc)').forEach(card => {
    const k = card.dataset.icon, h2 = card.querySelector('h2');
    if (!h2) return;
    h2.querySelector('.svc-link')?.remove();
    const html = svcLink(k);
    if (!html) return;
    const sp = h2.querySelector('.sp');
    sp ? sp.insertAdjacentHTML('afterend', html) : h2.insertAdjacentHTML('beforeend', html);
  });
}
function svcCard(k, body) {
  const err = state.err[k];
  return `<div class="card svc" data-icon="${k}" style="--c:${COLORS[k]}">
    <h2><span class="dot" style="background:${err ? 'var(--err)' : 'var(--ok)'}"></span>${NAMES[k]}<span class="sp"></span><span class="muted mono" style="text-transform:none;letter-spacing:0">${esc(state.data[k]?.version || '')}</span>${svcLink(k)}</h2>
    ${err ? `<div class="error">${esc(err)}</div>` : state.data[k] ? body(state.data[k]) : `<div class="empty">${t('c.loading')}</div>`}
  </div>`;
}
// qBittorrent: one card per server, titled with the server's own name
function qbList() {
  const d = state.data.qbittorrent;
  if (d?.servers && !state.err.qbittorrent) return d.servers;
  return (state.cfg.qbServers || []).map(s => ({ ...s, error: state.err.qbittorrent, pending: !state.err.qbittorrent }));
}
function qbLink(s) {
  if (!s.link) return '';
  const label = esc(t('c.openService', { svc: s.name }));
  return `<a class="svc-link" href="${esc(s.link)}" target="_blank" rel="noopener noreferrer" title="${label}" aria-label="${label}">${LINK_ICON}</a>`;
}
function qbCard(s) {
  let body;
  if (s.error) body = `<div class="error">${esc(s.error)}</div>`;
  else if (s.pending) body = `<div class="empty">${t('c.loading')}</div>`;
  else {
    const act = s.torrents.filter(x => /downloading|forcedDL|metaDL|stalledDL/.test(x.state)).length;
    const seed = s.torrents.filter(x => /uploading|stalledUP|forcedUP/.test(x.state)).length;
    body = `<div class="big">${speed(s.transfer.dl_info_speed)}</div><div class="sub">↑ ${speed(s.transfer.up_info_speed)} · ${esc(s.transfer.connection_status)}</div>
    ${row(t('card.downloading'), act)}${row(t('card.seeding'), seed)}${row(t('card.total'), s.torrents.length)}`;
  }
  return `<div class="card svc" data-icon="qbittorrent" style="--c:${COLORS.qbittorrent}">
    <h2><span class="dot" style="background:${s.error ? 'var(--err)' : 'var(--ok)'}"></span><span class="ell" title="${esc(s.name)}">${esc(s.name)}</span><span class="sp"></span><span class="muted mono" style="text-transform:none;letter-spacing:0">${esc(s.version || '')}</span>${qbLink(s)}</h2>
    ${body}
  </div>`;
}
const qbMulti = () => (state.cfg.qbServers || []).length > 1;
const qbName = id => (state.cfg.qbServers || []).find(s => s.id === id)?.name || '';
const qbTag = id => qbMulti() && id ? `<span class="tag qbsrv">${esc(qbName(id))}</span>` : '';
function disks(d) {
  const seen = new Set();
  return (d || []).filter(x => x.totalSpace > 0 && !seen.has(x.totalSpace + '' + x.freeSpace) && seen.add(x.totalSpace + '' + x.freeSpace)).slice(0, 2).map(x => {
    const used = 1 - x.freeSpace / x.totalSpace;
    return `<div class="disk"><div class="lbl"><span class="mono">${esc(x.path)}</span><span>${t('c.free', { size: size(x.freeSpace) })}</span></div><div class="bar" style="--c:${used > .9 ? 'var(--err)' : 'var(--c)'}"><i style="width:${used * 100}%"></i></div></div>`;
  }).join('');
}
function health(h) { return (h || []).slice(0, 2).map(x => `<div class="health ${x.type === 'error' ? 'error' : ''}">${esc(x.message)}</div>`).join(''); }
const row = (label, value) => `<div class="row"><span>${label}</span><span>${value}</span></div>`;

function renderCards() {
  const out = [];
  if (state.cfg.radarr) out.push(svcCard('radarr', d => `<div class="big">${d.queue.length}</div><div class="sub">${t('card.inQueue')}</div>
    ${row(t('card.comingSoon'), d.calendar.filter(m => !m.hasFile).length)}${disks(d.disk)}${health(d.health)}`));
  if (state.cfg.sonarr) out.push(svcCard('sonarr', d => `<div class="big">${d.queue.length}</div><div class="sub">${t('card.inQueue')}</div>
    ${row(t('card.episodes14'), d.calendar.length)}${disks(d.disk)}${health(d.health)}`));
  if (state.cfg.qbittorrent) qbList().forEach(s => out.push(qbCard(s)));
  if (state.cfg.nzbget) out.push(svcCard('nzbget', d => `<div class="big">${speed(d.status.DownloadRate)}</div><div class="sub">${d.status.DownloadPaused ? `<span class="tag warn">${t('card.paused')}</span>` : t('card.active')}</div>
    ${row(t('card.queued'), d.groups.length)}${row(t('card.remaining'), size(d.status.RemainingSizeMB * 1048576))}${row(t('card.diskFree'), size(d.status.FreeDiskSpaceMB * 1048576))}`));
  if (state.cfg.seerr) out.push(svcCard('seerr', d => {
    const c = d.count || {};
    return `<div class="big">${c.pending ?? 0}</div><div class="sub">${t('card.pendingReq')}${d.updateAvailable ? ` · <span class="tag warn">${t('card.newVersion')}</span>` : ''}</div>
    ${row(t('card.approved'), c.approved ?? 0)}${row(t('card.processing'), c.processing ?? 0)}${row(t('card.available'), c.available ?? 0)}
    <div class="link"><button class="btn" onclick="show('requests')">${t('card.openRequests')}</button></div>`;
  }));
  if (state.cfg.prowlarr) out.push(svcCard('prowlarr', d => `<div class="big">${d.enabled}<span class="muted" style="font-size:.55em"> / ${d.total}</span></div><div class="sub">${t('pr.indexersOn')}</div>
    ${row(t('pr.queries24'), d.queries)}${row(t('pr.grabs24'), d.grabs)}
    ${row(t('pr.failing'), d.failing.length ? `<span class="tag err" title="${esc(d.failing.map(f => f.name).join(', '))}">${d.failing.length}</span>` : 0)}
    ${row(t('pr.apps'), d.apps.length ? `<span title="${esc(d.apps.map(a => `${a.name} (${a.sync})`).join('\n'))}">${esc(d.apps.map(a => a.name).join(', '))}</span>` : `<span class="tag warn">${t('pr.noApps')}</span>`)}
    ${health(d.health)}
    <div class="link"><button class="btn" onclick="prTest(this)">${t('pr.test')}</button><button class="btn" onclick="run('prowlarr/sync', {}, t('pr.synced'))">${t('pr.sync')}</button></div>`));
  if (state.cfg.bazarr) out.push(svcCard('bazarr', d => `<div class="big">${d.episodes + d.movies}</div><div class="sub">${t('bz.missing')}</div>
    ${row(t('bz.episodes'), d.episodes)}${row(t('bz.movies'), d.movies)}
    ${row(t('bz.throttled'), d.throttled.length ? `<span class="tag warn" title="${esc(d.throttled.map(p => `${p.name}: ${p.status}${p.retry ? ' → ' + p.retry : ''}`).join('\n'))}">${d.throttled.length}</span>` : 0)}
    ${health(d.health)}
    <div class="link"><button class="btn" onclick="bzSearch(this)">${t('bz.search')}</button></div>`));
  if (state.cfg.docker) out.push(...dockerCards());
  $('#svcCards').innerHTML = out.join('');
}
// one card per Docker server
function dockerCards() {
  const body = d => `<div class="big">${d.running}<span class="muted" style="font-size:.55em"> / ${d.total}</span></div><div class="sub">${t('dk.runningOf')}</div>
    ${row(t('dk.stoppedN'), d.stopped ? `<span class="tag err">${d.stopped}</span>` : 0)}${row(t('dk.unhealthyN'), d.unhealthy ? `<span class="tag err">${d.unhealthy}</span>` : 0)}
    ${row(t('dk.updatesN'), d.updates ? `<span class="tag warn">${d.updates}</span>` : 0)}
    <div class="link"><button class="btn" data-dkopen="${esc(d.id)}">${t('dk.open')}</button></div>`;
  const list = state.data.docker?.hosts;
  if (!list) return [svcCard('docker', body)];
  return list.map(h => `<div class="card svc" data-icon="docker" style="--c:var(--docker)">
    <h2><span class="dot" style="background:${h.error ? 'var(--err)' : 'var(--ok)'}"></span><span class="ell" title="${esc(h.name)}">${esc(list.length > 1 ? h.name : 'Docker')}</span><span class="sp"></span><span class="muted mono" style="text-transform:none;letter-spacing:0">${esc(h.version || '')}</span>${svcLink('docker')}</h2>
    ${h.error ? `<div class="error">${esc(h.error)}</div>` : body(h)}
  </div>`);
}
$('#svcCards').addEventListener('click', e => { const b = e.target.closest('[data-dkopen]'); if (b) { dkSelect(b.dataset.dkopen); show('docker'); } });

function renderOverview() {
  const items = [];
  (state.data.qbittorrent?.torrents || []).filter(x => /downloading|forcedDL|metaDL|stalledDL/.test(x.state)).forEach(x =>
    items.push({ c: COLORS.qbittorrent, name: x.name, p: x.progress, meta: [speed(x.dlspeed), 'ETA ' + eta(x.eta), size(x.size)] }));
  (state.data.nzbget?.groups || []).forEach(g => {
    const tot = g.FileSizeMB || 1; items.push({ c: COLORS.nzbget, name: g.NZBName, p: 1 - g.RemainingSizeMB / tot, meta: [g.Status.toLowerCase(), size(tot * 1048576)] });
  });
  $('#ovActive').innerHTML = items.length ? items.slice(0, 10).map(i => `<div class="item" style="--c:${i.c}">
    <div class="t" title="${esc(i.name)}">${esc(i.name)}</div><div class="mono muted">${(i.p * 100).toFixed(1)}%</div>
    <div class="bar"><i style="width:${i.p * 100}%"></i></div><div class="m">${i.meta.map(esc).join('<span>·</span>')}</div></div>`).join('')
    : `<div class="empty">${t('ov.nothingDownloading')}</div>`;

  const up = calendarEvents().filter(e => e.date >= new Date(new Date().setHours(0, 0, 0, 0))).slice(0, 8);
  $('#ovUpcoming').innerHTML = up.length ? up.map(e => `<div class="item" style="--c:${e.c}">
    <div class="t"><span class="dot" style="background:${e.c};margin-right:8px"></span>${esc(e.title)}</div><div class="muted">${fmtDay(e.date)}</div>
    <div class="m">${esc(e.sub)}${e.hasFile ? `<span class="tag ok">${t('c.downloaded')}</span>` : ''}</div></div>`).join('')
    : `<div class="empty">${t('ov.noUpcoming')}</div>`;
}

let qbFilter = 'active';
const qbMatch = {
  all: () => true,
  active: x => x.dlspeed > 0 || x.upspeed > 0,
  downloading: x => /downloading|forcedDL|metaDL|stalledDL|queuedDL|checkingDL/.test(x.state),
  seeding: x => /uploading|stalledUP|forcedUP|queuedUP/.test(x.state),
  paused: x => /paused|stopped/i.test(x.state),
  error: x => /error|missingFiles/.test(x.state),
};
function qbState(s) {
  if (/error|missingFiles/.test(s)) return [t('qb.error'), 'err'];
  if (/paused|stopped/i.test(s)) return [t('qb.stopped'), 'warn'];
  if (/stalledDL/.test(s)) return [t('qb.stalled'), 'warn'];
  if (/downloading|forcedDL|metaDL/.test(s)) return [t('qb.downloading'), ''];
  if (/uploading|stalledUP|forcedUP/.test(s)) return [t('qb.seeding'), 'ok'];
  if (/queued/.test(s)) return [t('qb.queued'), ''];
  if (/checking/.test(s)) return [t('qb.checking'), ''];
  return [s, ''];
}
function renderQb() {
  const el = $('#qbList'); if (!state.cfg.qbittorrent) return;
  if (state.err.qbittorrent) { el.innerHTML = `<div class="error">${esc(state.err.qbittorrent)}</div>`; return; }
  const sel = qbServerSel();
  const down = (state.data.qbittorrent?.servers || []).filter(s => s.error && (!sel || s.id === sel));
  const ts = (state.data.qbittorrent?.torrents || []).filter(x => !sel || x.server === sel).filter(qbMatch[qbFilter]);
  const errs = down.map(s => `<div class="error">${esc(s.name)}: ${esc(s.error)}</div>`).join('');
  el.innerHTML = ts.length ? ts.slice(0, 60).map(x => {
    const [st, cl] = qbState(x.state); const paused = /paused|stopped/i.test(x.state);
    return `<div class="item">
    <div class="t" title="${esc(x.name)}">${esc(x.name)}</div>
    <div class="a"><button class="btn i" title="${paused ? t('c.start') : t('c.stop')}" onclick="qbAct('${paused ? 'resume' : 'pause'}','${esc(x.hash)}','${esc(x.server || '')}')">${paused ? '▶' : '⏸'}</button>
    <button class="btn i d" title="${t('c.delete')}" onclick="qbDel('${esc(x.hash)}','${esc(x.server || '')}')">✕</button></div>
    <div class="bar"><i style="width:${x.progress * 100}%"></i></div>
    <div class="m">${qbTag(x.server)}<span class="tag ${cl}">${st}</span><span class="mono">${(x.progress * 100).toFixed(1)}%</span><span>${size(x.size)}</span>
    ${x.progress < 1 ? `<span>↓ ${speed(x.dlspeed)}</span><span>ETA ${eta(x.eta)}</span>` : ''}<span>↑ ${speed(x.upspeed)}</span><span>${t('c.ratio', { r: x.ratio.toFixed(2) })}</span>${x.category ? `<span class="tag">${esc(x.category)}</span>` : ''}</div></div>`;
  }).join('') : errs ? '' : `<div class="empty">${t('dl.noTorrents')}</div>`;
  if (errs) el.insertAdjacentHTML('afterbegin', errs);
}
// Downloads: which qBittorrent server the list and the "all" buttons are for ('' = every server)
function qbServerSel() {
  const box = $('#qbServer'), list = state.cfg.qbServers || [];
  box.classList.toggle('hidden', list.length < 2);
  const want = list.some(s => s.id === box.value) ? box.value : '';
  const key = list.map(s => s.id + ':' + s.name).join('|') + I18N.lang;
  if (box.dataset.key !== key) {
    box.innerHTML = `<option value="">${esc(t('dl.allServers'))}</option>` + list.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    box.dataset.key = key; box.value = want;
  }
  return list.length < 2 ? '' : want;
}
function renderNzb() {
  const el = $('#nzbList'); if (!state.cfg.nzbget) return;
  if (state.err.nzbget) { el.innerHTML = `<div class="error">${esc(state.err.nzbget)}</div>`; return; }
  const gs = state.data.nzbget?.groups || [];
  el.innerHTML = gs.length ? gs.map(g => {
    const p = g.FileSizeMB ? 1 - g.RemainingSizeMB / g.FileSizeMB : 0; const paused = /PAUSED/.test(g.Status);
    return `<div class="item">
    <div class="t" title="${esc(g.NZBName)}">${esc(g.NZBName)}</div>
    <div class="a"><button class="btn i" title="${paused ? t('c.start') : t('c.stop')}" onclick="nzbAct('${paused ? 'resume' : 'pause'}',${g.NZBID})">${paused ? '▶' : '⏸'}</button>
    <button class="btn i d" title="${t('c.delete')}" onclick="nzbDel(${g.NZBID})">✕</button></div>
    <div class="bar"><i style="width:${p * 100}%"></i></div>
    <div class="m"><span class="tag ${paused ? 'warn' : ''}">${esc(g.Status.toLowerCase())}</span><span class="mono">${(p * 100).toFixed(1)}%</span><span>${size(g.FileSizeMB * 1048576)}</span>${g.Category ? `<span class="tag">${esc(g.Category)}</span>` : ''}</div></div>`;
  }).join('') : `<div class="empty">${t('dl.queueEmpty')}</div>`;
}
function renderArrQueue(k) {
  const el = $('#' + k + 'Queue'); if (!state.cfg[k]) return;
  if (state.err[k]) { el.innerHTML = `<div class="error">${esc(state.err[k])}</div>`; return; }
  const q = state.data[k]?.queue || [];
  el.innerHTML = q.length ? q.map(r => {
    const p = r.size ? 1 - r.sizeleft / r.size : 0;
    const title = k === 'radarr' ? (r.movie ? `${r.movie.title} (${r.movie.year})` : r.title) : (r.series ? `${r.series.title} ${r.episode ? ep(r.episode) : ''}` : r.title);
    const warn = r.trackedDownloadStatus && r.trackedDownloadStatus !== 'ok';
    return `<div class="item" style="--c:${COLORS[k]}">
    <div class="t" title="${esc(r.title)}">${esc(title)}</div>
    <div class="a"><button class="btn i d" title="${t('c.remove')}" onclick="arrRemove('${k}',${r.id})">✕</button></div>
    <div class="bar"><i style="width:${p * 100}%"></i></div>
    <div class="m"><span class="tag ${warn ? 'warn' : ''}">${esc(r.trackedDownloadState || r.status)}</span><span class="mono">${(p * 100).toFixed(1)}%</span><span>${esc(r.protocol)}</span><span>${esc(r.downloadClient || '')}</span>${r.timeleft ? `<span>ETA ${tleft(r.timeleft)}</span>` : ''}
    ${warn && r.statusMessages?.length ? `<span style="color:var(--warn)">${esc(r.statusMessages[0].messages?.[0] || r.statusMessages[0].title)}</span>` : ''}</div></div>`;
  }).join('') : `<div class="empty">${t('c.empty')}</div>`;
}

function calendarEvents() {
  const ev = [];
  (state.data.radarr?.calendar || []).forEach(m => {
    const kinds = [['digitalRelease', 'cal.digital'], ['physicalRelease', 'cal.physical'], ['inCinemas', 'cal.cinemas']];
    for (const [f, key] of kinds) if (m[f]) ev.push({ c: COLORS.radarr, date: new Date(m[f]), title: m.title, sub: `${m.year} · ${t(key)}`, hasFile: m.hasFile });
  });
  (state.data.sonarr?.calendar || []).forEach(e => ev.push({ c: COLORS.sonarr, date: new Date(e.airDateUtc), title: e.series?.title || t('c.series'), sub: `${ep(e)} · ${e.title || ''} · ${fmtTime(new Date(e.airDateUtc))}`, hasFile: e.hasFile }));
  const from = new Date(); from.setDate(from.getDate() - 1); from.setHours(0, 0, 0, 0);
  const to = new Date(); to.setDate(to.getDate() + 15);
  return ev.filter(e => e.date >= from && e.date <= to).sort((a, b) => a.date - b.date);
}
function renderCalendar() {
  const byDay = {};
  calendarEvents().forEach(e => { const k = e.date.toDateString(); (byDay[k] ||= []).push(e); });
  const today = new Date().toDateString();
  const keys = Object.keys(byDay);
  $('#calGrid').innerHTML = keys.length ? keys.map(k => `<div class="day ${k === today ? 'today' : ''}"><h3>${fmtDay(new Date(k))}</h3>
    ${byDay[k].map(e => `<div class="ev" style="--c:${e.c}">${esc(e.title)} ${e.hasFile ? '✓' : ''}<div class="muted">${esc(e.sub)}</div></div>`).join('')}</div>`).join('')
    : `<div class="empty">${t('cal.none')}</div>`;
}
const EVT = {
  grabbed: ['ev.grabbed', ''], downloadFolderImported: ['ev.imported', 'ok'], episodeFileImported: ['ev.imported', 'ok'], movieFileImported: ['ev.imported', 'ok'],
  downloadFailed: ['ev.failed', 'err'], movieFileDeleted: ['ev.deleted', 'warn'], episodeFileDeleted: ['ev.deleted', 'warn'],
  movieFileRenamed: ['ev.renamed', ''], episodeFileRenamed: ['ev.renamed', ''], downloadIgnored: ['ev.ignored', 'warn'],
};
// History: every card is paged on its own (default 10 per page, size remembered per service)
const HIST_EL = { radarr: 'radarrHist', sonarr: 'sonarrHist', nzbget: 'nzbHist', qbittorrent: 'qbitHist', prowlarr: 'prowlarrHist', bazarr: 'bazarrHist' };
const PAGE_SIZES = [10, 20, 30, 50, 100];
const hist = {};
function histState(k) {
  if (!hist[k]) {
    let size = 10;
    try { const n = Number(localStorage.getItem('arrhub-hist-size-' + k)); if (PAGE_SIZES.includes(n)) size = n; } catch {}
    hist[k] = { page: 1, size, data: null, err: null, pagerKey: '' };
  }
  return hist[k];
}
async function loadHistory(k) {
  const h = histState(k), page = h.page, size = h.size;
  try {
    const d = await api(`${k}/history?page=${page}&size=${size}`);
    if (h.page !== page || h.size !== size) return;               // stale after a page/size change
    if (d.page > d.pages) { h.page = d.pages; return loadHistory(k); } // page vanished (history got shorter)
    h.data = d; h.err = null;
  } catch (e) { if (h.page === page && h.size === size) h.err = e.message; }
  renderHistory();
}
const loadAllHistory = () => Promise.all(Object.keys(HIST_EL).filter(k => state.cfg[k]).map(loadHistory));
function pagerHtml(d, size) {
  const from = (d.page - 1) * d.pageSize + 1, to = Math.min(d.total, from + d.records.length - 1);
  return `<span class="muted">${esc(t('req.range', { from, to, total: d.total }))}</span><span class="sp"></span>
    <label class="muted"><span>${esc(t('req.perPage'))}</span><select data-size>${PAGE_SIZES.map(n => `<option${n === size ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    <div class="pgbtns">
      <button class="btn" type="button" data-pg="first" title="${esc(t('req.first'))}"${d.page <= 1 ? ' disabled' : ''}>«</button>
      <button class="btn" type="button" data-pg="prev" title="${esc(t('req.prev'))}"${d.page <= 1 ? ' disabled' : ''}>‹</button>
      <span class="mono pgnum">${esc(t('req.page', { page: d.page, pages: d.pages }))}</span>
      <button class="btn" type="button" data-pg="next" title="${esc(t('req.next'))}"${d.page >= d.pages ? ' disabled' : ''}>›</button>
      <button class="btn" type="button" data-pg="last" title="${esc(t('req.last'))}"${d.page >= d.pages ? ' disabled' : ''}>»</button>
    </div>`;
}
const PR_EVT = { indexerQuery: ['pr.e.query', ''], indexerRss: ['pr.e.rss', ''], releaseGrabbed: ['pr.e.grab', 'ok'], indexerAuth: ['pr.e.auth', ''], indexerInfo: ['pr.e.info', ''] };
const BZ_ACT = { 0: ['bz.a.deleted', 'warn'], 1: ['bz.a.downloaded', 'ok'], 2: ['bz.a.manual', 'ok'], 3: ['bz.a.upgraded', 'ok'], 4: ['bz.a.uploaded', 'ok'], 5: ['bz.a.synced', ''], 6: ['bz.a.translated', ''] };
function histRow(k, r) {
  if (k === 'prowlarr') {
    const [key, c] = PR_EVT[r.eventType] || [null, ''];
    const title = r.eventType === 'releaseGrabbed' ? r.title : r.query ? `“${r.query}”` : r.eventType === 'indexerRss' ? 'RSS' : (r.title || r.indexer);
    return `<div class="item"><div class="t" title="${esc(title)}">${esc(title || '–')}</div><div class="muted">${ago(r.date)}</div>
      <div class="m"><span class="tag ${r.successful ? c : 'err'}">${esc(key ? t(key) : r.eventType)}${r.successful ? '' : ' ✕'}</span>${r.indexer ? `<span>${esc(r.indexer)}</span>` : ''}${r.results != null && r.eventType !== 'releaseGrabbed' ? `<span>${esc(t('pr.results', { n: r.results }))}</span>` : ''}${r.source ? `<span class="tag">${esc(r.source)}</span>` : ''}${r.elapsed != null ? `<span class="muted">${r.elapsed} ms</span>` : ''}</div></div>`;
  }
  if (k === 'bazarr') {
    const [key, c] = BZ_ACT[r.action] || [null, ''];
    const lang = r.language ? r.language + (r.forced ? ' (forced)' : r.hi ? ' (HI)' : '') : '';
    return `<div class="item"><div class="t" title="${esc(r.description || r.title)}">${esc(r.title || '–')}${r.episode ? ` <span class="muted">${esc(r.episode)}</span>` : ''}</div><div class="muted">${r.time ? ago(r.time) : esc(r.when)}</div>
      <div class="m"><span class="tag ${c}">${esc(key ? t(key) : String(r.action))}</span>${lang ? `<span>${esc(lang)}</span>` : ''}${r.provider ? `<span>${esc(r.provider)}</span>` : ''}${r.score ? `<span class="muted">${esc(String(r.score))}</span>` : ''}<span class="tag">${t(r.kind === 'movie' ? 'bz.movie' : 'bz.episode')}</span></div></div>`;
  }
  if (k === 'qbittorrent') {
    const [st, c] = qbState(r.state);
    return `<div class="item"><div class="t" title="${esc(r.name)}">${esc(r.name)}</div><div class="muted">${ago(r.completion_on * 1000)}</div>
      <div class="m">${qbTag(r.server)}<span class="tag ${c}">${esc(st)}</span><span>${size(r.size)}</span><span>${t('c.ratio', { r: Number(r.ratio || 0).toFixed(2) })}</span>${r.category ? `<span class="tag">${esc(r.category)}</span>` : ''}</div></div>`;
  }
  if (k === 'nzbget') {
    const ok = /^SUCCESS/.test(r.Status);
    return `<div class="item"><div class="t" title="${esc(r.Name)}">${esc(r.Name)}</div><div class="muted">${ago(r.HistoryTime * 1000)}</div>
      <div class="m"><span class="tag ${ok ? 'ok' : /FAILURE/.test(r.Status) ? 'err' : 'warn'}">${esc(r.Status.toLowerCase())}</span><span>${size(r.FileSizeMB * 1048576)}</span>${r.Category ? `<span class="tag">${esc(r.Category)}</span>` : ''}</div></div>`;
  }
  const [key, c] = EVT[r.eventType] || [null, ''];
  const label = key ? t(key) : r.eventType;
  const title = k === 'radarr' ? (r.movie?.title || r.sourceTitle) : (r.series ? `${r.series.title} ${r.episode ? ep(r.episode) : ''}` : r.sourceTitle);
  return `<div class="item"><div class="t" title="${esc(r.sourceTitle)}">${esc(title)}</div><div class="muted">${ago(r.date)}</div><div class="m"><span class="tag ${c}">${esc(label)}</span><span>${esc(r.quality?.quality?.name || '')}</span></div></div>`;
}
function renderHistory() {
  for (const k of Object.keys(HIST_EL)) {
    if (!state.cfg[k]) continue;
    const h = histState(k), el = $('#' + HIST_EL[k]), pg = document.querySelector(`.pager[data-hist="${k}"]`);
    const recs = h.data?.records || [];
    el.innerHTML = h.err ? `<div class="error">${esc(h.err)}</div>`
      : !h.data ? `<div class="empty">${t('c.loading')}</div>`
      : recs.length ? recs.map(r => histRow(k, r)).join('') : `<div class="empty">${t('c.noRecords')}</div>`;
    if (k === 'qbittorrent' && h.data?.errors?.length) el.insertAdjacentHTML('afterbegin', h.data.errors.map(m => `<div class="error">${esc(m)}</div>`).join(''));
    if (k === 'qbittorrent' && h.data && !h.err) el.insertAdjacentHTML('beforeend', `<div class="muted" style="font-size:11.5px;padding-top:8px">${esc(t('hist.qbNote'))}</div>`);
    const show = !!(h.data && h.data.total);
    pg.classList.toggle('hidden', !show);
    // rebuild the pager only when it changed, so an open "per page" list isn't closed by auto-refresh
    const key = show ? [h.data.page, h.data.pages, h.data.total, recs.length, h.size, I18N.locale].join('|') : '';
    if (show && key !== h.pagerKey) pg.innerHTML = pagerHtml(h.data, h.size);
    h.pagerKey = key;
  }
}
$('#v-history').addEventListener('click', e => {
  const b = e.target.closest('[data-pg]'), pg = b?.closest('.pager[data-hist]');
  if (!pg || b.disabled) return;
  const k = pg.dataset.hist, h = histState(k), pages = h.data?.pages || 1;
  h.page = Math.min(pages, Math.max(1, { first: 1, prev: h.page - 1, next: h.page + 1, last: pages }[b.dataset.pg]));
  $('#' + HIST_EL[k]).style.opacity = '.5';
  loadHistory(k).then(() => { $('#' + HIST_EL[k]).style.opacity = ''; pg.closest('.card').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
});
$('#v-history').addEventListener('change', e => {
  const sel = e.target.closest('select[data-size]'), pg = sel?.closest('.pager[data-hist]'); if (!pg) return;
  const k = pg.dataset.hist, h = histState(k);
  h.size = Number(sel.value) || 10; h.page = 1;
  try { localStorage.setItem('arrhub-hist-size-' + k, h.size); } catch {}
  loadHistory(k);
});

// ---- Seerr requests ----
const REQ_STATUS = { 1: ['req.s.pending', 'warn'], 2: ['req.s.approved', 'ok'], 3: ['req.s.declined', 'err'], 4: ['req.s.failed', 'err'], 5: ['req.s.completed', 'ok'] };
const MEDIA_STATUS = { 2: ['req.m.waiting', ''], 3: ['req.m.processing', ''], 4: ['req.m.partial', 'warn'], 5: ['req.m.available', 'ok'], 6: ['req.m.deleted', 'err'], 7: ['req.m.deleted', 'err'] };
function seasonsText(arr) {
  if (!arr?.length) return '';
  // 1,2,3,5 -> S1–3, S5
  const out = []; let a = arr[0], b = arr[0];
  for (const n of [...arr.slice(1), null]) { if (n === b + 1) { b = n; continue; } out.push(a === b ? `S${a}` : `S${a}–${b}`); a = b = n; }
  return out.join(', ');
}
function renderRequests() {
  if (!state.cfg.seerr) return;
  const el = $('#reqList');
  if (state.err.seerr) { el.innerHTML = `<div class="error">${esc(state.err.seerr)}</div>`; return; }
  const d = state.data.seerr; if (!d) { el.innerHTML = `<div class="empty">${t('c.loading')}</div>`; return; }
  if (d.filter !== state.seerrFilter || (d.page && (d.page !== state.seerrPage || d.pageSize !== state.seerrSize))) return; // stale response after a filter/page change
  // the current page no longer exists (e.g. after deleting the last request on it): go to the last one
  if (d.pages && state.seerrPage > d.pages) { state.seerrPage = d.pages; loadRequests(); return; }
  renderReqPager(d);
  $('#seerrVer').textContent = d.version || '';
  const c = d.count || {};
  const cnt = (key, v) => `<span>${t(key)} <b>${v ?? 0}</b></span>`;
  $('#reqCounts').innerHTML = cnt('req.total', c.total) + cnt('req.pending', c.pending) + cnt('req.approved', c.approved) + cnt('req.available', c.available) + cnt('req.declined', c.declined);
  el.innerHTML = d.requests.length ? d.requests.map(r => {
    const [rk, rc] = REQ_STATUS[r.status] || [null, ''];
    const ms = r.status === 2 && MEDIA_STATUS[r.mediaStatus];
    return `<div class="req">
      ${r.poster ? `<img src="${esc(r.poster)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'np'}))">` : '<div class="np"></div>'}
      <div class="info">
        <div class="t" title="${esc(r.title)}">${esc(r.title)} <span class="muted" style="font-weight:400">${esc(r.year || '')}</span></div>
        <div class="m"><span class="tag">${r.type === 'tv' ? t('c.series') : t('c.movie')}</span>${r.is4k ? '<span class="tag">4K</span>' : ''}${r.type === 'tv' && r.seasons.length ? `<span>${seasonsText(r.seasons)}</span>` : ''}</div>
        <div class="m"><span class="tag ${rc}">${rk ? t(rk) : r.status}</span>${ms ? `<span class="tag ${ms[1]}">${t(ms[0])}</span>` : ''}</div>
        <div class="m">${esc(r.requestedBy)}${r.createdAt ? ` · ${ago(r.createdAt)}` : ''}</div>
        <div class="act">
          ${r.status === 1 ? `<button class="btn ok" onclick="seerrAct(${r.id},'approve')">${t('req.approve')}</button><button class="btn d" onclick="seerrAct(${r.id},'decline')">${t('req.decline')}</button>` : ''}
          <button class="btn d" title="${t('req.deleteTitle')}" onclick="seerrAct(${r.id},'delete')">${t('c.delete')}</button>
        </div>
      </div></div>`;
  }).join('') : `<div class="empty">${state.seerrFilter === 'pending' ? t('req.noPending') : t('req.none')}</div>`;
}
function seerrAct(id, action) {
  if (action === 'delete' && !confirm(t('req.confirmDelete'))) return;
  if (action === 'decline' && !confirm(t('req.confirmDecline'))) return;
  run('seerr/action', { id, action }, t({ approve: 'req.approvedToast', decline: 'req.declinedToast', delete: 'req.deletedToast' }[action]));
}
async function loadRequests(scroll) {
  $('#reqList').innerHTML = `<div class="empty">${t('c.loading')}</div>`;
  $('#reqPager').classList.add('hidden');
  if (scroll) $('#v-requests').scrollIntoView({ block: 'start', behavior: 'smooth' });
  try { state.data.seerr = await api(seerrPath()); delete state.err.seerr; } catch (err) { state.err.seerr = err.message; }
  renderRequests(); renderCards();
}
function renderReqPager(d) {
  const pg = $('#reqPager');
  if (!d.total) { pg.classList.add('hidden'); return; }
  pg.classList.remove('hidden');
  const from = (d.page - 1) * d.pageSize + 1, to = Math.min(d.total, from + d.requests.length - 1);
  $('#reqRange').textContent = t('req.range', { from, to, total: d.total });
  $('#reqPage').textContent = t('req.page', { page: d.page, pages: d.pages });
  $('#reqSize').value = String(state.seerrSize);
  pg.querySelectorAll('[data-pg]').forEach(b => { b.disabled = (b.dataset.pg === 'first' || b.dataset.pg === 'prev') ? d.page <= 1 : d.page >= d.pages; });
  pg.dataset.pages = d.pages;
}
$('#reqFilter').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  state.seerrFilter = b.dataset.f; state.seerrPage = 1;
  [...$('#reqFilter').children].forEach(x => x.classList.toggle('on', x === b));
  loadRequests();
};
$('#reqPager').onclick = e => {
  const b = e.target.closest('[data-pg]'); if (!b || b.disabled) return;
  const pages = Number($('#reqPager').dataset.pages) || 1;
  state.seerrPage = { first: 1, prev: state.seerrPage - 1, next: state.seerrPage + 1, last: pages }[b.dataset.pg];
  state.seerrPage = Math.min(pages, Math.max(1, state.seerrPage));
  loadRequests(true);
};
$('#reqSize').onchange = e => {
  state.seerrSize = Number(e.target.value) || 30; state.seerrPage = 1;
  try { localStorage.setItem('arrhub-req-size', state.seerrSize); } catch {}
  loadRequests();
};

// ---- actions ----
async function run(p, body, msg) { try { await api(p, body); toast(msg); setTimeout(refresh, 600); } catch (e) { toast(t('c.error', { msg: e.message })); } }
const qbAct = (a, h, server) => run('qbittorrent/action', { action: a, hashes: [h], server: server || undefined }, a === 'pause' ? t('act.stopped') : t('act.started'));
const qbGlobal = a => run('qbittorrent/global', { action: a, server: qbServerSel() || undefined }, a === 'altspeed' ? t('act.altSpeed') : t('c.done'));
function qbDel(h, server) { if (!confirm(t('confirm.delTorrent'))) return; const files = confirm(t('confirm.delFiles')); run('qbittorrent/action', { action: 'delete', hashes: [h], deleteFiles: files, server: server || undefined }, t('c.deleted')); }
const nzbAct = (a, id) => run('nzbget/action', { action: a, ids: id ? [id] : [] }, t('c.done'));
function nzbDel(id) { if (confirm(t('confirm.delNzb'))) run('nzbget/action', { action: 'delete', ids: [id] }, t('c.deleted')); }
function arrRemove(k, id) { if (!confirm(t('confirm.arrRemove'))) return; const bl = confirm(t('confirm.blocklist')); run(k + '/queue/remove', { id, blocklist: bl }, t('c.removed')); }
const arrCmd = (k, name) => run(k + '/command', { name }, t('act.cmdSent'));
async function prTest(btn) {
  btn.disabled = true; const old = btn.textContent; btn.textContent = t('pr.testing');
  try {
    const r = await api('prowlarr/test', {});
    toast(r.bad.length ? t('pr.testBad', { ok: r.ok, n: r.tested, list: r.bad.map(b => b.name).join(', ') }) : t('pr.testOk', { n: r.tested }));
    setTimeout(refresh, 600);
  } catch (e) { toast(t('c.error', { msg: e.message })); }
  btn.disabled = false; btn.textContent = old;
}
function bzSearch(btn) { if (!confirm(t('bz.searchConfirm'))) return; btn.disabled = true; run('bazarr/search', {}, t('bz.searchStarted')); }

// ---- add ----
let lastResults = [];
async function loadOptions() {
  const k = state.addType;
  if (!state.cfg[k]) { $('#profileSel').innerHTML = $('#rootSel').innerHTML = ''; return; }
  try {
    const o = state.opts[k] ||= await api(k + '/options');
    $('#profileSel').innerHTML = o.profiles.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    $('#rootSel').innerHTML = o.roots.map(r => `<option value="${esc(r.path)}">${esc(r.path)} (${size(r.free)})</option>`).join('');
  } catch (e) { toast(t('c.error', { msg: e.message })); }
}
$('#addType').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  state.addType = b.dataset.t; [...$('#addType').children].forEach(x => x.classList.toggle('on', x === b)); $('#results').innerHTML = ''; loadOptions();
};
function renderResults() {
  const k = state.addType;
  $('#results').innerHTML = lastResults.length ? lastResults.slice(0, 24).map((r, i) => {
    const poster = 'arrhubPoster' in r ? (r.arrhubPoster || '') : (r.remotePoster || r.images?.find(x => x.coverType === 'poster')?.remoteUrl || '');
    const exists = r.id > 0;
    return `<div class="res"><img src="${esc(poster)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
    <div class="info"><div><b>${esc(r.title)}</b> <span class="muted">${r.year || ''}</span></div>
    <div class="muted" style="font-size:12px">${k === 'sonarr' ? `${t('add.seasons', { n: r.seasonCount || r.seasons?.length || 0 })} · ${esc(r.network || '')} · ${esc(r.status || '')}` : `${r.runtime ? r.runtime + ' min · ' : ''}${esc((r.genres || []).slice(0, 3).join(', '))}`}</div>
    <div class="ov">${esc(r.overview || '')}</div>
    <div class="act">${exists ? `<span class="tag ok">${t('add.inLibrary')}</span>` : `<button class="btn p" onclick="addItem(${i},true)">${t('add.addSearch')}</button><button class="btn" onclick="addItem(${i},false)">${t('add.addOnly')}</button>`}</div></div></div>`;
  }).join('') : `<div class="empty">${t('add.noResults')}</div>`;
}
$('#searchForm').onsubmit = async e => {
  e.preventDefault(); const term = $('#searchTerm').value.trim(); if (!term) return;
  const k = state.addType; if (!state.cfg[k]) return toast(t('c.notConfigured', { svc: NAMES[k] }));
  $('#results').innerHTML = `<div class="empty">${t('add.searching')}</div>`;
  try { lastResults = await api(`${k}/lookup?term=${encodeURIComponent(term)}`); renderResults(); }
  catch (e2) { $('#results').innerHTML = `<div class="error">${esc(e2.message)}</div>`; }
};
async function addItem(i, search) {
  const k = state.addType;
  try {
    await api(k + '/add', { item: lastResults[i], qualityProfileId: Number($('#profileSel').value), rootFolderPath: $('#rootSel').value, search });
    toast(t('add.added', { title: lastResults[i].title })); lastResults[i].id = 1; $('#searchForm').requestSubmit();
  } catch (e) { toast(t('c.error', { msg: e.message })); }
}

// ---- navigation ----
function show(v) {
  state.view = v;
  document.querySelectorAll('main > section').forEach(s => s.classList.toggle('hidden', s.id !== 'v-' + v));
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  placeTabHead(v);
  if (v === 'add') loadOptions();
  if (v === 'logs') { renderLogSources(); loadLogs(); }
  if (v === 'history') loadAllHistory();
  if (v === 'docker') { $('#dkList').innerHTML ||= `<div class="empty">${t('c.loading')}</div>`; loadDocker(); }
  if (v === 'tools') Tools.show();
  if (v === 'apps') LxcApps.show();
  if (v === 'settings') loadSettings();
  else if (state.cfg.ui) applyUi(state.cfg.ui);
  history.replaceState(null, '', '#' + v);
}
$('#nav').onclick = e => { const b = e.target.closest('button'); if (b) { show(b.dataset.v); document.body.classList.remove('menu-open'); } };
// narrow screens: ☰ opens the menu, tapping outside or Esc closes it
$('#menuBtn').onclick = () => document.body.classList.toggle('menu-open');
$('#scrim').onclick = () => document.body.classList.remove('menu-open');
document.addEventListener('keydown', e => { if (e.key === 'Escape') document.body.classList.remove('menu-open'); });
$('#qbFilter').onchange = e => { qbFilter = e.target.value; renderQb(); };
$('#qbServer').onchange = () => renderQb();

// ---- logs ----
const LOG_RANK = { debug: 0, info: 1, warn: 2, error: 3 };
const log = { src: 'arrhub', entries: [], at: null, err: null, busy: false, timer: null };
function logSources() { return ['arrhub', ...SVCS.filter(k => state.cfg[k])]; }
function renderLogSources() {
  const el = $('#logSrc'); if (!el) return;
  if (!logSources().includes(log.src)) log.src = 'arrhub';
  el.innerHTML = logSources().map(k => `<button type="button" data-src="${k}" class="${k === log.src ? 'on' : ''}">${k === 'arrhub' ? '' : `<span class="dot" style="background:${COLORS[k]}"></span>`}${k === 'arrhub' ? 'ArrHub' : NAMES[k]}</button>`).join('');
}
async function loadLogs() {
  if (log.busy) return;
  log.busy = true;
  const src = log.src;
  if (!log.entries.length) $('#logInfo').textContent = t('log.loading');
  try { const d = await api('logs/' + src); if (src === log.src) { log.entries = d.entries || []; log.err = null; log.at = new Date(); } }
  catch (e) { if (src === log.src) log.err = e.message; }
  finally { log.busy = false; }
  if (src === log.src) renderLogs();
}
function logFiltered() {
  const min = LOG_RANK[$('#logLevel').value] ?? 1;
  const q = $('#logSearch').value.trim().toLowerCase();
  return log.entries.filter(e => (LOG_RANK[e.level] ?? 1) >= min && (!q || `${e.source || ''} ${e.message} ${e.detail || ''}`.toLowerCase().includes(q)));
}
const fmtLogTime = d => new Intl.DateTimeFormat(I18N.locale, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(d));
function renderLogs() {
  const list = $('#logList'); if (!list || state.view !== 'logs') return;
  const rows = logFiltered();
  const info = log.at ? t('log.info', { shown: rows.length, total: log.entries.length, time: fmtTime(log.at) }) : '';
  $('#logInfo').innerHTML = log.err ? `<span class="error">${esc(log.err)}</span>` : esc(info) + (log.src === 'arrhub' && info ? ' · ' + esc(t('log.arrhubNote')) : '');
  if (!rows.length) { list.innerHTML = log.err ? '' : `<div class="logempty">${esc(log.at ? t('log.empty') : t('log.loading'))}</div>`; return; }
  const top = list.scrollTop;
  list.innerHTML = rows.slice(0, 1000).map(e => {
    const msg = String(e.message ?? ''), nl = msg.indexOf('\n');
    const head = nl < 0 ? msg : msg.slice(0, nl);
    const more = [nl < 0 ? '' : msg.slice(nl + 1), e.detail || ''].filter(Boolean).join('\n');
    const src = e.source ? `<span class="ls">${esc(e.source)}: </span>` : '';
    const body = more ? `<details><summary>${src}${esc(head)}</summary><pre>${esc(more)}</pre></details>` : src + esc(head);
    return `<div class="logrow lv-${esc(e.level)}"><span class="lt">${esc(fmtLogTime(e.time))}</span><span class="ll">${esc(String(e.level).toUpperCase())}</span><div class="lm">${body}</div></div>`;
  }).join('');
  list.scrollTop = top;
}
$('#logSrc').onclick = e => {
  const b = e.target.closest('button'); if (!b || b.dataset.src === log.src) return;
  log.src = b.dataset.src; log.entries = []; log.at = null; log.err = null;
  renderLogSources(); renderLogs(); loadLogs();
};
$('#logLevel').onchange = renderLogs;
$('#logSearch').oninput = renderLogs;
$('#logReload').onclick = loadLogs;
$('#logDownload').onclick = () => {
  const lines = logFiltered().slice().reverse().map(e => `${e.time} [${String(e.level).toUpperCase()}] ${e.source ? e.source + ': ' : ''}${e.message}${e.detail ? '\n' + e.detail : ''}`);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/plain' }));
  a.download = `${log.src}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
// while the Logs tab is open: refresh every 10 s (never while the tab is hidden or a load is running)
setInterval(() => { if (state.view === 'logs' && $('#logAuto').checked && !document.hidden) loadLogs(); }, 10000);

// ---- Docker ----
const svgI = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const DK_ICONS = {
  web: svgI('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  term: svgI('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 9 3 3-3 3M12 15h5"/>'),
  logs: svgI('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>'),
  restart: svgI('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  stop: svgI('<rect x="6" y="6" width="12" height="12" rx="2"/>'),
  start: svgI('<path d="M7 5v14l12-7z"/>'),
  backup: svgI('<path d="M3 4h18v5H3zM5 9v11h14V9M10 13h4"/>'),
  del: svgI('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>'),
  update: svgI('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M5 20h14"/>'),
};
// host = the chosen server; jobs and the update queue are kept per server
const dk = { host: '', byHost: {}, list: [], info: null, filter: 'all', q: '', checkedAt: null, checking: false, err: null, busy: false,
  of(id) { return (this.byHost[id] ||= { jobs: {}, queue: [] }); }, get jobs() { return this.of(this.host).jobs; }, get queue() { return this.of(this.host).queue; } };
const dkHosts = () => state.cfg.dockerHosts || [];
function dkSelect(id) {
  if (!dkHosts().some(h => h.id === id)) id = dkHosts()[0]?.id || '';
  if (id === dk.host) return;
  Object.assign(dk, { host: id, list: [], info: null, checkedAt: null, checking: false, err: null, busy: false });
  try { localStorage.setItem('arrhub-docker-host', id); } catch {}
  $('#dkList').innerHTML = id ? `<div class="empty">${t('c.loading')}</div>` : ''; $('#dkChips').innerHTML = ''; $('#dkHost').textContent = '';
  st.cur = null; $('#stYml').value = '';                  // the compose editor belongs to a server too
  dkHostBar();
}
function dkHostBar() {
  const bar = $('#dkHosts'), list = dkHosts();
  const dot = id => { const s = state.data.docker?.hosts?.find(x => x.id === id); return !s ? 'var(--muted)' : s.error ? 'var(--err)' : 'var(--ok)'; };
  $('#dkDrop').classList.toggle('hidden', !dk.host);
  bar.classList.toggle('hidden', list.length < 2);
  bar.innerHTML = list.map(h => `<button type="button" data-h="${esc(h.id)}" class="${h.id === dk.host ? 'on' : ''}"><span class="dot" style="background:${dot(h.id)}"></span>${esc(h.name)}</button>`).join('');
}
$('#dkHosts').onclick = e => { const b = e.target.closest('[data-h]'); if (b) { dkSelect(b.dataset.h); loadDocker(); } };
// forget the chosen server; nothing on the server itself is touched
$('#dkDrop').onclick = async e => {
  const h = dkHosts().find(x => x.id === dk.host); if (!h || !confirm(t('ag.confirmDrop', { name: h.name }))) return;
  const b = e.currentTarget; b.disabled = true;
  try {
    await api('settings/docker-remove', { id: h.id });
    delete dk.byHost[h.id]; delete state.data.docker;
    await applyConfig();
    toast(t('ag.dropped', { name: h.name }));
    if (state.cfg.docker) loadDocker(); else show('overview');
    refresh();
  } catch (err) { toast(t('c.error', { msg: err.message })); }
  finally { b.disabled = false; }
};
async function loadDocker() {
  if (dk.busy) return;
  dk.busy = true;
  const host = dk.host;
  try {
    const d = await api('docker/containers?stats=1');
    if (host !== dk.host) return;                         // another server was chosen meanwhile
    for (const c of d.containers) c.host = host;
    dk.list = d.containers; dk.info = d.info; dk.checkedAt = d.checkedAt; dk.checking = d.checking; dk.err = null;
    for (const c of dk.list) if (c.job && !dk.jobs[c.name]) dk.jobs[c.name] = c.job;   // jobs started elsewhere / before a reload
  } catch (e) { if (host !== dk.host) return; dk.err = e.message; }
  finally { if (host === dk.host) dk.busy = false; }
  renderDocker();
}
const dkUptime = c => c.status || '';
function dkFiltered() {
  const q = dk.q.toLowerCase();
  return dk.list.filter(c => (dk.filter === 'all' || (dk.filter === 'running' ? c.state === 'running' : dk.filter === 'stopped' ? c.state !== 'running' : c.update.state === 'available'))
    && (!q || `${c.name} ${c.image} ${c.project}`.toLowerCase().includes(q)));
}
function dkUpdBadge(c) {
  const u = c.update || {};
  if (u.state === 'available') return `<span class="tag warn" title="${esc(u.local ? t('dk.updLocal') : '')}">${t('dk.updAvailable')}</span>`;
  if (u.state === 'current') return `<span class="tag ok">${t('dk.updCurrent')}</span>`;
  if (u.state === 'pinned') return `<span class="tag" title="${esc(t('dk.pinnedHint'))}">${t('dk.pinned')}</span>`;
  if (u.state === 'error') return `<span class="tag" title="${esc(u.error || '')}">${t('dk.updUnknown')}</span>`;
  return '';
}
function dkJob(c) {
  const j = dk.jobs[c.name];
  if (!j) return '';
  const log = j.log?.length ? `<details><summary>${t('dk.showLog')}</summary><pre>${esc(j.log.join('\n'))}</pre></details>` : '';
  if (j.state === 'running') return `<div class="job"><span>${esc(t('dk.step.' + (j.step || 'queued')))}${j.step === 'pulling' && j.progress != null ? ` ${j.progress}%` : ''}</span>
    <div class="bar"><i style="width:${j.step === 'pulling' ? (j.progress || 3) : { stopping: 70, creating: 80, starting: 88, verifying: 94, cleanup: 98 }[j.step] || 5}%"></i></div>${log}</div>`;
  if (j.state === 'error') return `<div class="job err">✕ ${esc(j.error || '')}${log}</div>`;
  return `<div class="job" style="color:var(--ok)">✓ ${esc(j.result === 'current' ? t('dk.alreadyCurrent') : t('dk.updated'))}${log}</div>`;
}
// container web pages always open in a new browser tab; the best address on the 🌐 button, the others in a small menu
const fillHost = u => u.replace('{host}', location.hostname);
const dkWebA = (l, cls, inner) => `<a class="${cls}" href="${esc(fillHost(l.url))}" target="_blank" rel="noopener noreferrer" title="${esc(t('dk.open.web') + ' – ' + l.label)}">${inner}</a>`;
function dkWeb(c) {
  if (!c.web?.length) return '';
  const main = dkWebA(c.web[0], 'btn ib', DK_ICONS.web);
  if (c.web.length < 2) return main;
  return `<span class="dkweb">${main}<button class="btn ib dkwebmore" data-dk="webmore" title="${esc(t('dk.open.webMore'))}" aria-label="${esc(t('dk.open.webMore'))}" aria-haspopup="menu">▾</button></span>`;
}
// the address menu lives on <body>, so it is drawn above the side menu and is not clipped by the row
function dkWebMenu(c, btn) {
  const m = $('#dkWebMenu');
  if (!m.classList.contains('hidden') && m.dataset.id === c.id) return dkWebMenuClose();
  m.dataset.id = c.id;
  m.innerHTML = c.web.map(l => dkWebA(l, '', esc(l.label))).join('');
  m.classList.remove('hidden');
  const r = (btn.closest('.dkweb') || btn).getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
  const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
  const top = r.bottom + 4 + h > innerHeight - 8 ? Math.max(8, r.top - 4 - h) : r.bottom + 4;
  m.style.left = left + 'px'; m.style.top = top + 'px';
}
function dkWebMenuClose() { const m = $('#dkWebMenu'); m.classList.add('hidden'); m.dataset.id = ''; }
document.addEventListener('click', e => { if (!e.target.closest('[data-dk="webmore"]') && (!e.target.closest('#dkWebMenu') || e.target.closest('a'))) dkWebMenuClose(); });
addEventListener('scroll', dkWebMenuClose, true); addEventListener('resize', dkWebMenuClose);
document.addEventListener('keydown', e => { if (e.key === 'Escape') dkWebMenuClose(); });
function dkRow(c) {
  const run = c.state === 'running', busy = dk.jobs[c.name]?.state === 'running';
  const st = c.stats;
  const cpu = st && st.cpu != null ? `${st.cpu.toFixed(1)} %` : '–';
  const mem = st && st.mem != null ? size(st.mem) : '–';
  const memPct = st?.mem && st?.memLimit ? Math.min(100, st.mem / st.memLimit * 100) : 0;
  const dis = busy ? ' disabled' : '';
  const ib = (a, icon, label, extra = '') => `<button class="btn ib" data-dk="${a}" title="${esc(label)}" aria-label="${esc(label)}"${extra}>${DK_ICONS[icon]}</button>`;
  const acts = [
    dkWeb(c),
    run ? ib('term', 'term', t('dk.terminal')) : '',
    ib('logs', 'logs', t('dk.logs')),
    run ? ib('restart', 'restart', t('dk.restart'), dis) : '',
    run ? ib('stop', 'stop', t('dk.stop'), dis || (c.self ? ' disabled' : '')) : ib('start', 'start', t('dk.start'), dis),
    c.update.state !== 'pinned' && (!c.self || c.agent) ? (c.update.state === 'available'
      ? `<button class="btn ib upd" data-dk="update" title="${esc(t('dk.update'))}"${dis}>${DK_ICONS.update}${t('dk.update')}</button>`
      : ib('update', 'update', t('dk.update'), dis)) : '',
    c.self ? '' : ib('backup', 'backup', t('bk.make'), dis),
    c.self ? '' : ib('del', 'del', t('dk.del'), dis),
  ].join('');
  return `<div class="card dkrow" data-id="${esc(c.id)}" data-name="${esc(c.name)}">
    <div><div class="nm"><span class="sdot ${esc(c.state)}" title="${esc(c.state)}"></span><b title="${esc(c.name)}">${esc(c.name)}</b>
      ${c.health ? `<span class="tag ${c.health === 'healthy' ? 'ok' : c.health === 'unhealthy' ? 'err' : 'warn'}">${esc(t('dk.h.' + c.health))}</span>` : ''}${c.self ? `<span class="tag">${c.agent ? t('ag.tag') : 'ArrHub'}</span>` : ''}</div>
      <div class="img" title="${esc(c.image)}">${esc(c.image)}</div></div>
    <div><div class="st">${esc(dkUptime(c))}</div><div class="m" style="margin-top:5px;display:flex;gap:6px;flex-wrap:wrap">${dkUpdBadge(c)}${c.ports.slice(0, 3).map(p => `<span class="tag mono">${esc(p)}</span>`).join('')}${/^container:/.test(c.networkMode) ? `<span class="tag" title="${esc(c.networkMode)}">${t('dk.sharedNet')}</span>` : ''}</div></div>
    <div class="meter"><span><b>CPU</b>${cpu}</span><div class="bar"><i style="width:${Math.min(100, st?.cpu || 0)}%"></i></div>
      <span style="margin-top:4px"><b>RAM</b>${mem}</span><div class="bar"><i style="width:${memPct}%"></i></div></div>
    <div class="acts">${acts}</div>
    ${dkJob(c)}
  </div>`;
}
function renderDocker() {
  if (state.view !== 'docker') return;
  dkHostBar();
  $('#dkAuthWarn').classList.toggle('hidden', !!state.cfg.auth);
  if (dk.err) { $('#dkList').innerHTML = `<div class="card" style="margin-top:16px"><div class="error">${esc(dk.err)}</div></div>`; return; }
  const L = dk.list, upd = L.filter(c => c.update.state === 'available' && !c.self), agentUpd = L.some(c => c.agent && c.update.state === 'available');
  $('#dkHost').textContent = dk.info ? `${dk.info.name} · Docker ${dk.info.version}` : '';
  $('#dkChips').innerHTML = [
    [t('dk.f.running'), L.filter(c => c.state === 'running').length, 'var(--ok)'], [t('dk.f.stopped'), L.filter(c => c.state !== 'running').length, 'var(--err)'],
    [t('dk.unhealthyN'), L.filter(c => c.health === 'unhealthy').length, 'var(--warn)'], [t('dk.f.updates'), upd.length + agentUpd, 'var(--accent)'],
  ].map(([l, n, col]) => `<span class="dkchip"><span class="dot" style="background:${col}"></span>${esc(l)} <b>${n}</b></span>`).join('');
  $('#dkChecked').textContent = dk.checking ? t('dk.checking') : dk.checkedAt ? t('dk.checkedAgo', { ago: ago(dk.checkedAt) }) : '';
  const ua = $('#dkUpdAll'); ua.classList.toggle('hidden', !upd.length); ua.textContent = t('dk.updateAll', { n: upd.length }); ua.disabled = dk.queue.length > 0;
  const rows = dkFiltered();
  if (!rows.length) { $('#dkList').innerHTML = `<div class="card" style="margin-top:16px"><div class="empty">${t('c.noRecords')}</div></div>`; return; }
  const groups = {};
  for (const c of rows) (groups[c.project || ''] ||= []).push(c);
  // keep open "log" details open across refreshes
  const open = new Set([...document.querySelectorAll('.dkrow details[open]')].map(d => d.closest('.dkrow').dataset.name));
  $('#dkList').innerHTML = Object.entries(groups).map(([g, cs]) => `<div class="dkgrp"><h3>${esc(g || t('dk.noProject'))} <span>${cs.length}</span></h3>${cs.map(dkRow).join('')}</div>`).join('');
  open.forEach(n => document.querySelector(`.dkrow[data-name="${CSS.escape(n)}"] details`)?.setAttribute('open', ''));
}
async function dkUpdate(c) {
  const { jobs } = dk.of(c.host);
  try {
    const j = await api(`docker/containers/${encodeURIComponent(c.id)}/update`, {}, c.host);
    jobs[c.name] = j; renderDocker();
    while (true) {
      await new Promise(r => setTimeout(r, 1200));
      const s = await api('docker/jobs/' + j.id);
      jobs[c.name] = s; renderDocker();
      if (s.state !== 'running') { toast(s.state === 'done' ? `${c.name}: ${s.result === 'current' ? t('dk.alreadyCurrent') : t('dk.updated')}` : `${c.name}: ${s.error}`); break; }
    }
  } catch (e) { toast(t('c.error', { msg: e.message })); }
  loadDocker();
}
$('#dkList').addEventListener('click', async e => {
  const b = e.target.closest('[data-dk]'); if (!b) return;
  const row = b.closest('.dkrow'), c = dk.list.find(x => x.id === row.dataset.id); if (!c) return;
  const a = b.dataset.dk;
  if (a === 'webmore') return dkWebMenu(c, b);
  if (a === 'logs') return dkOpenLogs(c);
  if (a === 'term') return openTerm(c);
  if (a === 'del') return dkDelOpen(c);
  if (a === 'backup') return bkMake(c);
  if (a === 'update') { if (confirm(t(c.agent ? 'ag.confirmUpdate' : 'dk.confirmUpdate', { name: c.name }))) dkUpdate(c); return; }
  if ((a === 'stop' || a === 'restart') && !confirm(t('dk.confirm.' + a, { name: c.name }))) return;
  b.disabled = true;
  try { await api(`docker/containers/${encodeURIComponent(c.id)}/${a}`, {}); toast(`${c.name}: ${t('dk.done.' + a)}`); }
  catch (err) { toast(t('c.error', { msg: err.message })); }
  loadDocker();
});
// waits for a server job; step(job) is called on every change
async function dkWait(j, step) {
  while (j.state === 'running') { step(j); await new Promise(r => setTimeout(r, 700)); j = await api('docker/jobs/' + j.id); }
  if (j.state === 'error') throw new Error(j.error);
  return j.result;
}
// ---- backups: make one, list, restore, delete ----
const bk = { list: [], busy: false };
const bkDate = b => new Date(b.createdAt).toLocaleString(I18N.locale, { dateStyle: 'medium', timeStyle: 'short' });
const bkFiles = b => b.files.length ? b.files.map(f => `<div class="kp"><a href="/api/docker/backups/${encodeURIComponent(b.id)}/${encodeURIComponent(f.file)}" download title="${esc(f.name)}">${esc(f.path)}</a> <span class="muted">${size(f.size)}</span></div>`).join('') : `<div class="kp muted">${t('bk.noData')}</div>`;
async function bkMake(c) {
  const { jobs } = dk.of(c.host);
  if (!confirm(t('bk.confirm', { name: c.name }))) return;
  const row = () => document.querySelector(`.dkrow[data-name="${CSS.escape(c.name)}"]`);
  try {
    const r = await dkWait(await api(`docker/containers/${encodeURIComponent(c.id)}/backup`, {}), j => { jobs[c.name] = j; if (row()) renderDocker(); });
    delete jobs[c.name];
    toast((r.startError ? t('bk.notStarted', { name: c.name, msg: r.startError }) : t('bk.done', { name: c.name })) + (r.skipped.length ? ' · ' + t('bk.skipped', { names: r.skipped.join(', ') }) : ''));
  } catch (e) { delete jobs[c.name]; alert(t('c.error', { msg: e.message })); }
  renderDocker(); loadDocker();
}
async function bkLoad() {
  try { const d = await api('docker/backups'); bk.list = d.backups; $('#bkSum').textContent = t('bk.sum', { n: d.backups.length, size: size(d.size) }); $('#bkDir').textContent = d.dir; }
  catch (e) { $('#bkList').innerHTML = `<div class="error" style="padding:14px">${esc(e.message)}</div>`; return; }
  bkRender();
}
function bkRender() {
  const dis = bk.busy ? ' disabled' : '';
  $('#bkList').innerHTML = !bk.list.length ? `<div class="empty" style="padding:30px">${t('bk.none')}</div>`
    : `<table><tr><th>${t('bk.c.name')}</th><th>${t('bk.c.when')}</th><th>${t('bk.c.files')}</th><th></th></tr>` + bk.list.map(b => `<tr data-bk="${esc(b.id)}">
      <td><b>${esc(b.name)}</b><div class="muted mono">${esc(b.image)}</div></td><td>${esc(bkDate(b))}<div><span class="tag">${esc(t('bk.r.' + b.reason))}</span>${b.host ? ` <span class="tag warn" title="${esc(t('bk.oldHost'))}">${esc(b.host)}</span>` : ''}</div></td>
      <td>${bkFiles(b)}</td><td class="r"><button class="btn p" type="button" data-bka="restore"${dis}>${t('bk.restore')}</button> <button class="btn d" type="button" data-bka="delete"${dis}>${t('c.delete')}</button></td></tr>`).join('') + '</table>';
}
function bkMsg(html, err) { const m = $('#bkMsg'); m.innerHTML = html; m.classList.toggle('er', !!err); }
$('#dkBackups').onclick = () => { $('#bkModal').classList.remove('hidden'); if (!bk.busy) bkMsg(''); bkLoad(); };
$('#bkClose').onclick = () => $('#bkModal').classList.add('hidden');
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#bkModal').classList.add('hidden'); });
$('#bkList').addEventListener('click', async e => {
  const btn = e.target.closest('[data-bka]'); if (!btn || bk.busy) return;
  const b = bk.list.find(x => x.id === btn.closest('tr').dataset.bk); if (!b) return;
  const v = { name: b.name, date: bkDate(b) }, url = 'docker/backups/' + encodeURIComponent(b.id);
  if (btn.dataset.bka === 'delete') {
    if (!confirm(t('bk.confirmDelete', v))) return;
    try { await api(url + '/delete', {}); toast(t('c.deleted')); } catch (err) { bkMsg(esc(t('c.error', { msg: err.message })), true); }
    return bkLoad();
  }
  await loadDocker();   // the question depends on whether the container exists right now
  const exists = dk.list.some(c => c.name === b.name);
  if (!confirm(t(exists ? 'bk.confirmReplace' : 'bk.confirmRestore', v))) return;
  bk.busy = true; bkRender(); bkMsg(esc(t('dk.step.checking')));
  try {
    const r = await dkWait(await api(url + '/restore', { replace: exists }), j => bkMsg(`<b>${esc(b.name)}</b> ${esc(t('dk.step.' + j.step))}${j.step === 'pulling' && j.progress != null ? ` ${j.progress}%` : ''}`));
    const bf = r.before ? ' ' + esc(t('bk.before', { id: r.before })) : '';
    if (r.failed.length) bkMsg(esc(t('bk.problems', v)) + r.failed.map(f => `<div>${f.kind ? esc(t('dk.del.' + f.kind)) + ' ' : ''}<b>${esc(f.name)}</b> ${esc(f.error)}</div>`).join('') + bf, true);
    else bkMsg('✓ ' + esc(t('bk.restored', v)) + '.' + bf);
  } catch (err) { bkMsg(esc(t('c.error', { msg: err.message })), true); }
  bk.busy = false; bkLoad(); loadDocker();
});
// ---- delete a container: says what goes and what stays before anything happens ----
const dkDel = { c: null, busy: false };
function dkDelOpen(c) {
  dkDel.c = c;
  const netUsers = dk.list.filter(x => x.networkMode === 'container:' + c.id || x.networkMode === 'container:' + c.name).map(x => x.name);
  const notes = [
    c.state === 'running' ? t('dk.del.running') : '',
    c.project ? t('dk.del.stack', { name: c.project }) : '',
    netUsers.length ? t('dk.del.net', { names: netUsers.join(', ') }) : '',
    /socket-proxy/i.test(`${c.name} ${c.image}`) ? t('dk.del.proxy') : '',
  ].filter(Boolean);
  $('#dkDelTitle').textContent = t('dk.del.title', { name: c.name });
  $('#dkDelImg').textContent = c.image;
  $('#dkDelNotes').innerHTML = notes.map(n => `<li>${esc(n)}</li>`).join('');
  $('#dkDelErr').textContent = ''; $('#dkDelText').classList.remove('hidden');
  $('#dkDelYes').classList.remove('hidden'); $('#dkDelNo').textContent = t('dk.del.no');
  dkDelBusy(false);
  $('#dkDelModal').classList.remove('hidden'); $('#dkDelNo').focus();
  dkDelLoad(c);
}
// what the container leaves behind: ticked = used by nothing else, below it what stays and why
async function dkDelLoad(c) {
  const box = $('#dkDelRel');
  box.innerHTML = `<div class="muted">${t('c.loading')}</div>`; $('#dkDelYes').disabled = true;
  let r;
  try { r = await api(`docker/containers/${encodeURIComponent(c.id)}/related`); }
  catch (e) { if (dkDel.c === c) { box.innerHTML = ''; $('#dkDelErr').textContent = t('c.error', { msg: e.message }); $('#dkDelYes').disabled = false; } return; }
  if (dkDel.c !== c) return;
  const items = [{ kind: 'image', ...r.image, note: r.image.size ? size(r.image.size) : '' },
    ...r.volumes.map(v => ({ kind: 'volume', ...v, label: v.anonymous ? v.name.slice(0, 12) + '…' : v.name, note: (v.anonymous ? t('dk.del.anon') + ' · ' : '') + v.path })),
    ...r.folders.map(f => ({ kind: 'folder', ...f, note: f.path })), ...r.networks.map(n => ({ kind: 'network', ...n }))];
  const text = (i, note) => `<span><span class="muted">${esc(t('dk.del.' + i.kind))}</span> <b title="${esc(i.name)}">${esc(i.label || i.name)}</b>${note ? ` <span class="muted">${esc(note)}</span>` : ''}</span>`;
  const own = items.filter(i => !i.usedBy.length && !i.why);
  const kept = items.filter(i => i.usedBy.length || i.why).map(i => text(i, i.usedBy.length ? t('dk.del.usedBy', { names: i.usedBy.join(', ') }) : t('dk.del.why.' + i.why)));
  box.innerHTML = (own.length ? `<h4>${t('dk.del.all')}</h4>${own.map(i => `<label><input type="checkbox" checked data-kind="${i.kind}" data-name="${esc(i.name)}">${text(i, i.note)}</label>`).join('')}` : '')
    + (own.some(i => i.kind === 'volume' || i.kind === 'folder') ? `<div class="vw">${t('dk.del.volWarn')}</div>` : '')
    + (kept.length ? `<h4>${t('dk.del.keeps')}</h4>${kept.map(k => `<div class="kp">${k}</div>`).join('')}` : '');
  box.onchange = () => box.querySelector('.vw')?.classList.toggle('hidden', !box.querySelector('[data-kind=volume]:checked, [data-kind=folder]:checked'));
  $('#dkDelYes').disabled = false;
}
function dkDelBusy(on) { dkDel.busy = on; $('#dkDelYes').disabled = $('#dkDelNo').disabled = on; document.querySelectorAll('#dkDelRel input').forEach(x => { x.disabled = on; }); $('#dkDelYes').textContent = t(on ? 'dk.del.busy' : 'dk.del'); }
function dkDelClose() { if (dkDel.busy) return; $('#dkDelModal').classList.add('hidden'); dkDel.c = null; }
$('#dkDelNo').onclick = dkDelClose;
$('#dkDelModal').onclick = e => { if (e.target.id === 'dkDelModal') dkDelClose(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && dkDel.c) dkDelClose(); });
$('#dkDelYes').onclick = async () => {
  const c = dkDel.c; if (!c || dkDel.busy) return;
  const pick = k => [...document.querySelectorAll(`#dkDelRel input[data-kind=${k}]:checked`)].map(x => x.dataset.name);
  const body = { image: pick('image').length > 0, volumes: pick('volume'), folders: pick('folder'), networks: pick('network') };
  dkDelBusy(true); $('#dkDelErr').textContent = '';
  try {
    const r = await dkWait(await api(`docker/containers/${encodeURIComponent(c.id)}/remove`, body), j => { $('#dkDelYes').textContent = t('dk.step.' + j.step); });
    dkDelBusy(false);
    delete dk.jobs[c.name]; dk.list = dk.list.filter(x => x.id !== c.id); renderDocker();
    toast(`${c.name}: ${t('dk.done.remove')}`);
    {   // what went, where the backup is, and what stayed although it was ticked
      const li = (x, more) => `<div class="kp">${x.kind ? `<span class="muted">${esc(t('dk.del.' + x.kind))}</span> ` : ''}<b>${esc(x.name)}</b>${more || ''}</div>`;
      $('#dkDelTitle').textContent = `${c.name}: ${t('dk.done.remove')}`;
      $('#dkDelNotes').innerHTML = ''; $('#dkDelText').classList.add('hidden'); $('#dkDelYes').classList.add('hidden'); $('#dkDelNo').textContent = t('dk.del.close');
      $('#dkDelRel').innerHTML = (r.failed.length ? `<h4>${t('dk.del.partial')}</h4>${r.failed.map(f => li(f, ` <span class="er">${esc(f.error)}</span>`)).join('')}` : '')
        + (r.removed.length ? `<h4>${t('dk.del.gone')}</h4>${r.removed.map(x => li(x)).join('')}` : '')
        + `<h4>${t('dk.del.backups')}</h4>${bkFiles(r.backup)}`;
      $('#dkDelNo').focus();
    }
  } catch (e) { dkDelBusy(false); $('#dkDelErr').textContent = t('c.error', { msg: e.message }); }
  loadDocker();
};
$('#dkFilter').onclick = e => { const b = e.target.closest('button'); if (!b) return; dk.filter = b.dataset.f; [...$('#dkFilter').children].forEach(x => x.classList.toggle('on', x === b)); renderDocker(); };
$('#dkSearch').oninput = e => { dk.q = e.target.value.trim(); renderDocker(); };
$('#dkCheck').onclick = async () => { try { await api('docker/check', {}); dk.checking = true; renderDocker(); setTimeout(loadDocker, 2500); setTimeout(loadDocker, 8000); } catch (e) { toast(t('c.error', { msg: e.message })); } };
$('#dkUpdAll').onclick = async () => {
  const list = dk.list.filter(c => c.update.state === 'available' && !c.self);
  if (!list.length || !confirm(t('dk.confirmUpdateAll', { n: list.length, names: list.map(c => c.name).join(', ') }))) return;
  const { queue } = dk; queue.push(...list.map(c => c.name)); renderDocker();
  for (const c of list) { await dkUpdate(c); queue.shift(); }
  renderDocker();
};
// ---- add a server: how to install the ArrHub agent there, then connect to it ----
const ag = { mode: 'compose', token: '' };
const agToken = () => { try { return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); } catch { return ''; } };
const AG_IMAGE = 'ghcr.io/moordrak/arrhub:latest';
const agText = () => (ag.mode === 'compose' ? `services:
  arrhub-agent:
    image: ${AG_IMAGE}
    container_name: arrhub-agent
    command: ["node", "agent.js"]
    user: "0:0"
    restart: unless-stopped
    ports:
      - "8687:8687"
    environment:
      - ARRHUB_AGENT_TOKEN=${ag.token}
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    tmpfs:
      - /app/data
` : `docker run -d --name arrhub-agent --restart unless-stopped \\
  --user 0:0 -p 8687:8687 --tmpfs /app/data \\
  -e ARRHUB_AGENT_TOKEN=${ag.token} \\
  -v /var/run/docker.sock:/var/run/docker.sock \\
  ${AG_IMAGE} node agent.js
`);
function agRender() {
  $('#agCode').value = agText(); $('#agCode').rows = agText().split('\n').length;
  [...$('#agMode').children].forEach(b => b.classList.toggle('on', b.dataset.m === ag.mode));
  $('#agHow').textContent = t('ag.how.' + ag.mode);
}
// the token is remembered until the server is connected: the agent may already run with it
function agOpen() {
  try { ag.token = sessionStorage.getItem('arrhub-agent-token') || agToken(); sessionStorage.setItem('arrhub-agent-token', ag.token); } catch { ag.token ||= agToken(); }
  $('#agToken').value = ag.token;
  $('#agName').value = $('#agAddr').value = ''; agMsg('');
  $('#agReplaceBox').classList.toggle('hidden', !dkHosts().length);
  $('#agReplace').innerHTML = `<option value="">${esc(t('ag.new'))}</option>` + dkHosts().map(h => `<option value="${esc(h.id)}">${esc(t('ag.replace', { name: h.name }))}</option>`).join('');
  $('#agLogin').classList.toggle('hidden', !(state.cfg.dockerLocked || (!state.cfg.docker && !state.cfg.auth)));
  agRender();
  $('#agModal').classList.remove('hidden');
}
function agMsg(text, cls = '') { const r = $('#agMsg'); r.className = 'r ' + cls; r.textContent = text; }
const agClose = () => $('#agModal').classList.add('hidden');
$('#dkAgent').onclick = $('#setAgent').onclick = agOpen;
$('#agClose').onclick = agClose;
$('#agModal').onclick = e => { if (e.target.id === 'agModal') agClose(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') agClose(); });
$('#agMode').onclick = e => { const b = e.target.closest('button'); if (b) { ag.mode = b.dataset.m; agRender(); } };
$('#agToken').oninput = e => { ag.token = e.target.value.trim(); try { sessionStorage.setItem('arrhub-agent-token', ag.token); } catch {} agRender(); };
$('#agCopy').onclick = async () => {
  try { await navigator.clipboard.writeText(agText()); } catch { $('#agCode').select(); document.execCommand('copy'); }
  toast(t('set.copied'));
};
$('#agForm').onsubmit = async e => {
  e.preventDefault();
  const b = $('#agGo'); b.disabled = true; agMsg(t('set.checking'));
  try {
    const r = await api('settings/docker-agent', { replace: $('#agReplace').value, name: $('#agName').value, url: $('#agAddr').value, token: ag.token });
    try { sessionStorage.removeItem('arrhub-agent-token'); } catch {}
    toast('✓ ' + r.message);
    agClose(); delete dk.byHost[r.id];
    await applyConfig(); dkSelect(r.id); show('docker'); refresh();
  } catch (err) { agMsg('✕ ' + err.message, 'err'); }
  finally { b.disabled = false; }
};
// ---- terminal into a container (docker exec) ----
const term = { c: null, t: null, fit: null, ws: null, lib: null, ro: null };
async function xtermLib() {
  if (term.lib) return term.lib;
  if (!document.querySelector('link[data-xterm]')) document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="vendor/xterm.css" data-xterm>');
  return (term.lib = (await import('./vendor/xterm.mjs')).default);
}
function termConnect() {
  const c = term.c; if (!c || !term.t) return;
  try { term.ws?.close(); } catch {}
  term.fit.fit();
  const q = `cols=${term.t.cols}&rows=${term.t.rows}&host=${encodeURIComponent(c.host)}`;
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${location.pathname.replace(/[^/]*$/, '')}api/docker/containers/${encodeURIComponent(c.id)}/terminal?${q}`);
  ws.binaryType = 'arraybuffer'; term.ws = ws;
  $('#termState').textContent = t('term.connecting');
  ws.onopen = () => { $('#termState').textContent = ''; term.t.focus(); };
  ws.onmessage = e => term.t.write(typeof e.data === 'string' ? e.data : new Uint8Array(e.data));
  ws.onclose = () => { if (term.ws === ws) $('#termState').textContent = t('term.closed'); };
  ws.onerror = () => { if (term.ws === ws) $('#termState').textContent = t('term.failed'); };
}
async function openTerm(c) {
  term.c = c; $('#termTitle').textContent = `${c.name} – ${t('dk.terminal')}`; $('#termState').textContent = '';
  $('#termModal').classList.remove('hidden');
  let lib; try { lib = await xtermLib(); } catch (e) { $('#termBody').textContent = e.message; return; }
  term.t?.dispose(); $('#termBody').innerHTML = '';
  const cs = getComputedStyle(document.documentElement);
  term.t = new lib.Terminal({ cursorBlink: true, fontSize: 13.5, scrollback: 5000, allowProposedApi: false,
    fontFamily: cs.getPropertyValue('--mono').trim() || 'ui-monospace, monospace',
    theme: { background: '#0b0d10', foreground: '#e6e6e6', cursor: cs.getPropertyValue('--accent').trim() || '#e8a33d', selectionBackground: '#3a4250' } });
  term.fit = new lib.FitAddon(); term.t.loadAddon(term.fit);
  term.t.open($('#termBody'));
  term.t.onData(d => { if (term.ws?.readyState === 1) term.ws.send(new TextEncoder().encode(d)); });
  term.t.onResize(({ cols, rows }) => { if (term.ws?.readyState === 1) term.ws.send(JSON.stringify({ t: 'resize', cols, rows })); });
  term.ro?.disconnect(); term.ro = new ResizeObserver(() => { try { term.fit.fit(); } catch {} }); term.ro.observe($('#termBody'));
  termConnect();
}
function closeTerm() {
  $('#termModal').classList.add('hidden'); term.ro?.disconnect();
  try { term.ws?.close(); } catch {} term.ws = null; term.t?.dispose(); term.t = null; term.c = null;
}
$('#termClose').onclick = closeTerm;
$('#termReconnect').onclick = () => { term.t?.reset(); termConnect(); };

// container logs in a dialog
const dkm = { c: null, lines: [], timer: null };
async function dkLoadLogs() {
  if (!dkm.c) return;
  try { dkm.lines = (await api(`docker/containers/${encodeURIComponent(dkm.c.id)}/logs?tail=${$('#dkmTail').value}`)).lines; }
  catch (e) { dkm.lines = [{ stream: 'err', time: null, text: e.message }]; }
  const box = $('#dkmBody'), atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.innerHTML = dkm.lines.length ? dkm.lines.map(l => `<div class="logrow ${l.stream === 'err' ? 'lv-stderr' : ''}"><span class="lt">${l.time ? esc(fmtLogTime(l.time)) : ''}</span><span class="ll">${l.stream === 'err' ? 'ERR' : 'OUT'}</span><div class="lm">${esc(l.text)}</div></div>`).join('')
    : `<div class="logempty">${t('log.empty')}</div>`;
  if (atBottom) box.scrollTop = box.scrollHeight;
}
function dkOpenLogs(c) {
  dkm.c = c; $('#dkmTitle').textContent = c.name; $('#dkModal').classList.remove('hidden'); $('#dkmBody').innerHTML = `<div class="logempty">${t('log.loading')}</div>`;
  dkLoadLogs().then(() => { $('#dkmBody').scrollTop = 1e9; });
  clearInterval(dkm.timer); dkm.timer = setInterval(() => { if ($('#dkmAuto').checked && !document.hidden) dkLoadLogs(); }, 3000);
}
function dkCloseLogs() { $('#dkModal').classList.add('hidden'); clearInterval(dkm.timer); dkm.c = null; }
$('#dkmClose').onclick = dkCloseLogs;
$('#dkModal').onclick = e => { if (e.target.id === 'dkModal') dkCloseLogs(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && dkm.c) dkCloseLogs(); });
$('#dkmTail').onchange = dkLoadLogs;
$('#dkmDl').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([dkm.lines.map(l => `${l.time || ''} ${l.stream === 'err' ? 'ERR' : 'OUT'} ${l.text}`).join('\n') + '\n'], { type: 'text/plain' }));
  a.download = `${dkm.c?.name || 'container'}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`; a.click();
};

// ---- compose stacks ----
const st = { list: [], cur: null, dirty: false, job: null, open: false };
const ST_EXAMPLE = `services:
  radarr:
    image: lscr.io/linuxserver/radarr:latest
    container_name: radarr
    environment:
      - PUID=1000
      - PGID=1000
      - TZ=\${TZ:-Europe/Zagreb}
    volumes:
      - /srv/radarr:/config
      - /mnt/media:/media
    ports:
      - 7878:7878
    restart: unless-stopped`;
function stGutter(errLine) {
  const n = $('#stYml').value.split('\n').length;
  $('#stGut').innerHTML = Array.from({ length: n }, (_, k) => k + 1 === errLine ? `<i>${k + 1}</i>` : k + 1).join('\n');
  $('#stGut').scrollTop = $('#stYml').scrollTop;
  $('#stPh').classList.toggle('hidden', !!$('#stYml').value);
  $('#stPh').style.left = $('#stGut').offsetWidth + 13 + 'px';
}
async function stLoadList() {
  try { const d = await api('docker/stacks'); st.list = d.stacks; $('#stDir').textContent = d.dir; }
  catch (e) { st.list = []; $('#stSide').innerHTML = `<div class="error">${esc(e.message)}</div>`; return; }
  stRenderList();
}
function stRenderList() {
  const item = s => `<button type="button" class="stitem${st.cur === s.name ? ' on' : ''}" data-st="${esc(s.name)}"><b><span class="sdot ${s.total ? (s.running === s.total ? 'running' : s.running ? 'paused' : 'exited') : ''}"></span>${esc(s.name)}</b>
    <span>${s.total ? t('st.runningN', { n: s.running, total: s.total }) : t('st.notDeployed')}</span></button>`;
  const mine = st.list.filter(s => s.saved), other = st.list.filter(s => !s.saved);
  $('#stSide').innerHTML = `<button type="button" class="btn new" id="stNew">＋ ${t('st.new')}</button>${mine.map(item).join('')}`
    + (other.length ? `<h4 title="${esc(t('st.otherHint'))}">${t('st.other')}</h4>${other.map(item).join('')}` : '');
}
function stShowEditor(s) {
  st.cur = s?.name || null; st.dirty = false;
  const saved = !!s?.saved;
  $('#stName').value = s?.name || ''; $('#stName').disabled = saved;
  $('#stYml').value = s?.yml || ''; $('#stEnv').value = s?.env || '';
  $('#stEnvBox').open = !!s?.env;
  $('#stPull').checked = false; $('#stReplace').checked = false;
  $('#stDanger').classList.toggle('hidden', !s || !(saved || s.total));
  $('#stDanger [data-sop=delete]').classList.toggle('hidden', !saved);
  const info = st.list.find(x => x.name === st.cur);
  $('#stState').textContent = info?.total ? t('st.runningN', { n: info.running, total: info.total }) : '';
  $('#stOut').innerHTML = s && !saved && s.total ? `<div class="sthelp">${t('st.importHint', { name: esc(s.name) })}</div>` : !s ? `<div class="sthelp">${t('st.help')}</div>` : '';
  $('#stPh').textContent = ST_EXAMPLE;
  stGutter(); stRenderList();
  (saved ? $('#stYml') : $('#stName')).focus();
}
async function stSelect(name) {
  if (st.dirty && !confirm(t('st.discard'))) return;
  const info = st.list.find(x => x.name === name);
  if (info?.saved) { try { stShowEditor({ ...info, ...(await api('docker/stacks/' + encodeURIComponent(name))) }); } catch (e) { toast(t('c.error', { msg: e.message })); } }
  else stShowEditor({ ...info, yml: '', env: '' });
}
function stBody(extra = {}) { return { yml: $('#stYml').value, env: $('#stEnv').value, ...extra }; }
function stName() {
  const n = $('#stName').value.trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(n)) { toast(t('st.badName')); $('#stName').focus(); return null; }
  return n;
}
function stError(msg) {
  const m = /line (\d+)/.exec(msg);
  $('#stOut').innerHTML = `<div class="err">✕ ${esc(msg)}</div>`;
  stGutter(m ? Number(m[1]) : null);
  if (m) { const ta = $('#stYml'), lines = ta.value.split('\n'), pos = lines.slice(0, Number(m[1]) - 1).join('\n').length + (m[1] > 1 ? 1 : 0); ta.focus(); ta.setSelectionRange(pos, pos + (lines[m[1] - 1] || '').length); ta.scrollTop = Math.max(0, (Number(m[1]) - 5) * 18.75); stGutter(Number(m[1])); }
}
function stPlanHtml(p) {
  const rows = p.services.map(s => `<tr><td><b>${esc(s.service)}</b><div class="mono muted">${esc(s.container)}</div></td><td class="mono">${esc(s.image)}${s.imageLocal ? '' : ` <span class="tag">${t('st.willPull')}</span>`}</td>
    <td class="mono">${esc(s.ports.join(', ') || '–')}</td><td class="mono">${esc(s.network.replace(/^container:/, '→ '))}</td><td class="act-${s.action}"><b>${esc(t('st.a.' + s.action))}</b>${s.foreign ? ` <span class="muted">(${esc(s.foreign)})</span>` : ''}</td></tr>`).join('');
  const extra = [
    ...p.networks.filter(n => !n.exists).map(n => n.external ? `<div class="err">✕ ${t('st.missingNet', { name: esc(n.name) })}</div>` : `<div class="okc">＋ ${t('st.newNet', { name: esc(n.name) })}</div>`),
    ...p.volumes.filter(v => !v.exists).map(v => v.external ? `<div class="err">✕ ${t('st.missingVol', { name: esc(v.name) })}</div>` : `<div class="okc">＋ ${t('st.newVol', { name: esc(v.name) })}</div>`),
    ...p.orphans.map(o => `<div class="err">− ${t('st.orphan', { name: esc(o) })}</div>`),
    ...p.skipped.map(o => `<div class="muted">${t('st.skipped', { name: esc(o) })}</div>`),
    ...p.warnings.map(w => `<div class="warn">⚠ ${esc(w)}</div>`),
  ].join('');
  return `<table><tr><th>${t('st.c.service')}</th><th>Image</th><th>${t('st.c.ports')}</th><th>${t('st.c.net')}</th><th>${t('st.c.action')}</th></tr>${rows}</table>${extra ? `<div style="margin-top:8px;display:grid;gap:3px">${extra}</div>` : ''}`;
}
async function stCheck() {
  const n = stName(); if (!n) return;
  $('#stOut').innerHTML = `<div class="muted">${t('c.loading')}</div>`;
  try { const p = await api(`docker/stacks/${n}/check`, stBody()); stGutter(); $('#stOut').innerHTML = stPlanHtml(p); return p; }
  catch (e) { stError(e.message); return null; }
}
function stJobHtml(j) {
  const log = j.log?.length ? `<pre>${esc(j.log.join('\n'))}</pre>` : '';
  if (j.state === 'running') return `<div><b>${esc(t('st.step.' + (j.step || 'queued')))}</b>${j.step === 'pulling' && j.progress != null ? ` ${j.progress}%` : ''}</div><div class="bar"><i style="width:${j.step === 'pulling' ? Math.max(3, j.progress || 0) : { preparing: 4, creating: 60, starting: 75, verifying: 92, stopping: 50, cleanup: 90 }[j.step] || 3}%"></i></div>${log}`;
  const r = j.result || {};
  const sum = j.kind === 'down' ? t('st.downDone', { n: (r.removed || []).length })
    : t('st.deployDone', { c: (r.created || []).length, r: (r.recreated || []).length, u: (r.unchanged || []).length, d: (r.removed || []).length });
  if (j.state === 'error') return `<div class="err">✕ ${esc(j.error || '')}</div>${j.result ? `<div class="muted" style="margin-top:4px">${esc(sum)}</div>` : ''}${log}`;
  return `<div class="okc"><b>✓ ${esc(sum)}</b></div>${log}`;
}
async function stRunJob(path, body, after) {
  try {
    let j = await api(path, body);
    st.job = j; $('#stOut').innerHTML = stJobHtml(j); stBusy(true);
    while (j.state === 'running') {
      await new Promise(r => setTimeout(r, 1000));
      j = await api('docker/jobs/' + j.id); st.job = j;
      if (st.open) { const o = $('#stOut'), bottom = o.scrollHeight - o.scrollTop - o.clientHeight < 30; o.innerHTML = stJobHtml(j); if (bottom) o.scrollTop = o.scrollHeight; }
    }
    toast(j.state === 'done' ? `${j.name.replace(/^stack:/, '')}: ${t('c.done')}` : `${j.name.replace(/^stack:/, '')}: ${j.error}`);
    if (after) await after(j);
  } catch (e) { stError(e.message); }
  finally { stBusy(false); stLoadList().then(() => { const i = st.list.find(x => x.name === st.cur); $('#stState').textContent = i?.total ? t('st.runningN', { n: i.running, total: i.total }) : ''; }); loadDocker(); }
}
function stBusy(b) { ['#stDeploy', '#stCheck', '#stSave'].forEach(s => { $(s).disabled = b; }); $$('#stDanger .btn').forEach(x => { x.disabled = b; }); }
async function stSave(quiet) {
  const n = stName(); if (!n) return false;
  try { await api(`docker/stacks/${n}/save`, stBody()); st.dirty = false; if (!quiet) toast(t('st.saved', { name: n })); const isNew = st.cur !== n || !st.list.find(x => x.name === n)?.saved; st.cur = n; await stLoadList(); if (isNew) { $('#stName').disabled = true; $('#stDanger').classList.remove('hidden'); $('#stDanger [data-sop=delete]').classList.remove('hidden'); } stGutter(); return true; }
  catch (e) { stError(e.message); return false; }
}
async function stDeploy() {
  const n = stName(); if (!n) return;
  const p = await stCheck(); if (!p) return;
  const bad = p.services.filter(s => s.action === 'self');
  if (bad.length) return toast(t('st.selfErr'));
  const repl = p.services.filter(s => s.action === 'replace');
  if (repl.length && !$('#stReplace').checked) { toast(t('st.needReplace')); $('#stReplace').closest('label').animate([{ color: 'var(--err)' }, { color: '' }], { duration: 1600 }); return; }
  const changes = p.services.filter(s => s.action !== 'unchanged').length + p.orphans.length;
  if (!confirm(t('st.confirmDeploy', { name: n, n: changes, list: [...p.services.filter(s => s.action !== 'unchanged').map(s => `${s.container} – ${t('st.a.' + s.action)}`), ...p.orphans.map(o => `${o} – ${t('st.a.remove')}`)].join('\n') || t('st.nothing') }))) return;
  st.dirty = false; st.cur = n; $('#stName').disabled = true;
  await stRunJob(`docker/stacks/${n}/deploy`, stBody({ pull: $('#stPull').checked, replace: $('#stReplace').checked }));
  $('#stDanger').classList.remove('hidden'); $('#stDanger [data-sop=delete]').classList.remove('hidden');
}
async function stOp(op) {
  const n = st.cur; if (!n) return;
  if (op === 'down') {
    const vol = $('#stDownVol').checked;
    if (!confirm(t(vol ? 'st.confirmDownVol' : 'st.confirmDown', { name: n }))) return;
    return stRunJob(`docker/stacks/${n}/down`, { volumes: vol });
  }
  if (op === 'delete') {
    const info = st.list.find(x => x.name === n);
    if (!confirm(t(info?.total ? 'st.confirmDeleteRunning' : 'st.confirmDelete', { name: n, n: info?.total || 0 }))) return;
    try { await api(`docker/stacks/${n}/delete`, {}); toast(t('c.deleted')); st.dirty = false; await stLoadList(); stShowEditor(null); } catch (e) { toast(t('c.error', { msg: e.message })); }
    return;
  }
  if (op === 'stop' && !confirm(t('st.confirmStop', { name: n }))) return;
  stBusy(true);
  try { await api(`docker/stacks/${n}/${op}`, {}); toast(`${n}: ${t('dk.done.' + op)}`); } catch (e) { toast(t('c.error', { msg: e.message })); }
  stBusy(false); await stLoadList(); stShowState(); loadDocker();
}
function stShowState() { const i = st.list.find(x => x.name === st.cur); $('#stState').textContent = i?.total ? t('st.runningN', { n: i.running, total: i.total }) : ''; }
async function openStacks() {
  st.open = true; $('#stModal').classList.remove('hidden');
  await stLoadList();
  if (st.cur && st.list.some(x => x.name === st.cur)) { if (!$('#stYml').value) stSelect(st.cur); else stRenderList(); }
  else if (!st.cur) { const first = st.list.find(x => x.saved); first ? stSelect(first.name) : stShowEditor(null); }
}
// ArrHub → Tools: open a generated compose file as a new, unsaved stack
window.dockerReady = () => !!state.cfg.docker && !state.cfg.dockerLocked;
window.openStackWith = async (name, yml) => {
  show('docker'); await openStacks();
  if (st.dirty && !confirm(t('st.discard'))) return;
  const taken = st.list.some(x => x.name === name);
  stShowEditor({ name: taken ? '' : name, yml, env: '' });
  st.dirty = true; if (taken) toast(t('tl.nameTaken', { name }));
};
function closeStacks() { if (st.dirty && !confirm(t('st.discard'))) return; st.open = false; $('#stModal').classList.add('hidden'); }
$('#dkStacks').onclick = openStacks;
$('#stClose').onclick = closeStacks;
$('#stSide').addEventListener('click', e => {
  if (e.target.closest('#stNew')) { if (st.dirty && !confirm(t('st.discard'))) return; return stShowEditor(null); }
  const b = e.target.closest('[data-st]'); if (b) stSelect(b.dataset.st);
});
$('#stYml').addEventListener('input', () => { st.dirty = true; stGutter(); });
$('#stEnv').addEventListener('input', () => { st.dirty = true; });
$('#stYml').addEventListener('scroll', () => { $('#stGut').scrollTop = $('#stYml').scrollTop; });
$('#stYml').addEventListener('keydown', e => {
  const ta = e.target;
  if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    const a = ta.selectionStart, b = ta.selectionEnd, v = ta.value, ls = v.lastIndexOf('\n', a - 1) + 1;
    if (a === b && !e.shiftKey) { ta.setRangeText('  ', a, b, 'end'); }
    else {   // indent / outdent the selected lines
      const le = v.indexOf('\n', b - (b > a && v[b - 1] === '\n' ? 1 : 0)); const end = le < 0 ? v.length : le;
      const block = v.slice(ls, end).split('\n').map(l => e.shiftKey ? l.replace(/^ {1,2}/, '') : '  ' + l).join('\n');
      ta.setRangeText(block, ls, end, 'select');
    }
    st.dirty = true; stGutter();
  } else if (e.key === 'Enter') {   // keep the indentation (one step deeper after "key:")
    const a = ta.selectionStart, v = ta.value, ls = v.lastIndexOf('\n', a - 1) + 1, line = v.slice(ls, a);
    let indent = /^\s*/.exec(line)[0];
    if (/:\s*$/.test(line)) indent += '  ';
    else if (/^\s*- /.test(line) && !/^\s*-\s*$/.test(line) && /:\s*$/.test(line)) indent += '  ';
    e.preventDefault(); ta.setRangeText('\n' + indent, a, ta.selectionEnd, 'end'); st.dirty = true; stGutter();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); stSave(); }
});
$('#stFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  $('#stYml').value = await f.text(); st.dirty = true; stGutter(); e.target.value = '';
  if (!$('#stName').value && !$('#stName').disabled) $('#stName').value = f.name.replace(/\.(ya?ml|txt)$/i, '').replace(/^docker-compose$|^compose$/i, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
};
$('#stSave').onclick = () => stSave();
$('#stCheck').onclick = stCheck;
$('#stDeploy').onclick = stDeploy;
$('#stDanger').addEventListener('click', e => { const b = e.target.closest('[data-sop]'); if (b) stOp(b.dataset.sop); });
$('#stName').addEventListener('input', e => { const v = e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''); if (v !== e.target.value) e.target.value = v; });

// ---- images ----
const im = { list: [], filter: 'unused', sel: new Set() };
async function imLoad() {
  $('#imList').innerHTML = `<div class="empty">${t('c.loading')}</div>`;
  try { const d = await api('docker/images'); im.list = d.images; im.unusedSize = d.unusedSize; im.unusedCount = d.unusedCount; }
  catch (e) { $('#imList').innerHTML = `<div class="error" style="padding:14px">${esc(e.message)}</div>`; return; }
  for (const id of [...im.sel]) if (!im.list.some(i => i.id === id && !i.containers.length)) im.sel.delete(id);
  imRender();
}
function imRender() {
  const rows = im.list.filter(i => im.filter === 'all' || !i.containers.length);
  $('#imSum').textContent = t('im.sum', { n: im.list.length, u: im.unusedCount, size: size(im.unusedSize) });
  const selSize = im.list.filter(i => im.sel.has(i.id)).reduce((a, i) => a + i.size, 0);
  $('#imDelSel').textContent = im.sel.size ? t('im.delSel', { n: im.sel.size, size: size(selSize) }) : t('im.delSel0'); $('#imDelSel').disabled = !im.sel.size;
  $('#imDelAll').textContent = t('im.delAll', { n: im.unusedCount, size: size(im.unusedSize) }); $('#imDelAll').disabled = !im.unusedCount;
  if (!rows.length) { $('#imList').innerHTML = `<div class="empty" style="padding:30px">${t(im.filter === 'unused' ? 'im.noneUnused' : 'c.noRecords')}</div>`; return; }
  const free = rows.filter(i => !i.containers.length);
  $('#imList').innerHTML = `<table><tr><th style="width:30px"><input type="checkbox" id="imAll" ${free.length && free.every(i => im.sel.has(i.id)) ? 'checked' : ''} ${free.length ? '' : 'disabled'}></th><th>Image</th><th>ID</th><th class="r">${t('im.size')}</th><th class="r">${t('im.created')}</th><th>${t('im.usedBy')}</th></tr>`
    + rows.map(i => {
      const tags = i.tags.length ? i.tags : [i.repo ? `${i.repo} <none>` : '<none>'];
      return `<tr class="${i.containers.length ? 'used' : ''}"><td><input type="checkbox" data-im="${esc(i.id)}" ${im.sel.has(i.id) ? 'checked' : ''} ${i.containers.length ? 'disabled' : ''}></td>
      <td><div class="tags">${tags.slice(0, 3).map(x => `<b>${esc(x)}</b>`).join('')}${tags.length > 3 ? `<span class="tag" title="${esc(tags.slice(3).join('\n'))}">+${tags.length - 3}</span>` : ''}${i.dangling ? `<span class="tag warn">${t('im.dangling')}</span>` : ''}</div></td>
      <td class="mono">${esc(i.id.replace(/^sha256:/, '').slice(0, 12))}</td><td class="r">${size(i.size)}</td><td class="r muted">${i.created ? ago(i.created) : ''}</td>
      <td>${i.containers.length ? `<span class="muted">${esc(i.containers.slice(0, 3).join(', '))}${i.containers.length > 3 ? ` +${i.containers.length - 3}` : ''}</span>` : `<span class="tag ok">${t('im.unused')}</span>`}</td></tr>`;
    }).join('') + '</table>';
}
async function imRemove(all) {
  const pick = all ? im.list.filter(i => !i.containers.length) : im.list.filter(i => im.sel.has(i.id));
  if (!pick.length) return;
  const names = pick.slice(0, 12).map(i => i.tags[0] || i.id.slice(7, 19)).join('\n') + (pick.length > 12 ? `\n… +${pick.length - 12}` : '');
  if (!confirm(t('im.confirm', { n: pick.length, size: size(pick.reduce((a, i) => a + i.size, 0)), list: names }))) return;
  $('#imDelSel').disabled = $('#imDelAll').disabled = true;
  try {
    const r = await api('docker/images/remove', all ? { all: true } : { ids: pick.map(i => i.id) });
    im.sel.clear();
    toast(t('im.removed', { n: r.removed.length, size: size(r.freed) }) + (r.failed.length ? ' · ' + t('im.failed', { n: r.failed.length, msg: r.failed[0].name + ': ' + r.failed[0].error }) : ''));
  } catch (e) { toast(t('c.error', { msg: e.message })); }
  imLoad();
}
$('#dkImages').onclick = () => { $('#imModal').classList.remove('hidden'); imLoad(); };
$('#imClose').onclick = () => $('#imModal').classList.add('hidden');
$('#imRefresh').onclick = imLoad;
$('#imFilter').onclick = e => { const b = e.target.closest('button'); if (!b) return; im.filter = b.dataset.f; [...$('#imFilter').children].forEach(x => x.classList.toggle('on', x === b)); imRender(); };
$('#imList').addEventListener('change', e => {
  if (e.target.id === 'imAll') { const free = im.list.filter(i => !i.containers.length); free.forEach(i => e.target.checked ? im.sel.add(i.id) : im.sel.delete(i.id)); return imRender(); }
  const id = e.target.dataset.im; if (!id) return;
  e.target.checked ? im.sel.add(id) : im.sel.delete(id); imRender();
});
$('#imDelSel').onclick = () => imRemove(false);
$('#imDelAll').onclick = () => imRemove(true);
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!$('#imModal').classList.contains('hidden')) $('#imModal').classList.add('hidden');
  else if (st.open) closeStacks();
});

// ---- settings ----
const setForm = $('#setForm');
let setLoaded = null;
function settingsTexts() {
  if (!setLoaded) return;
  const s = setLoaded;
  $('#setInfo').textContent = t('set.savedIn', { file: s.file }) + (s.locked.length ? ' · ' + t('set.lockedN', { n: s.locked.length }) : '');
  $('#authHint').textContent = s.values['auth.user'] ? '' : t('set.authHint');
  const ci = $('#caInfo');
  if (ci) ci.textContent = (s.caInfo || []).length
    ? t('set.caLoaded', { list: s.caInfo.map(c => `${c.subject}${c.ca ? ' (CA)' : ''} – ${t('set.caValid', { date: new Date(c.validTo).toLocaleDateString(I18N.locale) })}`).join(' · ') })
    : t('set.caNone');
  for (const el of setForm.elements) if (el.dataset.locked === '1') el.title = t('set.lockedTitle');
}
async function loadSettings() {
  try {
    const s = await api('settings'); setLoaded = s;
    for (const el of setForm.elements) {
      if (!el.name) continue;
      const val = s.values[el.name];
      if (el.type === 'radio') el.checked = el.value === String(val);
      else if (el.type === 'checkbox') el.checked = (val === undefined || val === '') ? el.defaultChecked : (val === true || val === 'true');
      else el.value = val ?? '';
      const locked = s.locked.includes(el.name);
      el.disabled = locked; el.dataset.locked = locked ? '1' : ''; el.title = '';
    }
    setForm.querySelectorAll('.test .r').forEach(r => { r.textContent = ''; r.className = 'r'; });
    qbExtraRender(s.values.qbExtra || []);
    dockerExtraRender(s.values.dockerExtra || []);
    showAuthLine(''); loadSshPub();
    if (setForm.querySelector('[name="npm.url"]')?.value) $('#dkNpm').open = true;
    settingsTexts();
    syncAppearanceControls(); previewAppearance();
  } catch (e) { toast(t('c.error', { msg: e.message })); }
}
function formValues() {
  const v = {};
  for (const el of setForm.elements) {
    if (!el.name || el.dataset.locked === '1') continue;
    if (el.type === 'radio') { if (el.checked) v[el.name] = el.value; }
    else if (el.type === 'checkbox') v[el.name] = el.checked;
    else v[el.name] = el.value;
  }
  v.qbExtra = $$('.qbx').map(card => {
    const o = { id: card.dataset.id };
    card.querySelectorAll('[data-qx]').forEach(el => { o[el.dataset.qx] = el.type === 'checkbox' ? el.checked : el.value; });
    return o;
  });
  v.dockerExtra = $$('.dkx').map(card => {
    const o = { id: card.dataset.id };
    card.querySelectorAll('[data-dx]').forEach(el => { o[el.dataset.dx] = el.value; });
    return o;
  });
  return v;
}
// Settings: more Docker servers (each with an ArrHub agent), added with Docker → Add server
function dockerExtraRender(list) {
  $$('.dkx').forEach(c => c.remove());
  let after = $('#dkSetCard');
  for (const x of list) {
    const card = document.createElement('div');
    card.className = 'card dkx'; card.dataset.id = x.id; card.style.borderTop = '3px solid var(--docker)';
    card.innerHTML = `<h2><span class="dot" style="background:var(--docker)"></span><span class="ell">Docker – ${esc(x.name || x.url)}</span><span class="sp"></span>
        <button type="button" class="btn d" style="padding:3px 10px;font-size:12px" data-dxdel data-i18n="set.qbRemove">Remove</button></h2>
      <div class="field"><label data-i18n="set.qbName">Name</label><input data-dx="name" autocomplete="off" maxlength="40"></div>
      <div class="field"><label data-i18n="ag.addr">Agent address</label><input data-dx="url" placeholder="agent://192.168.1.20:8687" autocomplete="off"></div>
      <div class="field"><label data-i18n="ag.token">Agent token</label><input data-dx="token" type="password" autocomplete="new-password"></div>
      <div class="field"><label data-i18n="set.dockerWebHost">Address for opening containers (optional)</label><input data-dx="webHost" placeholder="192.168.1.20" autocomplete="off"></div>
      <div class="test"><button type="button" class="btn" data-test="docker" data-qb="${esc(x.id)}" data-i18n="set.test">Test connection</button><span class="r"></span></div>`;
    card.querySelectorAll('[data-dx]').forEach(el => { el.value = x[el.dataset.dx] ?? ''; });
    I18N.apply(card);
    after.after(card); after = card;
  }
}
setForm.addEventListener('click', e => { const b = e.target.closest('[data-dxdel]'); if (b) b.closest('.dkx').remove(); });
// Settings: more qBittorrent servers, each in its own card after the first one (only saved in the config file)
function qbExtraCard(x) {
  const card = document.createElement('div');
  card.className = 'card qbx'; card.dataset.id = x.id; card.style.borderTop = '3px solid var(--qb)';
  const id = esc(x.id);
  card.innerHTML = `<h2 class="qbx-h"><span class="dot" style="background:var(--qb)"></span><span class="ell" data-qxt></span><span class="sp"></span>
      <button type="button" class="btn d" style="padding:3px 10px;font-size:12px" data-qbdel data-i18n="set.qbRemove">Remove</button></h2>
    <div class="field"><label data-i18n="set.qbName">Name</label><input data-qx="name" autocomplete="off"><span class="hint" data-i18n="set.qbNameHint">Shown on the cards and next to its torrents.</span></div>
    <div class="field"><label data-i18n="set.webUiUrl">Web UI URL</label><input data-qx="url" placeholder="http://192.168.1.11:8080" autocomplete="off"></div>
    <div class="field"><label data-i18n="set.link">Link in cards (optional)</label><input data-qx="link" placeholder="https://qbittorrent2.example.com" autocomplete="off"><span class="hint" data-i18n="set.linkHint">Opened from the cards. Empty = the URL above.</span></div>
    <div class="ctl" style="margin:2px 0 12px"><label><input type="checkbox" data-qx="insecure"> <span data-i18n="set.insecure">Accept self-signed certificate</span></label><span class="hint" style="font-size:11.5px;color:var(--muted)" data-i18n="set.insecureHint">Only for your own https:// service on the local network.</span></div>
    <div class="row2">
      <div class="field"><label data-i18n="set.user">Username</label><input data-qx="user" placeholder="admin" autocomplete="section-qb${id} username"></div>
      <div class="field"><label data-i18n="set.pass">Password</label><input data-qx="pass" type="password" autocomplete="new-password"></div>
    </div>
    <div class="test"><button type="button" class="btn" data-test="qbittorrent" data-qb="${id}" data-i18n="set.test">Test connection</button><span class="r"></span></div>`;
  card.querySelectorAll('[data-qx]').forEach(el => { const v = x[el.dataset.qx]; if (el.type === 'checkbox') el.checked = v === true || v === 'true'; else el.value = v ?? ''; });
  I18N.apply(card);
  return card;
}
function qbExtraTitles() {
  $$('.qbx').forEach((card, i) => {
    const ph = `qBittorrent ${i + 2}`, name = card.querySelector('[data-qx="name"]');
    name.placeholder = ph; card.querySelector('[data-qxt]').textContent = name.value.trim() || ph;
  });
}
function qbExtraRender(list) {
  $$('.qbx').forEach(c => c.remove());
  let after = $('#qbSetCard');
  for (const x of list) { const c = qbExtraCard(x); after.after(c); after = c; }
  qbExtraTitles();
}
$('#qbAdd').onclick = () => {
  const id = [...crypto.getRandomValues(new Uint8Array(4))].map(b => b.toString(16).padStart(2, '0')).join('');
  const c = qbExtraCard({ id });
  ($$('.qbx').pop() || $('#qbSetCard')).after(c);
  qbExtraTitles();
  c.querySelector('[data-qx="name"]').focus();
};
setForm.addEventListener('click', e => { const b = e.target.closest('[data-qbdel]'); if (b) { b.closest('.qbx').remove(); qbExtraTitles(); } });
setForm.addEventListener('input', e => { if (e.target.dataset?.qx === 'name') qbExtraTitles(); });
setForm.addEventListener('click', async e => {
  const b = e.target.closest('[data-test]'); if (!b) return;
  const r = b.nextElementSibling; r.className = 'r'; r.textContent = t('set.checking'); b.disabled = true;
  try { const res = await api('settings/test', { service: b.dataset.test, server: b.dataset.qb, values: formValues() }); r.className = 'r ok'; r.textContent = '✓ ' + res.message; }
  catch (err) { r.className = 'r err'; r.textContent = '✕ ' + err.message; }
  finally { b.disabled = false; }
});
$('#setReset').onclick = loadSettings;
// Docker over SSH: generate a key pair and show the authorized_keys line for the Docker host
function showAuthLine(line) { $('#dkPubBox').classList.toggle('hidden', !line); $('#dkPub').value = line || ''; }
async function loadSshPub() {
  const url = setForm.querySelector('[name="docker.url"]')?.value || '';
  if (!/^ssh:\/\//i.test(url)) return;
  $('#dkSsh').open = true;
  try { const r = await api('settings/docker-sshpub'); showAuthLine(r.authorizedKeys); } catch {}
}
$('#dkGenKey').onclick = async () => {
  const r = $('#dkGenR'); r.className = 'r'; r.textContent = t('set.checking');
  try {
    const k = await api('settings/docker-sshkey', {});
    setForm.querySelector('[name="docker.sshKey"]').value = k.privateKey;
    showAuthLine(k.authorizedKeys); r.className = 'r ok'; r.textContent = '✓ ' + t('set.dockerGenDone');
  } catch (e) { r.className = 'r err'; r.textContent = '✕ ' + e.message; }
};
$('#dkCopyPub').onclick = async () => {
  try { await navigator.clipboard.writeText($('#dkPub').value); } catch { $('#dkPub').select(); document.execCommand('copy'); }
  toast(t('set.copied'));
};
setForm.onsubmit = async e => {
  e.preventDefault();
  const v = formValues();
  const authChanged = setLoaded && (v['auth.user'] !== setLoaded.values['auth.user'] || v['auth.pass'] !== setLoaded.values['auth.pass']);
  try {
    const res = await api('settings', { values: v });
    toast(res.restartRequired ? t('set.savedRestart') : t('set.saved'));
    if (authChanged) { setTimeout(() => location.reload(), 1200); return; }
    state.opts = {}; state.data = {}; state.err = {};
    await applyConfig(); await loadSettings(); refresh(); loadAbout(true); LxcApps.afterSave();
  } catch (err) { toast(t('c.error', { msg: err.message })); }
};

// ---- service icons on cards ----
// Official icons come from the user's own instances via /api/icon/<svc>; generic line icons are the fallback.
const GENERIC_ICONS = {
  radarr: '<rect x="4" y="16" width="40" height="26" rx="3"/><path d="M4 16l2-8 38-4 1 8z"/><path d="M14 7l-3 7M24 6l-3 7M34 5l-3 7"/><path d="M20 24l10 5-10 5z" fill="C"/>',
  sonarr: '<rect x="3" y="10" width="42" height="28" rx="4"/><path d="M16 3l8 7 8-7"/><path d="M14 44h20"/><path d="M20 19l10 5-10 5z" fill="C"/>',
  qbittorrent: '<path d="M10 6v16a14 14 0 0 0 28 0V6"/><path d="M10 6h8v16a6 6 0 0 0 12 0V6h8"/><path d="M10 14h8M30 14h8"/>',
  nzbget: '<path d="M14 36h-2a9 9 0 0 1-1-17.9A12 12 0 0 1 34 16a8 8 0 0 1 2 15.8"/><path d="M24 22v20M17 35l7 7 7-7"/>',
  seerr: '<path d="M6 26l6-18h24l6 18v14H6z"/><path d="M6 26h11l2 5h10l2-5h11"/><path d="M24 10v10M19 15l5 5 5-5"/>',
  prowlarr: '<circle cx="21" cy="21" r="14"/><path d="M31 31l12 12"/><path d="M21 13v16M13 21h16" opacity=".6"/><circle cx="21" cy="21" r="5" fill="C"/>',
  bazarr: '<rect x="4" y="8" width="40" height="28" rx="4"/><path d="M14 36l-4 8 10-8"/><path d="M11 22h10M25 22h12M11 29h18M33 29h4"/>',
  docker: '<path d="M24 4 42 14v20L24 44 6 34V14z"/><path d="M6 14l18 10 18-10M24 24v20"/><path d="M15 9l18 10"/>',
};
const ICON_VARS = { radarr: '--radarr', sonarr: '--sonarr', qbittorrent: '--qb', nzbget: '--nzb', seerr: '--seerr', prowlarr: '--prowlarr', bazarr: '--bazarr', docker: '--docker' };
const iconState = {}; // svc -> 'official' | 'generic'
let iconStamp = Date.now();
function genericIcon(k) {
  const col = getComputedStyle(document.documentElement).getPropertyValue(ICON_VARS[k]).trim() || '#888888';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none" stroke="${col}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${GENERIC_ICONS[k].replaceAll('fill="C"', `fill="${col}"`)}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
function setIconVar(k) {
  const v = iconState[k] === 'official' ? `url("/api/icon/${k}?v=${iconStamp}")` : genericIcon(k);
  document.documentElement.style.setProperty('--icon-' + k, v);
}
function refreshGenericIcons() { [...SVCS, 'docker'].forEach(k => { if (iconState[k] !== 'official') setIconVar(k); }); }
async function loadIcons(force) {
  if (force) iconStamp = Date.now();
  await Promise.all(SVCS.filter(k => state.cfg[k]).map(k => new Promise(done => {
    iconState[k] ??= 'generic'; setIconVar(k);            // generic right away, swap when the official one loads
    const img = new Image();
    img.onload = () => { iconState[k] = 'official'; setIconVar(k); done(); };
    img.onerror = () => { iconState[k] = 'generic'; setIconVar(k); done(); };
    img.src = `/api/icon/${k}?v=${iconStamp}${force ? '&refresh=1' : ''}`;
  })));
  renderIconStatus();
}
function renderIconStatus() {
  const el = $('#iconStatus'); if (!el) return;
  el.textContent = SVCS.filter(k => state.cfg[k] && iconState[k])
    .map(k => `${NAMES[k]}: ${t(iconState[k] === 'official' ? 'set.iconOfficial' : 'set.iconGeneric')}`).join(' · ');
}
function applyCardIcons(ui) {
  document.body.classList.toggle('card-icons', ui.cardIcons !== false);
  document.documentElement.style.setProperty('--card-icon-opacity', String((ui.cardIconStrength ?? 10) / 100));
}
$('#iconReload').onclick = () => loadIcons(true);

// ---- about / version ----
let aboutData = null;
function renderAbout() {
  const d = aboutData, v = state.cfg.version || d?.version || 'dev';
  $('#aboutVer').textContent = 'ArrHub v' + v;
  $('#aboutRepo').href = d?.repo || 'https://github.com/moordrak/arrhub';
  const notes = $('#aboutNotes');
  notes.classList.toggle('hidden', !d?.releaseUrl); if (d?.releaseUrl) notes.href = d.releaseUrl;
  const st = $('#aboutStatus'), nav = $('#navVer');
  nav.textContent = 'v' + v; nav.classList.remove('hidden');
  nav.classList.toggle('upd', !!d?.updateAvailable);
  nav.title = d?.updateAvailable ? t('about.newVersion', { v: d.latest.version }) : 'ArrHub v' + v;
  nav.onclick = () => show('settings');
  if (!d) { st.className = 'st'; st.textContent = t('about.checking'); return; }
  if (d.offline) { st.className = 'st'; st.textContent = t('about.offline'); return; }
  if (d.error) { st.className = 'st'; st.textContent = t('about.checkFailed', { msg: d.error }); return; }
  if (d.updateAvailable) {
    st.className = 'st upd';
    st.innerHTML = `${esc(t('about.newVersion', { v: d.latest.version }))} · <a href="${esc(d.latest.url)}" target="_blank" rel="noopener">${esc(t('about.whatsNew'))}</a>`;
  } else { st.className = 'st ok'; st.textContent = v === 'dev' ? t('about.dev') : t('about.upToDate'); }
}
async function loadAbout(force) {
  if (force) { aboutData = null; renderAbout(); }
  try { aboutData = await api('about' + (force ? '?refresh=1' : '')); } catch (e) { aboutData = { error: e.message }; }
  renderAbout();
}
$('#aboutCheck').onclick = () => loadAbout(true);

// ---- appearance & language ----
const { THEMES, BACKGROUNDS, applyTheme, Bg } = Appearance;
Bg.mediaLoader = () => api('media');
const BG_ICONS = { none: '∅', aurora: '◐', stars: '✦', particles: '⁘', waves: '≈', posters: '▦', fanart: '▣' };
const themeName = (id, th) => (['auto', 'dark', 'oled', 'light', 'pastel-lavender', 'pastel-peach'].includes(id) ? t('theme.' + id) : th.name);
$('#themeList').innerHTML = [['auto', { auto: true }], ...Object.entries(THEMES)].map(([id, th]) => {
  const pv = th.auto
    ? `<div class="pv" style="background:linear-gradient(90deg,${THEMES.light.bg} 50%,${THEMES.dark.bg} 50%)"><i style="background:linear-gradient(90deg,${THEMES.light.panel} 50%,${THEMES.dark.panel} 50%)"></i><b style="background:${THEMES.dark.accent}"></b></div>`
    : `<div class="pv" style="background:${th.bg}"><i style="background:${th.panel};border:1px solid ${th.line}"></i><b style="background:${th.accent}"></b></div>`;
  return `<label class="theme-opt"><input type="radio" name="ui.theme" value="${id}">${pv}<div class="nm" data-theme="${id}"></div></label>`;
}).join('');
$('#bgList').innerHTML = BACKGROUNDS.map(id =>
  `<label class="bg-opt"><input type="radio" name="ui.background" value="${id}"><span>${BG_ICONS[id] || ''}</span><span data-i18n="bg.${id}"></span></label>`).join('');
function labelAppearance() {
  document.querySelectorAll('#themeList .nm').forEach(el => { const id = el.dataset.theme; el.textContent = themeName(id, THEMES[id] || {}); });
}

// Re-render everything that contains translated text
function relabel() {
  I18N.apply(); if (state.view === 'tools') Tools.render(); if (state.view === 'apps') LxcApps.render(); renderLogSources(); renderLogs(); placeTabHead(state.view); labelAppearance(); settingsTexts(); renderAbout(); renderIconStatus(); decorateStaticLinks(); render();
  if (lastResults.length && state.view === 'add') renderResults();
  if (st.open) { stRenderList(); stShowState(); if (st.job && st.job.state !== 'running') $('#stOut').innerHTML = stJobHtml(st.job); }
  if (!$('#imModal').classList.contains('hidden')) imRender();
}
function applyUi(ui) {
  if (!ui) return;
  if (I18N.setLang(ui.lang)) relabel();
  applyTheme(ui.theme, ui.accent);
  refreshGenericIcons();
  applyCardIcons(ui);
  Bg.set(ui.background, { intensity: ui.bgIntensity, reactive: ui.bgReactive });
}
function currentUiFromForm() {
  const v = formValues();
  return {
    theme: v['ui.theme'] || 'dark', accent: v['ui.accent'] || '', background: v['ui.background'] || 'none',
    bgIntensity: Number(v['ui.bgIntensity'] ?? 60), bgReactive: v['ui.bgReactive'] !== false, lang: v['ui.lang'] || 'en',
    cardIcons: v['ui.cardIcons'] !== false, cardIconStrength: Number(v['ui.cardIconStrength'] ?? 10),
  };
}
function syncAppearanceControls() {
  const ui = currentUiFromForm();
  const th = ui.theme === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? THEMES.light : THEMES.dark) : THEMES[ui.theme] || THEMES.dark;
  $('#accentPick').value = ui.accent || th.accent;
  $('#accentReset').disabled = !ui.accent;
  $('#bgIntVal').textContent = ui.bgIntensity + '%';
  $('#iconStrVal').textContent = ui.cardIconStrength + '%';
  setForm.elements['ui.cardIconStrength'].disabled = !ui.cardIcons;
  $('#iconReload').disabled = !ui.cardIcons;
  const off = ui.background === 'none';
  setForm.elements['ui.bgIntensity'].disabled = off;
  setForm.elements['ui.bgReactive'].disabled = off || ui.background === 'fanart';
  const lib = ui.background === 'posters' || ui.background === 'fanart';
  const diag = $('#mediaDiag'), wasHidden = diag.classList.contains('hidden');
  diag.classList.toggle('hidden', !lib);
  if (lib && wasHidden) checkMedia();
}
function previewAppearance() { applyUi(currentUiFromForm()); }
async function checkMedia() {
  const r = $('#mediaDiag .r'); r.className = 'r'; r.textContent = t('set.fetchingLib');
  try {
    const m = await api('media?refresh=1');
    Bg.reloadMedia();
    const entries = Object.entries(m.stats || {});
    if (!entries.length) { r.className = 'r err'; r.textContent = '✕ ' + t('set.noArr'); return; }
    let anyOk = false;
    const parts = await Promise.all(entries.map(async ([k, st]) => {
      if (st.error) return `${NAMES[k]}: ✕ ${st.error}`;
      let img = t('set.noImg');
      if (st.sample) {
        const res = await fetch(st.sample, { headers: { 'X-Lang': I18N.lang } });
        if (res.ok && (res.headers.get('content-type') || '').startsWith('image/')) { img = t('set.imgOk'); anyOk = true; }
        else { const e = await res.json().catch(() => ({})); img = t('set.imgFail', { msg: e.error || res.status }); }
      }
      return t('set.libLine', { svc: NAMES[k], items: st.items, kind: t(k === 'radarr' ? 'set.movies' : 'set.seriesPl'), posters: st.posters, fanart: st.fanart, img });
    }));
    r.className = 'r ' + (anyOk ? 'ok' : 'err');
    r.innerHTML = parts.map(esc).join('<br>');
    if (anyOk) { previewAppearance(); Bg.restart(); }
  } catch (e) { r.className = 'r err'; r.textContent = '✕ ' + e.message; }
}
$('#mediaCheck').onclick = checkMedia;
$('#accentPick').addEventListener('input', e => { setForm.elements['ui.accent'].value = e.target.value; syncAppearanceControls(); previewAppearance(); });
$('#accentReset').onclick = () => { setForm.elements['ui.accent'].value = ''; syncAppearanceControls(); previewAppearance(); };
const onUiChange = e => { if (e.target.name?.startsWith('ui.')) { syncAppearanceControls(); previewAppearance(); } };
setForm.addEventListener('input', onUiChange);
setForm.addEventListener('change', onUiChange);

let timer;
async function applyConfig() {
  state.cfg = await api('config');
  let last = dk.host; try { last ||= localStorage.getItem('arrhub-docker-host'); } catch {}
  dkSelect(last); dkHostBar();
  $('.logo').title = 'ArrHub ' + (state.cfg.version || '');
  applyUi(state.cfg.ui);
  const any = SVCS.some(k => state.cfg[k]) || state.cfg.docker;
  iconState.docker = 'generic'; setIconVar('docker');
  loadIcons(false);
  $('#setupNotice').classList.toggle('hidden', any);
  document.querySelectorAll('[data-svc]').forEach(el => el.classList.toggle('hidden', !state.cfg[el.dataset.svc]));
  decorateStaticLinks();
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden && !refreshing) refresh(); }, (state.cfg.refresh || 5) * 1000);
  return any;
}

(async () => {
  I18N.apply(); labelAppearance();
  const any = await applyConfig();
  renderAbout(); loadAbout(false);
  show(location.hash.slice(1) || (any ? 'overview' : 'settings'));
  if (any) LxcApps.start();
  await refresh();
})();
