// Search over the causal graph. Shared by the browser, the command line and the tests.

/**
 * @typedef {'event'|'development'|'phenomenon'|'person'} Kind
 * @typedef {{ title: string, kind: Kind, year: number|null, end: number|null, about: string, aka: string[] }} Node
 * @typedef {{ article: number, quote: string, how: string, strength: number, relation: string, mine?: boolean, lead?: boolean, words?: string[] }} Evidence  words: the telling ones, when the sentence itself has yet to come; mine: checked by the visitor's own model; lead: checked by nobody
 * @typedef {{ from: number, to: number, weakens: boolean, weight?: number, evidence: Evidence[] }} Edge  weight: how much it mattered to the effect, 0 to 3
 * @typedef {{ nodes: Node[], edges: Edge[], articles: [string, number][], spot?: { h: ArrayLike<number>, turn: ArrayLike<number> } }} Graph  spot: where in the ball everything goes, when that has been worked out already
 * @typedef {Graph & { out: number[][], in: number[][] }} Index
 * @typedef {{ edges: number[], leaps: number[], cost: number }} Path  cost: how much of a stretch the whole chain is, lower is better; leaps: positions in the chain of links that go on through a concept the chain didn't bring about
 * @typedef {{ carry: number[], whole: number, surprise: number, tale: string }} Story  what a model that read the chain whole made of it. whole: how believable, 1 to 5; carry: how well each stop in the middle carries it on, 0 to 3
 * @typedef {{ maxSteps?: number, banned?: Set<number>, allowLeaps?: boolean, told?: Map<string, Story>, after?: { late: number, carried: boolean, seen: Set<number> }|null, dist?: Map<number, number>, first?: boolean, strict?: boolean }} Options
 *   told: by keyOf(). after: what a chain that is being gone on with has been through. first: only the shortest. strict: a real chain or nothing
 */

/** Older dates are vaguer. @param {number} year */
const slack = year => (year > 1900 ? 1 : year > 1500 ? 10 : year > 500 ? 40 : 100)

/**
 * Could something already under way in `year` still have affected this? A finished event can't be; one still going on can.
 * @param {number} year @param {{ year: number|null, end: number|null }} node
 */
export const fits = (year, node) => node.year === null || node.end === null || year <= node.end + slack(year)

/** @param {Graph} graph @returns {Index} */
export function index(graph) {
  /** @type {Index} */
  const ix = { ...graph, out: graph.nodes.map(() => []), in: graph.nodes.map(() => []) }
  // Nothing can bring about what was already over. A handful of links say so, mostly because one of the dates is wrong.
  const late = (/** @type {Edge} */ e) => { const a = graph.nodes[e.from]?.year ?? null, b = graph.nodes[e.to]?.end ?? null; return a !== null && b !== null && a > b }
  graph.edges.forEach((e, i) => { if (late(e)) return; ix.out[e.from]?.push(i); ix.in[e.to]?.push(i) })
  return ix
}

const ODDS = [0, 0.45, 0.75, 0.92]
/** Lower is better supported: strong claims, and claims several articles make. @param {Edge} e */
const doubt = e => -Math.log(1 - e.evidence.reduce((miss, v) => miss * (1 - (ODDS[v.strength] ?? 0.45)), 1))

/** @type {WeakMap<Edge, Set<string>>} */
const spoken = new WeakMap()
/** The telling words of a link's sentence. @param {Edge} e */
function wordsOf(e) { let w = spoken.get(e); if (!w) spoken.set(e, w = new Set(wordsIn(e))); return w }
/** @param {{ evidence: Evidence[] }} e @returns {string[]} */
export const wordsIn = e => e.evidence.slice(0, 1).flatMap(v => v.words ?? `${v.quote} ${v.how}`.toLowerCase().match(/[a-z]{5,}/g) ?? [])

