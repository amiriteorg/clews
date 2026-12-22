import { along, answer, chains, choices, fit, fold, index, keyOf, onward, slug, slugs, verb, yearText } from './search.js'
import { fill, partOf, unpack } from './map.js'
import { BESIDE_IT, createWorld } from './world.js'
import { createHunt } from './hunt.js'
import { createOwn } from './own.js'
import { spread } from './spread.js'
import { find, shades } from './pictures.js'
import { createShare } from './share.js'

const $ = id => document.getElementById(id)
/**
 * What the app's own server can do, or undefined when the page is opened as a plain file.
 * 'fixed': the checked graph only. 'leads': also follows leads from all of Wikipedia. 'checks': and checks them with its own model.
 */
const server = document.querySelector('meta[name=clews-server]')?.content; let follows = server === 'leads' || server === 'checks'
/** Our own server sends the map of the graph first, and what the sentences say when they are about to be read. */
const lite = follows
const pause = () => globalThis.scheduler?.yield?.() ?? later(0) // let a finger or a frame through between two pieces of work
const later = ms => new Promise(r => setTimeout(r, ms))

/** Build an element. Strings become text nodes, so graph data can never turn into markup. */
function el(tag, props = {}, ...children) {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) k.startsWith('on') ? e.addEventListener(k.slice(2), v) : k in e ? (e[k] = v) : e.setAttribute(k, v)
  e.append(...children.filter(c => c != null && c !== false && c !== ''))
  return e
}
const button = (label, onclick, props = {}) => el('button', { type: 'button', onclick, ...props }, label)
const note = text => el('p', { className: 'note' }, text)
const count = (n, one) => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`
async function call(path, body) {
  const res = await fetch(path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), reply = await res.json().catch(() => null)
  if (!res.ok || !reply) throw new Error(reply?.error ?? 'The server didn’t answer. Try again.')
  return reply
}

/** How believable a chain is, in words, by what the model that read it whole gave it. */
const VERDICTS = ['', 'Nonsense made of true parts', 'Far-fetched', 'A stretch', 'Holds up', 'Convincing']

async function start(base, cases) {
  await pause()
  const world = createWorld($('world'), $('words'), { onPoint: point, onMove: beside, onStar: star })
  let summary = null; const share = createShare(world, () => summary)
  // A connection can drop for a moment: ask again, and if that fails too, go on with the checked graph alone.
  const lib = follows ? await import('./read/browser.js').catch(() => later(700).then(() => import('./read/browser.js?again'))).catch(() => null) : null
  follows &&= !!lib
  const own = follows ? createOwn(() => { mine = lib.empty(); layers(); run() }) : null
  /** On top of the shared graph: links this visitor's own model has checked, and links nobody has, which last until the page closes. */
  let mine = (await own?.load()) ?? lib?.empty(), loose = lib?.empty()
  const leadIds = new Map(), pair = (a, b) => `${a}\n${b}`

  let ix, degree, names, bySlug, byTitle
  const folded = new Map()
  // Every name of every concept, for typing and for addresses. That takes a slow phone most of a second, so it waits until somebody asks.
  const allNames = () => (names ??= ix.nodes.map(n => { let f = folded.get(n.title); if (!f) folded.set(n.title, f = [n.title, ...n.aka.map(t => t.replace(/\s*\([^)]*\)/g, ''))].map(fold)); return f }))
  const named = s => { const i = (bySlug ??= slugs(ix)).get(s); return i === undefined ? undefined : ix.nodes[i].title }
  let stale = false // something was found that the graph on screen doesn't have yet
  function layers() {
    stale = false; let graph = base
    if (mine?.links.length) graph = lib.withExtra(graph, mine, { mine: true })
    if (loose?.links.length) graph = lib.withExtra(graph, loose, { lead: true })
    ix = index(graph)
    degree = ix.nodes.map((_, i) => ix.out[i].length + ix.in[i].length)
    names = bySlug = null; byTitle = new Map(ix.nodes.map((n, i) => [n.title, i]))
    world.setGraph(ix)
  }
  await pause(); layers(); await pause()
  const parts = new Map(), unsaid = titles => (lite ? [...new Set(titles.filter(t => byTitle.get(t) < base.nodes.length).map(partOf))].filter(k => parts.get(k) !== true) : [])
  /** Fetch what is said of these concepts, and of what each led to. If that fails, the chain stands without its quotes, and is asked for again the next time. */
  const words = titles => Promise.all(unsaid(titles).map(k => {
    if (!parts.has(k)) parts.set(k, fetch(`words/${base.of}/${k}.json`).then(r => (r.ok ? r.json() : Promise.reject(r.status))).then(said => { fill(base, t => { const i = byTitle.get(t); return i < base.nodes.length ? { node: i, out: ix.out[i] } : undefined }, said); parts.set(k, true) }).catch(() => { parts.delete(k) }))
    return parts.get(k)
  }))
  $('n-articles').textContent = base.articles.length.toLocaleString('en')
  $('n-edges').textContent = base.edges.length.toLocaleString('en')
  $('n-nodes').textContent = base.nodes.length.toLocaleString('en')

  /** The case: two titles, a wanted length (0 for the shortest), the links the visitor has thrown out, and what is known of ends the graph lacks. */
  const state = { from: '', to: '', one: '', steps: 0, auto: true, banned: new Set(), not: new Set() }, places = new Map()
  /** What a model made of whole chains, by keyOf(): the chosen cases, and what the server has read since. */
  const told = new Map(cases.map(({ path, open, ...story }) => [path.join('\n'), story])), heard = new Map()
  const place = title => ix.nodes[byTitle.get(title)] ?? places.get(title) ?? { title, year: null }
  function open(from, to, steps = 0) { Object.assign(state, { from, to, steps }); state.banned.clear(); state.not.clear(); scrollTo(0, 0); return opened = run() }
  let opened = null
  const set = (side, title) => (side === 'one' ? hunt.start(title, hunt.back ?? true) : open(...(side === 'from' ? [title, hunt.on && hunt.back ? hunt.root : state.to] : [hunt.on && !hunt.back ? hunt.root : state.from, title])))

  // ---- Finding a concept by any of its names: the graph's own at once, the rest of Wikipedia's a moment later ----
  function matches(text) {
    const q = fold(text), scored = []
    if (!q) return []
    allNames().forEach((list, i) => { const s = fit(q, list); if (s) scored.push([s + Math.log2(1 + degree[i]), i]) })
    return scored.sort((x, y) => y[0] - x[0]).slice(0, 7).map(x => ix.nodes[x[1]])
  }

  function picker(input, list, side) {
    let shown = [], active = 0, asked = 0, timer = 0
    const close = () => { list.hidden = true; asked++; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant') }
    const restore = () => { input.value = state[side] }
    const choose = p => { places.set(p.title, p); close(); input.blur(); set(side, p.title) }
    function draw(searching) {
      active = Math.min(active, Math.max(0, shown.length - 1))
      list.replaceChildren(...(shown.length ? shown.map((p, k) => el('li', { id: `${list.id}-${k}`, role: 'option', 'aria-selected': String(k === active), onpointerdown: e => { e.preventDefault(); choose(p) } }, p.title, el('small', {}, p.about || when(p))))
        : [el('li', { role: 'option', 'aria-disabled': 'true' }, searching ? 'Looking…' : 'Nothing by that name', el('small', {}, searching ? '' : 'Try a broader or more common name.'))]))
      const open = input.value.trim() !== ''
      list.hidden = !open; input.setAttribute('aria-expanded', String(open))
      if (open && shown.length) { input.setAttribute('aria-activedescendant', `${list.id}-${active}`); list.children[active].scrollIntoView({ block: 'nearest' }) }
    }
    function look() {
      const text = input.value.trim(), now = ++asked
      active = 0; shown = matches(text); draw(follows)
      clearTimeout(timer)
      if (follows && text.length > 1) timer = setTimeout(async () => {
        const more = await call(`/api/find?q=${encodeURIComponent(text)}`).catch(() => [])
        if (now !== asked) return
        // The server knows every name there is, so its order counts, unless somebody is already going down the list.
        const [one, two] = active ? [shown, more] : [more, shown], have = new Set(one.map(p => p.title)); shown = [...one, ...two.filter(p => !have.has(p.title))].slice(0, 10); draw(false)
      }, 110)
    }
    // Safari puts the cursor where the finger was, after the focus, so the old name is selected again once it has.
    input.addEventListener('focus', () => { input.select(); const was = input.value; for (const ms of [0, 120]) setTimeout(() => { if (document.activeElement === input && input.value === was) input.select() }, ms) })
    input.addEventListener('input', look)
    input.addEventListener('blur', () => { close(); restore() })
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!list.hidden && shown.length) { active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; draw(false) } else look() }
      else if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden && shown[active]) choose(shown[active]) }
      else if (e.key === 'Escape') { close(); restore() }
    })
  }
  // On a phone the keyboard covers the lower half, where the question lies. While a name is being typed the question goes to
  // the top with its suggestions below it, and there is nothing else to scroll to, so the page can't run off along the thread.
  const typing = on => {
    if (document.body.classList.contains('typing') === on) return
    document.body.classList.toggle('typing', on); scrollTo(0, 0)
    if (!on) { measure(); track(); setTimeout(() => { if (!document.body.classList.contains('typing') && scrollY < 80) scrollTo(0, 0) }, 350) }
  }
  $('ask').addEventListener('focusin', () => { if (!aside.matches) { halt(); pin(null); typing(true) } })
  $('ask').addEventListener('focusout', () => setTimeout(() => { if (!$('ask').contains(document.activeElement)) typing(false) }))
  picker($('from'), $('from-list'), 'from')
  picker($('to'), $('to-list'), 'to')
  picker($('one'), $('one-list'), 'one')
  // A phone that brings a page back can put the empty form it remembered over the names. They are always those of the case.
  const mend = () => { for (const side of ['from', 'to', 'one']) if (document.activeElement !== $(side) && state[side] && $(side).value !== state[side]) $(side).value = state[side] }
  for (const [on, type] of [[window, 'pageshow'], [window, 'load'], [window, 'focus'], [document, 'visibilitychange'], [window, 'scroll']]) on.addEventListener(type, () => { mend(); if (type !== 'scroll') setTimeout(mend, 300) }, { passive: true })
  setTimeout(mend, 1500)
  $('ask').addEventListener('submit', e => e.preventDefault())
  $('modes').addEventListener('click', e => { const mode = e.target.dataset.mode, back = mode === 'before'; if (!mode || e.target.getAttribute('aria-pressed') === 'true') return; if (mode === 'between') return state.from && state.to ? run() : surprise(); const t = hunt.root ?? (back ? state.to : state.from); t ? hunt.start(t, back) : hunt.surprise(back) })
  $('swap').addEventListener('click', () => { [state.from, state.to] = [state.to, state.from]; state.steps = 0; run() })
  $('surprise').addEventListener('click', surprise)
  $('ride').addEventListener('click', () => ride(0))
  $('own-way').addEventListener('click', () => (won ? another() : begin()))
  $('halt').addEventListener('click', () => riding ? halt() : ride(Math.round(at)))
  $('prev').addEventListener('click', () => ride(Math.max(0, Math.ceil(at - .3) - 1), true))
  $('next').addEventListener('click', () => ride(Math.min(last(), Math.floor(at + .3) + 1), true))
  $('rail').addEventListener('input', () => { halt(); const s = Number($('rail').value), k = Math.min(last() - 1, Math.floor(s)), a = spotOf(k); scrollTo(0, a + (spotOf(k + 1) - a) * (s - k)) })
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, select, dialog, button, a')) return
    if (e.key === 'Escape' && pinned !== null) return pin(null)
    if ($('player').inert) return
    const press = { ArrowRight: 'next', ArrowLeft: 'prev', ' ': 'halt' }[e.key]; if (press) { e.preventDefault(); $(press).click() }
  })

  /** Cases this visitor has had, so that they don't come round again while there are others. */
  const had = new Set((() => { try { return JSON.parse(localStorage.getItem('clews-had')) ?? [] } catch { return [] } })())
  /** Open one of the chosen cases, if there is one of this sort. */
  function open1(fit) {
    const good = cases.filter(c => fit(c) && !(c.path[0] === state.from && c.path.at(-1) === state.to) && byTitle.has(c.path[0]) && byTitle.has(c.path.at(-1))), fresh = good.filter(c => !had.has(c.path.join('\n'))), from = fresh.length ? fresh : good
    const c = from[Math.floor(Math.random() * from.length)]; if (!c) return false
    if (!fresh.length) had.clear()
    had.add(c.path.join('\n')); try { localStorage.setItem('clews-had', JSON.stringify([...had])) } catch {}
    open(c.path[0], c.path.at(-1), c.path.length - 1)
    return true
  }
  /** One of the chosen cases, or without them a pair far enough apart to be interesting, and known well enough to be recognised. */
  function surprise() {
    if (open1(() => true)) return
    const known = ix.nodes.flatMap((n, i) => (degree[i] >= 6 && n.kind !== 'phenomenon' && n.year !== null ? [i] : [])), pick = () => known[Math.floor(Math.random() * known.length)]
    let best = null
    for (let k = 0; k < 400 && known.length; k++) {
      const a = pick(), b = pick()
      if (a === b || ix.nodes[b].kind === 'person' || ix.nodes[a].year + 80 > ix.nodes[b].year) continue
      const found = chains(ix, a, b), steps = found.findIndex(Boolean)
      if (steps < 0 || verb(ix, found[steps]) !== 'led to') continue
      best = [a, b]
      if (steps >= 4) break
    }
    if (!best) return $('answer').replaceChildren('The graph is too small to find a chain yet.')
    open(...best.map(i => ix.nodes[i].title))
  }

  // ---- The answer: the form is the sentence, so only the verb and what follows it change ----
  function say(verb, headline, ...rest) {
    for (const [id, text] of [['from', state.from], ['to', state.to]]) { $(id).value = $(id).defaultValue = text; $(id).style.setProperty('--n', Math.max(9, text.length)) }
    $('ask').style.setProperty('--all', Math.max(24, state.from.length + state.to.length + verb.length + 3))
    $('verb').textContent = verb; $('answer').replaceChildren(el('h2', { className: 'sr' }, headline), ...rest.filter(Boolean))
    $('more').replaceChildren(); $('steps').replaceChildren(); $('finale').hidden = $('ride').hidden = $('own-way').hidden = true; halt()
  }

  let search = null // the search under way, so that a new case can stop it
  async function run(turned = '') {
    if (stale) layers()
    search?.abort(); search = null; leave(); hunt.leave(); $('case').hidden = false; won = null; turnOf = {}
    const { from: A, to: B, banned } = state
    if (!A || !B) return say('led to', 'Pick two things')
    if (A === B) { say('is', 'That is the same thing twice', note('Pick something else for one of them.')); return show([], [place(A)]) }
    const a = byTitle.get(A), b = byTitle.get(B), known = a !== undefined && b !== undefined
    const find = (strict = false) => (known ? answer(ix, a, b, state.steps, { banned, told, strict }) : null), sure = find(true), strict = !!sure?.path, found = strict || (follows && !turned) ? sure : find()
    // A chain that has been checked comes first, then a lead from the rest of Wikipedia, and only then a leap or a shared cause.
    if (!strict && follows && !turned) return follow(A, B, known ? find : () => null)
    if (!found) { say('has no known thread to', `No chain of causes joins ${A} and ${B}`, note('Nothing in Wikipedia hints at one.')); elsewhere(a, b); show([], [place(A), place(B)]); return setAddress() }
    // A chain that has been read before is known at once. A new one is shown while it is being read.
    state.auto = !state.steps; const mine = turnOf = {}
    if (strict && state.auto) await Promise.race([hear(), new Promise(r => setTimeout(r, 350))])
    if (turnOf === mine) return settle(find(), turned)
  }

  let turnOf = null, reading = false // which case is being answered, and whether the server is reading it
  /** Have the server read the likeliest chains of this case whole. */
  async function hear() {
    if (server !== 'checks') return
    const q = { from: state.from, to: state.to, steps: state.auto ? 0 : state.steps, not: [...state.banned].map(i => pair(ix.nodes[ix.edges[i].from].title, ix.nodes[ix.edges[i].to].title)) }, key = JSON.stringify(q)
    // Whoever asks again while it is being read waits for the same reading.
    if (!heard.has(key)) heard.set(key, call('/api/story', q).then(all => { for (const { path, ...story } of all) told.set(path.join('\n'), story) }, () => { heard.delete(key) }))
    await heard.get(key)
  }
  /** Once it has read them, show what it made of this one, or a better one if it found one and nobody has begun to read. */
  async function listen(path) {
    const mine = turnOf = {}, key = keyOf(ix, path)
    if (!told.has(key) && server === 'checks') { reading = true; verdict(path); await hear(); if (turnOf !== mine) return; reading = false }
    const a = byTitle.get(state.from), b = byTitle.get(state.to), better = state.auto ? answer(ix, a, b, 0, { banned: state.banned, told }) : null
    if (better?.path && keyOf(ix, better.path) !== key && scrollY < 40 && pinned === null && (told.get(keyOf(ix, better.path))?.whole ?? 0) > (told.get(key)?.whole ?? 0)) return settle(better)
    verdict(path)
  }
  /** Have a chain that was pulled by hand read whole too. */
  async function weigh(path) {
    const mine = turnOf = {}, key = keyOf(ix, path)
    if (!told.has(key) && server === 'checks' && path.edges.length > 1) {
      reading = true; verdict(path)
      for (const { path: p, ...story } of await call('/api/story', { from: state.from, to: state.to, path: key.split('\n') }).catch(() => [])) told.set(p.join('\n'), story)
      if (turnOf !== mine) return
      reading = false
    }
    verdict(path)
  }
  /** What is known of the whole chain: a word beside its length, a note where it is thin, and its tale at the end. */
  function verdict(path) {
    const story = told.get(keyOf(ix, path)), all = along(ix, path).map(i => ix.nodes[i])
    const box = $('verdict'); if (box) { box.textContent = story ? VERDICTS[story.whole] : reading ? 'Reading it whole…' : ''; box.className = story ? 'known' : ''; box.title = story ? 'What a model made of the chain as a whole' : '' }
    document.querySelectorAll('#steps .loose').forEach(e => e.remove())
    story?.carry.forEach((v, k) => { if (v < 2) $('steps').querySelector(`li:nth-child(${k + 2}) .about, li:nth-child(${k + 2}) h3`)?.after(el('p', { className: 'loose' }, v ? 'The thread is thin here: what brought this about isn’t quite what it went on to do.' : 'The thread hangs by a hair here: what brought this about has little to do with what it went on to do.')) })
    document.querySelectorAll('#steps li').forEach(li => { const about = li.querySelector('.about'), loose = li.querySelector('.loose'); if (about && loose) about.after(loose) })
    finale(path, story, all); measure(); soon()
  }

  function settle(found, turned = '') {
    const { result: r, path, steps: n, lengths, headline } = found, { from: A, to: B, banned } = state
    // Causes only run one way, so the sentence is turned round until it is true.
    if (r.kind === 'backward') { [state.from, state.to] = [B, A]; state.steps = 0; return run(`Turned round: no chain of causes goes from ${A} to ${B}.`) }
    leave(); hunt.leave(); $('case').hidden = false; state.steps = n; reading = false; won = found.pulled ?? null; const traced = found.traced
    const paths = r.kind === 'none' ? [] : r.kind === 'common' ? [r.toA, r.toB] : [path], leap = path?.leaps.length > 0
    const fair = r.kind === 'forward' && !leap && !path.edges.some(i => ix.edges[i].evidence[0].lead) && (won || playable())
    // Somebody who came to pull isn't shown the answer first.
    const plain = state.pull && !won; if (plain) { state.pull = false; if (fair && begin()) return }
    const titles = paths.flatMap(p => along(ix, p).map(i => ix.nodes[i].title))
    if (!found.waited && unsaid(titles).length) {
      const mine = turnOf = {}, got = words(titles); found.waited = true
      return Promise.race([got, later(4000)]).then(() => {
        if (turnOf !== mine) return
        // A very slow connection: the chain first, and its quotes when they come, if nobody has begun to read.
        if (unsaid(titles).length) got.then(() => { if (!unsaid(titles).length && state.from === A && state.to === B && state.steps === n && !game && scrollY < 40) settle(found, turned) })
        return settle(found, turned)
      })
    }
    const evidence = paths.flatMap(p => p.edges.map(i => ix.edges[i].evidence[0])), open = evidence.filter(v => v.lead).length
    if (r.kind === 'none') say('has no known thread to', headline, note('Not in either direction, and nothing found led to both.'))
    else if (r.kind === 'common') say('didn’t lead to', headline, note(`But ${ix.nodes[r.root].title} led to both.`))
    else say(open ? 'may have led to' : verb(ix, path), open ? `${A} may have led to ${B}, by ${count(open, 'unchecked link')}` : headline,
      el('p', { className: 'lengths' }, 'in ', ...lengths.map(k => button(String(k), () => { state.steps = k; run(turned) }, { 'aria-pressed': String(k === n), 'aria-label': `${k} steps` })), n === 1 ? ' step' : ' steps', aside.matches ? ' \u2003' : '', el('span', { id: 'verdict' })),
      won && note(`You got there in ${count(won.pulls, 'pull')}${won.pulls === won.par ? ', the fewest there are.' : `. The shortest is ${won.par}.`}`), plain && note('There is nothing to choose between on this one, so here is the answer.'), turned && note(turned), leap && note('No strict chain exists. The dashed step goes on through something general or already established, which the step before affected but didn’t bring about.'))
    // On a phone the verdict stands beside the verb, so that nothing moves when it arrives.
    if (!aside.matches && $('verdict')) $('verb').append($('verdict'))
    if (open) $('answer').append(note(`${open === evidence.length ? 'Nobody has checked these links' : `The ${open === 1 ? 'dotted link hasn’t' : 'dotted links haven’t'} been checked`}. About half of such leads hold up, so read each quote, or have a model check them.`))
    if (traced) $('more').append(button(traced.back ? 'Go further back' : 'Go further on', () => hunt.start(traced.path[0], traced.back, traced.path)))
    if (open) $('more').append(button('Check with your model', () => own.open(run)))
    if (evidence.some(v => v.mine) && own?.connected()) $('answer').append(note('Your model checked some of these links. They exist only in this browser.'))
    if (banned.size) $('more').append(button(`Restore ${count(banned.size, 'rejected link')}`, () => { banned.clear(); run() }))
    if (r.kind === 'none') elsewhere(byTitle.get(A), byTitle.get(B))
    $('steps').replaceChildren(...paths.map(chainList)); $('ride').hidden = !paths.length; $('own-way').hidden = !fair; $('own-way').textContent = won ? 'Pull another' : 'Pull it yourself'
    show(paths.map(p => ({ nodes: along(ix, p), leaps: p.leaps, leads: p.edges.flatMap((i, k) => (ix.edges[i].evidence[0].lead ? [k] : [])) })), [place(A), place(B)])
    setAddress(open ? `${A} may have led to ${B}` : headline)
    if (r.kind === 'forward') picture(path)
    if (r.kind === 'forward') won || (traced && !open) ? weigh(path) : open || leap || path.edges.length < 2 ? verdict(path) : listen(path)
  }
  /** Where one thread ends, others begin: good ones from the same two things. */
  function elsewhere(a, b) {
    if (a !== undefined && ix.out[a].length) $('more').append(button(`What came of ${short(ix.nodes[a].title)}?`, () => hunt.start(ix.nodes[a].title, false)))
    if (b !== undefined && ix.in[b].length) $('more').append(button(`What led to ${short(ix.nodes[b].title)}?`, () => hunt.start(ix.nodes[b].title, true)))
  }
  const short = t => (t.length > 30 ? `${t.slice(0, 27).replace(/[\s,(]+\S*$/, '')}…` : t)

  // ---- Pulling the thread yourself: from the first thing, choose what it led to, again and again, until it reaches the last ----
  let game = null, won = null
  /** Is there anything to choose, and somewhere to go wrong? */
  function playable() {
    const a = byTitle.get(state.from), b = byTitle.get(state.to)
    return a !== undefined && b !== undefined && !state.banned.size && choices(ix, onward(ix, a, [], b), b).length > 1 && !ix.out[a].some(i => ix.edges[i].to === b)
  }
  /** Farming was old when the war changed it. A plain date on it would look like a mistake. */
  const since = (n, from) => (n.kind !== 'event' && n.year !== null && from.year !== null && n.year < from.year ? `Since ${yearText(n.year)}` : when(n))
  function begin() {
    const start = byTitle.get(state.from), goal = byTitle.get(state.to), best = chains(ix, start, goal, { first: true }).findIndex(Boolean)
    if (best < 2) return false
    say('', `Pull a thread from ${state.from} to ${state.to}`); turnOf = {}; game = { start, goal, edges: [], par: best, pulls: 0, left: best, says: '' }
    $('case').hidden = true; $('pull').hidden = false; document.body.classList.add('pulling'); scrollTo(0, 0); pin(null)
    $('p-goal').firstChild.replaceChildren('Get to ', el('b', {}, state.to)); state.steps = 0; setAddress(`${state.from} to ${state.to}`)
    words([state.from, state.to]); turn(); return true
  }
  function leave() { if (!game) return; game = null; $('case').hidden = false; $('pull').hidden = true; document.body.classList.remove('pulling') }
  const DID = { caused: 'caused', enabled: 'made possible', contributed: 'contributed to', weakened: 'weakened' }
  /** Lay out what can be pulled from where the thread has got to. */
  function turn(typed = false) {
    const { start, goal, edges } = game, all = onward(ix, start, edges, goal), offers = choices(ix, all, goal), path = [start, ...edges.map(i => ix.edges[i].to)], here = ix.nodes[path.at(-1)], cold = all.every(c => c.left === null), left = cold ? null : Math.min(...all.flatMap(c => (c.left === null ? [] : [c.left + 1])))
    const e = edges.length ? ix.edges[edges.at(-1)] : null, v = e?.evidence[0]
    $('p-ask').textContent = `${here.title} led to…`; $('p-ask').style.setProperty('--n', here.title.length)
    $('p-says').className = cold ? 'cold' : ''
    const mood = cold ? 'The thread went cold. ' : game.back ? 'Back in reach. ' : left < game.left ? 'Closer. ' : 'No closer. ', tell = () => $('p-says').replaceChildren(...(!e ? ['Choose what it brought about. Some of these go nowhere.'] : [el('b', {}, mood), `${ix.nodes[e.from].title} ${DID[v.relation] ?? 'led to'} it${v.how && `: ${v.how.replace(/[.\s]+$/, '')}`}.`]))
    tell(); const now = game.turn = {}; words([here.title, ...(e ? [ix.nodes[e.from].title] : [])]).then(() => { if (e && game?.turn === now && !$('p-says').textContent.includes(v.how)) { tell(); measure() } })
    $('p-list').replaceChildren(...offers.map(c => { const n = ix.nodes[c.node], warm = e => e.pointerType !== 'touch' && world.tug(c.node), cool = () => world.tug(-1); return button(el('span', {}, n.title), () => pull(c), { className: c.node === goal ? 'end' : '', onpointerenter: warm, onpointerleave: cool, onfocus: warm, onblur: cool }) }))
    ;[...$('p-list').children].forEach((b, k) => b.append(el('small', {}, since(ix.nodes[offers[k].node], here))))
    if (!offers.length) $('p-list').replaceChildren(note('Nothing here is known to have come of it.'))
    $('p-back').disabled = !edges.length; $('p-back').classList.toggle('go', cold && edges.length > 0)
    $('p-count').textContent = `${count(game.pulls, 'pull')}, shortest ${game.par}`
    Object.assign(game, { left: left ?? game.left, back: false, offers }); measure(); world.travel(null)
    world.pull({ path, offers: offers.map(c => c.node), goal, cold: cold && edges.length > 0 })
    if (typed) ($('p-list').querySelector('button') ?? $('p-back')).focus({ preventScroll: true })
  }
  function pull({ edge, node }) {
    const typed = !!document.activeElement?.matches('#p-list :focus-visible'); game.pulls++; game.edges.push(edge)
    if (node !== game.goal) return turn(typed)
    const { edges, pulls, par, start, goal } = game, path = { edges, leaps: [], cost: 0 }, n = edges.length; leave()
    const lengths = chains(ix, start, goal).flatMap((c, k) => (c ? [k] : []))
    settle({ result: { kind: 'forward', chains: [] }, path, steps: n, lengths: [...new Set([...lengths, n])].sort((a, b) => a - b), headline: `${state.from} ${verb(ix, path)} ${state.to} in ${n} step${n === 1 ? '' : 's'}`, pulled: { pulls, par } })
    if (typed) $('ride').focus({ preventScroll: true })
  }
  $('p-back').addEventListener('click', () => { game.edges.pop(); game.back = true; turn() })
  $('p-show').addEventListener('click', () => { state.steps = 0; run() })
  /** Another of the chosen cases to pull, of a length that is fun and not a slog. */
  function another() {
    state.pull = true
    if (!open1(c => c.path.length > 3 && c.path.length < 7 && ix.out[byTitle.get(c.path[0])]?.length > 2)) { state.pull = false; surprise() }
  }

  // ---- One thing alone: what led to it, or what came of it ----
  const hunt = createHunt({
    el, button, note, count, when, world, words, get ix() { return ix }, get byTitle() { return byTitle }, wide: () => aside.matches && innerHeight > 520,
    share(what) { summary = what; share.open() }, hang(ways, root, back) { world.show(ways.map(nodes => ({ nodes, leaps: [], leads: nodes.slice(1).flatMap((n, k) => (ix.out[nodes[k]].some(e => ix.edges[e].to === n && !ix.edges[e].evidence[0].lead) ? [] : [k])) })), [], { root, back }) },
    begin(title, back) { if (stale) layers(); search?.abort(); search = null; leave(); won = null; turnOf = {}; state.one = title; state.steps = 0; state.pull = false; say('', `What ${back ? 'led to' : 'came of'} ${title}?`); scrollTo(0, 0); show([], [place(title)]) },
    settled() { measure(); world.travel(null); addressOf(hunt.address(), hunt.title()) },
    read(found, [a, b]) { hunt.leave(); state.banned.clear(); Object.assign(state, { from: a, to: b, steps: found.steps }); settle(found) },
    /** Ask for what the graph doesn't have, have it read, and lay what holds over the graph. `busy` is called if that takes a model. */
    async more(title, back, busy) {
      if (!follows) return { found: 0 }
      if (!byTitle.has(title)) busy()
      const { stops, links } = await call('/api/beside', { of: title, back, not: [...state.not] }), all = new Map(stops.map(s => [s.title, s])), open = links.filter(l => !l.checked)
      for (const s of stops) places.set(s.title, s)
      let good = links.filter(l => l.checked), loosely = [], spent = '', judge = open.length ? await judgeFor(new AbortController().signal) : null; const hows = new Map(good.map(l => [l.id, l.how ?? '']))
      if (judge) {
        busy()
        try {
          const said = await judge(open, stops.filter(s => !(byTitle.get(s.title) < base.nodes.length)))
          for (const f of said.facts) all.set(f.title, { ...all.get(f.title), ...f })
          for (const v of said.links) { const l = open.find(l => l.id === v.id); if (l && v.holds) { good.push(l); hows.set(l.id, v.how) } else state.not.add(v.id) }
          good = good.filter(l => ![l.cause, l.effect].some(t => all.get(t)?.kind === 'place'))
        } catch (e) { spent = e.message; loosely = open }
      } else loosely = open
      const lay = (extra, links) => lib.keep(extra, { stops: [...all.values()].filter(s => links.some(l => l.cause === s.title || l.effect === s.title)), links }, l => hows.get(l.id) ?? l.how ?? '')
      if (good.length) { lay(mine, good); if (own.connected()) await own.save(mine) }
      if (loosely.length) { lay(loose, loosely); for (const l of loosely) leadIds.set(pair(l.cause, l.effect), l.id) }
      // Somebody may have begun to read by now. The ball under them is left alone, and what was found joins it afterwards.
      if (good.length + loosely.length) hunt.on ? layers() : (stale = true)
      return { found: good.length + loosely.length, spent }
    },
  })
  /** Whoever reads the sentences: the visitor's own model, or the server's, or nobody. */
  const judgeFor = async signal => (own.connected() ? await own.judge(signal) : server === 'checks' ? (links, unknown) => call('/api/check', { ids: links.map(l => l.id), places: unknown.map(u => u.title) }) : null)

  // ---- Following leads: out goes the thread, each link is checked against its sentence, and what doesn't hold snaps ----
  async function follow(A, B, fallback) {
    const stop = search = new AbortController(), judge = await judgeFor(stop.signal)
    const trails = q => call('/api/trails', { ...q, not: [...q.not, ...state.not] }), log = el('ul', { className: 'log' }), still = () => search === stop
    const tell = line => { log.append(el('li', {}, line)); while (log.children.length > 4) log.firstChild.remove() }
    say(judge ? 'may have led to' : 'to', `Looking for a chain from ${A} to ${B}`, log); show([], [place(A), place(B)]); setAddress()
    if (judge) $('more').append(button('Stop', () => { stop.abort(); search = null; end(false) }))
    const end = found => {
      if (found) { layers(); const now = answer(ix, byTitle.get(A), byTitle.get(B), 0, { told }); if (now.path && now.result.kind === 'forward') return settle(now) }
      const other = fallback(); if (other) return settle(other)
      say('has no known thread to', `No chain of causes joins ${A} and ${B}`, note(tried ? 'The trail went cold. What you see is as far as the evidence holds.' : 'Nothing in Wikipedia hints at one.'))
      elsewhere(byTitle.get(A), byTitle.get(B)); if (!tried) show([], [place(A), place(B)])
    }
    // Verdicts can come faster than anyone could follow, so they are drawn one after another.
    let free = 0, tried = false, spent = ''
    const draw = (l, how, x, y) => { free = Math.max(free, performance.now()) + (how === 'open' ? 70 : 170); setTimeout(() => { if (still()) world.probe(l.id, [x, y], how) }, free - performance.now()) }
    const quiet = () => new Promise(r => setTimeout(r, Math.max(0, free - performance.now()) + 900)) // let the last link settle before the camera moves
    try {
      if (judge) {
        // Its own finds go in one place and other people's nowhere: a visitor's model only ever changes this browser.
        const extra = own.connected() ? mine : lib.empty(), keep = async () => { if (own.connected()) await own.save(mine); else { mine.links.push(...extra.links); Object.assign(mine.facts, extra.facts) } }
        try {
          const { found, checked } = await lib.trace(base, extra, A, B, { judge, trails, signal: stop.signal, say: l => setTimeout(() => { if (still()) tell(l) }, Math.max(0, free - performance.now())), on: draw })
          tried = checked > 0; await keep()
          if (!still()) return
          await quiet()
          if (still()) { search = null; end(found) }
          return
        } catch (e) {
          await keep()
          if (!still() || own.connected()) throw e
          spent = e.message; await quiet() // the server can't check any more, but it can still show where the trail would go
          if (!still()) return
        }
      }
      {
        tell('Searching all of Wikipedia for a lead')
        const [first] = await trails({ from: A, to: B, not: [], ok: [], facts: [] })
        if (!still()) return
        search = null
        if (first) { for (const l of first.links) leadIds.set(pair(l.cause, l.effect), l.id); for (const s of first.stops) places.set(s.title, s); lib.keep(loose, { stops: first.stops, links: first.links.filter(l => !l.checked) }, l => l.how ?? ''); if (first.links.some(l => l.checked)) lib.keep(mine, { stops: first.stops, links: first.links.filter(l => l.checked) }, l => l.how ?? '') }
        end(!!first)
        if (spent) $('answer').append(note(`${spent} Connect your own model to go on.`))
      }
    } catch (e) {
      if (!still()) return
      search = null; end(false); $('answer').append(note(`The search stopped: ${e.message}`)); $('more').append(button('Try again', () => run()))
    }
  }

  // ---- The camera follows the reading ----
  function show(threads, ends) { world.show(threads, ends); pin(null); measure(); track() }
  /**
   * On a wide screen the text passes beside the scene. On a phone the scene holds the top of the screen: each text rises to rest
   * below it, stays while its part of the page scrolls by, and dissolves at the edge as the next one takes its place.
   */
  const aside = matchMedia(BESIDE_IT)
  let lists = [], view = { H: innerHeight, low: false, edge: 0 }, at = 0, room = 0, roomy = 0
  /** The least of the window that is ever in view. Safari lays its toolbar over the page and still counts what is behind it, so the smallest honest measure wins. */
  function inView() {
    if (roomy !== innerWidth) { roomy = innerWidth; room = Infinity }
    if (document.body.classList.contains('typing')) return room // the keyboard is not the window
    const phone = /iPhone/.test(navigator.userAgent) && !navigator.standalone && innerHeight > innerWidth
    room = Math.min(room, $('small').offsetHeight || innerHeight, innerHeight, $('window').offsetHeight || innerHeight, phone ? screen.height * .85 : Infinity)
    document.documentElement.style.setProperty('--fit', `${room}px`)
    return room
  }
  function measure() {
    const low = !aside.matches, H = low ? inView() : innerHeight, edge = H * (low && innerWidth >= 640 ? .58 : .47) // a tablet has room for more of the scene
    view = { H, low, edge }
    const head = document.querySelector('header'), foot = $($('case').hidden ? 'pull' : 'case').offsetTop
    world.fitBetween(head.offsetHeight, Math.max(head.offsetHeight + 130, foot))
    lists = [...document.querySelectorAll('#steps ol')].map(box => ({ box, steps: [...box.children].map(li => { const card = li.firstChild, h = card.offsetHeight, rest = Math.max(H * .28, Math.min(edge, H - h - 70)); card.style.top = low ? `${rest}px` : ''; card.style.setProperty('--cut', '0px'); return { li, card, h, rest } }) }))
  }
  /** Each step holds the camera at its cause while it is read, then sends it along the thread to the next one. */
  function track() {
    const { H, low, edge } = view, eye = low ? edge : H * .5
    if (pinned !== null && Math.abs(scrollY - pinnedAt) > 60) pin(null) // reading on lets go of what was picked
    let trip = null, brink = edge
    lists.forEach(({ box, steps }, t) => {
      const b = box.getBoundingClientRect()
      // On a phone the way back to the whole ball begins as the last text leaves, and is over before the ending has arrived.
      const leave = low ? eye + H * .2 : eye, near = Math.min(1, (H - b.top) / (low ? H - edge : eye), 1 - (leave - b.bottom) / (H * .4))
      if (near <= 0) return
      let s = 0, line = steps[0]?.rest
      steps.forEach(({ li, h, rest }, k) => {
        const r = li.getBoundingClientRect(); if (r.top > (low ? rest : eye)) return
        const u = Math.max(0, Math.min(1, low ? (rest + h - r.bottom) / h : ((eye - r.top) / r.height - .56) / .44)), e = u * u * (3 - 2 * u)
        s = k + e; line = rest + ((steps[k + 1]?.rest ?? rest) - rest) * e
      })
      if (!trip || near > trip.near) { trip = { t, s: Math.min(s, steps.length - 1), near }; brink = Math.max(line, b.top); if (low && b.bottom < leave && !$('finale').hidden) brink = Math.max(brink, brink + ($('finale').firstChild.getBoundingClientRect().top - brink) * (1 - near)) }
    })
    // The question makes way as the reading starts, and the ending takes its place.
    const gone = Math.max(0, Math.min(1, scrollY / (H * (low ? .24 : .42)))), final = !$('finale').hidden && $('finale').getBoundingClientRect().top < H * (document.body.classList.contains('ending') ? .7 : .55)
    $('hero').style.opacity = 1 - gone * gone; document.body.classList.toggle('reading', trip?.near > .04); document.body.classList.toggle('ending', final)
    if (final) { const sum = $('finale').firstChild; world.finish(true, document.querySelector('header').offsetHeight, H - sum.offsetHeight + 4) } else world.finish(false)
    if (low) {
      document.querySelector('header').style.opacity = 1 - gone * gone
      $('shelf').style.visibility = trip ? 'visible' : 'hidden'; $('shelf').style.translate = `0 ${brink}px`
      for (const { steps } of lists) for (const { card } of steps) { const y = card.getBoundingClientRect().top; if (y < H) card.style.setProperty('--cut', `${Math.max(0, brink - y)}px`) }
    } else document.querySelector('header').style.opacity = ''
    // The player shows once the reader is on the thread, and its rail follows them.
    const on = !!trip && lists.length === 1 && trip.near > .6 && pinned === null; if (trip) at = trip.s
    if ($('player').inert === on) $('player').inert = !on
    if (on) { const rail = $('rail'), n = last(); rail.max = n; if (document.activeElement !== rail || riding || !rail.matches(':active')) rail.value = at; $('done').style.scale = `${Math.max(.0001, at / n)} 1`; rail.setAttribute('aria-valuetext', lists[0].steps[Math.round(at)].card.querySelector('h3').textContent) }
    if (trip) fetchNear()
    world.travel(trip && { ...trip, low: low ? Math.max(.2, Math.min(H, brink) / H) : 0 })
  }
  // ---- Pictures: each stop's own, fetched a little before the reader gets there ----
  let credits = new Map()
  async function picture(path) {
    if (navigator.connection?.saveData) return
    const titles = along(ix, path).map(i => ix.nodes[i].title), found = await find(titles); credits = found
    if (!lists.length) return
    document.querySelectorAll('#steps li').forEach((li, k) => { const f = found.get(titles[k]); if (f && !li.querySelector('.credit')) li.firstChild.append(el('p', { className: 'credit' }, 'Picture: ', el('a', { href: f.page }, f.by))) })
    measure(); fetchNear()
  }
  const fetched = new Set()
  /** The pictures of this stop and the next two. The scene keeps those it has. */
  function fetchNear() {
    if (!lists[0] || lists.length > 1) return
    for (const { card } of lists[0].steps.slice(Math.max(0, Math.floor(at)), Math.floor(at) + (scrollY > 40 ? 3 : 1))) { // the first alone, until somebody begins to read
      const title = card.querySelector('h3').textContent, f = credits.get(title); if (!f || fetched.has(title)) continue
      fetched.add(title); shades(f.src).then(p => world.hang(title, p)).catch(() => fetched.delete(title))
    }
  }
  let due = 0
  const soon = () => { due ||= requestAnimationFrame(() => { due = 0; track() }) }
  addEventListener('scroll', soon, { passive: true })
  // A phone's address bar comes and goes while scrolling. That changes the height and nothing that matters here.
  let wide = innerWidth
  addEventListener('resize', () => { if (innerWidth !== wide || aside.matches) { wide = innerWidth; measure() } soon() })
  document.fonts?.ready.then(() => { measure(); soon() })

  // ---- The ride: along the thread by itself, waiting at each cause long enough to read it, until the reader takes over ----
  let riding = 0
  const last = () => (lists[0]?.steps.length ?? 1) - 1
  /** How far down the page a stop is read. */
  function spotOf(k) { const { li, card, rest } = lists[0].steps[k], b = card.getBoundingClientRect(); return scrollY + (view.low ? li.getBoundingClientRect().top - rest + 24 : b.top + b.height / 2 - innerHeight / 2) }
  function playing(on) { $('halt').classList.toggle('on', on); $('halt').setAttribute('aria-label', on ? 'Pause' : 'Play') }
  function halt() { cancelAnimationFrame(riding); riding = 0; playing(false) }
  /** Go to a stop and on from there, or only to it. */
  function ride(from, only = false) {
    const steps = lists[0]?.steps ?? [], cards = [...steps.map(s => s.card), ...(only || $('finale').hidden ? [] : [$('finale')])], place = card => (card === $('finale') ? card.offsetTop + card.offsetHeight - innerHeight : spotOf(cards.indexOf(card))); let stop = from
    halt()
    if (!cards[from]) return
    // Someone who asked for less motion is taken to the first cause and reads on by scrolling.
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return scrollTo(0, place(cards[from]))
    playing(!only)
    let start = null, y = scrollY
    const long = only ? 1300 : 2600
    const step = now => {
      start ??= now
      const read = 1200 + Math.min(8000, cards[stop].textContent.split(/\s+/).length * 130), t = Math.min(1, (now - start) / long)
      if (t < 1) scrollTo(0, y + (place(cards[stop]) - y) * (t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2))
      else if (only || stop === cards.length - 1) return halt()
      else if (now - start > long + read) { stop++; start = now; y = scrollY }
      riding = requestAnimationFrame(step)
    }
    riding = requestAnimationFrame(step)
  }
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) addEventListener(type, e => { if (riding && !e.target.closest?.('#player') && !(type === 'keydown' && [' ', 'ArrowLeft', 'ArrowRight'].includes(e.key))) halt() }, { passive: true })

  // ---- The card of a point: beside it while pointing, at the foot of the scene once picked ----
  let pinned = null, pinnedAt = 0
  /** Pick something. It stays where it is in the ball, and everything it led to and came from lights up. */
  function pin(node) {
    const was = pinned; pinned = node; pinnedAt = scrollY; halt()
    $('tip').hidden = node === null; document.body.classList.toggle('picked', node !== null)
    if (node === null) world.select(-1)
    else if (node >= 0) {
      const after = spread(ix, node), before = spread(ix, node, true), [led, came] = [after, before].map(t => t.step.filter(d => d > 0).length), many = n => n.toLocaleString('en')
      describe(ix.nodes[node], when(ix.nodes[node]), 0, 0, true, el('p', {}, el('b', {}, led ? `Led to ${many(led)}` : 'Led to nothing yet'), came ? ` and came from ${many(came)}` : ', and came from nothing here'), el('div', { className: 'ways' }, (came > 0 || follows) && button('What led to it?', () => hunt.start(ix.nodes[node].title, true)), (led > 0 || follows) && button('What came of it?', () => hunt.start(ix.nodes[node].title, false))))
      world.select(node, after, before)
      if (document.activeElement?.matches(':focus-visible')) $('tip').querySelector('button')?.focus({ preventScroll: true }) // whoever got here by keyboard goes on from the card
    } else world.select(-1)
    if ((was === null) !== (node === null)) soon()
  }
  const card = (i, x, y) => describe(ix.nodes[i], [when(ix.nodes[i]), count(degree[i], 'link')].join(', '), x, y, false)
  function describe(n, facts, x, y, open, ...rest) {
    const tip = $('tip')
    tip.hidden = false; tip.classList.toggle('open', open)
    tip.replaceChildren(el('b', {}, n.title), el('span', {}, facts), n.about ? el('span', {}, n.about) : '', ...rest.filter(Boolean),
      open ? el('div', {}, button('From here', () => set('from', n.title)), button('To here', () => set('to', n.title)), button('Close', () => pin(null))) : '')
    size = [tip.offsetWidth, tip.offsetHeight]; beside(x, y)
    // What it was comes a moment later, for something nobody has asked about before.
    const name = tip.firstChild; if (!n.about && unsaid([n.title]).length) setTimeout(() => { if (tip.firstChild === name) words([n.title]).then(() => { if (tip.firstChild !== name || !n.about) return; name.nextSibling.after(el('span', {}, n.about)); size = [tip.offsetWidth, tip.offsetHeight]; beside(...spot) }) }, open ? 0 : 150)
  }
  let size = [0, 0]
  /** Keep the card beside its point while the camera moves. */
  function beside(x, y) {
    spot = [x, y]; if (pinned !== null) return
    const [w, h] = size, top = y + 20 + h > innerHeight - 10 ? Math.max(10, y - 20 - h) : y + 20
    $('tip').style.translate = `${Math.max(10, Math.min(innerWidth - w - 10, x - w / 2))}px ${top}px`
  }
  /** One of the points around the graph. The server knows which. */
  const stars = new Map(); let wanted = 0
  async function star(k, x, y, press) {
    if (hunt.on) return
    if (!press && pinned !== null) return
    const now = ++wanted; spot = [x, y]
    if (!stars.has(k)) stars.set(k, await call(`/api/star?k=${k}`).catch(() => null))
    const p = stars.get(k); if (!p || now !== wanted) return
    places.set(p.title, p); if (press) pin(-1)
    describe(p, when(p), ...spot, press)
  }
  let spot = [0, 0]
  function point(i, x, y, press) {
    wanted++
    if (hunt.on) { const c = hunt.offers(i); if (press) { if (c) hunt.choose(i) } else world.tug(c ? i : -1); return }
    if (game) { const c = i < 0 ? null : game.offers.find(o => o.node === i); if (press) { if (c) pull(c) } else world.tug(c ? i : -1); return }
    if (press) pin(i < 0 ? null : i)
    else if (pinned === null) i < 0 ? ($('tip').hidden = true) : card(i, x, y)
  }

  const VERB = { caused: 'Caused', enabled: 'Made possible', contributed: 'Contributed to', weakened: 'Weakened' }
  const wiki = t => `https://en.wikipedia.org/wiki/${encodeURIComponent(t.replaceAll(' ', '_'))}`
  function when(n) {
    if (n.year === null || n.year === undefined) return 'Any era'
    if (n.kind !== 'event' || n.end === null || n.end === n.year) return yearText(n.year)
    return `${n.year < 0 && n.end < 0 ? -n.year : yearText(n.year)}–${yearText(n.end)}`
  }

  /** One screen for each cause: what it was, then what it did to the next. */
  function chainList(path) {
    const step = (i, ...rest) => { const n = ix.nodes[i]; return el('li', {}, el('div', {}, el('time', {}, when(n)), el('h3', {}, el('a', { href: wiki(n.title) }, n.title)), n.about && el('p', { className: 'about' }, n.about), ...rest)) }
    return el('ol', {}, ...path.edges.map((i, k) => {
      const e = ix.edges[i], v = e.evidence[0], [article, rev] = ix.articles[v.article], next = ix.nodes[e.to].title, how = v.how.replace(/[.\s]+$/, '')
      const reject = () => { if (v.lead) { state.not.add(leadIds.get(pair(ix.nodes[e.from].title, next))); loose.links = loose.links.filter(l => pair(l.cause, l.effect) !== pair(ix.nodes[e.from].title, next)); layers() } else state.banned.add(i); state.steps = 0; scrollTo(0, 0); run() }
      return step(e.from,
        el('p', { className: 'how' }, el('b', {}, v.lead ? { caused: 'May have caused', enabled: 'May have made possible', contributed: 'May have contributed to', weakened: 'May have weakened' }[v.relation] : VERB[v.relation] ?? 'Led to', path.leaps.includes(k) ? ' (a leap)' : ''), ` ${next}${how ? `: ${how}` : ''}`),
        v.quote ? el('blockquote', {}, /^["“]/.test(v.quote) ? v.quote : `“${v.quote}”`) : note('The quote didn’t load. It is in the article below.'),
        el('div', { className: 'source' },
          el('span', {}, 'From ', el('a', { href: rev ? `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(article)}&oldid=${rev}` : wiki(article) }, article), e.evidence.length > 1 ? ` and ${count(e.evidence.length - 1, 'other article')}` : '', v.lead ? ', not checked' : v.mine ? (own?.connected() ? ', checked by your model' : ', checked just now') : ''),
          button('I don’t buy it, find another way', reject)))
    }), step(ix.edges[path.edges.at(-1)].to))
  }

  /** The ending: the ball again, with the whole thread alight in it, the story in one sentence, and somewhere to go next. */
  function finale(path, story, all) {
    const ids = along(ix, path), a = ids[0], b = ids.at(-1), [first, final] = [all[0], all.at(-1)], years = first.year !== null ? Math.max(...all.map(n => n.year ?? first.year)) - first.year : 0 // a chain can end in something older than its last event
    const facts = [count(path.edges.length, 'step'), years > 0 && count(years, 'year'), story && VERDICTS[story.whole].toLowerCase()].filter(Boolean).join(', ')
    const tale = (story?.tale || `${all.map(n => n.title).join(', then ')}.`).replaceAll('\'', '’'), says = facts.charAt(0).toUpperCase() + facts.slice(1); summary = { headline: `${first.title} ${verb(ix, path)} ${final.title}`, tale, facts: won ? `${says}. Pulled by hand` : says, ...(won && server && { dare: `I pulled the thread from ${first.title} to ${final.title} in ${count(won.pulls, 'pull')}${won.pulls === won.par ? ', the fewest there are' : `. It can be done in ${won.par}`}. Can you?`, link: `${location.origin}/${slug(first.title)}/${slug(final.title)}/pull` }), name: `${slug(first.title)}-${slug(final.title)}` }
    $('finale').hidden = false
    $('finale').replaceChildren(el('div', { className: 'sum' },
      el('p', { className: 'ends' }, won ? `You got from ${first.title} to ${final.title} in ${count(won.pulls, 'pull')}` : summary.headline),
      el('p', { className: 'tale' }, tale), el('p', { className: 'facts' }, says),
      el('div', { className: 'bar' }, won ? button('Pull another', another, { className: 'go' }) : button('Next case', surprise, { className: 'go' }), button('Share', () => share.open()), ways(path, ids, true), ways(path, ids, false), ix.out[a].length > 2 && button(`All that ${short(first.title)} led to`, () => { scrollTo(0, 0); pin(a) }))))
  }
  /** On from either end of a chain, with all of it still in hand. One with a leap in it is let go of. */
  function ways(path, ids, forward) {
    const end = ids.at(forward ? -1 : 0), titles = ids.map(i => ix.nodes[i].title); if (!follows && !(forward ? ix.out : ix.in)[end].length) return false
    return button(forward ? 'What came next?' : 'What came before?', () => hunt.start(...(path.leaps.length ? [ix.nodes[end].title, !forward] : forward ? [titles[0], false, titles] : [titles.at(-1), true, titles.reverse()])))
  }

  // The rest of Wikipedia arrives when the page has settled. A small screen gets the best-known part of it.
  if (follows) setTimeout(() => fetch(`field.bin?ball${Math.min(screen.width, screen.height) < 700 || navigator.connection?.saveData ? '&few' : ''}`).then(r => (r.ok ? r.arrayBuffer() : null)).then(b => b && world.setDust(new Int16Array(b))).catch(() => {}), 700)

  // ---- Address: /fall-of-rome/blockchain/6 on our own server, #fall-of-rome--blockchain--6 as a plain page ----
  let here = null
  function setAddress(headline) {
    const ends = [state.from, state.to].map(slug); addressOf([...ends, ...(game && server ? ['pull'] : state.steps ? [state.steps] : [])], headline, ends)
  }
  function addressOf(parts, headline, ends = parts) {
    document.title = headline ? `${headline} · Clews` : 'Clews'; const to = server ? `/${parts.map(encodeURIComponent).join('/')}` : `#${parts.join('--')}`
    // A new pair is a new page to go back from. Another length of the same pair isn't.
    const fresh = here !== null && here !== ends.join(); here = ends.join()
    if ((server ? location.pathname : decodeURIComponent(location.hash)) !== to) history[fresh ? 'pushState' : 'replaceState'](null, '', to)
  }
  async function readAddress() {
    const [a, b, n] = (server ? location.pathname.slice(1).split('/') : location.hash.slice(1).split('--')).map(p => { try { return decodeURIComponent(p) } catch { return '' } })
    if (!a || !b) return false
    if (a === 'before' || a === 'after') {
      const given = here === null && server ? $('one').getAttribute('value') : '', t = byTitle.has(given) ? given : named(b) ?? (follows ? await call(`/api/find?exact&q=${encodeURIComponent(given || b.replaceAll('-', ' '))}`).then(l => l[0] && (places.set(l[0].title, l[0]), l[0].title), () => undefined) : undefined)
      if (!t) return false
      if (hunt.on && [a, slug(t), ...(n === 'all' ? [n] : [])].join() === here) return true
      hunt.start(t, a === 'before', undefined, n === 'all'); return true
    }
    // The server has written the names of the first address into the page, which saves looking them up.
    const given = here === null && server ? ['from', 'to'].map(id => $(id).getAttribute('value')) : []
    const ends = await Promise.all([a, b].map(async (s, k) => {
      if (given[k] && (byTitle.has(given[k]) || places.has(given[k]))) return given[k]
      if (named(s)) return named(s)
      const [p] = follows ? await call(`/api/find?exact&q=${encodeURIComponent(s.replaceAll('-', ' '))}`).catch(() => []) : []
      if (p) places.set(p.title, p)
      return p?.title
    }))
    if (ends.some(t => !t)) return false
    const steps = Number(n) || 0, same = ends.map(slug).join() === here
    if (same && state.steps === steps && !game && n !== 'pull') return true
    here = ends.map(slug).join(); state.pull = n === 'pull'; await open(ends[0], ends[1], steps)
    return true
  }
  addEventListener('popstate', readAddress)
  // An address can also name one concept, to see all it led to: /#after/printing-press.
  const picked = [decodeURIComponent(/^#(?:after|before)\/([^/]+)/.exec(location.hash)?.[1] ?? '')].find(s => s && named(s))
  const asked = server ? location.pathname.length > 1 : location.hash.length > 1
  if (!(await readAddress())) {
    // The server has written one of the good cases into the page already.
    const [a, b] = ['from', 'to'].map(id => $(id).getAttribute('value') ?? '')
    if (!open1(c => c.path[0] === a && c.path.at(-1) === b) && !open1(c => c.open)) surprise()
    await opened
    if (asked && !picked) $('answer').append(note('Clews doesn’t know one of the names in that address, so here is another case.'))
  }
  if (picked) pin(byTitle.get(named(picked)))
}

const chosen = fetch('cases.json').then(r => (r.ok ? r.json() : [])).catch(() => [])
const graph = () => fetch(lite ? 'map.json' : 'graph.json').then(r => (r.ok ? r.json() : Promise.reject(r.status)))
const load = await graph().catch(() => later(1200).then(graph)).catch(e => {
  $('status').textContent = `The graph didn't load (${e}). Reload the page to try again.`
})
if (load) await start(lite ? { ...unpack(load), of: load.of } : load, await chosen)
$('dotted').hidden = !follows; $('private').hidden = server !== 'checks'
if (server) navigator.serviceWorker?.register('/sw.js').catch(() => {})
