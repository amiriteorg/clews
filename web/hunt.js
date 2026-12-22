// From one thing alone: what led to it, back as far as anybody cares to go, or what came of it. Each turn offers what is known,
// and has more of Wikipedia's sentences checked while the visitor chooses.
import { along, beside, furthest, slug, strands, stretch, verb } from './search.js'

const $ = id => document.getElementById(id)
/** How many to choose from at first. A small phone keeps some room for the ball. */
const shownAtFirst = () => (innerHeight < 700 && innerWidth < 640 ? 4 : 6)
const DID = { caused: 'caused', enabled: 'made possible', contributed: 'contributed to', weakened: 'weakened' }

/**
 * @param app what the page lends: `ix` and `byTitle` as they are now, `words(titles)` to fetch quotes, `more(title, back)` to have
 *   further links checked and laid over the graph, `begin(title, back)` before the first turn, and `read(...)` to show a finished chain
 */
export function createHunt(app) {
  const { el, button, note, count, when, world } = app
  /** `path` holds titles, from the one that was asked about outward, as the graph under them can grow. */
  let now = null, memory = new Map()

  const best = (a, b) => app.ix.out[app.byTitle.get(a)]?.filter(i => app.ix.nodes[app.ix.edges[i].to].title === b).sort((x, y) => stretch(app.ix, app.ix.edges[x], null) - stretch(app.ix, app.ix.edges[y], null))[0]
  /** The links so far, in order of time. */
  const linksOf = ({ path, back }) => { const e = path.slice(1).map((t, k) => (back ? best(t, path[k]) : best(path[k], t))); return back ? e.reverse() : e }
  const options = () => { const i = app.byTitle.get(now.path[0]); return i === undefined ? [] : beside(app.ix, i, linksOf(now), now.back) }

  function start(title, back, path = [title], whole = false) {
    app.begin(title, back)
    now = { back, path, most: shownAtFirst(), order: [], waiting: false, spent: '', all: null }
    document.body.classList.add('hunting', back ? 'before' : 'after'); document.body.classList.remove(back ? 'after' : 'before')
    for (const b of $('modes').children) b.setAttribute('aria-pressed', String(b.dataset.mode === (back ? 'before' : 'after')))
    $('one').value = $('one').defaultValue = title; $('one').style.setProperty('--n', Math.max(9, title.length)); $('ask').style.setProperty('--all', title.length + 14)
    turn(); if (whole) everything()
  }
  function leave() {
    if (!now) return
    now = null; document.body.classList.remove('hunting', 'before', 'after', 'deep', 'whole'); $('pull').hidden = true
    for (const b of $('modes').children) b.setAttribute('aria-pressed', String(b.dataset.mode === 'between'))
  }

  /** What is on offer. Those already on the screen keep their places, and what was found since comes after them. */
  function offered() {
    const all = new Map(options().map(c => [app.ix.nodes[c.node].title, c])), first = now.order.filter(t => all.has(t))
    now.order = [...first, ...[...all.keys()].filter(t => !first.includes(t))]
    return now.order.map(t => all.get(t))
  }

  function turn(typed = false, fresh = true) {
    if (now.all) return together(typed)
    const { back, path } = now, here = path.at(-1), root = path[0], ix = app.ix, i = app.byTitle.get(here), all = offered(), shown = all.slice(0, now.most), deep = path.length > 1
    document.body.classList.toggle('deep', deep); $('case').hidden = deep; $('pull').hidden = false; $('pull').setAttribute('aria-label', back ? `What led to ${root}` : `What came of ${root}`)
    $('p-ask').textContent = back ? `What led to ${here}?` : `What came of ${here}?`; $('p-ask').style.setProperty('--n', here.length + 6)
    if (deep) {
      const [a, b] = [ix.nodes[app.byTitle.get(root)], ix.nodes[i]], years = a.year === null || b.year === null ? 0 : Math.abs(a.year - b.year)
      $('p-goal').firstChild.replaceChildren(back ? 'Back from ' : 'On from ', el('b', {}, root)); $('p-count').textContent = `${count(path.length - 1, 'step')}${years ? `, ${count(years, 'year')}` : ''}`
    }
    says(all); list(shown); bar(all)
    app.words([here, ...(deep ? [path.at(-2)] : [])]).then(() => { if (now?.path === path && now.path.at(-1) === here) says(offered()) })
    // Beside each choice, by what means: but not on a phone, where there is no room for it and every byte counts.
    if (app.wide()) app.words(back ? shown.map(c => ix.nodes[c.node].title) : [here]).then(() => { if (now?.path === path && now.path.at(-1) === here) means(shown) })
    if (i !== undefined) world.pull({ path: path.map(t => app.byTitle.get(t)), offers: shown.map(c => c.node), goal: -1, cold: false, back })
    app.settled()
    if (typed) ($('p-list').querySelector('button') ?? $('h-bar').querySelector('button')).focus({ preventScroll: true })
    if (fresh) look(here)
  }

  /** What the last pull means, and what is going on. */
  function says(all) {
    const { back, path, waiting, spent } = now, parts = []
    if (path.length > 1) {
      const [a, b] = back ? [path.at(-1), path.at(-2)] : [path.at(-2), path.at(-1)], v = app.ix.edges[best(a, b)]?.evidence[0]
      if (v) parts.push(el('b', {}, `${a} ${v.lead ? 'may have ' : ''}${v.lead ? { caused: 'caused', enabled: 'made possible', contributed: 'contributed to', weakened: 'weakened' }[v.relation] : DID[v.relation] ?? 'led to'} ${b}`), v.how ? `: ${v.how.replace(/[.\s]+$/, '')}. ` : '. ')
    }
    const kind = app.ix.nodes[app.byTitle.get(path.at(-1))]?.kind
    if (waiting) parts.push(el('span', { className: 'busy' }, all.length ? 'Checking more of Wikipedia…' : 'Reading what Wikipedia says about it…'))
    else if (!all.length) parts.push(path.length > 1 ? (back ? `This is as far back as the thread goes${kind === 'phenomenon' ? ', as it is no one event but something general' : ''}.` : 'This is as far as the thread goes.') : back ? 'Nothing in Wikipedia is known to have led to it.' : 'Nothing in Wikipedia is known to have come of it.')
    else if (path.length === 1) parts.push(back ? 'Pick a cause, then what caused that.' : 'Pick what it did, then what that did.')
    if (spent && !waiting) parts.push(` ${spent}`)
    $('p-says').className = ''; $('p-says').replaceChildren(...parts)
  }

  function list(shown) {
    const ix = app.ix, box = $('p-list'), had = new Map([...box.children].filter(b => b.dataset?.title).map(b => [b.dataset.title, b]))
    if (!shown.length) return box.replaceChildren(...(now.waiting ? Array.from({ length: 3 }, () => el('i', { className: 'blank' })) : []))
    box.replaceChildren(...shown.map(c => {
      const n = ix.nodes[c.node], old = had.get(n.title), pull = () => go(n.title)
      if (old && old.dataset.from === now.path.at(-1)) return old // the one under the finger stays the same button
      const tug = on => e => (e.type.startsWith('pointer') && e.pointerType === 'touch') || world.tug(on ? app.byTitle.get(n.title) : -1)
      const b = button(el('span', {}, n.title), pull, { onpointerenter: tug(true), onpointerleave: tug(false), onfocus: tug(true), onblur: tug(false) })
      b.dataset.title = n.title; b.dataset.from = now.path.at(-1); b.append(el('small', {}, `${when(n)}${ix.edges[c.edge].evidence[0].lead ? ', not checked' : ''}`)); return b
    }))
    means(shown)
  }
  function means(shown) {
    if (!app.wide()) return
    for (const c of shown) { const how = app.ix.edges[c.edge].evidence[0].how, n = app.ix.nodes[c.node], s = [...$('p-list').children].find(b => b.dataset.title === n.title)?.querySelector('small'); if (s && how && !s.dataset.how) { s.dataset.how = 1; s.append(`: ${how.replace(/[.\s]+$/, '')}`) } }
  }

  function bar(all) {
    const { back, path } = now, deep = path.length > 1, on = (yes, ...b) => yes && button(...b)
    $('h-bar').replaceChildren(...[
      on(!deep && all.length > 1, 'See every thread', everything, { className: 'go' }),
      on(deep, 'Read the thread', finish, { className: 'go' }),
      on(all.some(c => c.more), back ? 'Trace it for me' : 'Follow it for me', auto, { className: deep || all.length > 1 ? '' : 'go' }),
      on(deep, 'Undo', () => { now.path = path.slice(0, -1); fresh(); turn(typing()) }),
      on(all.length > now.most, `${all.length - now.most} more`, () => { now.most += 6; turn(typing(), false) }),
      on(!deep, 'Surprise me', () => surprise(back)),
    ].filter(Boolean))
  }
  const typing = () => !!document.activeElement?.matches('#pull :focus-visible'), fresh = () => Object.assign(now, { most: shownAtFirst(), order: [], waiting: false, spent: '' })
  function go(title) { const typed = typing(); now.path = [...now.path, title]; fresh(); turn(typed) }

  /** What the graph doesn't have of one thing. It is asked for once, unless that failed. */
  function fetchMore(title, back, busy = () => {}) {
    const key = `${back} ${title}`; if (memory.has(key)) return Promise.resolve(memory.get(key)).then(v => (v === true ? { found: 0, spent: '' } : v))
    const work = app.more(title, back, busy).catch(() => ({ found: 0, spent: 'The rest of Wikipedia didn’t answer.' })).then(v => { v.spent ? memory.delete(key) : memory.set(key, true); return v })
    memory.set(key, work); return work
  }
  /** Have what Wikipedia hints at checked, once for each thing, and lay what holds beside what was there. */
  async function look(title) {
    const mine = now, { back } = now, key = `${back} ${title}`; if (memory.get(key) === true) return
    const same = () => now === mine && now.path.at(-1) === title
    const { found, spent } = await fetchMore(title, back, () => { if (same() && !now.all) { now.waiting = true; says(offered()); if (!now.order.length) list([]) } })
    if (!same()) return
    const waited = now.waiting; Object.assign(now, { waiting: false, spent })
    if (found || app.byTitle.has(title)) { if (found) return turn(typing(), false) }
    if (waited || spent) { const all = offered(); says(all); list(all.slice(0, now.most)); bar(all); app.settled() }
  }

  /** Every thread at once, each on its own way through the ball. Those that stop short are first followed a little further. */
  async function everything() {
    const mine = now, { back } = now, root = now.path[0], same = () => now === mine && now.path.length === 1, typed = typing()
    $('h-bar').querySelectorAll('button').forEach(b => { b.disabled = true })
    await look(root); if (!same()) return
    const i = app.byTitle.get(root), found = i === undefined ? [] : strands(app.ix, i, back)
    const short = found.filter(e => e.length === 1).map(([e]) => app.ix.nodes[app.ix.edges[e][back ? 'from' : 'to']]).filter(n => n.kind !== 'phenomenon' && memory.get(`${back} ${n.title}`) !== true).slice(0, 2)
    if (short.length) { now.waiting = true; says(offered()); await Promise.all(short.map(n => fetchMore(n.title, back))); if (!same()) return; now.waiting = false }
    now.all = true; turn(typed)
  }
  function together(typed) {
    const { back, path: [root] } = now, { ix } = app, i = app.byTitle.get(root), all = strands(ix, i, back)
    if (all.length < 2) { now.all = null; return turn(typed) }
    const ways = all.map(edges => along(ix, { edges })), far = w => ix.nodes[w.at(back ? 0 : -1)], near = w => ix.nodes[w.at(back ? -2 : 1)], dated = ways.map(far).filter(n => n.year !== null).sort((a, b) => (back ? a.year - b.year : b.year - a.year))[0]
    document.body.classList.remove('deep'); document.body.classList.add('whole'); $('case').hidden = false; $('pull').hidden = false
    $('p-says').className = ''; $('p-says').replaceChildren(el('b', {}, `${count(all.length, 'thread')} ${back ? (all.length > 1 ? 'lead to it' : 'leads to it') : 'come of it'}`), `${dated ? (back ? `, the oldest from ${when({ ...dated, end: null })}` : `, as late as ${when({ ...dated, end: null })}`) : ''}. Pick one to read it.`)
    $('p-list').replaceChildren(...ways.map((w, k) => {
      const n = near(w), end = far(w), tug = on => e => (e.type.startsWith('pointer') && e.pointerType === 'touch') || world.tug(on ? w.at(back ? -2 : 1) : -1)
      const b = button(el('span', {}, el('i', { ariaHidden: 'true' }, `${k + 1}`), n.title), () => read(w), { onpointerenter: tug(true), onpointerleave: tug(false), onfocus: tug(true), onblur: tug(false) })
      b.dataset.title = n.title; b.append(el('small', {}, w.length > 2 ? `${back ? 'Goes back to' : 'Goes on to'} ${end.title}${end.year === null || end.title.includes(String(Math.abs(end.year))) ? '' : `, ${when({ ...end, end: null })}`}` : when(n))); return b
    }))
    $('h-bar').replaceChildren(button('One at a time', () => { now.all = null; document.body.classList.remove('whole'); turn(typing(), false) }, { className: 'go' }), button('Share', () => app.share({
      headline: `What ${back ? 'led to' : 'came of'} ${root}`, tale: `${ways.map(w => near(w).title).join(', ')}.`, facts: `${count(all.length, 'thread')}, ${count(new Set(ways.flat()).size - 1, back ? 'cause' : 'effect')}`, name: slug(root) })), button('Surprise me', () => surprise(back, true)))
    now.ways = ways; app.hang(ways, i, back); app.settled()
    if (typed) $('p-list').querySelector('button').focus({ preventScroll: true })
  }
  function read(way) { const t = way.map(n => app.ix.nodes[n].title); now.path = now.back ? t.reverse() : t; finish() }

  function auto() {
    const i = app.byTitle.get(now.path[0]), edges = furthest(app.ix, i, linksOf(now), now.back), titles = along(app.ix, { edges }).map(n => app.ix.nodes[n].title)
    now.path = now.back ? titles.reverse() : titles; finish()
  }
  function finish() {
    const { back, path } = now, ix = app.ix, edges = linksOf(now), p = { edges, leaps: [], cost: 0 }, ends = back ? [path.at(-1), path[0]] : [path[0], path.at(-1)], n = edges.length
    app.read({ result: { kind: 'forward', chains: [] }, path: p, steps: n, lengths: [n], headline: `${ends[0]} ${verb(ix, p)} ${ends[1]} in ${count(n, 'step')}`, traced: { back, path } }, ends)
  }
  /** Something well known, with more than one good way to go. */
  function surprise(back, whole = false) {
    const { ix } = app, links = back ? ix.in : ix.out, known = ix.nodes.flatMap((n, i) => (links[i].length >= 4 && ['event', 'development'].includes(n.kind) && n.title !== now?.path[0] ? [i] : []))
    for (let k = 0; k < 300; k++) { const i = known[Math.floor(Math.random() * known.length)]; if (i !== undefined && beside(ix, i, [], back).filter(c => c.more).length > 2) return start(ix.nodes[i].title, back, undefined, whole) }
  }

  return {
    start, leave, surprise,
    get on() { return !!now }, get back() { return now?.back }, get root() { return now?.path[0] },
    /** Is this among what can be chosen? */
    offers: i => !!now && (now.all ? now.ways.some(w => w.includes(i)) && i !== app.byTitle.get(now.path[0]) : now.order.slice(0, now.most).includes(app.ix.nodes[i]?.title)),
    choose(i) { if (now.all) read(now.ways.find(w => w.includes(i))); else go(app.ix.nodes[i].title) },
    address: () => [now.back ? 'before' : 'after', slug(now.path[0]), ...(now.all ? ['all'] : [])], title: () => (now.all ? `Everything that ${now.back ? 'led to' : 'came of'} ${now.path[0]}` : `What ${now.back ? 'led to' : 'came of'} ${now.path[0]}?`),
  }
}