/**
 * How much of a stretch it is to go on along `e` after `before`. Every link of a chain can hold while the chain says nothing, so this
 * is not only about the link: vague stops in the middle, steps back in time and links that hardly mattered cost most. What each
 * costs was learned from 1,971 chains a model had read whole. Counting steps alone foretold its verdict three times worse.
 * @param {Index} ix @param {Edge} e @param {Edge|null} before
 */
export function stretch(ix, e, before) {
  const a = /** @type {Node} */ (ix.nodes[e.from]), b = /** @type {Node} */ (ix.nodes[e.to]), v = e.evidence[0]
  let c = .12 + .05 * doubt(e) + (e.weight === 0 ? .4 : e.weight === 1 ? .2 : e.weight === 3 ? -.02 : 0) + (v && v.strength < 2 ? .08 : 0) + (e.weakens ? .06 : 0)
  if (a.year === null) c += .05
  else if (b.year !== null && b.year < a.year - 20) c += .2
  if (!before) return c + (a.kind === 'phenomenon' ? .17 : 0)
  // How the middle one was brought about and how it then acted should be about the same thing.
  let shared = 0; const heard = wordsOf(before), named = fold(a.title); for (const w of wordsOf(e)) if (heard.has(w) && !named.includes(w)) shared++
  return c + (a.kind === 'phenomenon' ? .08 : a.kind === 'development' ? .05 : 0) - .03 * Math.min(3, shared) - (before.evidence[0]?.article === v?.article ? .04 : 0)
}

/** Hops back from `target` along usable edges. @param {Index} ix @param {number} target @param {Set<number>} banned @param {number} max */
function distancesTo(ix, target, banned, max) {
  const dist = new Map([[target, 0]])
  let ring = [target]
  for (let d = 1; d <= max && ring.length; d++) {
    const next = []
    for (const v of ring) for (const i of ix.in[v] ?? []) {
      const e = /** @type {Edge} */ (ix.edges[i])
      if (banned.has(i) || dist.has(e.from) || (e.weakens && v !== target)) continue
      dist.set(e.from, d); next.push(e.from)
    }
    ring = next
  }
  return dist
}

/**
 * The best-supported chain of every length up to maxSteps. Three rules make a chain causal rather than just connected:
 *  1. It never runs backwards in time. The search carries how late the chain has got, not just each edge's own dates.
 *  2. Something that weakened X can only end a chain at X: it can't then act through the X it weakened.
 *  3. It can't go on through a concept it didn't bring about ("a leap"): a general phenomenon, since one century's
 *     inflation didn't cause another's, or something long established, since the Soviet collapse spread capitalism but
 *     isn't behind what capitalism had always done. allowLeaps lifts this once per chain and reports where: with more, anything reaches anything.
 *
 * @param {Index} ix @param {number} from @param {number} to @param {Options} [options]
 * @returns {(Path|undefined)[]} indexed by number of steps
 */
