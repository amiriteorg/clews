import test from 'node:test'
import assert from 'node:assert/strict'
import { linkSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { empty, trace, withExtra } from '../src/browser.ts'
import { describe, findLeads } from '../src/cues.ts'
import { buildLeads } from '../src/leads.ts'
import { connectModel } from '../src/model.ts'
import { slotsOf, SLOTS } from '../src/scan.ts'
import { openTrails, type Link, type Trails } from '../src/trail.ts'
import { answer, index, type Graph } from '../web/search.js'

const pairs = (title: string, text: string) => findLeads(title, [text]).map(l => `${l.cause} > ${l.effect} (${l.relation})`)

test('a causal sentence gives both ends and the way it runs', () => {
  assert.deepEqual(pairs('X', 'Historians agree that the [[Treaty of Versailles|treaty]] led to [[hyperinflation]] in Germany.'), ['Treaty of Versailles > Hyperinflation (caused)'])
  assert.deepEqual(pairs('X', 'Much later the [[Great Famine (Ireland)|famine]] was caused by [[Phytophthora infestans|potato blight]].'), ['Phytophthora infestans > Great Famine (Ireland) (caused)'])
  assert.deepEqual(pairs('X', 'As a result of the [[Black Death]], a severe shortage of labour raised [[wage]]s across the continent.'), ['Black Death > Wage (caused)'])
  assert.deepEqual(pairs('Steam engine', 'It paved the way for the [[Industrial Revolution]] and much that came after.'), ['Steam engine > Industrial Revolution (enabled)'])
})

test('things named again without a link still count, and years and lists never do', () => {
  assert.deepEqual(findLeads('X', ['The [[Suez Crisis]] began that autumn, and few had seen it coming at the time.', 'In the end the Suez Crisis sparked [[petrol rationing]] in Britain.']).map(l => l.cause), ['Suez Crisis'])
  assert.deepEqual(pairs('X', 'Events in [[1956]] led to the [[List of crises|crises]] that people remember today.'), [])
})

test('categories and the infobox say what a thing is and when it was', () => {
  const at = (t: string, w: string) => { const { kind, year, end } = describe(t, w, ''); return [kind, year, end] }
  assert.deepEqual(at('Ada', '[[Category:1815 births]] [[Category:1852 deaths]]'), ['person', 1840, 1852])
  assert.deepEqual(at('Big War', '{{Infobox military conflict\n| date = 4 May 1910 – 3 June 1914\n}} {{cite|date=2019}}'), ['event', 1910, 1914])
  assert.deepEqual(at('Gadget', '{{Short description|Kitchen tool}}\n{{cite web\n|date=2019\n}} [[Category:1937 introductions]]'), ['development', 1937, null])
  assert.equal(at('Leeds', '{{Infobox UK place\n|name=Leeds}}')[0], 'place')
  assert.equal(at('Mercury', '{{disambiguation}}')[0], 'skip')
})

// How often each title is linked to takes 256 MB, so it is written once for all the tests, and nothing is left behind.
const top = mkdtempSync(join(tmpdir(), 'clews-')), counted = join(top, 'links.bin')
// The quotes stay open until this process is gone, so what can't go now is left to the system's own tidying: a few bytes.
process.on('exit', () => { rmSync(counted, { force: true }); try { rmSync(top, { recursive: true, force: true }) } catch {} })
{
  const counts = new Uint32Array(SLOTS * 2)
  for (const t of ['A', 'B', 'C', 'D', 'P', 'L', 'Town']) for (const s of slotsOf(t)) counts[s] = t === 'D' ? 9000 : 100
  writeFileSync(counted, new Uint8Array(counts.buffer))
}

/** A tiny scan on disk: A > B > C, with a second, likelier way from A to C through D that no sentence really supports. */
async function tiny() {
  const dir = mkdtempSync(join(top, 'scan-'))
  const lead = (a: string, b: string) => `C\tSource\t${a}\t${b}\tcaused\t8\tled to\t1\t1\t${a} led to ${b}, says the article.`
  linkSync(counted, join(dir, 'links.bin'))
  writeFileSync(join(dir, 'part-0.tsv'), ['A\tA\tevent\t1900\t1900\t9\tfirst', 'A\tB\tevent\t1910\t1910\t9\t', 'A\tC\tevent\t1920\t1920\t9\t', 'A\tD\tevent\t1911\t1911\t9\t', 'A\tP\tperson\t1905\t\t9\t', 'A\tL\tperson\t1995\t\t9\t', 'A\tTown\tplace\t\t\t9\t',
    'R\tAlpha\tA', lead('Alpha', 'B'), lead('B', 'C'), lead('A', 'D'), lead('D', 'C'), lead('A', 'P'), lead('A', 'Town'), lead('C', 'A'), lead('L', 'C')].join('\n') + '\n')
  const made = await buildLeads(dir, join(dir, 'out'), null, { sampled: 0 })
  rmSync(join(dir, 'links.bin'))
  return { dir: join(dir, 'out'), made, open: (g: Graph = { nodes: [], edges: [], articles: [] }) => openTrails(join(dir, 'out'), g)! }
}

test('the join follows redirects and leaves out places, people as effects and effects before their cause', async () => {
  const { made, open } = await tiny()
  assert.equal(made.leads, 4)
  assert.deepEqual([made.dropped.place, made.dropped['person as effect'], made.dropped['effect over before cause began'], made.dropped['may be alive']], [1, 1, 1, 1])
  const T = open()
  assert.deepEqual(T.find('alp').map(p => p.title), ['A'])
  assert.equal(T.named('alpha')?.title, 'A')
  assert.equal(T.trails('A', 'C')[0]!.links.length, 2)
  assert.deepEqual(T.trails('C', 'A'), [])
})

test('a search snaps what does not hold and goes round it', async () => {
  const T = (await tiny()).open(), base: Graph = { nodes: [], edges: [], articles: [] }, extra = empty(), seen: string[] = []
  const judge = async (links: Link[]) => ({ facts: [], links: links.map(l => ({ id: l.id, holds: l.cause !== 'D' && l.effect !== 'D', why: '', how: `${l.cause} pushed ${l.effect}` })) })
  const r = await trace(base, extra, 'A', 'C', { judge, trails: async q => T.trails(q.from, q.to, new Set(q.not), new Set(q.ok), q.facts, 1), on: (l, s) => { seen.push(`${l.cause}${l.effect} ${s}`) }, say() {}, signal: new AbortController().signal })
  assert.equal(r.found, true)
  assert.ok(seen.includes('AD torn') && seen.includes('AB held') && seen.includes('BC held'), seen.join())
  const ix = index(withExtra(base, extra, { mine: true })), at = (t: string) => ix.nodes.findIndex(n => n.title === t)
  assert.equal(answer(ix, at('A'), at('C'), 0).headline, 'A led to C in 2 steps')
  assert.ok(ix.edges.every(e => e.evidence[0]!.mine))
})

test('a model server that refuses an extra setting is asked again without it', async () => {
  const sent: any[] = [], real = globalThis.fetch
  globalThis.fetch = (async (_: any, o: any) => {
    const body = JSON.parse(o.body); sent.push(body)
    if (body.response_format) return new Response('response_format is not supported', { status: 400 })
    return Response.json({ choices: [{ message: { content: '<think>hm {</think>```json\n{"xs":[{"n":1}]}\n```' } }] })
  }) as any
  try {
    assert.deepEqual(await connectModel({ base: 'http://localhost:1/v1', model: 'm' }).ask({ system: '', user: '', list: 'xs', example: { n: 1 } }), [{ n: 1 }])
    assert.deepEqual(sent.map(b => 'response_format' in b), [true, false])
    assert.equal(sent[1].temperature, 0)
  } finally { globalThis.fetch = real }
})

test('a lead the second model doubts is not followed, and one it believes is preferred', async () => {
  const { dir, open } = await tiny(), leads = [0, 1, 2, 3].map(id => open().link(id)!), byte = (sure: (l: Link) => number) => writeFileSync(join(dir, 'j.bin'), Uint8Array.from(leads, l => sure(l)))
  const middle = () => open().trails('A', 'C').map(t => t.stops[1]!.title)
  byte(l => (l.cause === 'B' ? 20 : 240)); assert.deepEqual(middle(), ['D'])
  byte(l => (l.cause === 'D' ? 20 : 240)); assert.deepEqual(middle(), ['B'])
  byte(l => (l.cause === 'D' || l.effect === 'D' ? 250 : 110)); assert.equal(middle()[0], 'D')
})

test('every concept outside the graph has a place of its own, in order of time, and the points know what they are', async () => {
  const node = (title: string, year: number) => ({ title, kind: 'event' as const, year, end: year, about: '', aka: [] })
  const T = (await tiny()).open({ nodes: [node('A', 1900), node('C', 1920)], edges: [{ from: 0, to: 1, weakens: false, evidence: [{ article: 0, quote: 'q', how: 'h', strength: 2, relation: 'caused' }] }], articles: [['T', 1]] })
  const all = Array.from({ length: T.field.length / 3 }, (_, k) => T.star(k)!)
  assert.ok(all.length && all.every(p => p.at?.every(v => Math.abs(v) <= 8)) && !all.some(p => p.title === 'A' || p.title === 'C'))
  assert.equal(T.about('A')!.at, undefined)
  assert.equal(T.star(all.length), undefined)
})

test('one thing alone gets the likeliest links into it or out of it, without what is known or was found false', async () => {
  const { open } = await tiny(), T = open(), causes = (t: Trails, not?: Set<number>) => t.beside('C', true, not).links.map(l => l.cause).sort()
  assert.deepEqual(causes(T), ['B', 'D']); assert.deepEqual(T.beside('A', false).stops.map(s => s.title).sort(), ['A', 'B', 'D'])
  const [first] = T.beside('C', true).links; T.settle(first!.id, false, ''); assert.equal(causes(T).length, 1); assert.deepEqual(causes(T, new Set(T.beside('C', true).links.map(l => l.id))), [])
  assert.deepEqual(T.beside('Nothing', true), { stops: [], links: [] })
  const node = (title: string, year: number) => ({ title, kind: 'event' as const, year, end: year, about: '', aka: [] })
  assert.deepEqual(causes(open({ nodes: [node('B', 1910), node('C', 1920)], edges: [{ from: 0, to: 1, weakens: false, evidence: [{ article: 0, quote: 'q', how: '', strength: 2, relation: 'caused' }] }], articles: [['T', 1]] })), ['D'])
})
