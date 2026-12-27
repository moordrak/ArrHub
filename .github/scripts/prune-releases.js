// Keeps the newest ArrHub versions on GitHub and deletes the older ones: the GitHub release and its GHCR image.
// Git tags stay, because the workflow uses them to know which versions were already released.
//
//   node .github/scripts/prune-releases.js [--dry-run]
//
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY, IMAGE_NAME, KEEP (default 5), CURRENT (version just released, optional)
'use strict';

const { GITHUB_TOKEN, GITHUB_REPOSITORY, IMAGE_NAME = 'arrhub', CURRENT = '' } = process.env;
const KEEP = Number(process.env.KEEP || 5);
const DRY = process.argv.includes('--dry-run');
const API = 'https://api.github.com';
const OWNER = GITHUB_REPOSITORY.split('/')[0].toLowerCase();
const PACKAGE = `/users/${OWNER}/packages/container/${IMAGE_NAME}/versions`;
const MANIFESTS = ['application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json'].join(', ');

const parse = v => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number) || null;
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function request(url, options = {}) {
  const r = await fetch(url, options);
  if (!r.ok && !(options.method === 'DELETE' && r.status === 404)) {
    throw new Error(`${options.method || 'GET'} ${url}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  }
  return r;
}
const api = (path, method = 'GET') => request(API + path, {
  method,
  headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ArrHub' },
});
async function list(path) {
  const out = [];
  for (let page = 1; ; page++) {
    const items = await (await api(`${path}?per_page=100&page=${page}`)).json();
    out.push(...items);
    if (items.length < 100) return out;
  }
}

// Digests of the per-platform images and attestations inside a multi-arch image; GHCR lists them as untagged versions
async function registry() {
  const basic = Buffer.from(`${OWNER}:${GITHUB_TOKEN}`).toString('base64');
  const { token } = await (await request(`https://ghcr.io/token?service=ghcr.io&scope=repository:${OWNER}/${IMAGE_NAME}:pull`, { headers: { Authorization: `Basic ${basic}` } })).json();
  return async digest => {
    const r = await request(`https://ghcr.io/v2/${OWNER}/${IMAGE_NAME}/manifests/${digest}`, { headers: { Authorization: `Bearer ${token}`, Accept: MANIFESTS } });
    return ((await r.json()).manifests || []).map(m => m.digest);
  };
}

async function main() {
  if (!Number.isInteger(KEEP) || KEEP < 1) throw new Error(`KEEP must be a positive number, got "${process.env.KEEP}"`);

  const releases = (await list(`/repos/${GITHUB_REPOSITORY}/releases`)).filter(r => !r.draft && parse(r.tag_name));
  releases.sort((a, b) => compare(parse(b.tag_name), parse(a.tag_name)));
  const kept = releases.slice(0, KEEP);
  console.log(`Keeping: ${kept.map(r => r.tag_name).join(', ')}`);
  if (releases.length < KEEP) return console.log('Nothing to delete.');
  if (CURRENT && !kept.some(r => r.tag_name === `v${CURRENT}`)) return console.log(`v${CURRENT} is not one of the newest ${KEEP} versions, nothing is deleted.`);
  const oldest = parse(kept[KEEP - 1].tag_name);
  const oldReleases = releases.slice(KEEP);

  // An image goes only when every version tag on it is older than the oldest kept version
  const images = await list(PACKAGE);
  const tagsOf = i => i.metadata?.container?.tags || [];
  const isOld = i => {
    const tags = tagsOf(i), versions = tags.map(parse).filter(Boolean);
    return versions.length > 0 && versions.every(v => compare(v, oldest) < 0) && !tags.includes('latest') && !tags.includes('edge');
  };
  const tagged = images.filter(i => tagsOf(i).length);
  const oldImages = tagged.filter(isOld);

  // Everything is read before the first delete, so a failed read deletes nothing
  const children = await registry();
  const used = new Set();
  for (const i of tagged.filter(i => !isOld(i))) for (const d of await children(i.name)) used.add(d);
  const byDigest = new Map(images.map(i => [i.name, i]));
  const jobs = oldReleases.map(r => ({ label: `release ${r.tag_name}`, path: `/repos/${GITHUB_REPOSITORY}/releases/${r.id}` }));
  const planned = new Set();
  for (const i of oldImages) {
    // Parts first, and the tagged image only when all of them are gone: otherwise the next run could not find the rest
    const image = tagsOf(i)[0];
    for (const d of await children(i.name)) {
      const part = byDigest.get(d);
      if (!part || tagsOf(part).length || used.has(d) || planned.has(d)) continue;
      planned.add(d);
      jobs.push({ image, label: `image part ${d.slice(0, 19)} of ${image}`, path: `${PACKAGE}/${part.id}` });
    }
    jobs.push({ image, label: `image ${tagsOf(i).join(', ')}`, path: `${PACKAGE}/${i.id}` });
  }
  console.log(`${releases.length} releases, ${tagged.length} tagged and ${images.length - tagged.length} untagged images.`);
  console.log(`${DRY ? 'Would delete' : 'Deleting'} ${oldReleases.length} releases, ${oldImages.length} images and ${planned.size} image parts.`);

  let failed = 0;
  const incomplete = new Set();   // images with a part that could not be deleted
  for (const j of jobs) {
    if (DRY) { console.log(`  ${j.label}`); continue; }
    if (incomplete.has(j.image)) { failed++; console.log(`  skipped ${j.label}`); continue; }
    try { await api(j.path, 'DELETE'); console.log(`  deleted ${j.label}`); }
    catch (e) { failed++; if (j.image) incomplete.add(j.image); console.log(`::warning::${j.label}: ${e.message}`); }
    await sleep(1000);   // GitHub limits how fast things may be changed
  }
  if (failed) throw new Error(`${failed} of ${jobs.length} could not be deleted; the next release tries again.`);
}

main().catch(e => { console.error(`::error::${e.message}`); process.exit(1); });