export function chains(ix, from, to, { maxSteps = 10, banned = new Set(), allowLeaps = false, after = null, dist = distancesTo(ix, to, banned, maxSteps), first = false } = {}) {
  /** @typedef {{ at: number, late: number, carried: boolean, cost: number, edge: number, prev: Label|null, leap: boolean, leapt: boolean }} Label */
  /** @type {(Path|undefined)[]} */
  const found = []
  if (from === to) return found
  if (!dist.has(from)) return found
  const start = /** @type {Node} */ (ix.nodes[from])
  /** @type {Map<number, Label[]>} */
  let layer = new Map([[from, [{ at: from, late: Math.max(after?.late ?? -Infinity, start.year ?? -Infinity), carried: after?.carried || start.kind !== 'phenomenon', cost: 0, edge: -1, prev: null, leap: false, leapt: false }]]])

  for (let step = 1; step <= maxSteps && layer.size; step++) {
    /** @type {Map<number, Label[]>} */
    const next = new Map()
    for (const labels of layer.values()) for (const label of labels) {
      const here = /** @type {Node} */ (ix.nodes[label.at])
      const established = here.kind === 'development' && here.year !== null && label.late > here.year + slack(label.late)
      for (const i of ix.out[label.at] ?? []) {
        const e = /** @type {Edge} */ (ix.edges[i])
        const there = /** @type {Node} */ (ix.nodes[e.to])
        const left = dist.get(e.to)
        if (left === undefined || step + left > maxSteps || banned.has(i)) continue
        if (e.weakens && e.to !== to) continue
        if (!fits(label.late, there)) continue
        const leap = established || (here.kind === 'phenomenon' && label.carried && there.kind !== 'phenomenon')
        if (leap && (!allowLeaps || label.leapt)) continue
        let seen = after?.seen.has(e.to) ?? false
        for (let l = /** @type {Label|null} */ (label); l && !seen; l = l.prev) seen = l.at === e.to
        if (seen) continue
        keep(next, {
          at: e.to, late: Math.max(label.late, there.year ?? -Infinity), carried: label.carried || there.kind !== 'phenomenon',
          cost: label.cost + stretch(ix, e, label.prev ? /** @type {Edge} */ (ix.edges[label.edge]) : null) + (leap ? 1.5 : 0), edge: i, prev: label, leap, leapt: leap || label.leapt,
        })
      }
    }
    const arrived = next.get(to)?.reduce((a, b) => (b.cost < a.cost ? b : a))
    if (arrived) {
      const edges = [], leaps = []
      for (let l = arrived, n = step; l.prev; l = l.prev, n--) { edges.unshift(l.edge); if (l.leap) leaps.unshift(n - 1) }
      found[step] = { edges, leaps, cost: arrived.cost }
      if (first) return found
    }
    next.delete(to)
    layer = next
  }
  return found

  /** Keep only labels no other beats on lateness, freedom and support at once. @param {Map<number, Label[]>} map @param {Label} l */
  function keep(map, l) {
    const rivals = map.get(l.at) ?? []
    if (rivals.some(r => r.late <= l.late && r.cost <= l.cost && r.carried <= l.carried && r.leapt <= l.leapt)) return
    map.set(l.at, [...rivals.filter(r => !(l.late <= r.late && l.cost <= r.cost && l.carried <= r.carried && l.leapt <= r.leapt)), l]
      .sort((a, b) => a.cost - b.cost).slice(0, 8))
  }
}

/**
 * Where somebody who pulls the thread themselves can go next, by the same rules: everything the last stop brought about that this chain
 * may go on through, and how many steps are left from there, or null when the end is out of reach.
 * @param {Index} ix @param {number} from @param {number[]} edges the links pulled so far @param {number} to @param {{ maxSteps?: number, look?: number }} [options]
 *   look: how many of them to follow to the end. The nearest are looked at first.
 * @returns {{ edge: number, node: number, left: number|null }[]}
 */
export function onward(ix, from, edges, to, { maxSteps = 10, look = 16 } = {}) {
  const stops = [from, ...edges.map(i => /** @type {Edge} */ (ix.edges[i]).to)], at = /** @type {number} */ (stops.at(-1)), seen = new Set(stops), node = (/** @type {number} */ i) => /** @type {Node} */ (ix.nodes[i])
  const late = Math.max(...stops.map(i => node(i).year ?? -Infinity)), carried = stops.some(i => node(i).kind !== 'phenomenon'), here = node(at), rest = maxSteps - edges.length - 1
  if (at === to || rest < 0) return []
  /** @type {Map<number, number>} the best sentence for each */
  const best = new Map(), before = edges.length ? /** @type {Edge} */ (ix.edges[/** @type {number} */ (edges.at(-1))]) : null, cost = (/** @type {number} */ i) => stretch(ix, /** @type {Edge} */ (ix.edges[i]), before)
  // What was there long before the chain came by, or is only a general thing, can't pass it on.
  const stuck = here.kind === 'development' && here.year !== null && late > here.year + slack(late)
  for (const i of ix.out[at] ?? []) {
    const e = /** @type {Edge} */ (ix.edges[i]), there = node(e.to), had = best.get(e.to)
    if (stuck || seen.has(e.to) || (e.weakens && e.to !== to) || !fits(late, there) || (here.kind === 'phenomenon' && carried && there.kind !== 'phenomenon')) continue
    if (had === undefined || cost(i) < cost(had)) best.set(e.to, i)
  }
  const dist = distancesTo(ix, to, new Set(), rest)
  const near = new Set([...best.keys()].filter(v => dist.has(v)).sort((a, b) => (dist.get(a) ?? 0) - (dist.get(b) ?? 0)).slice(0, look))
  return [...best].map(([v, edge]) => {
    const steps = v === to ? 0 : near.has(v) ? chains(ix, v, to, { maxSteps: rest, dist, first: true, after: { late, carried, seen } }).findIndex(Boolean) : -1
    return { edge, node: v, left: steps < 0 ? null : steps }
  })
}

