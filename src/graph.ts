import { fits, type Graph, type Index, type Kind } from '../web/search.js'

/** One claim with both ends resolved to articles and classified. Null where that didn't work out. */
export interface Row {
  ct: string | null; et: string | null; relation: string; strength: number; mechanism: string; quote: string; verdict: string | null
  article: string; revid: number
  ck: Kind | 'place' | null; cy: number | null; cend: number | null; ek: Kind | 'place' | null; ey: number | null; eend: number | null
}

/**
 * Merge reviewed claims into one graph. Nodes are Wikipedia articles; an edge keeps every article that asserts it.
 * Places are left out and people can only be causes: "Treaty of Versailles -> Hitler -> everything Hitler did"
 * hops from one part of a life to another, which isn't causation. Strongest claims should come first.
 */
export function assemble(claims: Iterable<Row>, describe: Map<string, string>, aliases = new Map<string, string[]>()): { graph: Graph; dropped: Record<string, number> } {
  const dropped: Record<string, number> = {}
  const drop = (why: string) => { dropped[why] = (dropped[why] ?? 0) + 1 }
  const graph: Graph = { nodes: [], edges: [], articles: [] }
  const nodeIds = new Map<string, number>(), edgeIds = new Map<string, number>(), articleIds = new Map<string, number>()
  const node = (title: string, kind: Kind, year: number | null, end: number | null) => {
    let id = nodeIds.get(title)
    if (id === undefined) {
      nodeIds.set(title, id = graph.nodes.length)
      graph.nodes.push({ title, kind, year, end, about: describe.get(title) ?? '', aka: aliases.get(title) ?? [] })
    }
    return id
  }

  for (const c of claims) {
    if (!c.ct || !c.et) { drop('no such article'); continue }
    if (!c.ck || !c.ek) { drop('unclassified'); continue }
    if (c.ct === c.et) { drop('same article after redirects'); continue }
    if (c.ck === 'place' || c.ek === 'place') { drop('place'); continue }
    if (c.ek === 'person') { drop('person as effect'); continue }
    if (c.verdict !== 'ok') { drop(`review: ${c.verdict ?? 'missing'}`); continue }
    if (c.cy !== null && !fits(c.cy, { year: c.ey, end: c.eend })) { drop('effect over before cause began'); continue }
    const source = `${c.article}\n${c.revid}`
    if (!articleIds.has(source)) { articleIds.set(source, graph.articles.length); graph.articles.push([c.article, c.revid]) }
    const evidence = { article: articleIds.get(source)!, quote: c.quote, how: c.mechanism, strength: c.strength, relation: c.relation }
    const weakens = c.relation === 'weakened'
    const key = `${c.ct}\n${c.et}\n${weakens}`
    const known = edgeIds.get(key)
    if (known !== undefined) {
      const seen = graph.edges[known]!.evidence
      if (!seen.some(e => e.article === evidence.article)) seen.push(evidence)
      continue
    }
    edgeIds.set(key, graph.edges.length)
    graph.edges.push({ from: node(c.ct, c.ck, c.cy, c.cend), to: node(c.et, c.ek, c.ey, c.eend), weakens, evidence: [evidence] })
  }
  return { graph, dropped }
}


/** `base` with `extra` added. What `base` already says about a concept stands. `mark` is put on the new evidence, to tell it apart. */
export function merge(base: Graph, extra: Graph, mark: { mine?: boolean; lead?: boolean } = {}): Graph {
  const out: Graph = { nodes: [...base.nodes], edges: base.edges.map(e => ({ ...e })), articles: [...base.articles] }
  const ids = new Map(out.nodes.map((n, i) => [n.title, i])), key = (e: Graph['edges'][number]) => `${e.from} ${e.to} ${e.weakens}`
  const edges = new Map(out.edges.map(e => [key(e), e]))
  const node = extra.nodes.map(n => ids.get(n.title) ?? (ids.set(n.title, out.nodes.length), out.nodes.push(n) - 1))
  const article = extra.articles.map(a => out.articles.push(a) - 1)
  for (const e of extra.edges) {
    const mine = { from: node[e.from]!, to: node[e.to]!, weakens: e.weakens, evidence: e.evidence.map(v => ({ ...v, article: article[v.article]!, ...mark })) }
    const there = edges.get(key(mine))
    if (there) there.evidence = [...there.evidence, ...mine.evidence]
    else { edges.set(key(mine), mine); out.edges.push(mine) }
  }
  return out
}

/** What to read next to join two concepts: up to ten unread articles on each side, both of which fit in one request. */
export function between(ix: Index, a: { title: string; id: number }, b: { title: string; id: number }, known: Set<string>, perSide = 10): string[] {
  const unread = ({ title, id }: { title: string; id: number }, links: number[][], end: 'from' | 'to') => {
    const found: string[] = known.has(title) ? [] : [title]
    if (id < 0) return found
    const seen = new Set([id])
    let ring = [id]
    while (ring.length && found.length < perSide) {
      // Nearest first, and within a ring the best connected, which are likeliest to lead somewhere.
      const next = [...new Set(ring.flatMap(v => links[v]!.filter(i => !ix.edges[i]!.weakens).map(i => ix.edges[i]![end])))].filter(v => !seen.has(v))
        .sort((x, y) => ix.in[y]!.length + ix.out[y]!.length - ix.in[x]!.length - ix.out[x]!.length)
      for (const v of next) { seen.add(v); const n = ix.nodes[v]!; if (n.kind !== 'person' && !known.has(n.title) && found.length < perSide) found.push(n.title) }
      ring = next
    }
    return found
  }
  return [...new Set([...unread(b, ix.in, 'from'), ...unread(a, ix.out, 'to')])]
}
