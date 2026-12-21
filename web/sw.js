// Works offline: the newest copy when there is a connection, the last one seen when there isn't.
const CACHE = 'clews-7', SHELL = ['/', '/app.js', '/search.js', '/world.js', '/own.js', '/style.css', '/graph.json', '/icon.svg', '/fonts/familjen-latin.woff2', '/fonts/familjen-latin-ext.woff2']
// Kept only once somebody has opened the views.
const VIEWS = ['/see', '/see.js', '/see.css', '/spread.js', '/vendor/three.js']
addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(p => new Request(p, { cache: 'reload' })))).then(() => skipWaiting())))
addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => clients.claim())))
addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || /^\/(api|card)\//.test(url.pathname)) return
  // Every chain's address is the same page, and every release of a script is the same script.
  const key = e.request.mode === 'navigate' && !/^\/see(\.html)?$/.test(url.pathname) ? '/' : url.pathname === '/see.html' ? '/see' : url.pathname.replace(/^\/v\/[\w-]+(?=\/)/, '')
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok && [...SHELL, ...VIEWS].includes(key) && (key !== '/' || url.pathname === '/')) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(key, copy))) }
    return res
  }).catch(async () => (await caches.match(key)) ?? Response.error()))
})
