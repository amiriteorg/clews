/**
 * The leads from a scan, joined into one searchable graph: millions of possible causes, each with the sentence it came from.
 *   node src/leads.ts <scan folder> <out folder> [scorer.json]
 */
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { slotsOf } from './scan.ts'
import { fits, fold, type Kind } from '../web/search.js'

export const RELATION = ['caused', 'enabled', 'contributed', 'weakened'] as const
export interface Concept { title: string; kind: Kind; year: number | null; end: number | null; about: string; links: number; aka: string[] }

/** What the scorer sees of a lead. Each is 0/1 or a small number, named so that the weights can be read. */
export function features(l: { cue: string; left: number; right: number; weight: number; quote: string; article: string; cause: string; effect: string }, a: Concept, b: Concept): Record<string, number> {
  const near = (d: number) => (d <= 3 ? '0' : d <= 12 ? '1' : d <= 35 ? '2' : d <= 70 ? '3' : '4')
  return {
    bias: 1, [`cue:${l.cue}`]: 1, [`w:${l.weight}`]: 1, [`left:${near(l.left)}`]: 1, [`right:${near(l.right)}`]: 1, [`kinds:${a.kind}>${b.kind}`]: 1,
    causeIsArticle: +(l.article === a.title), effectIsArticle: +(l.article === b.title), neither: +(l.article !== a.title && l.article !== b.title),
    long: Math.min(2, l.quote.length / 250), causeKnown: Math.log10(1 + a.links) / 4, effectKnown: Math.log10(1 + b.links) / 4,
    [`order:${a.year === null || b.year === null ? 'unknown' : a.year > b.year + 1 ? 'late' : b.year - a.year <= 30 ? 'near' : 'far'}`]: 1,
    fiction: +/\b(?:film|novel|album|song|episode|character|series|band|game|manga|musical|TV|television|actor|singer|book)\b/i.test(`${a.about} ${b.about}`),
  }
}
export type Scorer = Record<string, number>
/** How likely a lead is to hold up, 0 to 1. */
export const score = (f: Record<string, number>, w: Scorer) => { let s = 0; for (const k in f) s += (w[k] ?? 0) * f[k]!; return 1 / (1 + Math.exp(-s)) }

async function* rows(dir: string, type: string) {
  for (const f of readdirSync(dir).filter(f => f.startsWith('part-'))) for await (const line of createInterface({ input: createReadStream(join(dir, f)), crlfDelay: Infinity })) if (line.startsWith(type)) yield line.split('\t').slice(1)
}

