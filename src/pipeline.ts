import type { Db } from './db.ts'
import { tx } from './db.ts'
import { chunk, pool } from './pool.ts'
import { fetchAliases, fetchArticles, resolveTitles } from './wiki.ts'
import { asTitle, classifyPrompt, extractPrompt, KINDS, normalize, plain, refuse, reviewPrompt, VERDICTS, type Claim, type Pass } from './extract.ts'
import { buildGraph } from './build.ts'
import { between } from './graph.ts'
import { chains, index } from '../web/search.js'
import { ask, cost, usage } from './llm.ts'

const EFFECT_CHARS = 16_000, ORIGIN_CHARS = 10_000
const LLM_AT_ONCE = Number(process.env.LLM_CONCURRENCY ?? 40)

const rows = <T>(db: Db, sql: string, ...args: any[]) => db.prepare(sql).all(...args) as T[]

/** Books the tokens a stage used, so the cost of a larger run can be read off this one. */
async function metered(db: Db, stage: string, fn: () => Promise<void>) {
  const before = { ...usage }, t0 = Date.now()
  try { await fn() } finally {
    const d = [usage.calls - before.calls, usage.input - before.input, usage.cached - before.cached, usage.output - before.output]
    db.prepare(`INSERT INTO spend VALUES (?,?,?,?,?) ON CONFLICT(stage) DO UPDATE SET
      calls=calls+excluded.calls, input=input+excluded.input, cached=cached+excluded.cached, output=output+excluded.output`).run(stage, ...d as [number, number, number, number])
    console.log(`  ${stage}: ${d[0]} calls, ${((Date.now() - t0) / 1000).toFixed(0)}s, at most $${cost().toFixed(2)} so far`)
  }
}

/** Read articles into the database. One already there gets its text refreshed, which only fills in what an older run lacked. */
export async function fetchAll(db: Db, titles: string[]) {
  const add = db.prepare(`INSERT INTO articles (pageid, title, revid, text, origins, total_chars) VALUES (?,?,?,?,?,?)
    ON CONFLICT DO UPDATE SET revid=excluded.revid, text=excluded.text, origins=excluded.origins`)
  for (const part of chunk(titles, 20)) {
    try { for (const a of await fetchArticles(part, EFFECT_CHARS, ORIGIN_CHARS)) add.run(a.pageid, a.title, a.revid, a.text, a.origins, a.totalChars) }
    catch (e) { console.log(`  ${part[0]}…: ${e}`) }
  }
}

export function saveClaims(db: Db, pageid: number, claims: Claim[], pass: Pass = 'effects') {
  const article = db.prepare('SELECT text, origins, revid FROM articles WHERE pageid=?').get(pageid) as any
  const source = normalize(pass === 'origins' ? article.origins : article.text)
  const add = db.prepare('INSERT INTO claims (pageid, revid, cause, effect, relation, strength, mechanism, quote) VALUES (?,?,?,?,?,?,?,?)')
  const reject = db.prepare('INSERT INTO rejects VALUES (?,?,?)')
  tx(db, () => {
    for (const c of claims) {
      const why = refuse(c, source)
      if (why) reject.run(pageid, why, JSON.stringify(c))
      else add.run(pageid, article.revid, asTitle(c.cause), asTitle(c.effect), c.relation, c.strength, plain(c.mechanism), plain(c.quote))
    }
    db.prepare(`UPDATE articles SET ${pass}_done=1 WHERE pageid=?`).run(pageid)
  })
}

export const extractAll = (db: Db) => metered(db, 'extract', async () => {
  const todo = (['effects', 'origins'] as const).flatMap(pass =>
    rows<{ pageid: number; title: string; text: string }>(db, `SELECT pageid, title, ${pass === 'origins' ? 'origins' : 'text'} text FROM articles
      WHERE ${pass}_done=0 AND origins IS NOT NULL`).map(a => ({ ...a, pass })))
  await pool(todo, LLM_AT_ONCE, async a => {
    try { saveClaims(db, a.pageid, a.text ? await ask<Claim>(extractPrompt(a.title, a.text, a.pass)) : [], a.pass) }
    catch (e) { console.log(`  ${a.title}: ${e}`); db.prepare(`UPDATE articles SET ${a.pass}_done=2 WHERE pageid=?`).run(a.pageid) }
  })
})

/** Turn the titles the model wrote into real articles, then say once per concept what it is and when it happened. */
export async function identifyConcepts(db: Db) {
  const raws = rows<{ t: string }>(db, 'SELECT cause t FROM claims UNION SELECT effect FROM claims EXCEPT SELECT raw FROM titles').map(r => r.t)
  const save = db.prepare('INSERT OR REPLACE INTO titles VALUES (?,?,?)')
  for (const part of chunk(raws, 50)) {
    const found = await resolveTitles(part)
    tx(db, () => { for (const [raw, r] of found) save.run(raw, r.title, r.description) })
  }
  await metered(db, 'classify', async () => {
    const todo = rows<{ title: string; description: string; opening: string | null }>(db, `SELECT t.title, max(description) description,
        (SELECT substr(origins, 1, 700) FROM articles a WHERE a.title=t.title) opening FROM titles t LEFT JOIN concepts k ON k.title=t.title
      WHERE t.title IS NOT NULL AND (k.title IS NULL OR (k.informed=0 AND t.title IN (SELECT title FROM articles WHERE origins IS NOT NULL))) GROUP BY t.title`)
    const add = db.prepare('INSERT OR REPLACE INTO concepts VALUES (?,?,?,?,?)')
    await pool(chunk(todo, 20), LLM_AT_ONCE, async part => {
      try {
        for (const c of await ask<{ n: number; kind: any; year: number | null; end: number | null }>(classifyPrompt(part))) {
          const subject = part[c.n - 1]
          if (!subject || !KINDS.includes(c.kind)) continue
          const timeless = c.kind === 'phenomenon' || c.kind === 'place'
          const year = timeless ? null : c.year
          add.run(subject.title, c.kind, year, year === null || c.end === null ? null : Math.max(year, c.end), subject.opening ? 1 : 0)
        }
      } catch (e) { console.log(`  classify: ${e}`) }
    })
  })
}

