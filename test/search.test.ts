import test from 'node:test'
import assert from 'node:assert/strict'
import { answer, chains, choices, connect, fit, index, onward, slugs, type Graph, type Path, along, beside, furthest, holds, strands } from '../web/search.js'
import { spread } from '../web/spread.js'
import { readFileSync } from 'node:fs'
import { layout, radius, unwind, wind } from '../web/ball.js'

/** "Name:kind:year:end" nodes, "A>B" links ("A-|B" weakens), optional "*n" strength. */
function make(nodes: string, links: string) {
  const g: Graph = { nodes: [], edges: [], articles: [['Test', 1]] }
  const ids = new Map<string, number>()
  for (const n of nodes.split(' ')) {
    const [title, kind, year, end] = n.split(':') as [string, string, string?, string?]
    ids.set(title, g.nodes.length)
    const kinds = { e: 'event', d: 'development', p: 'phenomenon' } as const
    g.nodes.push({ title, kind: kinds[kind as 'e'], year: year ? +year : null, end: end ? +end : null, about: '', aka: [] })
  }
  for (const l of links.split(' ')) {
    const [, a, op, b, s] = l.match(/^(\w+)(>|-\|)(\w+)(?:\*(\d))?$/)!
    g.edges.push({ from: ids.get(a!)!, to: ids.get(b!)!, weakens: op === '-|', evidence: [{ article: 0, quote: '', how: '', strength: +(s ?? 2), relation: 'caused' }] })
  }
  const ix = index(g), id = (t: string) => ids.get(t)!
  const show = (p?: Path) => p && [ix.edges[p.edges[0]!]!.from, ...p.edges.map(i => ix.edges[i]!.to)].map(i => ix.nodes[i]!.title).join('>')
  return { ix, id, show, run: (a: string, b: string, o = {}) => chains(ix, id(a), id(b), o).map(show) }
}

test('returns the best-supported chain of every length', () => {
  const g = make('A:e:1:1 B:e:2:2 C:e:3:3 D:e:4:4', 'A>B*1 A>C*3 B>D*3 C>D*3 A>D*1 B>C')
  const r = g.run('A', 'D')
  assert.equal(r[1], 'A>D')
  assert.equal(r[2], 'A>C>D')
  assert.equal(r[3], 'A>B>C>D')
})

test('a rejected link is routed around', () => {
  const g = make('A:e:1:1 B:e:2:2 C:e:3:3', 'A>C A>B B>C')
  assert.equal(g.run('A', 'C', { banned: new Set([0]) }).find(Boolean), 'A>B>C')
})

test('time only moves forward, even through undated concepts', () => {
  // Q>Z is fine by itself, but not once the chain has already reached 1900.
  const g = make('A:e:1900:1900 P:p Q:p Z:e:1300:1310', 'A>P P>Q Q>Z')
  assert.deepEqual(chains(g.ix, g.id('A'), g.id('Z'), { allowLeaps: true }), [])
  assert.equal(g.run('P', 'Z').find(Boolean), 'P>Q>Z')
})

test('an era already under way can still be affected, and the chain then continues from the later date', () => {
  const g = make('Plague:e:1346:1353 Renaissance:e:1300:1600 Early:e:1310:1312 Late:e:1550:1551', 'Plague>Renaissance Renaissance>Early Renaissance>Late')
  assert.equal(g.run('Plague', 'Late').find(Boolean), 'Plague>Renaissance>Late')
  const h = make('Press:d:1440 Renaissance:e:1300:1600 Early:e:1310:1312', 'Press>Renaissance Renaissance>Early')
  assert.deepEqual(h.run('Press', 'Early'), [])
})

test('weakening something ends the chain there', () => {
  const g = make('Plague:e:1346:1353 Feudalism:d:900:1500 Manor:d:1000:1500', 'Plague-|Feudalism Feudalism>Manor')
  assert.equal(g.run('Plague', 'Feudalism').find(Boolean), 'Plague>Feudalism')
  assert.deepEqual(g.run('Plague', 'Manor'), [])
})

