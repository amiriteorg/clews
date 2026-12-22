import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { readFile, readdir, stat } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { extname, join, normalize, sep } from 'node:path'
import { isIPv6 } from 'node:net'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { brotliCompressSync, constants } from 'node:zlib'
import { withExtra, type Extra } from './browser.ts'
import { cardPng, fanPng } from './card.ts'
import { judgeWith, type Judge } from './check.ts'
import { KINDS } from './extract.ts'
import { openModel } from './meaning.ts'
import { readWith, telling, type Read } from './story.ts'
import { openTrails, type Trails } from './trail.ts'
import { along, answer, chains, type Graph, index, keyOf, onward, type Path, slug, slugs, stops, type Story, strands } from '../web/search.js'
import { PARTS, pack as mapOf, partOf, sentences } from '../web/map.js'

const ROOT = fileURLToPath(new URL('../web/', import.meta.url))
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
}
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Pages may call any https address and this computer, because a visitor's own model can live at either. Scripts only come from here.
  'Content-Security-Policy': "default-src 'self'; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

/** A chain a model has read whole and believed. cases.ts picks them; the page opens with one of them and draws its random cases from them. */
export interface Case extends Story { path: string[] }

/** The part of the pipeline that also runs in the page, for visitors who bring their own model. Nothing else in src/ is served. */
const SHARED = new Set(['browser', 'check', 'extract', 'graph', 'model'])
const shared = async (name: string) => stripTypeScriptTypes(await readFile(new URL(`./${name}.ts`, import.meta.url), 'utf8'))
  .replaceAll(".ts'", ".js'").replaceAll("'../web/search.js'", "'../search.js'")

/**
 * What the page's scripts and styles are now, in a few letters. It is part of their address, so a browser or a proxy can keep
 * them for ever and still never run an old one, or a new one beside an old one.
 */
async function release() {
  const files = [...(await readdir(ROOT)).filter(f => /\.(js|css)$/.test(f)).concat('vendor/three.js').map(f => join(ROOT, f)), ...[...SHARED].map(n => fileURLToPath(new URL(`./${n}.ts`, import.meta.url)))]
  return createHash('sha1').update((await Promise.all(files.map(async f => { const s = await stat(f); return `${f} ${s.size} ${s.mtimeMs}` }))).join('\n')).digest('base64url').slice(0, 10)
}

/** Links the server's own model has checked, on top of the graph the pipeline built. */
export interface Kept { links: Extra['links']; facts: Extra['facts']; torn: string[]; stories?: Record<string, Story> }
interface Options { graph: Graph; cases?: Case[]; trails?: Trails; judge?: Judge; read?: Read; checksPerDay?: number; checksPerVisitor?: number; visitorHeader?: string; publicUrl?: string; kept?: Kept; save?: (kept: Kept) => void }

/** Both together. During a deploy two servers run for a moment, and neither may write over what the other found. */
export function both(a: Kept, b: Kept): Kept {
  const key = (l: Kept['links'][number]) => `${l.cause}\n${l.effect}`, have = new Set(b.links.map(key))
  return { links: [...a.links.filter(l => !have.has(key(l))), ...b.links], facts: { ...a.facts, ...b.facts }, torn: [...new Set([...a.torn, ...b.torn])], stories: { ...a.stories, ...b.stories } }
}