/**
 * Up to `most` of those to choose from: always one that goes the shortest way, another that gets there, and well-known ones that may not. In order of time,
 * so that the order gives nothing away.
 * @param {Index} ix @param {ReturnType<typeof onward>} all @param {number} to
 */
export function choices(ix, all, to, most = 6) {
  const known = (/** @type {{ node: number }} */ c) => (ix.out[c.node]?.length ?? 0) + (ix.in[c.node]?.length ?? 0), open = all.filter(c => c.left !== null).sort((a, b) => /** @type {number} */ (a.left) - /** @type {number} */ (b.left) || known(b) - known(a))
  const good = open.slice(0, 2), rest = all.filter(c => !good.includes(c)).sort((a, b) => Number((ix.out[b.node]?.length ?? 0) > 0) - Number((ix.out[a.node]?.length ?? 0) > 0) || known(b) - known(a))
  const end = all.find(c => c.node === to)
  return [...new Set([...(end ? [end] : []), ...good, ...rest])].slice(0, most).sort((a, b) => (ix.nodes[a.node]?.year ?? 1e9) - (ix.nodes[b.node]?.year ?? 1e9) || a.node - b.node)
}

/** Could these links, in this order, all be one chain? The same three rules, for a chain somebody is still building. @param {Index} ix @param {number[]} edges */
export function holds(ix, edges) {
  let late = -Infinity, carried = false
  for (const [k, i] of edges.entries()) {
    const e = /** @type {Edge} */ (ix.edges[i]), a = /** @type {Node} */ (ix.nodes[e.from]), b = /** @type {Node} */ (ix.nodes[e.to])
    if (k && ((a.kind === 'phenomenon' && carried && b.kind !== 'phenomenon') || (a.kind === 'development' && a.year !== null && late > a.year + slack(late)))) return false
    late = Math.max(late, a.year ?? -Infinity); carried ||= a.kind !== 'phenomenon'
    if ((e.weakens && k < edges.length - 1) || !fits(late, b)) return false
  }
  return true
}

/** Was the cause there first? What joined in later changed a thing, but isn't what led to it. @param {Index} ix @param {number} i */
const before = (ix, i) => { const e = /** @type {Edge} */ (ix.edges[i]), a = ix.nodes[e.from]?.year ?? null, b = ix.nodes[e.to]?.year ?? null; return a === null || b === null || a <= b + slack(b) }

/**
 * From one thing alone: everything that can come before the first of these links, or after the last, the likeliest to matter first.
 * @param {Index} ix @param {number} root @param {number[]} edges in order of time @param {boolean} back
 * @param {Set<number>} [not] concepts to keep out of it
 * @returns {{ edge: number, node: number, more: boolean, cost: number }[]} more: whether the thread is known to go on from there
 */
