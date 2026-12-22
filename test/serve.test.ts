import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { app, type Kept } from '../src/serve.ts'
import type { Judge } from '../src/check.ts'
import type { Link, Trails } from '../src/trail.ts'
import type { Graph } from '../web/search.js'

const node = (title: string, year: number) => ({ title, kind: 'event' as const, year, end: year, about: '', aka: [] })
const edge = (from: number, to: number) => ({ from, to, weakens: false, evidence: [{ article: 0, quote: 'q', how: 'h', strength: 2, relation: 'caused' }] })
const small: Graph = { nodes: [node('A "quoted" <b>', 1), node('B', 2), node('C', 3), node('Lone', 4), node('Lone too', 5)], edges: [edge(0, 1), edge(1, 2)], articles: [['T', 1]] }
const place = (title: string) => ({ title, kind: 'event' as const, year: 4, end: 4, about: '' })
const link: Link = { id: 7, cause: 'Lone', effect: 'Lone too', relation: 'caused', article: 'T', quote: 'Lone led to Lone too.', checked: false }
const settled: unknown[] = []
const trails: Trails = {
  size: { concepts: 2, leads: 1 }, field: new Int16Array([1, 2, 3, 4, 5, 6]), star: k => (k === 1 ? place('Lone') : undefined), find: () => [place('Lone')], named: t => (/^lone( too)?$/.test(t) ? place(t) : undefined), about: t => (t.startsWith('Lone') ? place(t) : undefined), recall() {}, learn() {},
  beside: (of, back) => ({ stops: [place(of), place('Lone')], links: back ? [link] : [] }), link: id => (id === 7 ? link : undefined), settle: (...a) => { settled.push(a) }, trails: (from, to) => [{ stops: [place(from), place(to)], links: [link] }],
}
const judge: Judge = async links => ({ links: links.map(l => ({ id: l.id, holds: true, why: 'ok', how: 'by itself' })), facts: [] }), kept: Kept = { links: [], facts: {}, torn: [] }

