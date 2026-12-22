/** Searching the leads: names to concepts, and two concepts to the likeliest unchecked chain between them. */
import { existsSync, openSync, readFileSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { fits, fold, type Graph, type Kind } from '../web/search.js'
import { field } from './field.ts'
import { byMeaning, type Model } from './meaning.ts'

interface Fact { title: string; kind: Kind | 'place'; year: number | null; end: number | null }

const RELATIONS = ['caused', 'enabled', 'contributed', 'weakened'] as const
export interface Place { title: string; kind: Kind; year: number | null; end: number | null; about: string; /** Where it hangs in the space, if the checked graph doesn't have it. */ at?: [number, number, number] }
export interface Link { id: number; cause: string; effect: string; relation: string; article: string; quote: string; checked: boolean; how?: string }
export interface Trail { stops: Place[]; links: Link[] }
export interface Trails {
  size: { concepts: number; leads: number }
  /** Where every concept outside the checked graph hangs, best known first: x, y and z in 16 bits each. */
  field: Int16Array
  /** Which concept the point at this place in `field` is. */
  star(k: number): Place | undefined
  /** Concepts whose name starts with the text and, if there is a word model, those the text describes. */
  find(text: string, most?: number): Place[]
  /** Up to `most` different chains, likeliest first. `not` holds links already found false, `ok` those found true, `facts` what concepts turned out to be. */
  trails(from: string, to: string, not?: Set<number>, ok?: Set<number>, facts?: Fact[], most?: number): Trail[]
  /** The likeliest links into one concept, or out of it, that the checked graph doesn't have. Those that were found false are left out. */
  beside(title: string, back: boolean, not?: Set<number>, most?: number): Trail
  /** The concept with this name or another name for it. */
  named(text: string): Place | undefined
  /** What is known about one title. */
  about(title: string): Place | undefined
  /** Take links, written as cause and effect on two lines, as already found false. */
  recall(torn: string[]): void
  /** One link by its number. */
  link(id: number): Link | undefined
  /** Remember a verdict for everyone. */
  settle(id: number, holds: boolean, how: string): void
  learn(fact: Fact): void
}

const slack = (year: number) => (year > 1900 ? 1 : year > 1500 ? 10 : year > 500 ? 40 : 100)

/** `graph` is what has been checked already. Its links are followed first, and what it says about a concept beats the scan's guess. */
/** How many concepts can be found by a description. */
const KNOWN = 60_000
/** Below this, a lead Jev has rated counts as found false. */
const DOUBT = .2
/** Whoever asks about one thing alone is only offered what probably holds. */
const LIKELY = .4

export function openTrails(dir: string, graph: Graph, model?: Model): Trails | undefined {
  if (!existsSync(join(dir, 'nodes.json'))) return undefined
  const raw = JSON.parse(readFileSync(join(dir, 'nodes.json'), 'utf8')) as [string, Kind, number | null, number | null, string, number, string[]][]
  const bin = (name: string) => { const b = readFileSync(join(dir, `${name}.bin`)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer }
  const at = new Float64Array(bin('at')), leads = at.length - 1, quotes = openSync(join(dir, 'quotes.txt'), 'r')
  const exact = new Map(raw.map((r, i) => [r[0], i]))
  for (const g of graph.nodes) {
    const i = exact.get(g.title)
    if (i === undefined) { exact.set(g.title, raw.length); raw.push([g.title, g.kind, g.year, g.end, g.about, 20, g.aka]) } else { raw[i]![1] = g.kind; raw[i]![2] = g.year; raw[i]![3] = g.end; raw[i]![6] = [...new Set([...raw[i]![6], ...g.aka])] }
  }
  const mine = graph.edges.map(e => ({ a: exact.get(graph.nodes[e.from]!.title)!, b: exact.get(graph.nodes[e.to]!.title)!, r: Math.max(0, RELATIONS.indexOf(e.evidence[0]!.relation as any)) }))
  const n = raw.length, m = leads + mine.length
  const join_ = <T extends Uint32Array | Float32Array | Uint8Array>(all: T, old: ArrayLike<number>, more: number[]) => { all.set(old); all.set(more, leads); return all }
  const from = join_(new Uint32Array(m), new Uint32Array(bin('from')), mine.map(e => e.a)), dest = join_(new Uint32Array(m), new Uint32Array(bin('dest')), mine.map(e => e.b))
  // What the free scorer thought, unless Jev has read the sentence. A link Jev doubts isn't followed at all: of those that DeepSeek
  // still passed, none of 19 read by hand were right.
  const second = existsSync(join(dir, 'j.bin')), rated = second ? new Uint8Array(bin('j')) : new Uint8Array(leads)
  const scored = new Float32Array(bin('p')).map((v, e) => (rated[e] ? (rated[e]! - 1) / 254 : second ? v * .6 : v))
  const p = join_(new Float32Array(m), scored, mine.map(() => .95)), rel = join_(new Uint8Array(m), new Uint8Array(bin('r')), mine.map(e => e.r))
  /** 1 for a link that holds, 2 for one that doesn't, 0 when nobody has looked. */
  const verdict = new Uint8Array(m).fill(1, leads); for (let e = 0; e < leads; e++) if (rated[e] && scored[e]! < DOUBT) verdict[e] = 2
  const hows = new Map<number, string>()
  const space = field(graph, raw.map(r => r[0]), raw.map(r => r[2]), raw.map(r => r[5]), { from, dest, p })
  const place = (i: number): Place => { const [title, kind, year, end, about] = raw[i]!, k = space.of[i]! * 3; return { title, kind, year, end, about, ...(k >= 0 && { at: [0, 1, 2].map(d => space.points[k + d]! / 32767 * 8) as [number, number, number] }) } }
  // Every link listed by its cause, and again by its effect for searching backwards.
  const start = new Uint32Array(n + 1), back = new Uint32Array(n + 1), into = new Uint32Array(m), out = new Uint32Array(m)
  for (let e = 0; e < m; e++) { start[from[e]! + 1]!++; back[dest[e]! + 1]!++ }
  for (let i = 0; i < n; i++) { start[i + 1]! += start[i]!; back[i + 1]! += back[i]! }
  const fillIn = back.slice(), fillOut = start.slice()
  for (let e = 0; e < m; e++) { into[fillIn[dest[e]!]!++] = e; out[fillOut[from[e]!]!++] = e }
  // Two half-known things joined by a vague sentence make a poor step, so fame counts a little beside likelihood.
  const cost = Float32Array.from({ length: m }, (_, e) => -Math.log(Math.max(.02, p[e]!)) + .9 / Math.log10(20 + raw[dest[e]!]![5]))

  // Every name, sorted, so that a prefix is one stretch of the list.
  const byName = raw.flatMap(([title, , , , , , aka], i) => [title, ...aka].map((t, k) => ({ name: fold(t), i, k }))).filter(x => x.name).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.k - b.k || a.i - b.i))
  const first = (name: string) => { let lo = 0, hi = byName.length; while (lo < hi) { const mid = (lo + hi) >> 1; byName[mid]!.name < name ? lo = mid + 1 : hi = mid } return lo }
  // And every name in one string, each concept's title before its others, so that a word in the middle of one is found too.
  const starts = new Uint32Array(n), titled = new Uint16Array(n); let length = 0
  const allNames = raw.map((r, i) => { const t = [r[0], ...r[6]].map(s => ` ${fold(s)} `), all = t.join('') + ' \n '; starts[i] = length; titled[i] = t[0]!.length; length += all.length; return all }).join('')
  /** How much there is to tell of something: what it is tied to here counts for more than how well known it is. */
  const worth = Float32Array.from({ length: n }, (_, i) => Math.log2(2 + raw[i]![5]) * .5 + Math.log2(1 + start[i + 1]! - start[i]! + back[i + 1]! - back[i]!) * .8)
  const nameAt = (p: number) => { let lo = 0, hi = n - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; starts[mid]! <= p ? lo = mid : hi = mid - 1 } return lo }
  const known = (t: string) => { const e = exact.get(t); if (e !== undefined) return e; const f = fold(t), x = byName[first(f)]; return x?.name === f ? x.i : -1 }

  // Descriptions are matched with the best-known concepts only. That is quicker, and right more often: somebody who describes
  // something means the famous one.
  function describer(model: Model) {
    const least = raw.length > KNOWN ? raw.map(r => r[5]).sort((a, b) => b - a)[KNOWN]! : 0, inGraph = new Set(graph.nodes.map(g => exact.get(g.title)))
    const keep = raw.flatMap((r, i) => (r[5] >= least || inGraph.has(i) ? [i] : [])), to = new Map(keep.map((i, k) => [i, k])), ties = { from: [] as number[], dest: [] as number[], weight: [] as number[] }
    for (let e = 0; e < m; e++) { const a = to.get(from[e]!), b = to.get(dest[e]!); if (a !== undefined && b !== undefined) { ties.from.push(a); ties.dest.push(b); ties.weight.push(p[e]!) } }
    const find = byMeaning(model, keep.map(i => `${raw[i]![0]}. ${raw[i]![4]}`), ties, k => raw[keep[k]!]![5])
    return (text: string, count: number) => find(text, count).map(k => keep[k]!)
  }
  const described = model && describer(model)

  function read(e: number, checked: boolean): Link {
    const ends = { id: e, cause: raw[from[e]!]![0], effect: raw[dest[e]!]![0], relation: RELATIONS[rel[e]!]!, checked }
    if (e >= leads) { const v = graph.edges[e - leads]!.evidence[0]!; return { ...ends, article: graph.articles[v.article]![0], quote: v.quote, how: v.how } }
    const b = Buffer.alloc(at[e + 1]! - at[e]!); readSync(quotes, b, 0, b.length, at[e]!)
    const [article = '', quote = ''] = b.toString().split('\t')
    return { ...ends, article, quote, ...(hows.has(e) && { how: hows.get(e) }) }
  }

  /** The likeliest chain, by the same rules the page uses: forward in time, no going on through general things, weakening only at the end. */
  function best(a: number, b: number, not: Set<number>, ok: Set<number>, used: Map<number, number>, facts: Map<number, Fact>, longest: number): number[] | null {
    const kindOf = (i: number) => facts.get(i)?.kind ?? raw[i]![1], yearOf = (i: number) => (facts.has(i) ? facts.get(i)!.year : raw[i]![2]), endOf = (i: number) => (facts.has(i) ? facts.get(i)!.end : raw[i]![3])
    const barred = (e: number) => not.has(e) || (verdict[e] === 2 && !ok.has(e))
    const far = new Uint8Array(n).fill(255); far[b] = 0
    let ring = [b], near = -1
    for (let d = 1; d <= longest && ring.length; d++) {
      const next: number[] = []
      for (const v of ring) for (let k = back[v]!; k < back[v + 1]!; k++) { const e = into[k]!, u = from[e]!; if (far[u] !== 255 || barred(e) || (rel[e] === 3 && v !== b) || kindOf(u) === 'place' || (u !== a && kindOf(u) === 'phenomenon')) continue; far[u] = d; next.push(u) }
      if (near < 0 && far[a] !== 255) near = d
      if (near >= 0 && d >= near + 3) break
      ring = next
    }
    if (near < 0) return null
    type Label = { at: number; late: number; cost: number; edge: number; prev: Label | null }
    let layer = new Map<number, Label>([[a, { at: a, late: yearOf(a) ?? -1e9, cost: 0, edge: -1, prev: null }]]), found: Label | null = null
    const limit = Math.min(longest, near + 3)
    for (let step = 1; step <= limit && layer.size; step++) {
      const next = new Map<number, Label>()
      for (const l of layer.values()) for (let k = start[l.at]!; k < start[l.at + 1]!; k++) {
        const e = out[k]!, v = dest[e]!
        if (far[v]! > limit - step || barred(e)) continue
        const kind = kindOf(v), year = yearOf(v), end = endOf(v)
        if ((rel[e] === 3 && v !== b) || (kind === 'phenomenon' && v !== b) || kind === 'person' || kind === 'place' || !fits(l.late, { year, end })) continue
        // Something long established can end a chain but not carry it on.
        if (v !== b && kind === 'development' && year !== null && l.late > year + slack(l.late)) continue
        const c = l.cost + (ok.has(e) || verdict[e] === 1 ? .05 : cost[e]!) + .35 + (used.get(e) ?? 0); if (found && c >= found.cost) continue
        const there = next.get(v); if (there && there.cost <= c) continue
        let seen = false; for (let x: Label | null = l; x && !seen; x = x.prev) seen = x.at === v
        if (!seen) next.set(v, { at: v, late: Math.max(l.late, year ?? -1e9), cost: c, edge: e, prev: l })
      }
      const done = next.get(b); if (done && (!found || done.cost < found.cost)) found = done
      next.delete(b)
      layer = next.size > 6000 ? new Map([...next].sort((x, y) => x[1].cost - y[1].cost).slice(0, 6000)) : next
    }
    const edges: number[] = []
    for (let l = found; l?.prev; l = l.prev) edges.unshift(l.edge)
    return edges.length ? edges : null
  }

  return {
    size: { concepts: n, leads: m }, field: space.points, star: k => (space.who[k] === undefined ? undefined : place(space.who[k]!)),
    find(text, most = 8) {
      const q = fold(text), scores = new Map<number, number>(); if (!q) return []
      // The thing itself first, then titles with that word in them, and only then what goes by some other name that begins like it.
      const rate = (i: number, fit: number) => { const s = worth[i]! + fit; if (s > (scores.get(i) ?? -99)) scores.set(i, s) }
      for (let k = first(q), seen = 0; k < byName.length && byName[k]!.name.startsWith(q) && seen < 5000; k++, seen++) {
        const { name, i, k: other } = byName[k]!; rate(i, name === q ? (other ? 9 : 14) : name[q.length] === ' ' ? (other ? 1 : 5) : other ? -2 : 3)
      }
      for (let p = allNames.indexOf(` ${q} `), seen = 0; p >= 0 && seen < 5000; p = allNames.indexOf(` ${q} `, p + 1), seen++) { const i = nameAt(p), whole = allNames.indexOf('  ', p + 1) - allNames.lastIndexOf('  ', p); rate(i, p - starts[i]! < titled[i]! ? 4 : Math.min(3, 6 * q.length / Math.max(1, whole))) }
      const hits = [...scores].sort((x, y) => y[1] - x[1]).slice(0, most).map(([i]) => i)
      // One word that starts a name is a name being typed. More than that may be a description.
      if (described && hits.length < most && q.length > 3 && (!hits.length || q.includes(' '))) hits.push(...described(text, most).filter(i => !hits.includes(i)).slice(0, most - hits.length))
      return hits.map(place)
    },
    named: t => { const i = known(t); return i < 0 ? undefined : place(i) },
    about: t => { const i = exact.get(t); return i === undefined ? undefined : place(i) },
    recall(torn) { const bad = new Set(torn); if (bad.size) for (let e = 0; e < leads; e++) if (bad.has(`${raw[from[e]!]![0]}\n${raw[dest[e]!]![0]}`)) verdict[e] = 2 },
    link: id => (Number.isInteger(id) && id >= 0 && id < leads ? read(id, verdict[id] === 1) : undefined),
    settle(id, holds, how) { if (id < leads) { verdict[id] = holds ? 1 : 2; if (holds) hows.set(id, how) } },
    learn({ title, kind, year, end }) { const i = exact.get(title); if (i !== undefined) { raw[i]![1] = kind as Kind; raw[i]![2] = year; raw[i]![3] = end } },
    beside(title, isBack, not = new Set(), most = 8) {
      const i = known(title), best = new Map<number, { e: number; cost: number }>(); if (i < 0) return { stops: [], links: [] }
      const [edge, list, other] = isBack ? [back, into, from] : [start, out, dest], have = new Set<number>()
      for (let k = edge[i]!; k < edge[i + 1]!; k++) if (list[k]! >= leads) have.add(other[list[k]!]!)
      for (let k = edge[i]!; k < edge[i + 1]!; k++) {
        const e = list[k]!, j = other[e]!, [a, b] = isBack ? [raw[j]!, raw[i]!] : [raw[i]!, raw[j]!]
        if (e >= leads || j === i || have.has(j) || not.has(e) || verdict[e] === 2 || (second && p[e]! < LIKELY) || (raw[j]![1] as string) === 'place' || (a[2] !== null && (!fits(a[2], { year: b[2], end: b[3] }) || (isBack && b[2] !== null && a[2] > b[2] + slack(b[2]))))) continue
        // A general thing explains less than something that happened, and is where a thread ends.
        const cost = -Math.log(p[e]!) + .9 / Math.log10(20 + raw[j]![5]) + (raw[j]![1] === 'phenomenon' ? .25 : 0), had = best.get(j)
        if (!had || cost < had.cost) best.set(j, { e, cost })
      }
      const found = [...best].sort((x, y) => x[1].cost - y[1].cost).slice(0, most)
      return { stops: [i, ...found.map(f => f[0])].map(place), links: found.map(([, { e }]) => read(e, verdict[e] === 1)) }
    },
    trails(x, y, not = new Set(), ok = new Set(), facts = [], most = 3) {
      const a = known(x), b = known(y); if (a < 0 || b < 0 || a === b) return []
      const told = new Map(facts.flatMap(f => { const i = exact.get(f.title); return i === undefined ? [] : [[i, f] as const] }))
      const found: Trail[] = [], used = new Map<number, number>(), seen = new Set<string>()
      for (let k = 0; k < most; k++) {
        const edges = best(a, b, not, ok, used, told, 9); if (!edges) break
        for (const e of edges) used.set(e, (used.get(e) ?? 0) + (ok.has(e) || verdict[e] === 1 ? .1 : 1.6)) // the next one should go another way
        const key = edges.join(); if (seen.has(key)) continue
        seen.add(key); found.push({ stops: [a, ...edges.map(e => dest[e]!)].map(place), links: edges.map(e => read(e, ok.has(e) || verdict[e] === 1)) })
      }
      return found
    },
  }
}