export function beside(ix, root, edges, back, not) {
  const list = back ? ix.in : ix.out, end = back ? 'from' : 'to', far = (/** @type {number} */ i) => /** @type {Edge} */ (ix.edges[i])[end], join = (/** @type {number} */ i, /** @type {number[]} */ all) => (back ? [i, ...all] : [...all, i])
  const seen = new Set([root, ...edges.map(far)]), next = edges.at(back ? 0 : -1), here = next === undefined ? root : far(next)
  /** @type {Map<number, { edge: number, node: number, more: boolean, cost: number }>} */
  const best = new Map()
  for (const i of list[here] ?? []) {
    const node = far(i), way = join(i, edges); if (seen.has(node) || not?.has(node) || (back && !before(ix, i)) || !holds(ix, way)) continue
    const e = /** @type {Edge} */ (ix.edges[i]), beyond = next === undefined ? null : /** @type {Edge} */ (ix.edges[next])
    const links = (ix.in[node]?.length ?? 0) + (ix.out[node]?.length ?? 0), more = (list[node] ?? []).some(k => !seen.has(far(k)) && far(k) !== node && (!back || before(ix, k)) && holds(ix, join(k, way)))
    const cost = (back ? stretch(ix, e, null) + (beyond ? stretch(ix, beyond, e) - stretch(ix, beyond, null) : 0) : stretch(ix, e, beyond)) - .05 * Math.log2(1 + links) - (more ? .12 : 0) + ([.3, .15, 0, -.15][e.weight ?? 2] ?? 0) // whoever asks what led to it wants what mattered
    if (cost < (best.get(node)?.cost ?? Infinity)) best.set(node, { edge: i, node, more, cost })
  }
  return [...best.values()].sort((a, b) => a.cost - b.cost)
}

/**
 * Follow it for them: from where the thread has got to, the chain that goes furthest without becoming a stretch.
 * @param {Index} ix @param {number} root @param {number[]} edges @param {boolean} back @param {number} [most] links in all @param {Set<number>} [not] concepts to keep out of it @returns {number[]}
 */
export function furthest(ix, root, edges, back, most = 7, not) {
  let layer = [{ edges, cost: 0 }], best = { edges, worth: Infinity }, other = best
  for (let n = edges.length; n < most && layer.length; n++) {
    const next = layer.flatMap(l => beside(ix, root, l.edges, back, not).slice(0, 8).map(c => ({ edges: back ? [c.edge, ...l.edges] : [...l.edges, c.edge], cost: l.cost + c.cost })))
    layer = next.sort((a, b) => a.cost - b.cost).slice(0, 30)
    // Each link that holds is worth having, so a longer chain wins until its next link costs more than that.
    // It should end at something it led to. What was there already will only do if there is nothing else.
    for (const l of layer) {
      const worth = l.cost - .12 * l.edges.length, led = verb(ix, { edges: l.edges, leaps: [], cost: 0 }) !== 'fed into'
      if (led && worth < best.worth) best = { edges: l.edges, worth }
      if (!led && worth < other.worth) other = { edges: l.edges, worth }
    }
  }
  return best.edges === edges ? other.edges : best.edges
}

/** Did this hardly matter? Of a link nobody has weighed, one that only contributed is taken not to have. @param {Edge} e */
const slight = e => (e.weight === undefined ? e.evidence[0]?.relation === 'contributed' : e.weight < 2)

/**
 * All of it at once: the ways in which one thing came about, or what it set going, each a thread of its own that shares nothing with the others.
 * @param {Index} ix @param {number} root @param {boolean} back @param {number} [most] threads @param {number} [long] links in each
 * @returns {number[][]} the links of each in order of time, the one that mattered most first
 */
export function strands(ix, root, back, most = 5, long = 4) {
  // And nothing came of a thing that was there before it.
  const year = ix.nodes[root]?.year ?? null, older = (/** @type {Node} */ n) => !back && year !== null && n.year !== null && n.year < year - slack(year)
  const first = beside(ix, root, [], back).filter(c => !older(/** @type {Node} */ (ix.nodes[c.node]))), all = []
  // Beyond the first link, only things with a date: whatever leads on to climate change or tax tells little of this one.
  const taken = new Set([...ix.nodes.flatMap((n, i) => (n.kind === 'phenomenon' || older(n) ? [i] : [])), ...first.slice(0, most).map(c => c.node)])
  for (const c of first.slice(0, most)) {
    taken.delete(c.node); const way = furthest(ix, root, [c.edge], back, long, taken), out = back ? [...way].reverse() : way, weak = out.findIndex((i, k) => k > 0 && slight(/** @type {Edge} */ (ix.edges[i])))
    const kept = weak < 0 ? out : out.slice(0, weak), edges = back ? [...kept].reverse() : kept; all.push(edges) // a thread ends before a link that hardly mattered
    for (const n of along(ix, { edges, leaps: [], cost: 0 })) if (n !== root) taken.add(n)
  }
  return all
}