export const reviewAll = (db: Db) => metered(db, 'review', async () => {
  const todo = rows<any>(db, `SELECT c.id, tc.title cause, te.title effect, c.relation, c.quote, a.title article FROM claims c
    JOIN articles a USING (pageid) JOIN titles tc ON tc.raw=c.cause JOIN titles te ON te.raw=c.effect
    WHERE c.verdict IS NULL AND tc.title IS NOT NULL AND te.title IS NOT NULL ORDER BY c.id`)
  const save = db.prepare('UPDATE claims SET verdict=? WHERE id=?')
  await pool(chunk(todo, 20), LLM_AT_ONCE, async part => {
    try {
      const verdicts = await ask<{ n: number; verdict: any }>(reviewPrompt(part))
      tx(db, () => { for (const v of verdicts) if (part[v.n - 1] && VERDICTS.includes(v.verdict)) save.run(v.verdict, part[v.n - 1].id) })
    } catch (e) { console.log(`  review: ${e}`) }
  })
})

/** Concepts other articles keep naming as causes or effects, but whose own article hasn't been read yet. */
function frontier(db: Db, limit: number): string[] {
  return rows<{ title: string }>(db, `
    WITH ends AS (SELECT cause raw, pageid FROM claims UNION SELECT effect, pageid FROM claims)
    SELECT t.title FROM ends JOIN titles t USING (raw) JOIN concepts k ON k.title=t.title
    WHERE k.kind IN ('event','development','phenomenon') AND t.title NOT IN (SELECT title FROM articles)
    GROUP BY t.title ORDER BY count(DISTINCT pageid) * iif(k.kind='phenomenon', 0.6, 1) DESC, t.title LIMIT ?`, limit).map(r => r.title)
}

/** Read the seeds, then keep following the graph's own frontier until `target` articles have been read. */
export async function grow(db: Db, seeds: string[], target: number) {
  const have = () => rows<{ n: number }>(db, 'SELECT count(*) n FROM articles')[0]!.n
  const known = new Set(rows<{ title: string }>(db, 'SELECT title FROM articles').map(r => r.title))
  let next = have() < seeds.length ? seeds.filter(s => !known.has(s)) : []
  next.push(...rows<{ title: string }>(db, 'SELECT title FROM articles WHERE origins IS NULL').map(r => r.title))
  for (;;) {
    if (next.length) { console.log(`reading ${next.length} articles`); await fetchAll(db, next) }
    await extractAll(db)
    await identifyConcepts(db)
    const before = have()
    if (before >= target) break
    // Rounds stay small next to the graph so that each one is steered by what the last one found.
    next = frontier(db, Math.min(target - before, Math.max(100, Math.floor(before / 2))))
    if (!next.length) break
  }
  await reviewAll(db)
}

/** Look up other names for the concepts that made it into the graph. */
export async function nameAliases(db: Db, titles: string[]) {
  const done = new Set(rows<{ title: string }>(db, 'SELECT DISTINCT title FROM aliases').map(r => r.title))
  const add = db.prepare('INSERT INTO aliases VALUES (?,?)')
  for (const part of chunk(titles.filter(t => !done.has(t)), 50)) {
    const found = await fetchAliases(part)
    tx(db, () => { for (const [t, names] of found) for (const n of names.length ? names : ['']) add.run(t, n) })
  }
}

/**
 * Try to join two concepts by reading what lies between them: whatever led to `b` and hasn't been read, and whatever
 * `a` led to. Stops as soon as a chain without leaps exists. Reports each round through `say`.
 */
export async function dig(db: Db, a: string, b: string, { rounds = 5, say = console.log as (line: string) => void } = {}) {
  const tried = new Set<string>()
  const read = () => new Set(rows<{ title: string }>(db, 'SELECT title FROM articles WHERE origins IS NOT NULL').map(r => r.title))
  for (let round = 1; ; round++) {
    const ix = index(buildGraph(db).graph), at = (t: string) => ix.nodes.findIndex(n => n.title === t)
    const from = at(a), to = at(b)
    if (from >= 0 && to >= 0 && chains(ix, from, to).some(Boolean)) { say(`Found a chain after reading ${round - 1} round${round === 2 ? '' : 's'}.`); return true }
    if (round > rounds) { say('Still no strict chain.'); return false }
    const known = new Set([...read(), ...tried])
    const titles = between(ix, { title: a, id: from }, { title: b, id: to }, known)
    if (!titles.length) { say('Nothing left to read around either end.'); return false }
    say(`Reading ${titles.slice(0, 4).join(', ')}${titles.length > 4 ? ` and ${titles.length - 4} more` : ''}`)
    await fetchAll(db, titles)
    for (const t of titles) tried.add(t) // some titles are sections of another article, and never show up as read
    const now = read()
    if (!titles.some(t => now.has(t))) { say('None of those could be read.'); return false }
    await extractAll(db); await identifyConcepts(db); await reviewAll(db)
  }
}
