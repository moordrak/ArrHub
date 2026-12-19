// ArrHub — LXC apps: services installed directly in LXC containers (not in Docker), their versions and updates.
// Uses api(), esc(), t(), toast() and show() from app.js (loaded after this file, called only later).
'use strict';
(() => {
  const $ = s => document.querySelector(s);
  const S = { data: null, loading: null, err: '', jobs: {}, known: null, pub: null };
  const fmtWhen = iso => { try { return new Intl.DateTimeFormat(I18N.locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso)); } catch { return ''; } };

  async function load(force) {
    if (S.loading && !force) return S.loading;
    S.loading = (async () => {
      try { S.data = await api('apps' + (force ? '?refresh=1' : '')); S.err = ''; }
      catch (e) { S.err = e.message; }
      finally { S.loading = null; }
      if (S.data) {
        S.known ??= new Set(allKeys(S.data));
        for (const h of S.data.hosts) for (const a of h.apps) if (a.job?.state === 'running' && !S.jobs[a.key]) follow(a.key, a.job.id);
      }
      badge(); render();
    })();
    return S.loading;
  }
  const allKeys = d => [...d.hosts.flatMap(h => h.apps.map(a => `${a.key}@native`)), ...d.docker.map(a => `${a.key}@docker`)];
  function badge() {
    const n = S.data?.updates || 0, b = $('#apBadge');
    if (!b) return;
    b.textContent = n; b.classList.toggle('hidden', !n);
  }

  function render() {
    if (state.view !== 'apps') return;
    const d = S.data, list = $('#apList');
    $('#apLockWarn').classList.toggle('hidden', !d?.locked);
    if (!d) { list.innerHTML = `<div class="empty">${esc(S.err ? t('c.error', { msg: S.err }) : t('c.loading'))}</div>`; return; }
    $('#apChecked').textContent = d.checkedAt ? fmtWhen(d.checkedAt) : '';
    const napps = d.hosts.reduce((n, h) => n + h.apps.length, 0);
    $('#apChips').innerHTML = [[t('ap.hosts'), d.hosts.length, 'var(--accent)'], [t('ap.apps'), napps, 'var(--ok)'], [t('ap.updates'), d.updates, 'var(--warn)']]
      .map(([l, n, col]) => `<span class="dkchip"><span class="dot" style="background:${col}"></span>${esc(l)} <b>${n}</b></span>`).join('');
    const installable = d.hosts.flatMap(h => h.apps).filter(a => a.update && a.canInstall && !running(a.key));
    const all = $('#apUpdAll');
    all.textContent = t('ap.updAll', { n: installable.length }); all.classList.toggle('hidden', installable.length < 2);
    keyState();
    let html = '';
    if (d.offline) html += `<div class="notice warn">${esc(t('ap.offline'))}</div>`;
    if (!d.hosts.length) html += `<div class="card"><div class="empty">${esc(d.docker.length ? t('ap.none') : t('ap.noneCfg'))}</div></div>`;
    for (const h of d.hosts) html += hostHtml(h, d);
    if (d.docker.length) html += `<div class="card"><span class="muted">${esc(t('ap.inDocker'))}</span><div class="apdock">${d.docker.map(a =>
      `<a class="dkchip apdk" href="#docker" data-go="docker"><span class="apic" style="--ic:var(--icon-${esc(a.svc)});width:16px;height:16px"></span>${esc(a.name)} <span class="mono muted">${esc(a.version || '')}</span>${a.container ? ` <span class="muted">· ${esc(a.container)}</span>` : ''}</a>`).join('')}</div></div>`;
    // keep what the user is typing in an SSH field
    const focus = document.activeElement?.dataset?.sshHost, val = document.activeElement?.value;
    list.innerHTML = html;
    if (focus) { const el = list.querySelector(`input[data-ssh-host="${CSS.escape(focus)}"]`); if (el) { el.value = val; el.focus(); } }
    list.querySelectorAll('.aplog').forEach(el => { el.scrollTop = el.scrollHeight; });
  }
  const running = key => S.jobs[key]?.state === 'running';
  function hostHtml(h, d) {
    const si = h.sshInfo;
    const sshState = !h.ssh ? '' : !si ? '' : si.ok ? `<span class="ok">✓ ${esc(t(si.lxc ? 'ap.sshOk' : 'ap.sshNoLxc', { h: si.hostname }))}</span>` : `<span class="bad" title="${esc(si.error)}">✗ ${esc(si.error)}</span>`;
    const needsSsh = h.apps.some(a => a.method === 'ssh');
    return `<div class="card aphost">
      <header>
        <b class="mono">${esc(h.host)}</b>${si?.ok && si.lxc ? '<span class="aptag lxc">LXC</span>' : ''}${si?.hostname && si.hostname !== h.host ? `<span class="muted mono">${esc(si.hostname)}</span>` : ''}
        ${h.os ? `<span class="aptag">${esc(h.os)}</span>` : ''}<span class="sp"></span>
        ${needsSsh || h.ssh ? `<form class="apssh" data-host="${esc(h.host)}" autocomplete="off"><label class="muted">${esc(t('ap.ssh'))}</label>
          <input data-ssh-host="${esc(h.host)}" value="${esc(h.ssh)}" placeholder="${esc(t('ap.sshPh'))}" spellcheck="false" ${d.locked ? 'disabled' : ''}>
          <button class="btn" type="submit" ${d.locked ? 'disabled' : ''}>${esc(t('ap.sshSave'))}</button>${sshState}</form>` : ''}
      </header>
      ${h.apps.map(appHtml).join('')}
    </div>`;
  }
  function appHtml(a) {
    const job = S.jobs[a.key] || a.job;
    const name = `<div class="nm"><span class="apic" style="--ic:var(--icon-${esc(a.svc)})"></span><b>${esc(a.name)}</b>${a.link ? `<a class="svc-link" href="${esc(a.link)}" target="_blank" rel="noopener noreferrer" title="${esc(t('c.openService', { svc: a.name }))}">${LINK_ICON}</a>` : ''}</div>`;
    if (a.error) return `<div class="aprow">${name}<div class="err">${esc(t('ap.unreachable'))}: ${esc(a.error)}</div></div>`;
    const ver = a.version || (a.rawVersion ? a.rawVersion : t('ap.unknown'));
    const st = a.update ? `<span class="apupd">● ${esc(t('ap.newer'))}</span>` : a.latest ? `<span class="apok">✓ ${esc(t('ap.upToDate'))}</span>` : '';
    let act = '';
    if (job?.state === 'running') act = `<button class="btn" disabled>${esc(t('ap.installing'))}</button>`;
    else if (a.update && a.canInstall) act = `<button class="btn p" data-install="${esc(a.key)}" title="${esc(t('ap.via.' + a.method))}">${esc(t('ap.install', { v: a.latest }))}</button>`;
    else if (a.update && a.why) act = `<span class="why">${esc(a.why)}</span>`;
    const log = job && (job.state === 'running' || job.state === 'failed') ? `<pre class="aplog">${esc(job.log.slice(-60).join('\n'))}${job.error ? '\n✗ ' + esc(job.error) : ''}</pre>` : '';
    return `<div class="aprow">${name}
      <div class="v"><small>${esc(t('ap.installed'))}</small>${esc(ver)}</div>
      <div class="v"><small>${esc(t('ap.latest'))}</small>${esc(a.latest || '—')}</div>
      <div class="acts">${st}${act}</div>${log}</div>`;
  }

  // ---- install ----
  async function install(key, ask = true) {
    const a = S.data?.hosts.flatMap(h => h.apps.map(x => ({ ...x, host: h.host }))).find(x => x.key === key);
    if (!a) return;
    if (ask && !confirm(t('ap.confirm', { app: a.name, v: a.latest, host: a.host }) + (a.svc === 'seerr' ? '\n\n' + t('ap.seerrSlow') : ''))) return;
    try {
      const r = await api('apps/install', { key });
      S.jobs[key] = { state: 'running', log: [] }; render();
      follow(key, r.job);
    } catch (e) { toast(t('c.error', { msg: e.message })); }
  }
  async function follow(key, id) {
    S.jobs[key] = S.jobs[key] || { state: 'running', log: [] };
    for (;;) {
      await new Promise(r => setTimeout(r, 2000));
      let j; try { j = await api('apps/jobs/' + id); } catch { continue; }
      S.jobs[key] = j; render();
      if (j.state !== 'running') {
        toast(j.state === 'done' ? t('ap.done', { app: j.name, v: j.to }) : t('ap.failed', { app: j.name, msg: j.error || '' }));
        if (j.state === 'done') setTimeout(() => { delete S.jobs[key]; }, 1000);
        await load(true);
        return;
      }
    }
  }

  // ---- SSH key ----
  async function keyState() {
    const box = $('#apKeyBox'); if (!box) return;
    if (S.data?.locked) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    $('#apKeyState').textContent = t(S.data?.sshKey ? 'ap.keyOk' : 'ap.keyNone');
    $('#apKeyGen').textContent = t(S.data?.sshKey ? 'ap.keyNew' : 'ap.keyGen');
    if (S.data?.sshKey && S.pub === null) { S.pub = ''; try { S.pub = (await api('apps/sshkey')).publicKey || ''; } catch {} showKey(); }
  }
  function showKey() {
    $('#apKeyRow').classList.toggle('hidden', !S.pub);
    $('#apKeyCmd').textContent = S.pub ? `pct exec CTID -- bash -c "mkdir -p /root/.ssh && echo '${S.pub}' >> /root/.ssh/authorized_keys && chmod 600 /root/.ssh/authorized_keys"` : '';
  }

  // ---- events ----
  document.addEventListener('DOMContentLoaded', () => {});
  const list = () => $('#apList');
  window.addEventListener('load', () => {
    list().addEventListener('click', e => {
      const b = e.target.closest('[data-install]'); if (b) return install(b.dataset.install);
      const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); show(g.dataset.go); }
    });
    list().addEventListener('submit', async e => {
      const f = e.target.closest('.apssh'); if (!f) return;
      e.preventDefault();
      const input = f.querySelector('input'), btn = f.querySelector('button');
      btn.disabled = true;
      try {
        const r = await api('apps/ssh', { host: f.dataset.host, target: input.value.trim() });
        toast(r.test && !r.test.ok ? t('c.error', { msg: r.test.error }) : t('ap.sshSaved'));
        input.blur(); await load();
      } catch (err) { toast(t('c.error', { msg: err.message })); }
      finally { btn.disabled = false; }
    });
    $('#apCheck').onclick = async () => { $('#apCheck').disabled = true; try { await load(true); } finally { $('#apCheck').disabled = false; } };
    $('#apUpdAll').onclick = async () => {
      const todo = S.data.hosts.flatMap(h => h.apps).filter(a => a.update && a.canInstall && !running(a.key));
      if (!todo.length || !confirm(t('ap.confirmAll', { n: todo.length }))) return;
      for (const a of todo) await install(a.key, false);
    };
    $('#apKeyGen').onclick = async () => {
      if (S.data?.sshKey && !confirm(t('ap.keyNew') + '?')) return;
      try { S.pub = (await api('apps/sshkey', {})).publicKey || ''; showKey(); await load(); } catch (e) { toast(t('c.error', { msg: e.message })); }
    };
    $('#apKeyCopy').onclick = () => navigator.clipboard?.writeText($('#apKeyCmd').textContent).then(() => toast(t('set.copied')), () => {});
  });

  window.LxcApps = {
    show() { render(); load(); },
    render,
    // first look in the background (menu badge), then every 30 minutes
    start() { load(); setInterval(() => { if (!document.hidden && !Object.values(S.jobs).some(j => j.state === 'running')) load(); }, 30 * 60e3); },
    // after the settings are saved: tell where newly added services run
    async afterSave() {
      const before = S.known || new Set();
      await load();
      if (!S.data) return;
      const msgs = [];
      for (const h of S.data.hosts) for (const a of h.apps) if (!a.error && !before.has(`${a.key}@native`)) msgs.push(t('ap.found', { app: a.name, host: h.host }));
      for (const a of S.data.docker) if (!before.has(`${a.key}@docker`)) msgs.push(t('ap.foundDocker', { app: a.name, c: a.container || 'Docker' }));
      S.known = new Set(allKeys(S.data));
      if (msgs.length) setTimeout(() => toast(msgs.join(' · ')), 2800);
    },
  };
})();
