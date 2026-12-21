/**
 * Teach the free scorer what a good lead looks like, from a small sample a model has checked.
 *   LLM_API_KEY=… node src/judge.ts <sample.jsonl> <scorer.json>
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { reviewPrompt, VERDICTS } from './extract.ts'
import { score, type Scorer } from './leads.ts'
import { ask, cost } from './llm.ts'
import { chunk, pool } from './pool.ts'

interface Row { f: Record<string, number>; cause: string; effect: string; relation: string; quote: string; article: string; verdict?: string }
const [file, out] = process.argv.slice(2) as [string, string], marked = `${file}.marked`
let rows: Row[]
if (existsSync(marked)) rows = JSON.parse(readFileSync(marked, 'utf8'))
else {
  rows = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l))
  await pool(chunk(rows, 20), 12, async part => {
    const verdicts = await ask<{ n: number; verdict: string }>(reviewPrompt(part))
    for (const v of verdicts) if (part[v.n - 1] && (VERDICTS as readonly string[]).includes(v.verdict)) part[v.n - 1]!.verdict = v.verdict
  })
  rows = rows.filter(r => r.verdict)
  writeFileSync(marked, JSON.stringify(rows))
}

/** Logistic regression by plain gradient descent. Weights are held small, since most features are seen only a few times. */
function train(rows: Row[], rounds = 400): Scorer {
  const w: Scorer = {}, rate = 2
  for (let k = 0; k < rounds; k++) {
    const g: Scorer = {}
    for (const r of rows) {
      const miss = score(r.f, w) - Number(r.verdict === 'ok')
      for (const f in r.f) g[f] = (g[f] ?? 0) + miss * r.f[f]!
    }
    for (const f in g) w[f] = (w[f] ?? 0) - rate * (g[f]! + (f === 'bias' ? 0 : 3 * (w[f] ?? 0))) / rows.length
  }
  return w
}

// Judged on rows it hasn't seen: five parts, each scored by a scorer trained on the other four.
const tested = [0, 1, 2, 3, 4].flatMap(k => {
  const w = train(rows.filter((_, i) => i % 5 !== k))
  return rows.filter((_, i) => i % 5 === k).map(r => ({ p: score(r.f, w), ok: r.verdict === 'ok' }))
})
const good = rows.filter(r => r.verdict === 'ok').length, percent = (a: number, b: number) => `${Math.round(100 * a / Math.max(1, b))}%`
console.log(`${rows.length} checked, ${good} hold up (${percent(good, rows.length)}). Cost $${cost().toFixed(3)} at most`)
for (const cut of [0, .1, .15, .2, .3, .4, .5, .6]) {
  const kept = tested.filter(t => t.p >= cut), right = kept.filter(t => t.ok).length
  console.log(`  score ${cut}+: keeps ${percent(kept.length, rows.length)} of leads, ${percent(right, kept.length)} of those hold up, ${percent(right, good)} of the good ones kept`)
}
const w = train(rows)
writeFileSync(out, JSON.stringify(Object.fromEntries(Object.entries(w).filter(([, v]) => Math.abs(v) > .02).map(([k, v]) => [k, Number(v.toFixed(3))])), null, 1))
