import type { Prompt } from './model.ts'

export const RELATIONS = ['caused', 'enabled', 'contributed', 'weakened'] as const

export interface Claim {
  cause: string; effect: string
  relation: typeof RELATIONS[number]; strength: number; mechanism: string; quote: string
}

const RULES = `Naming the two ends
- Each end is the exact title of an English Wikipedia article: this article's title, a link target from the passages (in [[Target|shown]] the title is Target), or another title you are sure exists.
- Pick the title that means what the sentence means. If the sentence is about the decline of Venice and the only title is "Venice", there is no faithful title, so leave the claim out. The same goes for a cause that is only one aspect of a broader article.
- Never use a place, a country or a people as an end. A person may be a cause, never an effect.
- The two ends must differ, and neither may be part of the other. A battle doesn't cause the war it belongs to, and an example doesn't cause its category.

What is not a claim here
- Mere sequence, similarity, membership, definition, or a comparison.
- A cause the article says is disputed or rejected. If historians propose it as one factor among several, include it with strength 1.

Fields
- quote: one contiguous span copied from the passages, character for character, that states the causal link by itself. Usually one sentence.
- relation: "caused" (direct), "enabled" (made possible), "contributed" (one factor among several), "weakened" (reduced, ended or prevented the effect).
- strength: 3 if the article presents the link as decisive, 2 if significant, 1 if minor, partial or tentative.
- mechanism: how the cause produced the effect, in at most 14 plain words, not restating both names.`

const EFFECTS = `You extract cause-and-effect claims from a Wikipedia article, to build a graph in which every edge means "without the first, the second would probably not have happened as it did".

Report each claim the passages actually make, where one identifiable thing brought about, enabled or materially contributed to another. Causes and effects reaching beyond the article's own subject are the most valuable: they link the graph together. Look for what brought the subject about as well as what it led to. A typical article yields 8 to 20 claims; a thin one may yield none.

${RULES}`

/** Articles spend far more words on consequences than on origins, so origins get a question of their own. */
const ORIGINS = `You find what brought the subject of a Wikipedia article about, to build a graph in which every edge means "without the first, the second would probably not have happened as it did".

Report the causes the passages give for the subject: earlier inventions, ideas and techniques it was built on or adapted from, events that set it off, movements it came out of, and the conditions, problems or needs it answered.

- Look behind people. Someone who creates a thing always works from something: when the passages say what a person built on, reacted to or was trying to solve, that is the cause, not the person. "Haber and Stornetta, using Merkle trees, chained documents together" gives Merkle tree as a cause. Report the person as well only if the passages give them a decisive part.
- When the passages trace a longer line, report every link of it: if A led to B, and B led to the subject, give both A to B and B to the subject. Go as far back as the passages go.
- A component or technique the subject could not work without is a cause ("enabled") if it existed first.
- Leave out what the subject itself led to.

A typical article yields 4 to 12 claims; some yield none.

${RULES}`

export type Pass = 'effects' | 'origins'

export const extractPrompt = (title: string, text: string, pass: Pass): Prompt => ({
  system: pass === 'origins' ? ORIGINS : EFFECTS, list: 'claims',
  example: { quote: 'The press made books cheap, which spread literacy.', cause: 'Printing press', effect: 'Literacy', relation: 'contributed', strength: 2, mechanism: 'cheap books gave ordinary people a reason to learn to read' },
  user: `<article title=${JSON.stringify(title)}>\n${text}\n</article>\n\n${pass === 'origins' ? `What brought ${title} about?` : 'Extract the causal claims.'}`,
})

const LINK = /\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g

/** Compare quotes on letters and digits alone: link markup, dashes and curly quotes are not evidence of anything. */
export const normalize = (s: string) =>
  s.replace(LINK, '$1').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Why a claim can't be used, or null. `source` is the normalized article text. */
export function refuse(c: Claim, source: string): string | null {
  if (!RELATIONS.includes(c.relation) || ![1, 2, 3].includes(c.strength)) return 'malformed'
  const quote = normalize(c.quote)
  if (quote.length < 25) return 'quote too short'
  if (!source.includes(quote)) return 'quote not in article'
  if (normalize(c.cause) === normalize(c.effect)) return 'same thing twice'
  return null
}

