/**
 * Following leads from the page. With the visitor's own model their key goes to the address they gave and nowhere else,
 * and what it finds stays in their browser: the shared graph can't be changed by a model nobody else can check.
 */
import { reviewPrompt } from './extract.ts'
import { judgeWith, type Fact, type Findings, type Judge } from './check.ts'
import { assemble, merge } from './graph.ts'
import { connectModel, headersFor, type ModelConfig } from './model.ts'
import type { Link, Place, Trail } from './trail.ts'
import { chains, index, type Graph } from '../web/search.js'

/** Links on top of the shared graph, plain enough for IndexedDB. */
export interface Extra { links: (Omit<Link, 'id' | 'checked'> & { how: string })[]; facts: Record<string, Fact & { about: string }> }
export const empty = (): Extra => ({ links: [], facts: {} })

/** The shared graph with more links laid over it. `mark` says whose they are. */
export function withExtra(base: Graph, extra: Extra, mark: { mine?: boolean; lead?: boolean }): Graph {
  const known = new Map(base.nodes.map(n => [n.title, n])), about = new Map(Object.values(extra.facts).map(f => [f.title, f.about]))
  const what = (t: string) => known.get(t) ?? extra.facts[t]
  const rows = extra.links.map(l => {
    const a = what(l.cause), b = what(l.effect)
    return { ct: l.cause, et: l.effect, relation: l.relation, strength: 2, mechanism: l.how, quote: l.quote, verdict: 'ok', article: l.article, revid: 0,
      ck: a?.kind ?? null, cy: a?.year ?? null, cend: a?.end ?? null, ek: b?.kind ?? null, ey: b?.year ?? null, eend: b?.end ?? null }
  })
  return merge(base, assemble(rows, about).graph, mark)
}

const names = (l: { cause: string; effect: string }) => `${l.cause}\n${l.effect}`
export const joined = (graph: Graph, from: string, to: string) => {
  const ix = index(graph), a = ix.nodes.findIndex(n => n.title === from), b = ix.nodes.findIndex(n => n.title === to)
  return a >= 0 && b >= 0 && chains(ix, a, b).some(Boolean)
}

/** Add a trail to `extra` as it stands, checked or not. Leaves out what the shared graph already has. */
export function keep(extra: Extra, trail: Trail, how: (l: Link) => string) {
  for (const s of trail.stops) extra.facts[s.title] ??= { title: s.title, kind: s.kind, year: s.year, end: s.end, about: s.about }
  for (const l of trail.links) if (!extra.links.some(x => names(x) === names(l))) extra.links.push({ cause: l.cause, effect: l.effect, relation: l.relation, article: l.article, quote: l.quote, how: how(l) })
}

type Ask = { from: string; to: string; not: number[]; ok: number[]; facts: Fact[] }
interface Options {
  judge: Judge
  trails: (ask: Ask) => Promise<Trail[]>
  /** A link being looked at, for the page to draw. */
  on: (link: Link, state: 'open' | 'held' | 'torn', from: Place, to: Place) => void
  say: (line: string) => void
  signal: AbortSignal
  rounds?: number
}

/**
 * Find a chain and check it. The likeliest trails go out, every link on them is judged against its sentence, the ones
 * that don't hold snap, and the search goes round them, until one trail holds from end to end.
 */