let base = '', server: ReturnType<typeof app>
before(async () => { server = app({ graph: small, trails, judge, kept, checksPerDay: 1, publicUrl: 'https://clews.app' }); await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
after(() => { server.close() })
const post = (path: string, body: unknown, headers = {}) => fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

test('a chain has its own page, with a headline and share card, and titles cannot inject markup', async () => {
  const html = await (await fetch(`${base}/a-quoted-b/c/2`)).text()
  assert.match(html, /<title>A &#34;quoted&#34; &#60;b&#62; led to C in 2 steps · Clews<\/title>/)
  assert.match(html, /og:image" content="https:\/\/clews\.app\/card\/a-quoted-b\/c\/2\.png"/)
  assert.match(html, /<base href="\/">/)
  const card = await fetch(`${base}/card/a-quoted-b/c/2.png`)
  assert.equal(card.headers.get('content-type'), 'image/png')
  assert.deepEqual([...new Uint8Array(await card.arrayBuffer()).slice(1, 4)], [80, 78, 71])
})

test('search engines are told where the good cases are, and which address is the real one', async () => {
  const quiz = app({ graph: small, cases: [{ path: ['B', 'C'], carry: [], whole: 4, surprise: 3, tale: 'B, then C.' }, { path: ['B', 'Gone'], carry: [], whole: 4, surprise: 3, tale: '' }], publicUrl: 'https://clews.app' }); await new Promise<void>(r => quiz.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(quiz.address() as AddressInfo).port}`, text = async (p: string) => (await fetch(at + p)).text()
  assert.match(await text('/robots.txt'), /Sitemap: https:\/\/clews\.app\/sitemap\.xml/)
  assert.deepEqual([...(await text('/sitemap.xml')).matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]), ['https://clews.app/', 'https://clews.app/b/c'])
  for (const [p, own] of [['/b/c/1', '/b/c'], ['/c/b', '/b/c'], ['/b/c/pull', '/b/c'], ['/', '/']]) assert.ok((await text(p!)).includes(`rel="canonical" href="https://clews.app${own}"`), p)
  assert.ok(!(await text('/nope/c')).includes('canonical')); quiz.close()
})

test('unknown pages, files and escapes from the web folder are 404', async () => {
  for (const p of ['/nope/c', '/a/b/c/d', '/card/nope/c.png', '/missing.js', '/..%2fpackage.json', '/..%5cpackage.json', '/api/none', '/read/serve.js', '/read/llm.js']) assert.equal((await fetch(base + p)).status, 404, p)
  assert.equal((await fetch(`${base}/%E0%A4%A`)).status, 400)
})

test('the graph is compressed and revalidated', async () => {
  const res = await fetch(`${base}/graph.json`, { headers: { 'Accept-Encoding': 'br' } })
  assert.equal(res.headers.get('content-encoding'), 'br')
  assert.equal((await res.json() as Graph).nodes.length, 5)
  assert.equal((await fetch(`${base}/graph.json`, { headers: { 'If-None-Match': res.headers.get('etag')! } })).status, 304)
})

test('the map comes first, and the sentences in parts that may be kept as long as the graph is the same', async () => {
  const res = await fetch(`${base}/map.json`), map = await res.json() as { of: string; titles: string[] }
  assert.equal(map.titles.length, 5); assert.equal((await fetch(`${base}/map.json`, { headers: { 'If-None-Match': res.headers.get('etag')! } })).status, 304)
  const html = await (await fetch(`${base}/b/c`)).text(), parts = [...html.matchAll(/href="(words\/[^"]+)"/g)].map(m => m[1]!)
  assert.ok(parts.length > 0 && !html.includes('href="graph.json"'))
  const got = await Promise.all(parts.map(p => fetch(`${base}/${p}`))); assert.ok(got.every(g => /immutable/.test(g.headers.get('cache-control')!)))
  assert.deepEqual((Object.assign({}, ...await Promise.all(got.map(g => g.json()))) as any).B.links.C, [['q', 'h']])
  assert.equal((await fetch(`${base}/words/older/3.json`)).headers.get('cache-control'), 'no-store')
  for (const p of ['128', '-1', 'x']) assert.equal((await fetch(`${base}/words/${map.of}/${p}.json`)).status, 404)
})

test('leads can be searched and checked, only from our own page and within the daily limit', async () => {
  assert.equal((await (await fetch(`${base}/api/find?q=lo`)).json() as any)[0].title, 'Lone')
  assert.equal((await post('trails', { from: 'Lone', to: 'Lone too' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal((await post('trails', { from: 'Lone' })).status, 400)
  assert.equal((await post('trails', { from: 'x'.repeat(70_000), to: 'y' })).status, 413)
  assert.equal((await (await post('trails', { from: 'Lone', to: 'Lone too', not: ['x', 1.5, null], facts: [{ title: 1 }] })).json() as any)[0].links[0].id, 7)
  assert.deepEqual((await (await post('check', { ids: [7, 99, 'x'], places: [] })).json() as any).links, [{ id: 7, holds: true, why: 'ok', how: 'by itself' }])
  assert.deepEqual([settled, kept.links.length], [[[7, true, 'by itself']], 1])
  assert.equal((await post('check', { ids: [7] })).status, 429)
})

test('every point in the space can be drawn and named', async () => {
  const res = await fetch(`${base}/field.bin`)
  assert.deepEqual([...new Int16Array(await res.arrayBuffer())], [1, 2, 3, 4, 5, 6])
  assert.equal((await (await fetch(`${base}/api/star?k=1`)).json() as any).title, 'Lone')
  for (const k of ['7', '-1', 'x', '']) assert.equal((await fetch(`${base}/api/star?k=${k}`)).status, 404, k)
})

test('one visitor cannot use up the day, and an IPv6 visitor cannot change address to get round it', async t => {
  const one = app({ graph: small, trails, judge, kept: { links: [], facts: {}, torn: [] }, checksPerDay: 100, checksPerVisitor: 2, visitorHeader: 'cf-connecting-ip' })
  await new Promise<void>(r => one.listen(0, '127.0.0.1', r)); t.after(() => { one.closeAllConnections(); one.close() })
  const ask = async (ip: string, body: unknown = { ids: [7] }) => (await fetch(`http://127.0.0.1:${(one.address() as AddressInfo).port}/api/check`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify(body) })).status
  assert.deepEqual([await ask('1.2.3.4'), await ask('1.2.3.4'), await ask('1.2.3.4'), await ask('1.2.3.5')], [200, 200, 429, 200])
  assert.deepEqual([await ask('2001:db8:1:2::1'), await ask('2001:db8:1:2:9::'), await ask('2001:0db8:1:2:ffff::7'), await ask('2001:db8:1:3::1')], [200, 200, 429, 200])
  // Placing concepts costs the operator too, so it counts even without links. What costs nothing is never refused.
  assert.deepEqual([await ask('5.5.5.5', { places: ['Lone star'] }), await ask('5.5.5.5', { ids: [7] }), await ask('5.5.5.5', { places: ['Lone star'] }), await ask('5.5.5.5', { ids: [99], places: ['Lone'] })], [200, 200, 429, 200])

})

test('an unchecked case has an address that asks rather than claims', async () => {
  const res = await fetch(`${base}/lone/lone-too`)
  assert.equal(res.status, 200)
  assert.match(await res.text(), /<title>Did lone lead to lone too\? · Clews</)
})

test('the page gets the shared modules as plain scripts, and may call a model on another host but not run its scripts', async () => {
  for (const m of ['browser', 'check', 'extract', 'graph', 'model']) {
    const res = await fetch(`${base}/read/${m}.js`), code = await res.text()
    assert.match(res.headers.get('content-type')!, /javascript/)
    assert.doesNotMatch(code, /\.ts'|from 'node:|: string/)
    for (const [, path] of code.matchAll(/from '([^']+)'/g)) assert.equal((await fetch(new URL(path!, `${base}/read/`))).status, 200, path)
  }
  const csp = (await fetch(base)).headers.get('content-security-policy')!
  assert.match(csp, /default-src 'self'; connect-src 'self' https: http:\/\/localhost:\*/)
  assert.doesNotMatch(csp, /script-src/)
})

test('plain http is sent to the secure address', async () => {
  const res = await fetch(`${base}/a/b?x=1`, { headers: { 'X-Forwarded-Proto': 'http' }, redirect: 'manual' })
  assert.deepEqual([res.status, res.headers.get('location')], [301, 'https://clews.app/a/b?x=1'])
  assert.match((await fetch(base)).headers.get('strict-transport-security')!, /max-age/)
})

test('without leads the server only answers from its graph', async () => {
  const fixed = app({ graph: small }); await new Promise<void>(r => fixed.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(fixed.address() as AddressInfo).port}`
  assert.match(await (await fetch(at)).text(), /clews-server" content="fixed"/)
  assert.equal((await fetch(`${at}/api/find?q=a`)).status, 503)
  fixed.close()
})

test('scripts have the release in their address and may be kept for ever; without it nobody may keep them', async () => {
  const at = /src="(v\/[\w-]+)\/app\.js"/.exec(await (await fetch(base)).text())![1]!
  for (const f of ['app.js', 'style.css', 'world.js', 'read/browser.js', 'fonts/familjen-latin.woff2']) {
    const res = await fetch(`${base}/${at}/${f}`)
    assert.equal(res.status, 200, f)
    assert.match(res.headers.get('cache-control')!, /immutable/)
  }
  assert.equal((await fetch(`${base}/app.js`)).headers.get('cache-control'), 'private, no-cache')
  assert.equal((await fetch(`${base}/${at}/..%2f..%2fpackage.json`)).status, 404)
})

test('three.js comes with the page, old links to the views still work, and every browser gets an icon it can read', async () => {
  const html = await (await fetch(base)).text(), script = /href="(v\/[\w-]+\/vendor\/three\.js)"/.exec(html)![1]!
  assert.equal((await fetch(`${base}/${script}`)).status, 200)
  assert.equal((await fetch(`${base}/see`, { redirect: 'manual' })).headers.get('location'), '/')
  const icon = await fetch(`${base}/favicon.ico`)
  assert.equal(icon.headers.get('content-type'), 'image/x-icon'); assert.deepEqual([...new Uint8Array(await icon.arrayBuffer()).slice(0, 6)], [0, 0, 1, 0, 3, 0])
})

test('one thing alone has an address of its own, and its links can be asked for', async () => {
  for (const [p, title] of [['/before/c', 'What led to C?'], ['/after/a-quoted-b', 'What came of A &#34;quoted&#34; &#60;b&#62;?'], ['/before/lone', 'What led to Lone?']]) {
    const html = await (await fetch(base + p)).text(); assert.ok(html.includes(`<title>${title} · Clews</title>`), p); assert.ok(html.includes(`<body class="hunting ${p!.split('/')[1]}">`)); assert.ok(html.includes(`rel="canonical" href="https://clews.app${p}"`))
  }
  assert.equal((await fetch(`${base}/before/nope`)).status, 404)
  assert.equal((await (await post('beside', { of: 'Lone too', back: true })).json() as any).links[0].id, 7)
  assert.equal((await post('beside', { of: 3 })).status, 400); assert.equal((await post('beside', { of: 'Lone' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
})