test('particular events cannot be joined through a general phenomenon unless leaps are allowed and flagged', () => {
  const g = make('Rome:e:301:310 Inflation:p Weimar:e:1921:1923', 'Rome>Inflation Inflation>Weimar')
  assert.deepEqual(g.run('Rome', 'Weimar'), [])
  assert.equal(g.run('Rome', 'Inflation').find(Boolean), 'Rome>Inflation')
  assert.equal(g.run('Inflation', 'Weimar').find(Boolean), 'Inflation>Weimar')
  const r = connect(g.ix, g.id('Rome'), g.id('Weimar'))
  assert.equal(r.kind, 'forward')
  assert.deepEqual('chains' in r && r.chains.find(Boolean)!.leaps, [1])
})

test('a chain can end at something long established, but not act through it', () => {
  const g = make('Collapse:e:1988:1991 Capitalism:d:1500 Growth:p Start:d:1990 After:d:1995', 'Collapse>Capitalism Capitalism>Growth Collapse>Start Start>After')
  assert.equal(g.run('Collapse', 'Capitalism').find(Boolean), 'Collapse>Capitalism')
  assert.deepEqual(g.run('Collapse', 'Growth'), [])
  assert.deepEqual(chains(g.ix, g.id('Collapse'), g.id('Growth'), { allowLeaps: true })[2]!.leaps, [1])
  assert.equal(g.run('Capitalism', 'Growth').find(Boolean), 'Capitalism>Growth')
  assert.equal(g.run('Collapse', 'After').find(Boolean), 'Collapse>Start>After')
})

test('connect falls back to the reverse direction, then a shared cause, then admits defeat', () => {
  const g = make('R:e:1:1 A:e:2:2 B:e:3:3 C:e:4:4 X:e:5:5 Y:e:6:6', 'R>A R>B B>C X>Y')
  assert.equal(connect(g.ix, g.id('C'), g.id('R')).kind, 'backward')
  const r = connect(g.ix, g.id('A'), g.id('C'))
  assert.ok(r.kind === 'common' && g.ix.nodes[r.root]!.title === 'R' && g.show(r.toB) === 'R>B>C')
  assert.equal(connect(g.ix, g.id('A'), g.id('X')).kind, 'none')
})

test('chains never repeat a concept', () => {
  const g = make('A:p B:p C:p', 'A>B B>A B>C')
  assert.deepEqual(g.run('A', 'C', { maxSteps: 6 }).filter(Boolean), ['A>B>C'])
})

test('a chain may leap once, never twice, and the headline says so', () => {
  const g = make('A:e:1900:1900 P:p B:e:1920:1920 Q:p C:e:1940:1940', 'A>P P>B B>Q Q>C')
  assert.deepEqual(g.run('A', 'C', { allowLeaps: true }), [])
  assert.equal(answer(g.ix, g.id('A'), g.id('B'), 0).headline, 'A led to B in 2 steps, if you allow one leap')
})

test('the headline says what the chain did to its last concept', () => {
  const g = make('Plague:e:1347:1351 Feudalism:d:900 War:e:2024:2024 Militia:d:2015 New:d:2025', 'Plague-|Feudalism War>Militia War>New')
  const says = (a: string, b: string) => answer(g.ix, g.id(a), g.id(b), 0).headline
  assert.equal(says('Plague', 'Feudalism'), 'Plague weakened Feudalism in 1 step')
  assert.equal(says('War', 'Militia'), 'War fed into Militia in 1 step')
  assert.equal(says('War', 'New'), 'War led to New in 1 step')
})

test('an address can use any name a concept goes by, but titles come first', () => {
  const node = (title: string, aka: string[]) => ({ title, kind: 'event' as const, year: 1, end: 1, about: '', aka })
  const names = slugs(index({ nodes: [node('Fall of the Western Roman Empire', ['Fall of Rome', 'Late Rome']), node('Late Rome', ['Fall of Rome!'])], edges: [], articles: [] }))
  assert.equal(names.get('fall-of-rome'), 0)
  assert.equal(names.get('late-rome'), 1)
})