export async function trace(base: Graph, extra: Extra, from: string, to: string, { judge, trails, on, say, signal, rounds = 14 }: Options): Promise<{ found: boolean; checked: number }> {
  const not = new Set<number>(), ok = new Map<number, Link>(), facts = new Map<string, Fact>(), looked = new Set(base.nodes.map(n => n.title)), how = new Map<number, string>()
  for (const f of Object.values(extra.facts)) { facts.set(f.title, f); looked.add(f.title) }
  let checked = 0
  for (let round = 0; round < rounds; round++) {
    signal.throwIfAborted()
    const found = await trails({ from, to, not: [...not], ok: [...ok.keys()], facts: [...facts.values()] })
    if (!found.length) { say(round ? 'No other trail left to follow.' : 'Nothing in Wikipedia hints at a link between these two.'); return { found: false, checked } }
    const links = new Map<number, Link>(), stops = new Map(found.flatMap(t => t.stops).map(s => [s.title, s])), at = (l: Link) => [stops.get(l.cause)!, stops.get(l.effect)!] as const
    for (const l of found.flatMap(t => t.links)) if (l.checked && !ok.has(l.id)) { ok.set(l.id, l); how.set(l.id, l.how ?? '') }
    for (const l of found.flatMap(t => t.links)) if (!l.checked && !ok.has(l.id) && links.size < 20) links.set(l.id, l)
    for (const l of links.values()) on(l, 'open', ...at(l))
    const names = found[0]!.stops.slice(1, -1).map(s => s.title)
    say(names.length ? `Trying ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}` : 'Trying the direct link')
    const findings: Findings = await judge([...links.values()], [...stops.values()].filter(s => !looked.has(s.title)).slice(0, 25))
    signal.throwIfAborted()
    checked += links.size
    for (const f of findings.facts) { facts.set(f.title, f); looked.add(f.title) }
    let held = 0
    const answered = new Set<number>()
    for (const v of findings.links) {
      const l = links.get(v.id); if (!l) continue
      answered.add(v.id)
      if (v.holds) { ok.set(v.id, l); how.set(v.id, v.how); held++ } else not.add(v.id)
      on(l, v.holds ? 'held' : 'torn', ...at(l))
    }
    for (const [id, l] of links) if (!answered.has(id)) { not.add(id); on(l, 'torn', ...at(l)) } // no answer is no evidence
    if (links.size) say(`${held} of ${links.size} links hold`)
    // Everything that held is worth keeping, whether or not it ends up in this chain.
    for (const t of found) {
      const good = t.links.filter(l => ok.has(l.id)), near = t.stops.filter(s => good.some(l => l.cause === s.title || l.effect === s.title)).map(s => ({ ...s, ...facts.get(s.title) }))
      keep(extra, { stops: near as Place[], links: good }, l => how.get(l.id) ?? '')
    }
    if (joined(withExtra(base, extra, {}), from, to)) { say('A chain holds from end to end.'); return { found: true, checked } }
  }
  say('The trail went cold: no chain held from end to end.')
  return { found: false, checked }
}

/** The visitor's own model as a judge. */
export const ownJudge = (config: ModelConfig, signal: AbortSignal) => judgeWith(connectModel(config, { signal }).ask)

/** Anthropic's list isn't part of its OpenAI-compatible side, so it wants the key its own way. */
const listHeaders = (config: Pick<ModelConfig, 'base' | 'key'>): Record<string, string> => new URL(config.base).hostname !== 'api.anthropic.com' ? headersFor(config)
  : { 'x-api-key': config.key ?? '', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }

/** The models an endpoint offers, or an empty list where it doesn't say. */
export async function listModels(config: Pick<ModelConfig, 'base' | 'key'>): Promise<string[]> {
  const res = await fetch(`${config.base.replace(/\/+$/, '')}/models`, { headers: listHeaders(config), signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`answered ${res.status}`)
  const reply: any = await res.json()
  return (reply.data ?? reply.models ?? []).map((m: any) => String(m.id ?? m.name ?? '').replace(/^models\//, '')).filter(Boolean).sort()
}

/** One tiny request in the real shape, so a wrong key, name or address shows up before a search does. */
export async function tryModel(config: ModelConfig): Promise<void> {
  const items = await connectModel(config, { signal: AbortSignal.timeout(90_000), tries: 1 }).ask<{ n: number; verdict: string }>(
    reviewPrompt([{ cause: 'Printing press', effect: 'Literacy', relation: 'contributed', quote: 'The press made books cheap, which spread literacy.', article: 'Printing press' }]))
  if (!items.length) throw new Error('It answered, but not in the shape asked for. Try a larger model.')
}
