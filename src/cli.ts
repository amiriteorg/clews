import { readFileSync } from 'node:fs'
import { openDb } from './db.ts'
import { buildGraph, writeGraph } from './build.ts'
import { dig, grow, identifyConcepts, nameAliases } from './pipeline.ts'
import { connect, index, type Graph, type Path } from '../web/search.js'

const [command, ...args] = process.argv.slice(2)

function loadIndex() { return index(JSON.parse(readFileSync('web/graph.json', 'utf8')) as Graph) }

function find(ix: ReturnType<typeof loadIndex>, name: string) {
  const want = name.toLowerCase()
  const i = ix.nodes.findIndex(n => [n.title, ...n.aka].some(t => t.toLowerCase() === want))
  if (i < 0) {
    const near = ix.nodes.filter(n => n.title.toLowerCase().includes(want)).slice(0, 8).map(n => n.title)
    throw new Error(`"${name}" isn't in the graph.${near.length ? ` Close: ${near.join(', ')}` : ''}`)
  }
  return i
}

function print(ix: ReturnType<typeof loadIndex>, p: Path) {
  const when = (i: number) => { const n = ix.nodes[i]!; return n.year === null ? '' : ` (${n.year < 0 ? `${-n.year} BC` : n.year})` }
  p.edges.forEach((i, k) => {
    const e = ix.edges[i]!, v = e.evidence[0]!
    if (!k) console.log(`  ${ix.nodes[e.from]!.title}${when(e.from)}`)
    console.log(`    ${v.how}${p.leaps.includes(k) ? '   [leap: goes on through something the chain did not cause]' : ''}\n  -> ${ix.nodes[e.to]!.title}${when(e.to)}`)
  })
}

switch (command) {
  case 'grow': {
    const target = Number(args[0])
    if (!(target > 0)) throw new Error('usage: grow <number of articles>')
    const seeds = readFileSync('data/seeds.txt', 'utf8').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'))
    await grow(openDb(), seeds, target)
  } // then rebuild:
  case 'build': {
    const { graph, dropped } = buildGraph(openDb())
    writeGraph(graph)
    console.log(`${graph.nodes.length} concepts, ${graph.edges.length} causal links from ${graph.articles.length} articles`)
    console.log('left out:', dropped)
    break
  }
  case 'identify': {
    const db = openDb()
    await identifyConcepts(db)
    writeGraph(buildGraph(db).graph)
    break
  }
  case 'dig': {
    if (args.length < 2) throw new Error('usage: dig "<concept>" "<concept>"')
    const db = openDb()
    await dig(db, args[0]!, args[1]!)
    writeGraph(buildGraph(db).graph)
    break
  }
  case 'aliases': {
    const db = openDb()
    // The best connected first, since it takes a request for every 50.
    const { nodes, edges } = buildGraph(db).graph, links = nodes.map(() => 0)
    for (const e of edges) { links[e.from]!++; links[e.to]!++ }
    await nameAliases(db, nodes.map((n, i) => [n.title, links[i]!] as const).sort((a, b) => b[1] - a[1]).map(x => x[0]))
    writeGraph(buildGraph(db).graph)
    break
  }
  case 'path': {
    if (args.length < 2) throw new Error('usage: path "<concept>" "<concept>" [steps]')
    const ix = loadIndex(), a = find(ix, args[0]!), b = find(ix, args[1]!), steps = Number(args[2]) || 0
    const r = connect(ix, a, b)
    if (r.kind === 'none') console.log('No causal chain either way, and no shared cause.')
    else if (r.kind === 'common') {
      console.log('Neither led to the other, but they share a cause:'); print(ix, r.toA); console.log(); print(ix, r.toB)
    } else {
      if (r.kind === 'backward') console.log('Causation runs the other way:')
      console.log(`Chains exist with ${r.chains.flatMap((c, n) => c ? [n] : []).join(', ')} steps.`)
      print(ix, (steps && r.chains[steps]) || r.chains.find(Boolean)!)
    }
    break
  }
  case 'stats': {
    const db = openDb(), all = (sql: string) => db.prepare(sql).all().map(r => ({ ...r }))
    console.table(all('SELECT effects_done, origins_done, count(*) articles, sum(length(text)) chars_effects, sum(length(origins)) chars_origins, sum(total_chars) chars_total FROM articles GROUP BY 1, 2'))
    console.table(all('SELECT verdict, count(*) claims FROM claims GROUP BY verdict ORDER BY 2 DESC'))
    console.table(all('SELECT reason, count(*) rejected FROM rejects GROUP BY reason'))
    console.table(all('SELECT *, round((input-cached)*0.15e-6 + cached*0.003e-6 + output*0.6e-6, 3) usd_offpeak FROM spend'))
    // How playable is it? Random pairs of concepts that something is known about.
    const ix = loadIndex(), pick = ix.nodes.flatMap((n, i) => (ix.out[i]!.length + ix.in[i]!.length >= 4 && n.kind !== 'person' ? [i] : []))
    const tally: Record<string, number> = {}
    const t0 = performance.now()
    for (let k = 0; k < 300; k++) {
      const r = connect(ix, pick[Math.floor(Math.random() * pick.length)]!, pick[Math.floor(Math.random() * pick.length)]!)
      const leap = 'chains' in r && r.chains.find(Boolean)!.leaps.length ? ' with a leap' : ''
      tally[r.kind + leap] = (tally[r.kind + leap] ?? 0) + 1
    }
    console.log(`300 random pairs among ${pick.length} well-connected concepts:`, tally, `${((performance.now() - t0) / 300).toFixed(1)} ms each`)
    break
  }
  default:
    console.log(`usage:
  npm run cw -- grow <articles>            read Wikipedia until this many articles are in, then build (needs LLM_API_KEY)
  npm run cw -- build                      rebuild web/graph.json from what has been read
  npm run cw -- identify                   classify and date concepts again where their article has since been read
  npm run cw -- dig "<a>" "<b>"            read what lies between two concepts until a chain joins them
  npm run cw -- aliases                    look up other names for every concept, so search finds them
  npm run cw -- path "<a>" "<b>" [steps]   find a chain
  npm run cw -- stats                      coverage, rejections, spend, how often random pairs connect`)
}