/**
 * Answer "connect a and b" as truthfully as the graph allows.
 * @param {Index} ix @param {number} a @param {number} b @param {Options} [options]
 * @returns {{ kind: 'forward'|'backward', chains: (Path|undefined)[] } | { kind: 'common', root: number, toA: Path, toB: Path } | { kind: 'none' }}
 */
export function connect(ix, a, b, options = {}) {
  for (const allowLeaps of options.strict ? [false] : [false, true]) {
    const forward = chains(ix, a, b, { ...options, allowLeaps })
    if (forward.length) return { kind: 'forward', chains: forward }
    const backward = chains(ix, b, a, { ...options, allowLeaps })
    if (backward.length) return { kind: 'backward', chains: backward }
    if (!allowLeaps && !options.strict) {
      const shared = commonCause(ix, a, b, options)
      if (shared) return shared
    }
  }
  return { kind: 'none' }
}

/** The nearest thing that led to both. @param {Index} ix @param {number} a @param {number} b @param {Options} options */
function commonCause(ix, a, b, options) {
  const banned = options.banned ?? new Set()
  const da = distancesTo(ix, a, banned, 6), db = distancesTo(ix, b, banned, 6)
  const roots = [...da.keys()]
    .filter(n => n !== a && n !== b && db.has(n) && ix.nodes[n]?.kind !== 'phenomenon')
    .sort((x, y) => (da.get(x) ?? 0) + (db.get(x) ?? 0) - (da.get(y) ?? 0) - (db.get(y) ?? 0))
  for (const root of roots.slice(0, 80)) {
    const toA = chains(ix, root, a, { ...options, maxSteps: 7 }).find(Boolean)
    const toB = toA && chains(ix, root, b, { ...options, maxSteps: 7 }).find(Boolean)
    if (toA && toB) return { kind: /** @type {const} */ ('common'), root, toA, toB }
  }
  return null
}

/** @param {string} s */
export const fold = s => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * How well a concept's names fit what was typed, or 0. The thing itself comes first, then titles with those words in them, and only
 * then what goes by some other name like it. What stands in brackets only says which one is meant.
 * @param {string} q folded @param {string[]} names folded, its title first
 */
export function fit(q, names) {
  let best = 0
  names.forEach((name, k) => {
    const s = name === q ? (k ? 9 : 14) : name.startsWith(q + ' ') ? (k ? 1 : 5) : name.startsWith(q) ? (k ? .5 : 3) : ` ${name}`.includes(` ${q}`) ? (k ? .5 : 4) : q.split(' ').every(w => ` ${name}`.includes(` ${w}`)) ? (k ? .3 : 2) : 0
    if (s > best) best = s
  })
  return best
}