export const plain = (s: string) => s.replace(LINK, '$1').replace(/\s+/g, ' ').trim()
export const asTitle = (s: string) => s.replace(/^\[\[|\]\]$/g, '').split('|')[0]!.split('#')[0]!.replaceAll('_', ' ').trim()

// ---- One judgement per concept: what kind of thing it is, and when it began. ----

export const KINDS = ['event', 'development', 'phenomenon', 'person', 'place'] as const

export const classifyPrompt = (concepts: { title: string; description: string; opening?: string | null }[]): Prompt => ({
  list: 'concepts', example: { n: 1, kind: 'event', year: 1346, end: 1353 },
  system: `Classify Wikipedia article subjects for a timeline of causes and effects. Return one entry for every numbered subject.

kind
- "event": a particular occurrence or period (Black Death, Industrial Revolution, 2008 financial crisis).
- "development": a particular technology, idea, theory, work, institution, movement, law or state of affairs that came into being at some point (printing press, feudalism, blockchain, germ theory of disease, NATO).
- "phenomenon": something general that recurs in many times and places, or a timeless fact of nature (inflation, famine, drought, war, lung cancer, migration, gravity).
- "person": an individual person.
- "place": a geographic place, country, city, empire as territory, ethnic group or people.

Some subjects come with the opening of their article. Take dates from it where it gives them.

year
- When it began or first appeared, as an integer, negative for BC. For a person, the year they became active. An approximate year is fine when the century is known. For a practice, policy or institution with a history, that is when it first existed, not its best-known moment.
- For events and developments always give your best estimate. Use null for every phenomenon and place.

end
- For an event, the year it ended (the same year if it was brief). For a development that no longer exists, roughly when it ended (feudalism: 1500). Otherwise null.`,
  user: concepts.map((c, i) => `${i + 1}. ${c.title}${c.description ? ` (${c.description})` : ''}${c.opening ? `\n   ${c.opening}` : ''}`).join('\n'),
})

// ---- Second opinion on each edge, without seeing the first model's reasoning. ----

export const VERDICTS = ['ok', 'not causal', 'reversed', 'opposite', 'wrong concept', 'part or example', 'fiction', 'fringe claim'] as const

export const reviewPrompt = (claims: { cause: string; effect: string; relation: string; quote: string; article: string }[]): Prompt => ({
  list: 'verdicts', example: { n: 1, verdict: 'ok' },
  system: `Check edges of a cause-and-effect graph against the Wikipedia sentences they came from. Return one verdict for every numbered edge.

- "ok": the sentence, read in the context of its article, supports the first thing having caused, enabled, contributed to or (where the relation says so) weakened the second, and both titles name what the sentence is about.
- "not causal": the sentence gives only sequence, association, comparison, definition or purpose.
- "reversed": the influence runs the other way.
- "opposite": the sentence says the first prevented, solved or reduced the second but the edge says it brought it about, or the other way round. Example: "[Blockchain] caused [Double-spending]", when it prevents it.
- "wrong concept": a title names something else, or something much broader or narrower than what the sentence is about, so that chaining on from it would mislead. Example: the sentence is about Venetian banking, the title is "Venice".
- "part or example": one is a part, stage, member or instance of the other.
- "fiction": it happens inside a story, such as the plot of a film, episode, novel or game, and not in the real world.
- "fringe claim": the sentence only reports that somebody says so, and it is a conspiracy theory, a hoax, propaganda, a joke, or an accusation nobody has established. Example: a book argues that a government started a pandemic. What historians, scientists or economists propose is not fringe, even when they disagree.

Otherwise judge what the sentence says, not whether you agree with it. A partial or tentative contribution is still "ok".`,
  user: claims.map((c, i) => `${i + 1}. [${c.cause}] ${c.relation} [${c.effect}]\n   from "${c.article}": ${c.quote}`).join('\n'),
})
