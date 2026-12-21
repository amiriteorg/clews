import test from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from '../src/db.ts'
import { normalize, refuse, type Claim } from '../src/extract.ts'
import { saveClaims } from '../src/pipeline.ts'
import { atPeak } from '../src/llm.ts'
import { connectModel, readItems } from '../src/model.ts'
import { readParagraphs, selectOrigins, selectPassages } from '../src/wiki.ts'
import { buildGraph } from '../src/build.ts'

const claim = (over: Partial<Claim> = {}): Claim => ({
  cause: 'Printing press', effect: 'Reformation', relation: 'contributed', strength: 2, mechanism: 'spread pamphlets',
  quote: 'The press helped the Reformation spread', ...over,
})

test('wikitext becomes prose with link targets, without references, templates, tables, media or trailing sections', () => {
  const got = readParagraphs([
    "{{Infobox|a={{nested|x}}\n|b=[[Rome|r]]}}[[File:A.jpg|thumb|The [[press]] at work, a caption that is long enough to count as a paragraph]]",
    "The '''[[printing press|press]]''' ({{langx|de}}) helped the [[Reformation]]<ref name=\"a\">Smith {{cite|x}}</ref> spread {{circa|1520}}&ndash;1550 across Europe.<ref name=b />",
    "{| class=x\n| a table cell with quite a lot of text in it, more than sixty characters\n|}",
    "== Effects ==\n* {{lang|fr|Laïcité}} is a list item that says something at length about [http://x.org church] and state.",
    "== References ==\nA long reference that should never be read as if it were part of the article's own prose.",
  ].join('\n'))
  assert.deepEqual(got, [
    { lead: true, section: '', text: 'The [[printing press|press]] helped the [[Reformation]] spread c. 1520–1550 across Europe.' },
    { lead: false, section: 'Effects', text: 'Laïcité is a list item that says something at length about church and state.' },
  ])
})

test('passages keep reading order, stay in budget and prefer the lead and causal language', () => {
  const pad = (s: string) => s.padEnd(100, ' .')
  const text = selectPassages([
    { text: pad('Lead.'), lead: true, section: '' }, { text: pad('Nothing here.'), lead: false, section: '' },
    { text: pad('It caused a thing.'), lead: false, section: '' }, { text: pad('It led to unrest, which triggered a war.'), lead: false, section: '' },
  ], 200)
  assert.deepEqual(text.split('\n\n').map(t => t.replace(/[ .]+$/, '')), ['Lead', 'It led to unrest, which triggered a war'])
})

test('origins come from the lead and the sections about where the subject came from', () => {
  const p = (text: string, section: string) => ({ text, section, lead: !section })
  assert.equal(selectOrigins([p('Lead.', ''), p('Built on hashcash.', 'History'), p('It fell in price.', 'Economics'), p('Too long to fit in what is left.', 'Background')], 30), 'Lead.\n\nBuilt on hashcash.')
})

test('a claim needs a quote that is really in the article', () => {
  const source = normalize('Indeed, the [[Printing press|press]] helped the “Reformation” spread — quickly.')
  assert.equal(refuse(claim({ quote: 'the press helped the "Reformation" spread' }), source), null)
  assert.equal(refuse(claim({ quote: 'the press single-handedly caused the Reformation' }), source), 'quote not in article')
  assert.equal(refuse(claim({ quote: 'the press' }), source), 'quote too short')
  assert.equal(refuse(claim({ effect: 'printing  press', quote: 'the press helped the Reformation spread' }), source), 'same thing twice')
})

test('model replies are checked item by item', () => {
  const p = { list: 'concepts', example: { n: 1, kind: 'event', year: 1 } }
  assert.deepEqual(readItems('{"concepts":[{"n":1,"kind":"event","year":null},{"n":"2","kind":"event","year":3},{"n":3}]}', p), [{ n: 1, kind: 'event', year: null }])
  assert.equal(readItems('   ', p), null)
  assert.equal(readItems('{"other":[]}', p), null)
})

test('building merges evidence and leaves out what the rules forbid', () => {
  const db = openDb(':memory:')
  for (const [id, title] of [[1, 'A'], [2, 'B']] as const)
    db.prepare('INSERT INTO articles (pageid,title,revid,text,total_chars) VALUES (?,?,?,?,?)').run(id, title, 7, 'The press helped the Reformation spread', 1)
  const concept = (t: string, kind: string, year: number | null, end: number | null = null) => {
    db.prepare('INSERT INTO titles VALUES (?,?,?)').run(t, t, ''); db.prepare('INSERT INTO concepts VALUES (?,?,?,?,1)').run(t, kind, year, end)
  }
  concept('Printing press', 'development', 1440); concept('Reformation', 'event', 1517, 1648); concept('Luther', 'person', 1517)
  concept('Rome', 'place', null); concept('Black Death', 'event', 1346, 1353)
  db.exec(`INSERT INTO aliases VALUES ("Reformation","x")`.replaceAll("\"","'"))
  db.prepare('INSERT INTO titles VALUES (?,?,?)').run('Protestant Reformation', 'Reformation', '')
  saveClaims(db, 1, [claim(), claim({ effect: 'Luther' }), claim({ effect: 'Rome' }), claim({ effect: 'Black Death' }), claim({ cause: 'Luther' })])
  saveClaims(db, 2, [claim({ effect: 'Protestant Reformation', strength: 3 }), claim({ cause: 'Reformation', effect: 'Protestant Reformation' })])
  db.exec(`UPDATE claims SET verdict='ok'`)
  const { graph, dropped } = buildGraph(db)
  const names = graph.edges.map(e => `${graph.nodes[e.from]!.title}>${graph.nodes[e.to]!.title}`)
  assert.deepEqual(names.sort(), ['Luther>Reformation', 'Printing press>Reformation'])
  assert.deepEqual(Object.fromEntries(graph.nodes.map(n => [n.title, n.kind])), { 'Printing press': 'development', Reformation: 'event', Luther: 'person' })
  assert.deepEqual(graph.edges[0]!.evidence.map(e => e.strength), [3, 2])
  assert.deepEqual(dropped, { 'same article after redirects': 1, 'person as effect': 1, place: 1, 'effect over before cause began': 1 })
})

test('peak hours are the weekday mornings DeepSeek charges double for', () => {
  const at = (s: string) => atPeak(new Date(s))
  assert.deepEqual(['2026-12-21T03:59Z', '2026-12-21T04:00Z', '2026-12-21T06:00Z', '2026-12-21T10:00Z', '2026-12-20T02:00Z'].map(at), [true, false, true, false, false])
})
