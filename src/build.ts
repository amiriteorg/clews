import { renameSync, writeFileSync } from 'node:fs'
import type { Db } from './db.ts'
import { assemble, type Row } from './graph.ts'
import type { Graph } from '../web/search.js'

export function buildGraph(db: Db): { graph: Graph; dropped: Record<string, number> } {
  const claims = db.prepare(`
    SELECT c.*, tc.title ct, te.title et, a.title article,
      kc.kind ck, kc.year cy, kc.end cend, ke.kind ek, ke.year ey, ke.end eend
    FROM claims c JOIN articles a USING (pageid)
    LEFT JOIN titles tc ON tc.raw=c.cause LEFT JOIN titles te ON te.raw=c.effect
    LEFT JOIN concepts kc ON kc.title=tc.title LEFT JOIN concepts ke ON ke.title=te.title
    ORDER BY c.strength DESC, c.id`).all() as unknown as Row[]
  const describe = new Map((db.prepare('SELECT title, max(description) d FROM titles WHERE title IS NOT NULL GROUP BY title').all() as any[]).map(r => [r.title, r.d]))

  const aliases = new Map<string, string[]>()
  for (const { title, alias } of db.prepare(`SELECT title, alias FROM aliases WHERE length(alias) BETWEEN 2 AND 45 ORDER BY length(alias), alias`).all() as any[]) {
    const list = aliases.get(title) ?? []
    // Skip spellings a search for the title would match anyway.
    if (list.length < 12 && ![title, ...list].some(t => squash(t).startsWith(squash(alias)))) aliases.set(title, [...list, alias])
  }

  return assemble(claims, describe, aliases)
}

const squash = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** One record per line, so a rebuilt graph has a readable diff. */
export function writeGraph(graph: Graph, path = 'web/graph.json') {
  const list = (xs: unknown[]) => `[\n${xs.map(x => JSON.stringify(x)).join(',\n')}\n]`
  writeFileSync(path + '.new', `{"nodes":${list(graph.nodes)},\n"edges":${list(graph.edges)},\n"articles":${list(graph.articles)}}\n`)
  renameSync(path + '.new', path) // a reader never sees half a graph
}