test('what one thing led to keeps the rules of a chain, both ways', () => {
  const g = make('A:e:1900:1900 B:e:1910:1910 C:e:1920:1920 Old:e:1850:1850 P:p D:e:1930:1930 W:e:1925:1925 X:e:1940:1940', 'A>B B>C A>Old B>P P>D C-|W W>X')
  const names = (back: boolean, root: string) => spread(g.ix, g.id(root), back).step.flatMap((d, i) => (d > 0 ? [`${g.ix.nodes[i]!.title}${d}`] : [])).join(' ')
  assert.equal(names(false, 'A'), 'B1 C2 P2 W3', 'nothing earlier, nothing through a phenomenon, nothing through what was weakened')
  assert.equal(names(true, 'C'), 'A2 B1')
})

test('everything lit for one concept is a chain the main page finds too', () => {
  const ix = index(JSON.parse(readFileSync(new URL('../web/graph.json', import.meta.url), 'utf8'))), at = slugs(ix)
  for (const [name, back] of [['printing-press', false], ['black-death', false], ['internet', true], ['world-war-ii', true]] as const) {
    const root = at.get(name)!, { step } = spread(ix, root, back), reached = step.flatMap((d, i) => (d > 0 ? [i] : [])).filter((_, k) => k % 40 === 0)
    assert.ok(reached.length > 5)
    for (const i of reached) assert.ok((back ? chains(ix, i, root) : chains(ix, root, i))[step[i]!], `${name} ${back ? 'from' : 'to'} ${ix.nodes[i]!.title} in ${step[i]}`)
  }
})

test('in the ball every cause lies further in than its effect, and winding can be undone', () => {
  const { at, dated } = layout(make('A:e:-2000:-2000 B:e:1500:1500 C:d:1900 D:e:2020:2020', 'A>B B>C C>D').ix), far = dated.map((i: number) => Math.hypot(at[i * 3]!, at[i * 3 + 1]!, at[i * 3 + 2]!))
  assert.deepEqual(far, [...far].sort((a, b) => a - b)); assert.ok(radius(0) < radius(.5) && radius(1) === 5)
  const p = [1, -2, 3]; unwind(wind(p)).forEach((v: number, d: number) => assert.ok(Math.abs(v - p[d]!) < 1e-9))
})

test('a wrong date cannot break the space', () => {
  const at = layout(make('A:e:-2000:-2000 B:e:2500:2500 C:d:1900 D:p', 'A>B B>C C>D').ix).at
  assert.ok(at.every(Number.isFinite))
})

test('the thing itself fits best, then titles that hold the word, and a word inside another word is nothing', () => {
  assert.ok(fit('rome', ['rome']) > fit('rome', ['church of rome']))
  assert.ok(fit('rome', ['church of rome']) > fit('rome', ['catholic church', 'church of rome'])); assert.equal(fit('rome', ['chrome']), 0)
  assert.equal(fit('rome', ['paris']), 0)
})

test('pulling the thread yourself keeps the rules of a chain, and says how far each way still has to go', () => {
  const g = make('A:e:1:1 B:e:2:2 C:e:3:3 D:e:9:9 Dead:e:4:4 Old:e:0:0 E:e:5:5', 'A>B B>D A>C C>E E>D A>Dead A>Old B>A'), to = g.id('D')
  const left = (edges: number[]) => Object.fromEntries(onward(g.ix, g.id('A'), edges, to).map(c => [g.ix.nodes[c.node]!.title, c.left]))
  assert.deepEqual(left([]), { B: 1, C: 2, Dead: null }) // nothing older than its cause
  assert.deepEqual(left([0]), { D: 0 }) // and never back to where it has been
  assert.deepEqual(left([5]), {})
  assert.deepEqual(choices(g.ix, onward(g.ix, g.id('A'), [], to), to).map(c => g.ix.nodes[c.node]!.title), ['B', 'C', 'Dead'])
})