export function app({ graph: base, cases = [], trails, judge, read, checksPerDay = 5000, checksPerVisitor = 500, visitorHeader, publicUrl, kept = { links: [], facts: {}, torn: [] }, save = () => {} }: Options) {
  let graph = kept.links.length ? withExtra(base, kept, {}) : base, ix = index(graph), names = slugs(ix)
  let packed: { etag: string; raw: Buffer; br?: Buffer; map: Buffer; mapBr: Buffer; parts: string[]; partsBr: Buffer[] } | null = null
  const cards = new Map<string, Buffer>(), dust = new Map<number, Buffer>()
  let day = '', used = 0, perVisitor = new Map<string, number>(), stale: NodeJS.Timeout | null = null

  /** What is known of whole chains, by keyOf(). */
  const told = new Map<string, Story>([...cases.map(({ path, ...story }) => [path.join('\n'), story] as const), ...Object.entries(kept.stories ?? {})]), reading = new Map<string, Promise<unknown>>()

  const setGraph = (g: Graph) => { ix = index(g); names = slugs(ix); graph = g; packed = null; pack(); cards.clear() }
  const pack = () => {
    if (packed) return packed
    const raw = Buffer.from(JSON.stringify(graph)), etag = createHash('sha1').update(raw).digest('base64url'), map = Buffer.from(JSON.stringify(mapOf(graph, etag.slice(0, 10))))
    return packed = { raw, etag, map, mapBr: squeeze(map, 9), parts: sentences(graph).map(p => JSON.stringify(p)), partsBr: [] }
  }
  const squeeze = (b: Buffer, quality: number) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } })
  pack()

  /** The answer an address like /fall-of-rome/blockchain/6 stands for. */
  function lookup(parts: string[]) {
    const [a, b, steps] = parts
    const from = names.get(a ?? ''), to = names.get(b ?? '')
    if (from === undefined || to === undefined || parts.length > 3 || (steps !== undefined && !/^\d{1,2}$/.test(steps))) return null
    return { from, to, ...answer(ix, from, to, Number(steps) || 0, { told }) }
  }

  async function page(req: IncomingMessage, res: ServerResponse, parts: string[]) {
    // One thing alone: what led to it, or what came of it.
    if ((parts.length === 2 || (parts.length === 3 && parts[2] === 'all')) && (parts[0] === 'before' || parts[0] === 'after')) {
      const back = parts[0] === 'before', i = names.get(parts[1]!), title = i !== undefined ? ix.nodes[i]!.title : trails?.named(parts[1]!.replaceAll('-', ' '))?.title
      if (title) return send(res, 200, 'text/html; charset=utf-8', await shell(req, `What ${back ? 'led to' : 'came of'} ${title}?`, i !== undefined && strands(ix, i, back).length > 1 ? `/card/${parts[0]}/${encodeURIComponent(slug(title))}.png` : '/card.png', [], `Follow the thread ${back ? 'back, one cause at a time' : 'on, one effect at a time'}, each one quoted from Wikipedia.`, [title], `/${parts[0]}/${encodeURIComponent(slug(title))}`, parts[0]), { 'Cache-Control': 'no-cache' })
    }
    // An address that ends in /pull asks for the chain instead of telling it, and so must its preview.
    const dare = parts.length === 3 && parts[2] === 'pull', found = lookup(dare ? parts.slice(0, 2) : parts)
    if (dare && found?.path && found.result.kind === 'forward') {
      const [a, b] = [ix.nodes[found.from]!.title, ix.nodes[found.to]!.title] as const
      return send(res, 200, 'text/html; charset=utf-8', await shell(req, `Can you get from ${a} to ${b}?`, '/card.png', [a, b], 'Pull the thread yourself, one cause at a time.', [a], home(a, b)), { 'Cache-Control': 'no-cache' })
    }
    // Where no checked chain exists the page goes looking for one, so its address asks rather than claims.
    const sure = found?.path && found.result.kind !== 'common' && !found.path.leaps.length
    const ends = !sure && trails && [2, 3].includes(parts.length) ? parts.slice(0, 2).map(p => trails!.named(p.replaceAll('-', ' '))) : []
    if (ends[0] && ends[1]) return send(res, 200, 'text/html; charset=utf-8', await shell(req, `Did ${ends[0].title} lead to ${ends[1].title}?`, '/card.png', ends.map(e => e!.title)), { 'Cache-Control': 'no-cache' })
    if (parts.length && !found) return send(res, 404, 'text/html; charset=utf-8', await shell(req, 'Clews', '/card.png'))
    // The front page opens with a different good case each time.
    const first = cases[Math.floor(Math.random() * cases.length)]?.path ?? [], about = found?.path && told.get(keyOf(ix, found.path))?.tale
    const ways = found && [ix.nodes[found.from]!.title, ix.nodes[found.to]!.title] as const, own = ways ? (found.result.kind === 'backward' ? home(ways[1], ways[0]) : home(...ways)) : '/'
    const card = found ? `/card/${parts.map(encodeURIComponent).join('/')}.png` : '/card.png'
    send(res, 200, 'text/html; charset=utf-8', await shell(req, found ? found.headline : 'Clews', card, found ? [ix.nodes[found.from]!.title, ix.nodes[found.to]!.title] : [first[0] ?? '', first.at(-1) ?? ''], about || undefined, found ? (found.path ? stops(ix, found.path).map(s => s.title) : []) : first, own), { 'Cache-Control': 'no-cache' })
  }

  /** Where a case lives, whatever its length and whichever way round or under which names it was asked for. */
  const home = (a: string, b: string) => `/${encodeURIComponent(slug(a))}/${encodeURIComponent(slug(b))}`
  const site = (req: IncomingMessage) => publicUrl ?? `http://${/^[\w.:[\]-]+$/.test(req.headers.host ?? '') ? req.headers.host : 'localhost'}`
  /** The front page and every chosen case whose address answers with a chain, for search engines. */
  const listed = () => ['/', ...new Set(cases.flatMap(({ path }) => { const [a, b] = [path[0] ?? '', path.at(-1) ?? ''].map(t => names.get(slug(t))); return a !== undefined && b !== undefined && ix.nodes[a]!.title === path[0] && ix.nodes[b]!.title === path.at(-1) ? [home(path[0]!, path.at(-1)!)] : [] }))]

  async function shell(req: IncomingMessage, title: string, card: string, ends: string[] = [], about = 'See every cause in between, each one quoted from Wikipedia.', path: string[] = [], own = '', hunt = '') {
    const base = site(req)
    const text = plain(title), named = (id: string, name = '') => [`<input id="${id}"`, () => `<input id="${id}"${name && ` value="${plain(name)}" style="--n:${Math.max(9, name.length)}"`}`] as const
    const html = await readFile(join(ROOT, 'index.html'), 'utf8'), at = `v/${await release()}/`
    return html.replace(...named('one', hunt && path[0])).replace(...named('from', ends[0])).replace(...named('to', ends[1])).replace('<body>', () => (hunt ? `<body class="hunting ${hunt}">` : '<body>')).replace('<form id="ask"', () => `<form id="ask" style="--all:${Math.max(24, (ends[0]?.length ?? 9) + (ends[1]?.length ?? 9) + 10)}"`).replace('href="style.css"', () => `href="${at}style.css"`).replace('src="app.js"', () => `src="${at}app.js"`)
      .replace('</head>', () => `${['search', 'map', 'hunt', 'ball', 'world', 'spread', 'pictures', 'share', 'vendor/three', 'own'].map(m => `<link rel="modulepreload" href="${at}${m}.js">`).join('')}${(trails ? ['map.json', ...new Set(path.map(t => `words/${pack().etag.slice(0, 10)}/${partOf(t)}.json`))] : ['graph.json']).map(f => `<link rel="preload" as="fetch" href="${f}" crossorigin>`).join('')}<link rel="preload" as="fetch" href="cases.json" crossorigin>\n</head>`)
      .replace('<meta charset="utf-8">', () => '<meta charset="utf-8">\n<base href="/">')
      .replace(/<title>.*?<\/title>/, () => `<title>${text}${title === 'Clews' ? '' : ' · Clews'}</title>`)
      .replace('<!--share-->', () => share(title, base + card, about) + (own && `\n<link rel="canonical" href="${plain(base + own)}">`))
  }
  const plain = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
  const share = (title: string, picture: string, about: string) => `<meta name="clews-server" content="${trails ? (judge ? 'checks' : 'leads') : 'fixed'}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Clews">
<meta property="og:title" content="${plain(title)}"><meta property="og:description" content="${plain(about)}">
<meta property="og:image" content="${plain(picture)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">`

  async function card(req: IncomingMessage, res: ServerResponse, parts: string[]) {
    const key = parts.join('/'), found = cards.has(key) ? null : lookup(parts), back = parts[0] === 'before', one = parts.length === 2 && (back || parts[0] === 'after') ? names.get(parts[1]!) : undefined
    if (!cards.has(key) && one !== undefined) {
      const ways = strands(ix, one, back).map(edges => { const all = along(ix, { edges, leaps: [], cost: 0 }).map(i => ix.nodes[i]!.title); if (back) all.reverse(); return { near: all[1]!, far: all.length > 2 ? all.at(-1)! : '' } })
      if (ways.length < 2) return send(res, 404, 'text/plain', 'Not found', { 'Cache-Control': 'no-store' })
      if (cards.size >= 300) cards.delete(cards.keys().next().value!)
      cards.set(key, await inTurn(req, () => fanPng(`What ${back ? 'led to' : 'came of'} ${ix.nodes[one]!.title}?`, ways, back)))
    }
    if (!cards.has(key)) {
      if (!found) return send(res, 404, 'text/plain', 'Not found', { 'Cache-Control': 'no-store' })
      if (cards.size >= 300) cards.delete(cards.keys().next().value!)
      cards.set(key, await inTurn(req, () => cardPng(found.headline, found.path && stops(ix, found.path))))
    }
    send(res, 200, 'image/png', cards.get(key)!, { 'Cache-Control': 'public, max-age=3600' })
  }

  const json = (res: ServerResponse, value: unknown, status = 200) => send(res, status, 'application/json', JSON.stringify(value), { 'Cache-Control': 'no-store' })
  const numbers = (v: unknown) => new Set((Array.isArray(v) ? v : []).filter(Number.isInteger).slice(0, 1000) as number[])

  /** Who is asking, held in memory until midnight and never written down. An IPv6 visitor has a whole /64 to pick from, so that counts as one. */
  function visitor(req: IncomingMessage) {
    const ip = String((visitorHeader && req.headers[visitorHeader]) || req.socket.remoteAddress)
    if (!isIPv6(ip) || ip.startsWith('::ffff:')) return ip
    const [head = '', tail] = ip.split('::'), a = head.split(':').filter(Boolean), b = tail?.split(':').filter(Boolean) ?? []
    return [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b].slice(0, 4).map(p => parseInt(p, 16).toString(16)).join(':')
  }

  /** Only our own page may ask: a search takes real work, and a check costs the operator money. */
  async function asked(req: IncomingMessage): Promise<any> {
    if (!/^application\/json/.test(req.headers['content-type'] ?? '') || !['same-origin', undefined].includes(req.headers['sec-fetch-site'] as string)) throw new Refusal(403, 'Refused.')
    let body = ''; req.setEncoding('utf8') // or a letter cut in two by the network would be lost
    for await (const part of req) { body += part; if (body.length > 60_000) throw new Refusal(413, 'Too long.') }
    try { return JSON.parse(body) ?? {} } catch { throw new Refusal(400, 'Not JSON.') }
  }

  /**
   * A search takes a tenth of a second of the only thread there is. So searches stand in line, with everybody's pages let through
   * between them, and a visitor who has kept the line busy for long has to wait. `busy` empties by itself, 0.15 s for every second.
   */
  let line: Promise<unknown> = Promise.resolve()
  const busy = new Map<string, { ms: number; at: number; waiting: number }>(), left = (b: { ms: number; at: number }) => Math.max(0, b.ms - (performance.now() - b.at) * .15)
  function inTurn<T>(req: IncomingMessage, work: () => T): Promise<T> {
    const who = visitor(req), b = busy.get(who) ?? { ms: 0, at: 0, waiting: 0 }
    b.ms = left(b); b.at = performance.now()
    if (b.ms > 5000 || b.waiting >= 12) throw new Refusal(429, 'That is a lot of searching at once. Wait a moment and try again.')
    if (busy.size > 5000) for (const [k, v] of busy) if (!v.waiting && !left(v)) busy.delete(k)
    busy.set(who, b); b.waiting++
    const mine = line.then(() => new Promise(r => setImmediate(r))).then(() => { const t = performance.now(); try { return work() } finally { b.ms += performance.now() - t; b.waiting-- } })
    line = mine.catch(() => {})
    return mine
  }

  /** Take from today's allowance, or refuse. Answers that are already known cost nothing. What comes back gives it back, for when the model didn't answer. */
  function spend(req: IncomingMessage, work: number) {
    const who = visitor(req), today = new Date().toISOString().slice(0, 10)
    if (day !== today) { day = today; used = 0; perVisitor.clear() }
    const theirs = perVisitor.get(who) ?? 0
    if (work && used + work > checksPerDay) throw new Refusal(429, 'Clews has checked all it can today.')
    if (work && theirs + work > checksPerVisitor) throw new Refusal(429, 'You have used today’s free checks.')
    used += work; perVisitor.set(who, theirs + work)
    return () => { if (day === today) { used -= work; perVisitor.set(who, (perVisitor.get(who) ?? work) - work) } }
  }
  /** The graph everyone loads catches up with new finds a little later, once for many checks. */
  const catchUp = () => {
    if (stale) clearTimeout(stale); stale = null
    if (kept.links.length !== laid) { laid = kept.links.length; setGraph(withExtra(base, kept, {})) }
    try { save(kept) } catch (e) { console.error('Could not save what was found.', e) } // it is still in memory, and is written with the next find
  }
  let laid = kept.links.length
  /** The chain through these titles, by the rules anyone who pulls a thread is held to. */
  function pulled(a: number, b: number, titles: unknown[]): Path | null {
    const edges: number[] = []; if (titles[0] !== ix.nodes[a]!.title || titles.at(-1) !== ix.nodes[b]!.title) return null
    for (const t of titles.slice(1)) { const next = onward(ix, a, edges, b, { look: 0 }).find(c => ix.nodes[c.node]!.title === t); if (!next) return null; edges.push(next.edge) }
    return { edges, leaps: [], cost: 0 }
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
    if (!trails) throw new Refusal(503, 'This server has no leads to follow.')
    if (url.pathname === '/api/find' && req.method === 'GET') {
      const q = (url.searchParams.get('q') ?? '').slice(0, 100), exact = url.searchParams.has('exact')
      return json(res, await inTurn(req, () => (exact ? [trails!.named(q)].filter(Boolean) : trails!.find(q))))
    }
    if (url.pathname === '/api/star' && req.method === 'GET') {
      const one = trails.star(Number(url.searchParams.get('k') ?? -1)); if (!one) throw new Refusal(404, 'Nothing there.')
      return json(res, one)
    }
    if (url.pathname === '/api/beside' && req.method === 'POST') {
      const { of, back, not } = await asked(req); if (typeof of !== 'string' || of.length > 200) throw new Refusal(400, 'A name is needed.')
      return json(res, await inTurn(req, () => trails.beside(of, !!back, numbers(not))))
    }
    if (url.pathname === '/api/trails' && req.method === 'POST') {
      const { from, to, not, ok, facts } = await asked(req)
      if (![from, to].every(t => typeof t === 'string' && t.length <= 200)) throw new Refusal(400, 'Two names are needed.')
      const told = (Array.isArray(facts) ? facts : []).slice(0, 400).filter(f => typeof f?.title === 'string' && [...KINDS].includes(f.kind) && [f.year, f.end].every(y => y === null || Number.isInteger(y)))
      return json(res, await inTurn(req, () => trails.trails(from, to, numbers(not), numbers(ok), told)))
    }
    if (url.pathname === '/api/story' && req.method === 'POST') {
      if (!read) throw new Refusal(503, 'This server has no model to read chains with.')
      const { from, to, steps, not, path } = await asked(req)
      if (![from, to].every(t => typeof t === 'string' && t.length <= 200)) throw new Refusal(400, 'Two names are needed.')
      if (stale && kept.links.length !== laid) catchUp()
      const [a, b] = [from, to].map(t => { const i = names.get(slug(t)); return i !== undefined && ix.nodes[i]!.title === t ? i : -1 }) as [number, number]
      if (a < 0 || b < 0) return json(res, [])
      const pairs = new Set((Array.isArray(not) ? not : []).slice(0, 50).filter(p => typeof p === 'string')), banned = new Set(ix.edges.flatMap((e, i) => (pairs.has(`${ix.nodes[e.from]!.title}\n${ix.nodes[e.to]!.title}`) ? [i] : [])))
      // The likeliest few of different lengths, and the length that was asked for. Only chains of our own making are read, so this can't be used as somebody's free model either.
      // Or the one somebody pulled by hand, as long as every step of it could be pulled.
      const own = Array.isArray(path) ? pulled(a, b, path.slice(0, 12)) : null; if (Array.isArray(path) && !own) return json(res, [])
      const all = own ? [own] : await inTurn(req, () => chains(ix, a, b, { banned })), likely = all.flatMap(p => (p ? [p] : [])).sort((x, y) => x.cost - y.cost).slice(0, 4), wanted = own ?? all[Number(steps) || 0]
      if (wanted && !likely.includes(wanted)) likely.push(wanted)
      const open = likely.filter(p => p.edges.length > 1 && !told.has(keyOf(ix, p))), key = open.map(p => keyOf(ix, p)).join('\n\n')
      if (open.length) {
        // Many people can open the same shared case at once. It is read once.
        if (!reading.has(key)) {
          const giveBack = spend(req, 2)
          reading.set(key, read(open.map(p => telling(ix, p.edges))).then(said => {
            const stories = kept.stories ??= {}
            said.forEach((story, i) => { if (story) { const k = keyOf(ix, open[i]!); told.set(k, story); stories[k] = story } })
            stale ??= setTimeout(catchUp, 10_000).unref()
          }).catch(e => { giveBack(); throw e }).finally(() => reading.delete(key)))
        }
        await reading.get(key)
      }
      return json(res, likely.flatMap(p => { const k = keyOf(ix, p), story = told.get(k); return story ? [{ path: k.split('\n'), ...story }] : [] }))
    }
    if (url.pathname === '/api/check' && req.method === 'POST') {
      if (!judge) throw new Refusal(503, 'This server has no model to check links with.')
      const { ids, places } = await asked(req)
      // Only links from our own scan can be checked, so this can't be used as somebody's free model.
      const links = [...numbers(ids)].slice(0, 20).flatMap(id => trails.link(id) ?? []), open = links.filter(l => !l.checked)
      const asks = [...new Set(Array.isArray(places) ? places : [])].slice(0, 25).filter(t => typeof t === 'string') as string[]
      const told = asks.flatMap(t => kept.facts[t] ?? []), unknown = asks.flatMap(t => (kept.facts[t] ? [] : trails.about(t) ?? []))
      const work = open.length + Math.ceil(unknown.length / 5)
      const giveBack = spend(req, work)
      const found = work ? await judge(open, unknown).catch(e => { giveBack(); throw e }) : { links: [], facts: [] }, by = new Map(open.map(l => [l.id, l]))
      for (const f of found.facts) { trails.learn(f); kept.facts[f.title] = { ...f, about: unknown.find(u => u.title === f.title)?.about ?? '' } }
      for (const v of found.links) {
        const { id: _, checked: __, ...l } = by.get(v.id)!
        trails.settle(v.id, v.holds, v.how)
        if (v.holds) { kept.links.push({ ...l, how: v.how }); for (const p of [l.cause, l.effect]) if (!kept.facts[p]) { const q = trails.about(p); if (q) kept.facts[p] = q } } else kept.torn.push(`${l.cause}\n${l.effect}`)
      }
      if (work) stale ??= setTimeout(catchUp, 10_000).unref()
      return json(res, { facts: [...found.facts, ...told.map(({ title, kind, year, end }) => ({ title, kind, year, end }))], links: [...found.links, ...links.filter(l => l.checked).map(l => ({ id: l.id, holds: true, why: 'ok', how: l.how ?? '' }))] })
    }
    throw new Refusal(404, 'Not found')
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost'), [, version, released] = /^\/v\/([\w-]+)(\/.+\.(?:js|css|woff2))$/.exec(url.pathname) ?? []
      if (released) url.pathname = released
      // Files without a release in their address are marked private, or the proxy in front would hold on to them for hours.
      // Another release's address gets what there is, but nobody may keep it under that name.
      const lasting = { 'Cache-Control': released && version !== await release() ? 'no-store' : released ? 'public, max-age=31536000, immutable' : 'private, no-cache' }
      const front = publicUrl && new URL(publicUrl)
      if (front && req.headers.host === `www.${front.host}`) return void res.writeHead(301, { Location: publicUrl + url.pathname + url.search }).end()
      // Visitors type keys into this page, so it is never served in the clear when it has a secure address.
      if (publicUrl?.startsWith('https:')) {
        if (req.headers['x-forwarded-proto'] === 'http') return void res.writeHead(301, { Location: publicUrl + url.pathname + url.search }).end()
        res.setHeader('Strict-Transport-Security', 'max-age=31536000')
      }
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
      if (parts[0] === 'api') return await api(req, res, url).catch(e => { if (!(e instanceof Refusal)) console.error(e); json(res, { error: e instanceof Refusal ? e.message : 'Something went wrong. Try again.' }, e instanceof Refusal ? e.status : 502) })
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', 'Not allowed')
      if (parts[0] === 'card' && parts.at(-1)?.endsWith('.png')) return await card(req, res, [...parts.slice(1, -1), parts.at(-1)!.slice(0, -4)])
      if (url.pathname === '/robots.txt') return send(res, 200, 'text/plain; charset=utf-8', `User-agent: *\nDisallow: /api/\n\nSitemap: ${site(req)}/sitemap.xml\n`, { 'Cache-Control': 'public, max-age=3600' })
      if (url.pathname === '/sitemap.xml') return send(res, 200, 'application/xml; charset=utf-8', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${listed().map(p => `<url><loc>${plain(site(req) + p)}</loc></url>`).join('\n')}\n</urlset>\n`, { 'Cache-Control': 'public, max-age=3600' })
      const small = /\bbr\b/.test(String(req.headers['accept-encoding'])), coded = { Vary: 'Accept-Encoding', ...(small && { 'Content-Encoding': 'br' }) }
      if (url.pathname === '/graph.json' || url.pathname === '/map.json') {
        const all = pack(), whole = url.pathname === '/graph.json', etag = `"${all.etag}${whole ? '' : '-map'}"`
        if (req.headers['if-none-match'] === etag) return void res.writeHead(304, { ETag: etag }).end()
        return send(res, 200, 'application/json', small ? (whole ? all.br ??= squeeze(all.raw, 5) : all.mapBr) : whole ? all.raw : all.map, { ETag: etag, 'Cache-Control': 'no-cache', ...coded })
      }
      // What the sentences say, a hundred concepts at a time. A page with an older map gets what there is now, but may not keep it under that name.
      const [, of, k] = /^\/words\/([\w-]+)\/(\d+)\.json$/.exec(url.pathname) ?? []
      if (of && Number(k) < PARTS) {
        const all = pack(), i = Number(k)
        return send(res, 200, 'application/json', small ? all.partsBr[i] ??= squeeze(Buffer.from(all.parts[i]!), 9) : all.parts[i]!, { 'Cache-Control': all.etag.startsWith(of) ? 'public, max-age=31536000, immutable' : 'no-store', ...coded })
      }
      if (url.pathname === '/field.bin') {
        // Best known first, so a phone can ask for the top of the list.
        if (!trails) return send(res, 404, 'text/plain', 'Not found')
        const size = Math.min(trails.field.length / 3, url.searchParams.has('few') ? 50_000 : Infinity)
        if (!dust.has(size)) dust.set(size, brotliCompressSync(Buffer.from(trails.field.buffer, trails.field.byteOffset, size * 6), { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }))
        const body = small ? dust.get(size)! : Buffer.from(trails.field.buffer, trails.field.byteOffset, size * 6)
        return send(res, 200, 'application/octet-stream', body, { 'Cache-Control': 'public, max-age=86400', ...coded })
      }
      const part = /^\/read\/(\w+)\.js$/.exec(url.pathname)?.[1]
      if (part) return SHARED.has(part) ? send(res, 200, TYPES['.js']!, await shared(part), lasting) : send(res, 404, 'text/plain', 'Not found')
      const type = TYPES[extname(url.pathname)]
      // Once a page of its own, now part of the one ball. A browser keeps the #after/… of an old link.
      if (url.pathname === '/see' || url.pathname === '/see.html') return void res.writeHead(302, { Location: '/' }).end()
      if (!type || url.pathname === '/index.html') return await page(req, res, url.pathname === '/index.html' ? [] : parts)
      const file = normalize(join(ROOT, ...parts))
      if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep)) return send(res, 404, 'text/plain', 'Not found')
      send(res, 200, type, await readFile(file), lasting)
    } catch (e) {
      if (e instanceof Refusal && !res.headersSent) return send(res, e.status, 'text/plain', e.message)
      const bad = e instanceof URIError || ['ERR_INVALID_URL', 'ERR_INVALID_ARG_VALUE'].includes((e as NodeJS.ErrnoException).code ?? '')
      if (!res.headersSent) send(res, bad ? 400 : (e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500, 'text/plain', 'Not found')
      if (!bad && (e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(e)
    }
  })
  // Whatever was found in the last few seconds is written down before the server goes.
  server.on('close', () => { if (stale) catchUp() })
  return server
}

const send = (res: ServerResponse, status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}) =>
  void res.writeHead(status, { ...HEADERS, 'Content-Type': type, ...extra }).end(res.req.method === 'HEAD' ? undefined : body)

/** A problem worth telling the reader about in its own words. */
class Refusal extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status } }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4173), host = process.env.HOST ?? '127.0.0.1', data = process.env.DATA ?? fileURLToPath(new URL('../data/', import.meta.url))
  const graph = JSON.parse(await readFile(join(ROOT, 'graph.json'), 'utf8')) as Graph, file = join(data, 'kept.json'), cases = JSON.parse(await readFile(join(ROOT, 'cases.json'), 'utf8').catch(() => '[]')) as Case[]
  const kept: Kept | undefined = existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : undefined
  const trails = openTrails(join(data, 'leads'), kept ? withExtra(graph, kept, {}) : graph, openModel(join(data, 'meaning')))
  if (kept) trails?.recall(kept.torn)
  const llm = await import('./llm.ts'), judge = trails && llm.KEY ? judgeWith(llm.ask) : undefined, read = judge && readWith(llm.ask)
  const server = app({ graph, cases, trails, judge, read, kept, checksPerDay: Number(process.env.CHECKS_PER_DAY ?? 5000), checksPerVisitor: Number(process.env.CHECKS_PER_VISITOR ?? 500), visitorHeader: process.env.VISITOR_HEADER, publicUrl: process.env.PUBLIC_URL?.replace(/\/$/, ''),
    save: k => {
      // One copy for each day of the week, in case what is written is ever wrong.
      const copy = `${file}.${new Date().getUTCDay()}`; if (existsSync(file) && !(existsSync(copy) && Date.now() - statSync(copy).mtimeMs < 864e5)) { copyFileSync(file, copy); utimesSync(copy, new Date(), new Date()) }
      const there = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Kept : null; writeFileSync(`${file}.new`, JSON.stringify(there ? both(there, k) : k)); renameSync(`${file}.new`, file)
    } })
    .listen(port, host, () => console.log(`Clews: http://localhost:${port}  ${trails ? `${trails.size.concepts} concepts, ${trails.size.leads} leads` : 'no leads in data/leads, so only the checked graph'}${judge ? ', checking with its own model' : ''}`))
  // Without this a container is given ten seconds to stop, uses them all, and is then killed with the last finds unsaved.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => { server.close(() => process.exit()); server.closeAllConnections() })
}
