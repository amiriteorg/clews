/**
 * Turning leads into evidence. A model reads each link's sentence and says whether it holds, and what each concept is.
 * Runs in the page with the visitor's own model, and on the server with the operator's.
 */
import { classifyPrompt, KINDS, reviewPrompt, VERDICTS } from './extract.ts'
import type { Model, Prompt } from './model.ts'
import type { Link, Place } from './trail.ts'
import type { Kind } from '../web/search.js'

export interface Fact { title: string; kind: Kind | 'place'; year: number | null; end: number | null }
export interface Finding { id: number; holds: boolean; why: string; how: string }
export interface Findings { links: Finding[]; facts: Fact[] }
/** Judges links, and says what the concepts are that nobody has looked at yet. */
export type Judge = (links: Link[], unknown: Place[]) => Promise<Findings>

/** The same second opinion the graph was built with, plus a few words on the mechanism for the page to show. */
function checkPrompt(links: Link[]): Prompt {
  const p = reviewPrompt(links)
  return { ...p, example: { n: 1, verdict: 'ok', how: 'cheap books spread reading' }, system: `${p.system}\n\nAlso give "how": in 4 to 12 words, by what means the first acted on the second, using only what the sentence says. Leave it empty ("") unless the verdict is "ok".` }
}

export const judgeWith = (ask: Model['ask']): Judge => async (links, unknown) => {
  const [verdicts, kinds] = await Promise.all([
    links.length ? ask<{ n: number; verdict: string; how: string }>(checkPrompt(links)) : [],
    unknown.length ? ask<{ n: number; kind: Fact['kind']; year: number | null; end: number | null }>(classifyPrompt(unknown.map(u => ({ title: u.title, description: u.about })))) : [],
  ])
  return {
    links: verdicts.flatMap(v => { const l = links[v.n - 1]; return l && (VERDICTS as readonly string[]).includes(v.verdict) ? [{ id: l.id, holds: v.verdict === 'ok', why: v.verdict, how: v.how.replace(/[.\s]+$/, '').slice(0, 160) }] : [] }),
    facts: kinds.flatMap(k => {
      const u = unknown[k.n - 1]
      if (!u || !(KINDS as readonly string[]).includes(k.kind)) return []
      // A year to come is nearly always one BC that lost its sign, and no use as a date either way.
      const year = k.kind === 'phenomenon' || k.kind === 'place' || (k.year ?? 0) > 2100 ? null : k.year
      return [{ title: u.title, kind: k.kind, year, end: year === null || k.end === null ? null : Math.max(year, k.end) }]
    }),
  }
}