test('there is always a way on among the choices, and it is always as short as the answer said', () => {
  const web = (f: string) => JSON.parse(readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8')), ix = index(web('graph.json')), at = new Map(ix.nodes.map((n, i) => [n.title, i])), cases = web('cases.json') as { path: string[] }[]
  for (const { path } of cases.filter((_, k) => k % 9 === 0)) {
    const [a, b] = [at.get(path[0]!)!, at.get(path.at(-1)!)!], edges: number[] = []; let steps = chains(ix, a, b, { first: true }).findIndex(Boolean)
    for (;;) {
      const best = choices(ix, onward(ix, a, edges, b), b).reduce((x, y) => ((y.left ?? 99) < (x.left ?? 99) ? y : x)); assert.equal(best.left, --steps); edges.push(best.edge)
      if (best.node === b) break
    }
    assert.equal(steps, 0)
  }
})

test('from one thing alone the thread can be followed either way, by the same rules', () => {
  const g = make('Old:e:1:1 A:e:2:2 B:e:3:3 C:e:6:6 P:p X:e:9:9 W:e:5:5', 'Old>A A>B B>C P>C B>P X>C A-|W W>C'), at = (t: string) => g.id(t)
  const names = (root: string, edges: number[], back: boolean) => beside(g.ix, at(root), edges, back).map(c => `${g.ix.nodes[c.node]!.title}${c.more ? '+' : ''}`).sort()
  assert.deepEqual(names('C', [], true), ['B+', 'P', 'W']) // X came later; what weakened W can't act through it; P has a cause but C can't be reached through it
  assert.deepEqual(names('C', [2], true), ['A+']); assert.deepEqual(names('C', [0, 1, 2], true), [])
  const late = make('Net:d:1969 Web:d:1989 Arpa:d:1966', 'Web>Net Arpa>Net'); assert.deepEqual(beside(late.ix, late.id('Net'), [], true).map(c => late.ix.nodes[c.node]!.title), ['Arpa']) // what joined in later isn't what led to it
  assert.deepEqual(names('A', [], false), ['B+', 'W']); assert.ok(holds(g.ix, [0, 1, 2]) && !holds(g.ix, [6, 7]) && !holds(g.ix, [4, 3]))
  assert.deepEqual(along(g.ix, { edges: furthest(g.ix, at('C'), [], true), leaps: [], cost: 0 }).map(i => g.ix.nodes[i]!.title), ['Old', 'A', 'B', 'C'])
})

test('every chain followed from one end is one the search between two things finds too', () => {
  const ix = index(JSON.parse(readFileSync(new URL('../web/graph.json', import.meta.url), 'utf8'))); let seen = 0
  for (let i = 0; i < ix.nodes.length; i += 23) for (const back of [true, false]) {
    const edges = furthest(ix, i, [], back); if (!edges.length) continue
    const path = along(ix, { edges, leaps: [], cost: 0 }); seen++; assert.equal(path.at(back ? -1 : 0), i); assert.ok(chains(ix, path[0]!, path.at(-1)!)[edges.length])
  }
  assert.ok(seen > 200)
})

test('all that led to something, or came of it, is several chains that share nothing but that', () => {
  const ix = index(JSON.parse(readFileSync(new URL('../web/graph.json', import.meta.url), 'utf8'))); let many = 0
  for (let i = 0; i < ix.nodes.length; i += 23) for (const back of [true, false]) {
    const all = strands(ix, i, back), seen = new Set<number>(); assert.ok(all.length <= 5); if (all.length > 2) many++
    for (const edges of all) {
      const path = along(ix, { edges, leaps: [], cost: 0 }), rest = back ? path.slice(0, -1) : path.slice(1)
      assert.equal(path.at(back ? -1 : 0), i); assert.ok(edges.length <= 4 && holds(ix, edges)); assert.ok((back ? edges.slice(0, -1) : edges.slice(1)).every(e => (ix.edges[e]!.weight ?? 2) >= 2))
      for (const n of rest) { assert.ok(!seen.has(n)); seen.add(n) }
      assert.ok((back ? rest.slice(0, -1) : rest.slice(1)).every(n => ix.nodes[n]!.kind !== 'phenomenon'))
    }
  }
  assert.ok(many > 50)
})
