import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {createHash, webcrypto} from 'node:crypto';
import {buildSite, serviceWorkerSource} from '../scripts/build.mjs';
import {publicResourceFiles} from '../scripts/stage-resource-explorer.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'vedaris-build-'));
  for (const path of ['src', 'assets/fonts', 'data/imports/validated', 'resources']) await mkdir(join(root, path), {recursive: true});
  const files = {
    'resources/index.html': '<html><head><title>Resource library</title></head><body><h1>Resource library</h1></body></html>',
    'resources/explorer.css': 'body {color: green}',
    'resources/explorer.mjs': 'export const publicLibrary = true;',
    'resources/catalog.json': JSON.stringify({schemaVersion: 1, project: 'fixture', items: []}),
    'resources/sources.json': 'PRIVATE CONFIG MUST NOT SHIP',
    'resources/.cache.json': 'PRIVATE CACHE MUST NOT SHIP',
    'src/core.js': 'export const answer = 42;\n',
    'assets/app.js': "import {answer} from '../src/core.js'; export const archiveUrl = new URL('../data/archive.json', import.meta.url); console.log(answer);\n",
    'assets/style.css': '@font-face {font-family: Demo;src:url(./fonts/demo.woff2)}\n',
    'assets/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'assets/fonts/demo.woff2': 'test font bytes',
    'assets/fonts/LICENSE.txt': 'Test font notice',
    'data/archive.json': JSON.stringify({version: 1, checkedAt: '2026-11-11', sources: [], papers: []}),
    'data/imports/validated/unpublished.json': 'THIS MUST NOT SHIP',
    'index.html': '<!doctype html><html><head><link rel="icon" href="assets/icon.svg"><link rel="stylesheet" href="assets/style.css"><link rel="manifest" href="manifest.webmanifest"><script type="module" src="assets/app.js"></script></head><body></body></html>',
    'manifest.webmanifest': JSON.stringify({name: 'Vedaris', start_url: './', icons: [{src: 'assets/icon.svg', type: 'image/svg+xml', sizes: 'any'}]}),
    '_headers': '/*\n  X-Content-Type-Options: nosniff\n',
    '404.html': '<html><head><link rel="stylesheet" href="assets/style.css"></head><body><h1>Not found</h1><a href="./">Home</a></body></html>',
  };
  for (const file of publicResourceFiles) if (!Object.hasOwn(files, 'resources/' + file)) {
    files['resources/' + file] = file === 'offline-worker.js'
      ? await readFile(new URL('../resources/offline-worker.js', import.meta.url), 'utf8') : 'export const fixture = true;';
  }
  for (const [path, content] of Object.entries(files)) await writeFile(join(root, path), content);
  return root;
}

