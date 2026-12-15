/* 小宝纸尿裤管家 PWA V1.3.0 stable release — cache ONLY app shell, never cached user data. */
'use strict';
const CACHE_NAME = 'xiaobao-shell-v1.3.0-r4.3.1';
const CACHE_PREFIX = 'xiaobao-shell-';
const SHELL = ['./index.html','./pwa.js','./m1-controller.js',
  './formal-controller.js','./growth.js','./manifest.webmanifest',
  './outbox-contract.js','./idb-outbox.js',
  './maternal-health-client.js','./maternal-health-operations.js',
  './maternal-weight.js','./maternal-constipation.js',
  './maternal-supplements-model.js','./maternal-supplements.js','./maternal-supplement-management.js',
  './icons/icon-192.png','./icons/icon-512.png','./icons/icon-maskable-512.png',
  './t12/recovery.js','./t12/content/bundled.json','./t12/product.js','./icons/apple-touch-icon.png','./icons/icon.svg'];
const SHELL_URLS = SHELL.map(path => new URL(path, self.registration.scope).href);
const INDEX_URL = new URL('./index.html',self.registration.scope).href;
const VERSION_URL = new URL('./version.json',self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // An incomplete deployment must not activate a broken offline version.
    await cache.addAll(SHELL_URLS.map(url => new Request(url,{cache:'reload'})));
    for (const [file, expected] of [["index.html","56feadb7288a9587b7b5a5628c2ee110ec636d38fc0a1f68f044097692135d1a"],["t12/product.js","f862288b055154cdfd7ce10b2a2f1e327a18a587a2450a4e7656fea1de1d42bc"],["maternal-weight.js","533cc58f9c0fd60d11d1b8392b8f8b49efca27e7e90a07d01f97bdadc2d1e9a6"]]) {
      const response = await cache.match(new URL(file,self.registration.scope).href);
      const digest = response && await crypto.subtle.digest('SHA-256',await response.arrayBuffer());
      if (!digest || Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('') !== expected)
        throw Error('R4.3.1 app sources are not ready');
    }
    const index = await cache.match(INDEX_URL);
    if (!index || !(await index.text()).includes('id="xbReleaseVersion">V1.3.0 R4.3.1</small>')) throw Error('R4.3.1 app shell is not ready');
    for (const [file, marker] of [['t12/recovery.js','data-t12-product'],['formal-controller.js','t12-profile']]) {
      const response = await cache.match(new URL(file,self.registration.scope).href);
      if (!response || !(await response.text()).includes(marker)) throw Error('R4.2 app sources are not ready');
    }
  })());
  // No automatic skipWaiting: changes become active only on user's request.
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if(event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if(req.method !== 'GET')return;
  const url = new URL(req.url);
  if(url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope))return;
  // Never serve version checks from cache or intercept JSON backup downloads.
  if(url.href.split('?')[0] === VERSION_URL) return;
  if(req.mode === 'navigate') {
    const allowed = new URL('./',self.registration.scope).pathname;
    if(url.pathname !== allowed && url.pathname !== new URL(INDEX_URL).pathname)return;
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match(INDEX_URL)) || fetch(req);
    })());
    return;
  }
  const resource = new URL(url.pathname,url.origin).href;
  if(!SHELL_URLS.includes(resource))return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(resource)) || fetch(req);
  })());
});
