/**
 * Does a chain hang together? Every link can be true and the whole still say nothing, because the part of the middle thing that was
 * brought about isn't the part that acted next. A model reads the whole chain and says how well each stop carries it on.
 * Runs on the server for the chains between two things, and offline (cases.ts) to pick the cases the page opens with.
 */
import type { Model, Prompt } from './model.ts'
import { along, yearText, type Index } from '../web/search.js'

export interface Telling { stops: { title: string; when: string }[]; links: { relation: string; how: string; quote: string }[] }
/** `carry` has 0 to 3 for every stop between the first and the last, `whole` 1 to 5 and `surprise` 1 to 5. */
export interface Story { carry: number[]; whole: number; surprise: number; tale: string }

/** A chain in the words the model reads. */
export const telling = (ix: Index, edges: number[]): Telling => ({
  stops: along(ix, { edges, leaps: [], cost: 0 }).map(i => ({ title: ix.nodes[i]!.title, when: yearText(ix.nodes[i]!.year) })),
  links: edges.map(i => ix.edges[i]!.evidence[0]!),
})
export type Read = (chains: Telling[]) => Promise<(Story | undefined)[]>
export const readWith = (ask: Model['ask']): Read => async chains => readStories(chains, await ask<Story & { n: number }>(storyPrompt(chains)))

export const storyPrompt = (chains: Telling[]): Prompt => ({
  list: 'chains', example: { n: 1, carry: [3, 1], whole: 3, surprise: 4, tale: 'Cheap books made readers, and readers wanted schools.' },
  system: `You judge chains of cause and effect made of links taken from Wikipedia. Each link has been checked by itself. You judge whether the chain as a whole tells one story. Return one entry for every numbered chain.

carry: exactly one number for every stop named after "carry for", in that order. Look at the link into the stop and the link out of it.
- 3: what came in is what goes out. The way the stop was brought about or changed is the reason it then acted. Black Death > labour shortage > higher wages.
- 2: it is the same thing at the same time, and what came in plausibly mattered for what went out.
- 1: loose. The stop is broad, and the two links are about different parts, places or centuries of it. Islam > Popular music > Synth-pop.
- 0: broken. What came in has nothing to do with what went out, or it came too late to matter.

whole: how far a well-read, open-minded person would accept that the first thing had a real part in the last, once told the story.
- 5: convincing. 4: fair, with one soft spot. 3: a stretch, but there is something in it. 2: far-fetched. 1: nonsense.
An odd or funny pairing is no reason for a low number. Judge the story and not how famous it is.

surprise: how unexpected the pairing of the first and the last thing is, from 1 (everybody knows it) to 5 (nobody would guess).

tale: the chain told in one plain sentence of at most 24 words, using only what the links say. No praise, no doubt, no dashes.`,
  user: chains.map((c, i) => `${i + 1}. ${c.stops.map(s => `${s.title}${s.when ? ` (${s.when})` : ''}`).join(' > ')}\n${c.links.map((l, k) => `   ${c.stops[k]!.title} ${l.relation} ${c.stops[k + 1]!.title}: ${l.how}. "${l.quote.slice(0, 260)}"`).join('\n')}\n   carry for: ${c.stops.slice(1, -1).map((s, k) => `(${k + 1}) ${s.title}`).join(' ') || 'none, give []'}`).join('\n\n'),
})

/** What the model said about each chain, or undefined where it said nothing usable. */
export function readStories(chains: Telling[], said: (Story & { n: number })[]): (Story | undefined)[] {
  const out: (Story | undefined)[] = chains.map(() => undefined)
  for (const s of said) {
    const c = chains[s.n - 1]; if (!c || !Array.isArray(s.carry) || s.carry.length !== c.links.length - 1 || !s.carry.every(v => [0, 1, 2, 3].includes(v)) || !(s.whole >= 1 && s.whole <= 5)) continue
    out[s.n - 1] = { carry: s.carry, whole: Math.round(s.whole), surprise: Math.min(5, Math.max(1, Math.round(s.surprise))), tale: s.tale.replace(/\s*—\s*/g, ', ').trim().slice(0, 220) }
  }
  return out
}
