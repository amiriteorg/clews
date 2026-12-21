/**
 * Picks the cases Clews opens with and draws from when asked for a random one: chains a model has read whole, twice, and believed,
 * between two things nobody would have put together. Writes web/cases.json. Run it again when the graph has changed.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { ask, cost } from './llm.ts'
import { chunk, pool } from './pool.ts'
import { readWith, telling, type Story } from './story.ts'
import { along, chains, index, type Graph } from '../web/search.js'

const PAIRS = Number(process.env.PAIRS ?? 2000), KEEP = Number(process.env.KEEP ?? 400), file = (name: string) => new URL(`../web/${name}`, import.meta.url)
const ix = index(JSON.parse(readFileSync(file('graph.json'), 'utf8')) as Graph), read = readWith(ask)
let s = Number(process.env.SEED ?? 7)
const random = () => (s = Math.imul(s ^ s >>> 15, 2246822519) + 0x9e3779b9 | 0, ((s ^ s >>> 13) >>> 0) / 2 ** 32)
const ends = ix.nodes.flatMap((n, i) => (n.kind !== 'phenomenon' && n.year !== null && ix.out[i]!.length + ix.in[i]!.length >= 8 ? [i] : [])), pick = () => ends[Math.floor(random() * ends.length)]!

interface Case { path: string[]; edges: number[]; read: Story[] }
const drawn: Case[] = [], used = new Map<number, number>(), seen = new Set<string>()
for (let tries = 0, pairs = 0; pairs < PAIRS && tries < PAIRS * 40; tries++) {
  const a = pick(), b = pick()
  if (a === b || seen.has(`${a} ${b}`) || ix.nodes[b]!.kind === 'person' || ix.nodes[a]!.year! + 25 > ix.nodes[b]!.year! || (used.get(a) ?? 0) > 5 || (used.get(b) ?? 0) > 5) continue
  seen.add(`${a} ${b}`)
  const good = chains(ix, a, b, { maxSteps: 7 }).flatMap(p => (p && p.edges.length >= 3 && !ix.edges[p.edges.at(-1)!]!.weakens ? [p] : [])).sort((x, y) => x.cost - y.cost).slice(0, 2)
  if (!good.length) continue
  pairs++
  for (const i of [a, b]) used.set(i, (used.get(i) ?? 0) + 1)
  for (const p of good) drawn.push({ path: along(ix, p).map(i => ix.nodes[i]!.title), edges: p.edges, read: [] })
}

const readAll = (cases: Case[]) => pool(chunk(cases, 5), 40, async part => {
  const verdicts = await read(part.map(c => telling(ix, c.edges))).catch(() => [])
  verdicts.forEach((v, i) => { if (v) part[i]!.read.push(v) })
})
const mean = (c: Case, k: 'whole' | 'surprise') => c.read.reduce((t, r) => t + r[k], 0) / c.read.length
const believed = (r?: Story) => !!r && r.whole >= 4 && Math.min(...r.carry) >= 2
await readAll(drawn)
const once = drawn.filter(c => believed(c.read[0]) && c.read[0]!.surprise >= 3)
// Read again in other company: one lucky reading isn't enough.
await readAll(once.map(c => [random(), c] as const).sort((a, b) => a[0] - b[0]).map(x => x[1]))
const twice = once.filter(c => believed(c.read[1]))

// Best first, and no concept too often.
const times = new Map<string, number>(), chosen: Case[] = [], score = (c: Case) => mean(c, 'whole') + mean(c, 'surprise') * .35
const often = (key: string) => times.get(key) ?? 0
for (const c of twice.sort((a, b) => score(b) - score(a))) {
  const [a, b, both] = [`end ${c.path[0]}`, `end ${c.path.at(-1)}`, `${c.path[0]} to ${c.path.at(-1)}`] as const
  if (chosen.length >= KEEP || often(both) || often(a) >= 3 || often(b) >= 3 || c.path.slice(1, -1).some(t => often(t) >= 18)) continue
  for (const key of [...c.path, a, b, both]) times.set(key, often(key) + 1)
  chosen.push(c)
}
const lines = chosen.map(c => {
  const best = c.read.reduce((a, b) => (b.whole > a.whole ? b : a))
  return JSON.stringify({ path: c.path, whole: Math.floor(mean(c, 'whole')), surprise: Math.round(mean(c, 'surprise')), carry: best.carry, tale: best.tale })
})
writeFileSync(file('cases.json'), `[\n${lines.join(',\n')}\n]\n`)
console.log(`${drawn.length} chains read, ${once.length} good once, ${twice.length} good twice, ${chosen.length} kept. $${cost().toFixed(2)}`)
