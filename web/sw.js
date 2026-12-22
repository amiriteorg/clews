// Works offline: the newest copy when there is a connection, the last one seen when there isn't. The quotes of cases
// already read are kept as well.
const CACHE = 'clews-11', SHELL = ['/', '/app.js', '/search.js', '/map.js', '/hunt.js', '/world.js', '/ball.js', '/spread.js', '/pictures.js', '/share.js', '/cases.json', '/vendor/three.js', '/own.js', '/style.css', '/map.json', '/icon.svg', '/ball.svg', '/fonts/familjen-latin.woff2', '/fonts/familjen-latin-ext.woff2']
addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(p => new Request(p, { cache: 'no-cache' })))).then(() => skipWaiting())))
addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => clients.claim())))
addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || /^\/(api|card)\//.test(url.pathname)) return
  // Every chain's address is the same page, and every release of a script is the same script.
  const key = e.request.mode === 'navigate' ? '/' : url.pathname.replace(/^\/v\/[\w-]+(?=\/)/, '').replace(/^\/words\/[\w-]+(?=\/)/, '/words')
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok && (SHELL.includes(key) || key === '/graph.json' || key.startsWith('/words/')) && (key !== '/' || url.pathname === '/')) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(key, copy))) }
    return res
  }).catch(async () => (await caches.match(key)) ?? Response.error()))
})
