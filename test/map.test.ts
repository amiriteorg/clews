import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { layout } from '../web/ball.js'
import { fill, pack, sentences, unpack } from '../web/map.js'
import { chains, index, type Graph } from '../web/search.js'

const web = (f: string) => JSON.parse(readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8')), graph = web('graph.json') as Graph
const small = unpack(JSON.parse(JSON.stringify(pack(graph, 'x')))), ix = index(graph), light = index(small), at = new Map(ix.nodes.map((n, i) => [n.title, i]))

test('the map alone finds the same chains, at the same cost, as the whole graph', () => {
  const known = ix.nodes.flatMap((_, i) => (ix.out[i]!.length + ix.in[i]!.length > 8 ? [i] : [])), pairs = (web('cases.json') as { path: string[] }[]).filter((_, i) => i % 5 === 0).map(c => [at.get(c.path[0]!)!, at.get(c.path.at(-1)!)!] as const)
  for (let k = 0; k < 150; k++) pairs.push([known[k * 7919 % known.length]!, known[k * 104729 % known.length]!])
  let found = 0
  for (const [a, b] of pairs) { const one = chains(ix, a, b); found += one.length; assert.deepEqual(chains(light, a, b), one, `${ix.nodes[a]!.title} to ${ix.nodes[b]!.title}`) }
  assert.ok(found > 300)
})

test('everything lies where it did in the ball', () => {
  const [a, b] = [layout(ix), layout(light)]
  a.at.forEach((v, i) => assert.ok(Math.abs(v - b.at[i]!) < .005)); assert.deepEqual(b.dated, a.dated)
})

test('the sentences go back to the links they came from, also with links laid over the graph', () => {
  const over = index({ ...small, nodes: [...small.nodes], edges: [...small.edges, { from: 0, to: 2, weakens: false, evidence: [{ article: 0, quote: 'mine', how: 'mine', strength: 2, relation: 'caused' }] }] })
  for (const said of sentences(graph)) fill(small, t => { const i = at.get(t); return i === undefined ? undefined : { node: i, out: over.out[i]! } }, JSON.parse(JSON.stringify(said)))
  const text = (g: Graph) => g.edges.map(e => e.evidence.map(({ words, ...v }) => v))
  // A link to something already over is never shown, so its sentence isn't needed.
  const used = new Set(ix.out.flat()), only = (g: Graph) => text(g).filter((_, i) => used.has(i))
  assert.deepEqual(only(small), only(graph)); assert.deepEqual(small.nodes.map(n => n.about), graph.nodes.map(n => n.about))
})