test('build emits deterministic versioned assets and excludes unpublished input', async () => {
  const root = await fixture();
  try {
    const first = await buildSite(root);
    const second = await buildSite(root);
    assert.deepEqual(second, first);
    const index = await readFile(join(root, 'dist/index.html'), 'utf8');
    assert.match(index, new RegExp(`src="${first.release}/assets/app.js"`));
    assert.match(index, new RegExp(`href="${first.release}/manifest.webmanifest"`));
    assert.equal(await readFile(join(root, `dist/${first.release}/index.html`), 'utf8'), index);
    assert.deepEqual(await readdir(join(root, 'dist')), ['404.html', '_headers', 'app-version.json', 'build-info.json', 'index.html', 'manifest.webmanifest', 'releases', 'resources', 'sw.js']);
    assert.ok(Object.keys(first.files).every(path => !path.includes('imports/') && !path.includes('tests/') && !path.endsWith('sources.json') && !path.includes('.cache')));
    assert.deepEqual(await readdir(join(root, 'dist/resources')), [...publicResourceFiles].sort());
    const libraryWorker = await readFile(join(root, 'dist/resources/offline-worker.js'), 'utf8');
    assert.ok(!libraryWorker.includes('/* RESOURCE_SHELL_MANIFEST */ []'), 'The independent library worker receives its verified shell inventory');
    assert.equal(await readFile(join(root, `dist/${first.release}/resources/offline-worker.js`), 'utf8'), libraryWorker);
    assert.ok(first.precachePaths.every(path => !path.includes('/resources/')), 'The optional library does not expand mandatory offline installation');
    assert.equal(await readFile(join(root, `dist/${first.release}/assets/fonts/LICENSE.txt`), 'utf8'), 'Test font notice');
    const appUrl = new URL(`${first.release}/assets/app.js`, 'https://example.org/app/');
    assert.equal(new URL('../data/archive.json', appUrl).pathname, `/app/${first.release}/data/archive.json`);
    const releaseManifest = JSON.parse(await readFile(join(root, `dist/${first.release}/manifest.webmanifest`), 'utf8'));
    assert.equal(new URL(releaseManifest.start_url, new URL(`${first.release}/manifest.webmanifest`, 'https://example.org/app/')).href, 'https://example.org/app/');
    for (const [path, expected] of Object.entries(first.files)) assert.equal(hash(await readFile(join(root, 'dist', path))), expected, path);
    const physicalFiles = new Map(await Promise.all(Object.keys(first.files).filter(path => path.startsWith(`${first.release}/`)).map(async path => [path, await readFile(join(root, 'dist', path))])));
    const builtWorker = workerHarness({version: first.version, sourceCode: await readFile(join(root, 'dist/sw.js'), 'utf8'), contents: physicalFiles});
    await builtWorker.lifecycle('install');
    assert.equal(builtWorker.stores.get(builtWorker.cacheName).size, first.precacheFiles);
    assert.ok(builtWorker.fetches.some(request => new URL(request.url).pathname.endsWith(`/${first.release}/`)));
    assert.ok(builtWorker.fetches.every(request => !new URL(request.url).pathname.endsWith('.html')));
    assert.equal(await (await builtWorker.request('', {mode: 'navigate'})).text(), index);
    const headers = await readFile(join(root, 'dist/_headers'), 'utf8');
    assert.match(headers, /X-Content-Type-Options: nosniff/);
    assert.match(headers, /\/releases\/\*\n  Cache-Control: public, max-age=31536000, immutable/);
    for (const path of ['/', '/index.html', '/sw.js', '/manifest.webmanifest']) assert.ok(headers.includes(`${path}\n  Cache-Control: no-cache`));
    const notFound = await readFile(join(root, 'dist/404.html'), 'utf8');
    assert.ok(notFound.includes(`href="/${first.release}/assets/style.css"`));
    assert.match(notFound, /href="\/">Home/);
    await writeFile(join(root, 'src/core.js'), 'export const answer = 43;\n');
    const third = await buildSite(root);
    assert.notEqual(third.version, first.version);
    assert.ok(Object.keys(third.files).every(path => !path.startsWith(first.release)));
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('oversized public assets fail before replacing the last valid build', async () => {
  const root = await fixture();
  try {
    const before = await buildSite(root);
    await writeFile(join(root, 'assets/oversized.bin'), Buffer.alloc(5 * 1024 * 1024 + 1));
    await assert.rejects(buildSite(root), /5 MiB budget/);
    assert.equal(JSON.parse(await readFile(join(root, 'dist/build-info.json'), 'utf8')).version, before.version);
  } finally { await rm(root, {recursive: true, force: true}); }
});

function workerHarness({incumbent = null, scope = 'https://example.org/app/', version = 'release-a', networkFailure = null, sourceCode, contents, precache} = {}) {
  const shell = `releases/${version}/`;
  contents ??= new Map([
    [`${shell}index.html`, '<html>release A</html>'],
    [`releases/${version}/assets/app.js`, 'export const version = "A";'],
    [`releases/${version}/data/archive.json`, '{"papers":[]}'],
  ]);
  const files = Object.fromEntries([...contents].map(([path, value]) => [path.endsWith('/index.html') ? path.slice(0, -'index.html'.length) : path, hash(value)]));
  const network = new Map([...contents].map(([path, value]) => [new URL(path, scope).href, value]));
  const stores = new Map();
  const handlers = {};
  const fetches = [];
  const controls = {networkFailure, skipWaiting: 0, claim: 0};
  let safe=true;
  const client={id:'window-1',url:scope,postMessage(data,ports){ports[0].postMessage({type:'APP_UPDATE_SAFETY',nonce:data.nonce,safe});}};
  const caches = {
    async open(name) {
      if (controls.storageUnavailable) throw new Error("storage unavailable");
      if (!stores.has(name)) stores.set(name, new Map());
      const values = stores.get(name);
      return {
        async match(key) { return values.get(typeof key === 'string' ? key : key.url)?.clone(); },
        async put(key, value) { values.set(typeof key === 'string' ? key : key.url, value.clone()); },
        async keys() { return [...values.keys()].map(url => new Request(url)); },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };
  const context = {
    self: {registration: {scope, active: incumbent}, addEventListener(type, callback) {const previous=handlers[type];handlers[type]=event=>{previous?.(event);callback(event);}; }, skipWaiting() { controls.skipWaiting++; }, clients: {claim() { controls.claim++; },async matchAll(){return [client];}}},
    caches, URL, Request, Response, MessageChannel, setTimeout, clearTimeout, crypto: webcrypto,
    async fetch(request) {
      fetches.push(request);
      if (controls.networkFailure === 'offline') throw new Error('offline');
      if (controls.networkFailure === '404') return new Response('not found', {status: 404});
      if (controls.networkFailure === 'mismatch') return new Response('<html>wrong deployment fallback</html>');
      const url = new URL(request.url);
      // Cloudflare Pages canonicalizes index.html and .html before serving file bytes.
      if (url.pathname.endsWith('.html')) {
        if (request.redirect === 'error') throw new TypeError('Pages canonical redirect rejected');
        url.pathname = url.pathname.endsWith('/index.html') ? url.pathname.slice(0, -'index.html'.length) : url.pathname.slice(0, -'.html'.length);
        return Response.redirect(url.href, 308);
      }
      const physicalUrl = url.pathname.endsWith('/') ? `${request.url}index.html` : request.url;
      if (!network.has(physicalUrl)) return new Response('missing', {status: 404});
      return new Response(network.get(physicalUrl));
    },
  };
  vm.runInNewContext(sourceCode ?? serviceWorkerSource({version, files, shell, precache}), context);
  async function lifecycle(type) { let promise; handlers[type]({waitUntil(value) { promise = value; }}); return promise; }
  function request(path, {mode = 'cors', method = 'GET'} = {}) {
    let response;
    handlers.fetch({request: {url: new URL(path, scope).href, method, mode}, respondWith(value) { response = value; }});
    return response;
  }
  async function message(data){let reply;const pending=[];handlers.message({source:client,data,ports:[{postMessage(value){reply=value;}}],waitUntil(value){pending.push(value);}});await Promise.all(pending);return reply;}
  return {stores, controls, fetches, lifecycle, request, message,setSafe(value){safe=value;}, cacheName: `vedaris-static:${scope}:${version}`, shellUrl: new URL(shell, scope).href, scope, version};
}

test('Vedaris activates only a fully cached matching release after all clients are safe',async()=>{
 const worker=workerHarness(),command={type:'ACTIVATE_APP_UPDATE',version:'release-a',nonce:'a'.repeat(32)};
 assert.equal((await worker.message({type:'GET_APP_UPDATE_STATUS'})).ready,false);
 assert.equal((await worker.message(command)).accepted,false);
 await worker.lifecycle('install');worker.setSafe(false);
 assert.equal((await worker.message(command)).accepted,false);assert.equal(worker.controls.skipWaiting,0);
 worker.setSafe(true);assert.equal(await worker.message({...command,version:'release-b'}),undefined);
 assert.equal((await worker.message(command)).accepted,true);assert.equal(worker.controls.skipWaiting,1);
 assert.equal(worker.request('app-version.json'),undefined);
});

test('large paper assets are fetched on demand, verified, then available offline', async () => {
  const shell='releases/release-a/', paper=shell+'data/content/2022-p1.json';
  const worker=workerHarness({contents:new Map([[shell+'index.html','<html>app</html>'],[paper,'{"reviewed":true}']]),precache:[shell]});
  await worker.lifecycle('install');
  assert.equal(worker.fetches.length,1);
  assert.equal(worker.stores.get(worker.cacheName).size,1);
  worker.controls.networkFailure='mismatch';
  await assert.rejects(worker.request(paper),/digest mismatch/);
  assert.equal(worker.stores.get(worker.cacheName).size,1);
  worker.controls.networkFailure=null;
  assert.equal(await (await worker.request(paper)).text(),'{"reviewed":true}');
  worker.controls.networkFailure='offline';
  assert.equal(await (await worker.request(paper)).text(),'{"reviewed":true}');
  assert.equal(worker.stores.get(worker.cacheName).size,2);
});

test('offline upgrades recover verified papers and viewed figures without migrating the whole cache', async () => {
  const shell = 'releases/release-a/', previous = 'a'.repeat(20);
  const paper = 'data/content/2023-p1.json', figure = 'assets/content/2023-p1/q18.png';
  const worker = workerHarness({incumbent: {}, precache: [shell], contents: new Map([
    [shell + 'index.html', 'updated shell'], [shell + paper, 'paper'], [shell + figure, 'figure'],
  ])});
  const oldKey = 'vedaris-static:' + worker.scope + ':' + previous;
  const oldRoot = worker.scope + 'releases/' + previous + '/';
  worker.stores.set(oldKey, new Map([[oldRoot + paper, new Response('paper')], [oldRoot + figure, new Response('figure')]]));
  await worker.lifecycle('install');
  await worker.lifecycle('activate');
  worker.controls.networkFailure = 'offline';
  const current = worker.stores.get(worker.cacheName);
  assert.equal(current.size, 1);
  assert.equal(await (await worker.request(shell + paper)).text(), 'paper');
  assert.equal(current.size, 2);
  assert.equal(await (await worker.request(shell + figure)).text(), 'figure');
  assert.equal(current.size, 3);
  worker.stores.delete(oldKey);
  assert.equal(await (await worker.request(shell + figure)).text(), 'figure');
  assert.equal(worker.fetches.length, 1);
});

test('offline upgrades skip superseded and dashboard-only releases without copying the bank', async () => {
  const shell = 'releases/release-a/', paper = 'data/content/2023-p1.json';
  const figure = 'assets/content/2023-p1/question18.png', catalog = 'data/content/catalog.json';
  const worker = workerHarness({incumbent: {}, precache: [shell, shell + catalog], contents: new Map([
    [shell + 'index.html', 'new'], [shell + catalog, 'catalog'], [shell + paper, 'bank'], [shell + figure, 'diagram'],
  ])});
  const seed = (letter, entries, scope = worker.scope) => {
    const version = letter.repeat(20);
    const name = 'vedaris-static:' + scope + ':' + version;
    const prefix = scope + 'releases/' + version + '/';
    worker.stores.set(name, new Map(entries.map(([path, value]) => [prefix + path, new Response(value)])));
    return name;
  };
  const obsolete = seed('a', [[paper, 'obsolete']]);
  const usable = seed('b', [[paper, 'bank'], [figure, 'diagram']]);
  const dashboard = seed('c', [[catalog, 'catalog'], ['assets/app.js', 'old code']]);
  const waiting = seed('d', [['data/content/2021-p1.json', 'removed paper']]);
  const other = seed('e', [[paper, 'other bank']], 'https://other.example/');
  const nested = seed('f', [[paper, 'different scope']], worker.scope + 'nested/');
  await worker.lifecycle('install');
  const newer = seed('1', [[paper, 'future release']]);
  await worker.lifecycle('activate');
  for (const name of [obsolete, dashboard, waiting]) assert.equal(worker.stores.has(name), false);
  for (const name of [usable, other, nested, newer]) assert.equal(worker.stores.has(name), true);
  const current = worker.stores.get(worker.cacheName);
  assert.equal(current.size, 2);
  worker.controls.networkFailure = 'offline';
  assert.equal(await (await worker.request(shell + paper)).text(), 'bank');
  assert.equal(await (await worker.request(shell + figure)).text(), 'diagram');
  assert.equal(current.size, 4);
  assert.equal(worker.fetches.length, 2);
});

test('unreadable previous caches do not block activation or delete saved data', async () => {
  const worker = workerHarness();
  const names = ['a', 'b'].map(letter => 'vedaris-static:' + worker.scope + ':' + letter.repeat(20));
  for (const name of names) worker.stores.set(name, new Map());
  await worker.lifecycle('install');
  worker.controls.storageUnavailable = true;
  await worker.lifecycle('activate');
  assert.equal(worker.controls.claim, 1);
  assert.ok(names.every(name => worker.stores.has(name)));
  assert.equal(await (await worker.request('', {mode: 'navigate'})).text(), '<html>release A</html>');
});

test('offline upgrades reject changed or missing content, unrelated caches, catalog and code', async () => {
  const shell = 'releases/release-a/', paper = 'data/content/2023-p1.json';
  const paths = [paper, 'assets/content/2023-p1/q18.png', 'assets/app.js', 'data/content/catalog.json'];
  const worker = workerHarness({incumbent: {}, precache: [shell], contents: new Map([
    [shell + 'index.html', 'updated shell'], ...paths.map(path => [shell + path, 'current']),
  ])});
  function seed(scope, version, entries) {
    worker.stores.set('vedaris-static:' + scope + ':' + version, new Map(entries.map(([path, body]) =>
      [worker.scope + 'releases/' + version + '/' + path, new Response(body)])));
  }
  const matching = paths.map(path => [path, 'current']);
  seed(worker.scope, 'a'.repeat(20), [[paper, 'outdated'], ...matching.slice(2)]);
  seed(worker.scope + 'nested/', 'b'.repeat(20), matching);
  await worker.lifecycle('install');
  seed(worker.scope, 'c'.repeat(20), matching); // a newer worker is still installing
  worker.controls.networkFailure = 'offline';
  for (const path of paths) await assert.rejects(worker.request(shell + path), /offline/);
  assert.equal(worker.stores.get(worker.cacheName).size, 1);
  worker.controls.networkFailure = null;
  assert.equal(await (await worker.request(shell + paper)).text(), 'current');
});

test('first install controls the first visit but updates never claim existing tabs, even after cache eviction', async () => {
  for (const incumbent of [null, {state: 'activated'}]) {
    const worker = workerHarness({incumbent});
    await worker.lifecycle('install');
    assert.equal(worker.controls.claim, 0);
    await worker.lifecycle('activate');
    assert.equal(worker.controls.claim, incumbent ? 0 : 1);
    assert.equal(worker.controls.skipWaiting, 0);
  }
});

test('SW verifies an entire release, uses only its own cache and leaves active tabs alone', async () => {
  const worker = workerHarness({incumbent: {state: 'activated'}});
  worker.stores.set('another-app', new Map());
  worker.stores.set('resource-library-shell:/resources/:current', new Map());
  worker.stores.set('vedaris-static:https://example.org/other/:old', new Map());
  worker.stores.set(`vedaris-static:${worker.scope}:old`, new Map());
  await worker.lifecycle('install');
  assert.equal(worker.stores.get(worker.cacheName).size, 3);
  assert.equal(worker.controls.skipWaiting, 0);
  await worker.lifecycle('activate');
  assert.equal(worker.controls.claim, 0);
  assert.ok(worker.stores.has('another-app'));
  assert.ok(worker.stores.has('resource-library-shell:/resources/:current'));
  assert.ok(worker.stores.has('vedaris-static:https://example.org/other/:old'));
  assert.ok(worker.stores.has(`vedaris-static:${worker.scope}:old`));
  const before = worker.fetches.length;
  worker.controls.networkFailure = 'offline';
  const response = await worker.request('', {mode: 'navigate'});
  assert.equal(await response.text(), '<html>release A</html>');
  assert.equal(worker.fetches.length, before);
  assert.equal(await (await worker.request(`releases/${worker.version}/assets/app.js`)).text(), 'export const version = "A";');
  assert.equal(worker.request('releases/release-b/assets/app.js'), undefined);
  assert.equal(worker.request('https://external.example/paper.pdf'), undefined);
  assert.equal(worker.request('missing-page', {mode: 'navigate'}), undefined);
  assert.equal(worker.request('', {method: 'POST'}), undefined);
  assert.equal(worker.request('resources/', {mode: 'navigate'}), undefined);
  assert.equal(worker.request('resources/live.mjs'), undefined);
  assert.equal(worker.request('resources/offline-worker.js'), undefined);
});

test('SW install rejects 404s and HTML deployment fallbacks without leaving a poisoned cache', async () => {
  for (const networkFailure of ['404', 'mismatch']) {
    const worker = workerHarness({networkFailure});
    await assert.rejects(worker.lifecycle('install'), networkFailure === '404' ? /unavailable/ : /digest mismatch/);
    assert.equal(worker.stores.has(worker.cacheName), false);
  }
});

test('SW does not persist failed navigation fallbacks when its cache has been evicted', async () => {
  const worker = workerHarness();
  await worker.lifecycle('install');
  worker.stores.delete(worker.cacheName);
  worker.controls.networkFailure = '404';
  const response = await worker.request('index.html?offline=1', {mode: 'navigate'});
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(worker.stores.get(worker.cacheName).size, 0);
  worker.controls.networkFailure = null;
  const recovered = await worker.request('', {mode: 'navigate'});
  assert.equal(recovered.status, 200);
  assert.equal(worker.stores.get(worker.cacheName).size, 1);
});

test('simultaneous paper requests share verification, release failures and return independent bodies', async () => {
  const worker = workerHarness();
  const path = 'releases/release-a/data/archive.json';
  const burst = () => Array.from({length: 16}, () => worker.request(path));
  worker.controls.networkFailure = 'mismatch';
  const failed = await Promise.allSettled(burst());
  assert.ok(failed.every(item => item.status === 'rejected' && /digest mismatch/.test(item.reason)));
  assert.equal(worker.fetches.length, 1);
  worker.controls.networkFailure = null;
  const responses = await Promise.all(burst());
  const bodies = await Promise.all(responses.map(response => response.text()));
  assert.deepEqual(bodies, Array(16).fill('{"papers":[]}'));
  assert.equal(worker.fetches.length, 2);
});

test('storage failure leaves verified online navigation available', async () => {
  const worker = workerHarness();
  worker.controls.storageUnavailable = true;
  const home = () => worker.request('', {mode: 'navigate'});
  assert.equal(await (await home()).text(), '<html>release A</html>');
  worker.controls.networkFailure = 'mismatch';
  assert.equal((await home()).status, 503);
});

test('failed install stops before scheduling another batch and removes partial data', async () => {
  const contents = new Map(Array.from({length: 20}, (_, i) => ['releases/release-a/paper-' + i, String(i)]));
  const worker = workerHarness({contents, networkFailure: '404'});
  await assert.rejects(worker.lifecycle('install'), /unavailable/);
  assert.equal(worker.fetches.length, 6);
  assert.equal(worker.stores.has(worker.cacheName), false);
});