export async function buildLeads(dir: string, out: string, weights: Scorer | null, { minLinks = 20, sampled = .02 } = {}) {
  mkdirSync(out, { recursive: true })
  const counts = new Uint32Array(readFileSync(join(dir, 'links.bin')).buffer.slice(0)), linked = (t: string) => { const [a, b] = slotsOf(t); return Math.min(counts[a]!, counts[b]!) }
  // Ends as written, the articles they redirect to, and what those are. Only names that some lead uses are held in memory.
  const wanted = new Set<string>()
  for await (const [, a, b] of rows(dir, 'C')) { wanted.add(a!); wanted.add(b!) }
  const to = new Map<string, string>()
  for await (const [a, b] of rows(dir, 'R')) if (wanted.has(a!)) to.set(a!, b!)
  const real = (t: string) => to.get(t) ?? t, targets = new Set([...wanted].map(real))
  const about = new Map<string, Concept & { place: boolean }>()
  for await (const [title, kind, year, end, , description] of rows(dir, 'A')) if (targets.has(title!)) {
    const links = linked(title!)
    if (links >= minLinks) about.set(title!, { title: title!, kind: kind as Kind, place: kind === 'place', year: year ? +year : null, end: end ? +end : null, about: description ?? '', links, aka: [] })
  }
  const dropped: Record<string, number> = {}, drop = (why: string) => { dropped[why] = (dropped[why] ?? 0) + 1 }
  const best = new Map<string, { p: number; others: number; row: number }>(), kept: { a: Concept; b: Concept; r: number; p: number; article: string; quote: string; others: number }[] = [], sample: string[] = []
  for await (const [article, ca, ef, relation, weight, cue, left, right, quote] of rows(dir, 'C')) {
    const a = about.get(real(ca!)), b = about.get(real(ef!))
    if (!a || !b) { drop('little known or no article'); continue }
    if (a === b) { drop('same article'); continue }
    if (a.place || b.place) { drop('place'); continue }
    if (b.kind === 'person') { drop('person as effect'); continue }
    // An unchecked guess about somebody alive is not ours to publish. The year is when they turned 25.
    if (a.kind === 'person' && a.end === null && (a.year === null || a.year > 1935)) { drop('may be alive'); continue }
    if (a.year !== null && !fits(a.year, b)) { drop('effect over before cause began'); continue }
    const f = features({ cue: cue!, left: +left!, right: +right!, weight: +weight!, quote: quote!, article: article!, cause: a.title, effect: b.title }, a, b)
    const p = weights ? score(f, weights) : .3
    if (weights ? p < .25 : Math.random() < sampled) { if (!weights) sample.push(JSON.stringify({ f, cause: a.title, effect: b.title, relation, quote, article })); else { drop('unlikely'); continue } }
    const key = `${a.title}\n${b.title}\n${relation === 'weakened'}`, there = best.get(key)
    if (there) { const k = kept[there.row]!; k.others++; if (p > k.p) Object.assign(k, { p, article, quote, r: RELATION.indexOf(relation as any) }); continue }
    best.set(key, { p, others: 0, row: kept.length }); kept.push({ a, b, r: RELATION.indexOf(relation as any), p, article: article!, quote: quote!, others: 0 })
  }
  const nodes = [...new Set(kept.flatMap(k => [k.a, k.b]))].sort((x, y) => y.links - x.links), id = new Map(nodes.map((n, i) => [n.title, i]))
  for await (const [a, b] of rows(dir, 'R')) { const n = id.get(b!); if (n !== undefined && nodes[n]!.aka.length < 12 && a!.length < 60 && fold(a!) !== fold(b!)) nodes[n]!.aka.push(a!) }
  kept.sort((x, y) => id.get(x.a.title)! - id.get(y.a.title)!)
  const from = new Uint32Array(kept.length), dest = new Uint32Array(kept.length), p = new Float32Array(kept.length), r = new Uint8Array(kept.length), at = new Float64Array(kept.length + 1)
  const quotes = openSync(join(out, 'quotes.txt'), 'w'); let pos = 0, buffer: Buffer[] = [], held = 0
  kept.forEach((k, i) => {
    from[i] = id.get(k.a.title)!; dest[i] = id.get(k.b.title)!; r[i] = k.r; at[i] = pos
    p[i] = 1 - (1 - k.p) * .8 ** Math.min(4, k.others) // several articles saying it make it likelier
    const b = Buffer.from(`${k.article}\t${k.quote}`); buffer.push(b); pos += b.length; held += b.length
    if (held > 1e7) { writeSync(quotes, Buffer.concat(buffer)); buffer = []; held = 0 }
  })
  writeSync(quotes, Buffer.concat(buffer)); closeSync(quotes); at[kept.length] = pos
  writeFileSync(join(out, 'nodes.json'), '[' + nodes.map(({ title, kind, year, end, about, links, aka }) => JSON.stringify([title, kind, year, end, about, links, aka])).join(',\n') + ']')
  for (const [name, a] of Object.entries({ from, dest, p, r, at })) writeFileSync(join(out, `${name}.bin`), new Uint8Array(a.buffer))
  if (sample.length) writeFileSync(join(out, 'sample.jsonl'), sample.join('\n'))
  return { nodes: nodes.length, leads: kept.length, dropped }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, out, scorer] = process.argv.slice(2) as [string, string, string?]
  console.log(await buildLeads(dir, out, scorer && existsSync(scorer) ? JSON.parse(readFileSync(scorer, 'utf8')) : null))
}
