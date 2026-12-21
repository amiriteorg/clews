// The graph in two halves. Its map is what a search and the ball need: a sixth of the whole, so a phone is ready sooner. What the
// sentences say comes after, for a few concepts at a time, when somebody is about to read them.
import { layout } from './ball.js'
import { fold, index, wordsIn } from './search.js'

/**
 * @typedef {import('./search.js').Graph} Graph
 * @typedef {{ of: string, titles: string[], kinds: string, years: (number|null)[], ends: (number|null)[], from: number[], to: number[], weights: string, evidence: number[][], words: string, telling: number[][], spots: string, articles: Graph['articles'] }} Map  of: which graph this is; evidence: article, strength and relation for each link, one after another; telling: which words of its sentence a link shares with one beside it; spots: where in the ball each concept goes, as working that out takes a slow phone a third of a second
 * @typedef {Record<string, { about: string, links: Record<string, [string, string][]> }>} Said  by title, and then by the title it led to: quote and how, for each piece of evidence
 */
const KINDS = /** @type {const} */ (['event', 'development', 'phenomenon', 'person']), RELATIONS = ['caused', 'enabled', 'contributed', 'weakened']
export const PARTS = 128
/** Which part a concept is in. @param {string} title */
export const partOf = title => { let h = 7; for (let i = 0; i < title.length; i++) h = Math.imul(h ^ title.charCodeAt(i), 16777619); return (h >>> 8) % PARTS }

/** @param {Graph} graph @param {string} of @returns {Map} */
export function pack(graph, of) {
  const ix = index(graph), words = graph.edges.map(e => new Set(wordsIn(e))), kept = graph.edges.map(() => /** @type {Set<string>} */ (new Set()))
  // How well two links go together depends on the words they share, and on nothing else in their sentences.
  graph.nodes.forEach((n, i) => {
    const [came, led] = [ix.in[i] ?? [], ix.out[i] ?? []], heard = new Set(came.flatMap(k => [...(words[k] ?? [])])), named = fold(n.title)
    const shared = new Set(led.flatMap(k => [...(words[k] ?? [])]).filter(w => heard.has(w) && !named.includes(w)))
    for (const k of [...came, ...led]) for (const w of words[k] ?? []) if (shared.has(w)) kept[k]?.add(w)
  })
  const often = new Map(); for (const s of kept) for (const w of s) often.set(w, (often.get(w) ?? 0) + 1)
  const list = [...often.keys()].sort((a, b) => often.get(b) - often.get(a)), at = new Map(list.map((w, i) => [w, i])), { h, turn } = layout(ix)
  return {
    of, titles: graph.nodes.map(n => n.title), kinds: graph.nodes.map(n => KINDS.indexOf(n.kind)).join(''), years: graph.nodes.map(n => n.year), ends: graph.nodes.map(n => n.end),
    from: graph.edges.map(e => e.from), to: graph.edges.map(e => e.to), weights: graph.edges.map(e => e.weight ?? '-').join(''),
    evidence: graph.edges.map(e => e.evidence.flatMap(v => [v.article, v.strength, RELATIONS.indexOf(v.relation)])),
    words: list.join(' '), telling: kept.map(s => [...s].map(w => at.get(w)).sort((a, b) => a - b)), spots: btoa([...h, ...turn].map(v => Math.round(Math.max(0, Math.min(1, v)) * 65535)).map(v => String.fromCharCode(v >> 8, v & 255)).join('')), articles: graph.articles,
  }
}

/** The graph again, with every sentence still empty. @param {Map} map @returns {Graph} */
export function unpack(map) {
  const words = map.words.split(' '), n = map.titles.length, bytes = atob(map.spots), spots = Float32Array.from({ length: n * 2 }, (_, i) => (bytes.charCodeAt(i * 2) * 256 + bytes.charCodeAt(i * 2 + 1)) / 65535)
  return {
    nodes: map.titles.map((title, i) => ({ title, kind: KINDS[Number(map.kinds[i])] ?? 'event', year: map.years[i] ?? null, end: map.ends[i] ?? null, about: '', aka: [] })),
    edges: map.from.map((from, i) => {
      const n = map.evidence[i] ?? [], evidence = []
      for (let k = 0; k < n.length; k += 3) evidence.push({ article: n[k] ?? 0, quote: '', how: '', strength: n[k + 1] ?? 0, relation: RELATIONS[n[k + 2] ?? 0] ?? '', ...(!k && { words: (map.telling[i] ?? []).map(w => words[w] ?? '') }) })
      return { from, to: map.to[i] ?? 0, weakens: evidence[0]?.relation === 'weakened', ...(map.weights[i] !== '-' && { weight: Number(map.weights[i]) }), evidence }
    }),
    articles: map.articles, spot: { h: spots.subarray(0, n), turn: spots.subarray(n) },
  }
}

/** What the sentences say, in as many parts. By name, so that a part of a newer graph still fits. @param {Graph} graph */
export function sentences(graph) {
  const parts = Array.from({ length: PARTS }, () => /** @type {Said} */ ({})), one = graph.nodes.map(n => (/** @type {Said} */ (parts[partOf(n.title)])[n.title] = { about: n.about, links: {} }))
  for (const e of graph.edges) { const a = one[e.from]; if (a) a.links[nameOf(graph, e)] = e.evidence.map(v => [v.quote, v.how]) }
  return parts
}
/** @param {Graph} graph @param {Graph['edges'][number]} e */
const nameOf = (graph, e) => `${e.weakens ? '-' : ''}${graph.nodes[e.to]?.title}`

/** Put a part's sentences where they belong. @param {Graph} graph @param {(title: string) => { node: number, out: number[] } | undefined} find @param {Said} said */
export function fill(graph, find, said) {
  for (const [title, { about, links }] of Object.entries(said)) {
    const found = find(title), n = found && graph.nodes[found.node]; if (!found || !n) continue
    n.about ||= about
    for (const i of found.out) { const e = graph.edges[i], rows = e && links[nameOf(graph, e)]; rows?.forEach(([quote, how], k) => { const v = e?.evidence[k]; if (v && !v.quote) { v.quote = quote; v.how = how } }) }
  }
}