/** How a concept is written in an address. @param {string} title */
export const slug = title => fold(title.replace(/['’]/g, '').normalize('NFKD').replace(/\p{M}/gu, '')).replace(/[^\p{L}\p{N} ]/gu, '').replace(/ +/g, '-')

/** @type {Map<string, string>} Worked out once for each name, as the page asks again whenever a link is added. */
const written = new Map()
/** @param {string} name */
const address = name => { let s = written.get(name); if (s === undefined) written.set(name, s = slug(name)); return s }

/** Every concept by its address, under its other names too. A title beats another concept's other name, then the better connected wins. @param {Index} ix */
export function slugs(ix) {
  /** @type {Map<string, number>} */
  const map = new Map()
  const links = (/** @type {number} */ i) => (ix.in[i]?.length ?? 0) + (ix.out[i]?.length ?? 0)
  ix.nodes.forEach((n, i) => { const s = address(n.title), other = map.get(s); if (other === undefined || links(i) > links(other)) map.set(s, i) })
  /** @type {Map<string, number>} */
  const other = new Map()
  ix.nodes.forEach((n, i) => n.aka.forEach(t => { const s = address(t), had = other.get(s); if (s && !map.has(s) && (had === undefined || links(i) > links(had))) other.set(s, i) }))
  for (const [s, i] of other) map.set(s, i)
  return map
}

/** @param {number|null} y */
export const yearText = y => (y === null ? '' : y < 0 ? `${-y} BC` : `${y}`)

/**
 * What a chain did to its last concept. It can end at something already there when the chain arrived, but didn't lead to it.
 * @param {Index} ix @param {Path} path
 */
export function verb(ix, path) {
  const e = /** @type {Edge} */ (ix.edges[path.edges.at(-1) ?? -1]), there = /** @type {Node} */ (ix.nodes[e.to])
  if (e.weakens) return path.edges.length > 1 ? 'helped weaken' : 'weakened'
  const late = Math.max(...path.edges.map(i => ix.nodes[ix.edges[i]?.from ?? -1]?.year ?? -Infinity))
  return there.year !== null && late > there.year + slack(late) ? 'fed into' : 'led to'
}

/**
 * What to say about a and b: the headline, and the one chain to show. The page and the share card both use this.
 * @param {Index} ix @param {number} a @param {number} b @param {number} steps wanted, or 0 for the most believable @param {Options} [options]
 */
export function answer(ix, a, b, steps, options) {
  const A = ix.nodes[a]?.title ?? '', B = ix.nodes[b]?.title ?? ''
  const result = connect(ix, a, b, options)
  if (result.kind === 'none') return { result, path: null, steps: 0, lengths: /** @type {number[]} */ ([]), headline: `Cold case: no chain of causes joins ${A} and ${B}` }
  if (result.kind === 'common') {
    const path = result.toB.edges.length > result.toA.edges.length ? result.toB : result.toA
    return { result, path, steps: 0, lengths: [], headline: `Neither led to the other, but ${ix.nodes[result.root]?.title} led to both` }
  }
  const lengths = result.chains.flatMap((c, n) => (c ? [n] : []))
  /** How believable a chain is: as read, or as far as it can be guessed. @param {number} k */
  const worth = k => { const p = /** @type {Path} */ (result.chains[k]), read = options?.told?.get(keyOf(ix, p)); return read ? read.whole - p.cost * .1 : 3.3 - p.cost * .3 }
  const n = steps ? lengths.reduce((x, y) => (Math.abs(y - steps) < Math.abs(x - steps) ? y : x)) : lengths.reduce((x, y) => (worth(y) > worth(x) ? y : x), lengths[0] ?? 0)
  const [first, last] = result.kind === 'forward' ? [A, B] : [B, A]
  const path = result.chains[n] ?? null
  return { result, path, steps: n, lengths, headline: `${first} ${path ? verb(ix, path) : 'led to'} ${last} in ${n} step${n === 1 ? '' : 's'}${path?.leaps.length ? ', if you allow one leap' : ''}` }
}

/** The concepts along a chain, first to last. @param {Index} ix @param {Path} path */
export const along = (ix, path) => path.edges.flatMap((i, k) => { const e = /** @type {Edge} */ (ix.edges[i]); return k ? [e.to] : [e.from, e.to] })

/** What a chain is known by, whatever the order of the graph's links. @param {Index} ix @param {Path} path */
export const keyOf = (ix, path) => along(ix, path).map(i => ix.nodes[i]?.title).join('\n')

/** @param {Index} ix @param {Path} path */
export const stops = (ix, path) => along(ix, path).map(i => ({ title: ix.nodes[i]?.title ?? '', when: yearText(ix.nodes[i]?.year ?? null) }))
