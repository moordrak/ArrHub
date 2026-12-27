// The Docker servers ArrHub controls. Every request and every job runs "on" one of them (AsyncLocalStorage), so the
// rest of the Docker code just calls dockerApi() and does not need to know which server it is talking to.
'use strict';

const { AsyncLocalStorage } = require('async_hooks');
const config = require('../config');
const { T } = require('../i18n');

const store = new AsyncLocalStorage();
const hosts = () => config.dockerHosts();
// the server of the running request or job; outside of one, the first server
function currentId() { return store.getStore() || hosts()[0]?.id || config.DOCKER_MAIN; }
// {} when it was removed from Settings while a job was running
function current() { return hosts().find(h => h.id === currentId()) || {}; }
function runOn(id, fn) {
  if (id && !hosts().some(h => h.id === id)) throw Object.assign(new Error(T('dockerNoHost')), { status: 404 });
  return store.run(id || currentId(), fn);
}

// state that is kept separately for every server
function perHost(make) {
  const all = new Map();
  return () => { const id = currentId(); if (!all.has(id)) all.set(id, make()); return all.get(id); };
}

module.exports = { hosts, current, currentId, runOn, perHost };
