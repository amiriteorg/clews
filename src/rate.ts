/**
 * A second opinion on every lead, before anybody asks. Jev is a decision model: it says how likely each verdict is, writes
 * nothing, and rates some 45,000 links for a dollar. The search then prefers links it believes.
 *   JEV_API_KEY_FILE=… node src/rate.ts <leads folder> [how many, best first]
 *   JEV_API_KEY_FILE=… node src/rate.ts web/graph.json
 * On a finished graph it also takes out what it finds no support for in the quote: DeepSeek passed those, and was nearly always wrong.
 * Ratings are added to a .tsv as they come, so a run can be stopped and started again.
 */
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { VERDICTS } from './extract.ts'
import type { Graph } from '../web/search.js'

const [target, most = '400000'] = process.argv.slice(2) as [string, string?]
const key = readFileSync(process.env.JEV_API_KEY_FILE!, 'utf8').trim(), RELATIONS = ['caused', 'enabled', 'contributed', 'weakened']
const MEANING: Record<(typeof VERDICTS)[number], string> = {
  ok: 'It supports the first having caused, enabled, contributed to or (where the relation says so) weakened the second, even partly, and both titles name what the sentence is about.',
  'not causal': 'Only sequence, association, comparison, definition or purpose.',
  reversed: 'The influence runs the other way.',
  opposite: 'It says the first prevented or reduced the second but the link says it brought it about, or the other way round.',
  'wrong concept': 'A title names something else, or something much broader or narrower than what the sentence is about.',
  'part or example': 'One is a part, stage, member or instance of the other.',
  fiction: 'It happens inside a story, such as the plot of a film, episode, novel or game.',
  'fringe claim': 'The sentence only reports somebody saying so, and it is a conspiracy theory, hoax, propaganda or unproven accusation. What scholars propose is not fringe.',
}
const QUESTIONS = { v: { type: 'choice', instructions: 'Does the sentence support the link "first relation second"? Judge what it says, not whether you agree.', criteria: MEANING } }
interface Claim { first: string; relation: string; second: string; article: string; sentence: string }

let tokens = 0
const spent = () => `$${(tokens * .021 / 1e6).toFixed(2)}`
async function rate(state: Claim): Promise<Record<string, number> | null> {
  const body = JSON.stringify({ model: 'jev-1.16.0', state, questions: QUESTIONS })
  for (let k = 0; k < 7; k++) {
    const res = await fetch('https://api.typesafe.ai/v1/systemone', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(20_000) }).catch(() => null)
    if (res?.ok) { const j = await res.json() as any; tokens += j.usage.input_tokens; return j.answers.v.probabilities }
    if (res && [401, 402, 403].includes(res.status)) throw new Error(`Jev refused: ${res.status} ${(await res.text()).slice(0, 200)}`)
    if (res && res.status < 500 && res.status !== 429) return null
    await new Promise(r => setTimeout(r, Number(res?.headers.get('retry-after') ?? 0) * 1000 || 400 * 2 ** k))
  }
  return null
}

/** Rate what isn't in the log yet, many at a time. Gives how likely each is to hold. */
async function all(ids: number[], claim: (id: number) => Claim, log: string) {
  const done = new Set(existsSync(log) ? readFileSync(log, 'utf8').split('\n').map(l => parseInt(l)) : []), left = ids.filter(i => !done.has(i)), t = Date.now()
  let next = 0, count = 0, lines: string[] = []
  const flush = () => { if (lines.length) appendFileSync(log, lines.join('')); lines = [] }
  const say = setInterval(() => { flush(); console.log(`${count} of ${left.length}, ${Math.round(count / (Date.now() - t) * 1000)}/s, ${spent()}`) }, 15_000)
  try {
    await Promise.all(Array.from({ length: 96 }, async () => {
      while (next < left.length) {
        const id = left[next++]!, p = await rate(claim(id))
        if (p) { lines.push(`${id}\t${VERDICTS.map(v => (p[v] ?? 0).toFixed(3)).join('\t')}\n`); count++ }
      }
    }))
  } finally { clearInterval(say); flush() }
  console.log(`${count} rated, ${spent()}`)
  return new Map(readFileSync(log, 'utf8').trim().split('\n').map(l => { const f = l.split('\t'); return [Number(f[0]), Number(f[1 + VERDICTS.indexOf('ok')])] as const }))
}

if (target.endsWith('.json')) {
  const g = JSON.parse(readFileSync(target, 'utf8')) as Graph, title = (i: number) => g.nodes[i]!.title
  const idOf = (e: Graph['edges'][number], quote: string) => parseInt(createHash('sha1').update(`${title(e.from)}\n${title(e.to)}\n${quote}`).digest('hex').slice(0, 12), 16)
  const by = new Map(g.edges.flatMap(e => e.evidence.map(v => [idOf(e, v.quote), { e, v }] as const)))
  const claim = (id: number): Claim => { const { e, v } = by.get(id)!; return { first: title(e.from), relation: v.relation, second: title(e.to), article: g.articles[v.article]![0], sentence: v.quote } }
  const rated = await all([...by.keys()], claim, 'data/graph.rated.tsv'), sure = (e: Graph['edges'][number], quote: string) => rated.get(idOf(e, quote)) ?? 1
  const edges = g.edges.map(e => ({ ...e, evidence: e.evidence.filter(v => sure(e, v.quote) >= .2).map(v => (sure(e, v.quote) < .5 ? { ...v, strength: 1 } : v)) })).filter(e => e.evidence.length)
  const used = new Set(edges.flatMap(e => [e.from, e.to])), now = new Map([...used].sort((a, b) => a - b).map((i, k) => [i, k]))
  writeFileSync(target, JSON.stringify({ ...g, nodes: g.nodes.filter((_, i) => used.has(i)), edges: edges.map(e => ({ ...e, from: now.get(e.from)!, to: now.get(e.to)! })) }))
  console.log(`${edges.length} of ${g.edges.length} links stay, between ${used.size} of ${g.nodes.length} concepts`)
} else {
  const bin = (f: string) => { const b = readFileSync(join(target, `${f}.bin`)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer }
  const nodes = JSON.parse(readFileSync(join(target, 'nodes.json'), 'utf8')) as [string, string, number, number, string, number][], quotes = readFileSync(join(target, 'quotes.txt'))
  const at = new Float64Array(bin('at')), from = new Uint32Array(bin('from')), dest = new Uint32Array(bin('dest')), p = new Float32Array(bin('p')), rel = new Uint8Array(bin('r'))
  const fame = (i: number) => .9 / Math.log10(20 + nodes[i]![5])
  // In the order the search would reach for them.
  const worth = Float32Array.from(p, (v, e) => Math.log(Math.max(.02, v)) - fame(dest[e]!) - fame(from[e]!))
  const ids = Array.from(p, (_, e) => e).sort((a, b) => worth[b]! - worth[a]!).slice(0, Number(most))
  const claim = (e: number): Claim => { const [article = '', sentence = ''] = quotes.subarray(at[e]!, at[e + 1]!).toString().split('\t'); return { first: nodes[from[e]!]![0], relation: RELATIONS[rel[e]!]!, second: nodes[dest[e]!]![0], article, sentence } }
  const rated = await all(ids, claim, join(target, 'rated.tsv'))
  // One byte a link: 0 when nobody has looked, otherwise how likely it is to hold.
  writeFileSync(join(target, 'j.bin'), Uint8Array.from(p, (_, e) => (rated.has(e) ? 1 + Math.round(rated.get(e)! * 254) : 0)))
}
