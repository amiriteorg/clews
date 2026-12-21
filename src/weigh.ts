/**
 * Write into the graph how much each link mattered, 0 to 3. Links weighed before are left alone, so it can be stopped and run again.
 *   LLM_API_KEY=… node src/weigh.ts web/graph.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { ask, cost } from './llm.ts'
import { chunk, pool } from './pool.ts'
import type { Prompt } from './model.ts'
import { yearText, type Graph } from '../web/search.js'

/** Asked of links one by one, as nobody could ask about every chain. */
const weightPrompt = (links: { cause: string; effect: string; relation: string; quote: string; when: string[] }[]): Prompt => ({
  list: 'links', example: { n: 1, weight: 2 },
  system: `Each numbered line is a link of cause and effect taken from a Wikipedia sentence. It has been checked. Say how much it mattered to the effect as a whole, going by the sentence and by what you know. Return one entry for every line.

weight
- 3: a main cause. Without it the effect would not have happened, or would have been a different thing. Assassination of Archduke Franz Ferdinand > World War I.
- 2: a real factor that a good short history of the effect would mention. Printing press > Reformation.
- 1: a small, local or occasional factor. It touches one part, place or period of the effect. Climate change > Inflation.
- 0: next to nothing, or true only of some other time, place or meaning of the word than the title stands for.`,
  user: links.map((l, i) => `${i + 1}. ${l.cause}${l.when[0] && ` (${l.when[0]})`} ${l.relation} ${l.effect}${l.when[1] && ` (${l.when[1]})`}: "${l.quote.slice(0, 240)}"`).join('\n'),
})

const file = process.argv[2] ?? 'web/graph.json', g = JSON.parse(readFileSync(file, 'utf8')) as Graph
const line = (e: Graph['edges'][number]) => { const a = g.nodes[e.from]!, b = g.nodes[e.to]!, v = e.evidence[0]!; return { cause: a.title, effect: b.title, relation: v.relation, quote: v.quote, when: [yearText(a.year), yearText(b.year)] } }
let failed = 0
for (let round = 0; round < 2; round++) {
  await pool(chunk(g.edges.filter(e => e.weight === undefined), 25), 60, async part => {
    const said = await ask<{ n: number; weight: number }>(weightPrompt(part.map(line))).catch(() => (failed++, []))
    for (const { n, weight } of said) if (part[n - 1] && [0, 1, 2, 3].includes(weight)) part[n - 1]!.weight = weight
  })
}
writeFileSync(file, JSON.stringify(g))
console.log(`weights 0 to 3: ${[0, 1, 2, 3].map(w => g.edges.filter(e => e.weight === w).length).join(', ')}; ${g.edges.filter(e => e.weight === undefined).length} without; ${failed} requests failed; $${cost().toFixed(2)} at most`)
