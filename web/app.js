import { along, answer, chains, fold, index, slug, slugs, verb, yearText } from './search.js'
import { BESIDE_IT, createWorld } from './world.js'
import { createOwn } from './own.js'

const $ = id => document.getElementById(id)
/**
 * What the app's own server can do, or undefined when the page is opened as a plain file.
 * 'fixed': the checked graph only. 'leads': also follows leads from all of Wikipedia. 'checks': and checks them with its own model.
 */
const server = document.querySelector('meta[name=clews-server]')?.content, follows = server === 'leads' || server === 'checks'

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

async function start(base) {
  const world = createWorld($('world'), $('words'), { onPoint: point, onMove: beside, onStar: star })
  const lib = follows ? await import('./read/browser.js') : null
  const own = follows ? createOwn(() => { mine = lib.empty(); layers(); run() }) : null
  /** On top of the shared graph: links this visitor's own model has checked, and links nobody has, which last until the page closes. */
  let mine = (await own?.load()) ?? lib?.empty(), loose = lib?.empty()
  const leadIds = new Map(), pair = (a, b) => `${a}\n${b}`

  let ix, degree, names, bySlug, byTitle
  const folded = new Map()
  function layers() {
    let graph = base
    if (mine?.links.length) graph = lib.withExtra(graph, mine, { mine: true })
    if (loose?.links.length) graph = lib.withExtra(graph, loose, { lead: true })
    ix = index(graph)
    degree = ix.nodes.map((_, i) => ix.out[i].length + ix.in[i].length)
    names = ix.nodes.map(n => { let f = folded.get(n.title); if (!f) folded.set(n.title, f = [n.title, ...n.aka].map(fold)); return f })
    bySlug = slugs(ix); byTitle = new Map(ix.nodes.map((n, i) => [n.title, i]))
    world.setGraph(ix)
  }
  layers()
  $('n-articles').textContent = base.articles.length.toLocaleString('en')
  $('n-edges').textContent = base.edges.length.toLocaleString('en')
  $('n-nodes').textContent = base.nodes.length.toLocaleString('en')

  /** The case: two titles, a wanted length (0 for the shortest), the links the visitor has thrown out, and what is known of ends the graph lacks. */
  const state = { from: '', to: '', steps: 0, banned: new Set(), not: new Set() }, places = new Map()
  const place = title => ix.nodes[byTitle.get(title)] ?? places.get(title) ?? { title, year: null }
  function set(side, title) { state[side] = title; state.steps = 0; state.banned.clear(); state.not.clear(); scrollTo(0, 0); run() }

  // ---- Finding a concept by any of its names: the graph's own at once, the rest of Wikipedia's a moment later ----
  function matches(text) {
    const q = fold(text), words = q.split(' ').filter(Boolean), scored = []
    if (!q) return []
    names.forEach((list, i) => {
      let best = 0
      for (const [k, name] of list.entries()) {
        const s = name === q ? 100 : name.startsWith(q) ? 60 : words.every(w => name.split(' ').some(p => p.startsWith(w))) ? 40 - name.length / 10 : 0
        best = Math.max(best, s && s - (k ? 3 : 0))
      }
      if (best) scored.push([best + Math.log2(1 + degree[i]) * 3, i])
    })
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
        const have = new Set(shown.map(p => p.title)); shown = [...shown, ...more.filter(p => !have.has(p.title))].slice(0, 10); draw(false)
      }, 110)
    }
    input.addEventListener('focus', () => input.select())
    input.addEventListener('input', look)
    input.addEventListener('blur', () => { close(); restore() })
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!list.hidden && shown.length) { active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; draw(false) } else look() }
      else if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden && shown[active]) choose(shown[active]) }
      else if (e.key === 'Escape') { close(); restore() }
    })
  }
  picker($('from'), $('from-list'), 'from')
  picker($('to'), $('to-list'), 'to')
  // A phone that brings a page back can put the empty form it remembered over the names. They are always those of the case.
  const mend = () => { for (const side of ['from', 'to']) if (document.activeElement !== $(side) && state[side] && $(side).value !== state[side]) $(side).value = state[side] }
  for (const [on, type] of [[window, 'pageshow'], [window, 'load'], [window, 'focus'], [document, 'visibilitychange'], [window, 'scroll']]) on.addEventListener(type, () => { mend(); if (type !== 'scroll') setTimeout(mend, 300) }, { passive: true })
  setTimeout(mend, 1500)
  $('ask').addEventListener('submit', e => e.preventDefault())
  $('swap').addEventListener('click', () => { [state.from, state.to] = [state.to, state.from]; state.steps = 0; run() })
  $('surprise').addEventListener('click', surprise)
  $('ride').addEventListener('click', () => ride(0))
  $('halt').addEventListener('click', () => riding ? halt() : ride(at >= last() - .2 ? 0 : Math.round(at)))
  $('prev').addEventListener('click', () => ride(Math.max(0, Math.ceil(at - .3) - 1), true))
  $('next').addEventListener('click', () => ride(Math.min(last(), Math.floor(at + .3) + 1), true))
  $('rail').addEventListener('input', () => { halt(); const s = Number($('rail').value), k = Math.min(last() - 1, Math.floor(s)), a = spotOf(k); scrollTo(0, a + (spotOf(k + 1) - a) * (s - k)) })
  addEventListener('keydown', e => {
    if ($('player').inert || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, select, dialog, button, a')) return
    const press = { ArrowRight: 'next', ArrowLeft: 'prev', ' ': 'halt' }[e.key]; if (press) { e.preventDefault(); $(press).click() }
  })

  /** A pair far enough apart to be interesting, and known well enough to be recognised. */
  function surprise() {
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
    ;[state.from, state.to] = best.map(i => ix.nodes[i].title); state.steps = 0; state.banned.clear(); state.not.clear(); scrollTo(0, 0); run()
  }

  // ---- The answer: the form is the sentence, so only the verb and what follows it change ----
  function say(verb, headline, ...rest) {
    for (const [id, text] of [['from', state.from], ['to', state.to]]) { $(id).value = $(id).defaultValue = text; $(id).style.setProperty('--n', Math.max(9, text.length)) }
    $('verb').textContent = verb; $('answer').replaceChildren(el('h2', { className: 'sr' }, headline), ...rest.filter(Boolean))
    $('more').replaceChildren(); $('steps').replaceChildren(); $('ride').hidden = true; halt()
  }

  let search = null // the search under way, so that a new case can stop it
  function run(turned = '') {
    search?.abort(); search = null
    const { from: A, to: B, banned } = state
    if (!A || !B) return say('led to', 'Pick two things')
    if (A === B) { say('is', 'That is the same thing twice', note('Pick something else for one of them.')); return show([], [place(A)]) }
    const a = byTitle.get(A), b = byTitle.get(B), known = a !== undefined && b !== undefined
    const found = known ? answer(ix, a, b, state.steps, { banned }) : null, strict = found?.path && found.result.kind !== 'common' && !found.path.leaps.length
    // A chain that has been checked comes first, then a lead from the rest of Wikipedia, and only then a leap or a shared cause.
    if (!strict && follows && !turned) return follow(A, B, found)
    if (!found) { say('has no known thread to', `No chain of causes joins ${A} and ${B}`, note('Nothing in Wikipedia hints at one.')); show([], [place(A), place(B)]); return setAddress() }
    settle(found, turned)
  }

  function settle(found, turned = '') {
    const { result: r, path, steps: n, lengths, headline } = found, { from: A, to: B, banned } = state
    // Causes only run one way, so the sentence is turned round until it is true.
    if (r.kind === 'backward') { [state.from, state.to] = [B, A]; return run(`Turned round: no chain of causes goes from ${A} to ${B}.`) }
    state.steps = n
    const paths = r.kind === 'none' ? [] : r.kind === 'common' ? [r.toA, r.toB] : [path], leap = path?.leaps.length > 0
    const evidence = paths.flatMap(p => p.edges.map(i => ix.edges[i].evidence[0])), open = evidence.filter(v => v.lead).length
    if (r.kind === 'none') say('has no known thread to', headline, note('Not in either direction, and nothing found led to both.'))
    else if (r.kind === 'common') say('didn’t lead to', headline, note(`But ${ix.nodes[r.root].title} led to both.`))
    else say(open ? 'may have led to' : verb(ix, path), open ? `${A} may have led to ${B}, by ${count(open, 'unchecked link')}` : headline,
      el('p', { className: 'lengths' }, 'in ', ...lengths.map(k => button(String(k), () => { state.steps = k; run(turned) }, { 'aria-pressed': String(k === n), 'aria-label': `${k} steps` })), n === 1 ? ' step' : ' steps'),
      turned && note(turned), leap && note('No strict chain exists. The dashed step goes on through something general or already established, which the step before affected but didn’t bring about.'))
    if (open) $('answer').append(note(`${open === evidence.length ? 'Nobody has checked these links' : `The ${open === 1 ? 'dotted link hasn’t' : 'dotted links haven’t'} been checked`}. About half of such leads hold up, so read each quote, or have a model check them.`))
    if (open) $('more').append(button('Check with your model', () => own.open(run)))
    if (evidence.some(v => v.mine)) $('answer').append(note('Your model checked some of these links. They exist only in this browser.'))
    if (banned.size) $('more').append(button(`Restore ${count(banned.size, 'rejected link')}`, () => { banned.clear(); run() }))
    if (r.kind === 'forward') $('more').append(server ? sharer() : copier('Copy chain', () => along(ix, path).map(i => ix.nodes[i].title).join(' → ')))
    $('steps').replaceChildren(...paths.map(chainList)); $('ride').hidden = !paths.length
    show(paths.map(p => ({ nodes: along(ix, p), leaps: p.leaps, leads: p.edges.flatMap((i, k) => (ix.edges[i].evidence[0].lead ? [k] : [])) })), [place(A), place(B)])
    setAddress(open ? `${A} may have led to ${B}` : headline)
  }

  // ---- Following leads: out goes the thread, each link is checked against its sentence, and what doesn't hold snaps ----
  async function follow(A, B, fallback) {
    const stop = search = new AbortController(), judge = own.connected() ? await own.judge(stop.signal) : server === 'checks' ? (links, unknown) => call('/api/check', { ids: links.map(l => l.id), places: unknown.map(u => u.title) }) : null
    const trails = q => call('/api/trails', { ...q, not: [...q.not, ...state.not] }), log = el('ul', { className: 'log' }), still = () => search === stop
    const tell = line => { log.append(el('li', {}, line)); while (log.children.length > 4) log.firstChild.remove() }
    say(judge ? 'may have led to' : 'to', `Looking for a chain from ${A} to ${B}`, log); show([], [place(A), place(B)]); setAddress()
    if (judge) $('more').append(button('Stop', () => { stop.abort(); search = null; end(false) }))
    const end = found => {
      if (found) { layers(); const now = answer(ix, byTitle.get(A), byTitle.get(B), 0); if (now.path && now.result.kind === 'forward') return settle(now) }
      if (fallback) return settle(fallback)
      say('has no known thread to', `No chain of causes joins ${A} and ${B}`, note(tried ? 'The trail went cold. What you see is as far as the evidence holds.' : 'Nothing in Wikipedia hints at one.'))
      if (!tried) show([], [place(A), place(B)])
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
  let lists = [], view = { H: innerHeight, low: false, edge: 0 }, at = 0
  function measure() {
    const low = !aside.matches, H = low ? $('small').offsetHeight || innerHeight : innerHeight, edge = H * (low && innerWidth >= 640 ? .58 : .47) // a tablet has room for more of the scene
    view = { H, low, edge }
    if (low) { const bar = document.querySelector('#hero > .bar'), from = bar.offsetTop + bar.offsetHeight + 24; world.fitBetween(Math.min(from, H - 190), H - 16) }
    lists = [...document.querySelectorAll('#steps ol')].map(box => ({ box, steps: [...box.children].map(li => { const card = li.firstChild, h = card.offsetHeight, rest = Math.max(H * .28, Math.min(edge, H - h - 70)); card.style.top = low ? `${rest}px` : ''; card.style.setProperty('--cut', '0px'); return { li, card, h, rest } }) }))
  }
  /** Each step holds the camera at its cause while it is read, then sends it along the thread to the next one. */
  function track() {
    const { H, low, edge } = view, eye = low ? edge : H * .5
    let trip = null, brink = edge
    lists.forEach(({ box, steps }, t) => {
      const b = box.getBoundingClientRect()
      if (b.top > H || b.bottom < eye - H * .4) return
      const near = Math.min(1, (H - b.top) / (low ? H - edge : eye), 1 - (eye - b.bottom) / (H * .4))
      let s = 0, line = steps[0]?.rest
      steps.forEach(({ li, h, rest }, k) => {
        const r = li.getBoundingClientRect(); if (r.top > (low ? rest : eye)) return
        const u = Math.max(0, Math.min(1, low ? (rest + h - r.bottom) / h : ((eye - r.top) / r.height - .35) / .65)), e = u * u * (3 - 2 * u)
        s = k + e; line = rest + ((steps[k + 1]?.rest ?? rest) - rest) * e
      })
      if (!trip || near > trip.near) { trip = { t, s: Math.min(s, steps.length - 1), near }; brink = Math.max(line, b.top) }
    })
    if (low) {
      const gone = Math.max(0, Math.min(1, scrollY / (H * .42)))
      $('hero').style.opacity = document.querySelector('header').style.opacity = 1 - gone * gone
      $('shelf').style.visibility = trip ? 'visible' : 'hidden'; $('shelf').style.translate = `0 ${brink}px`
      for (const { steps } of lists) for (const { card } of steps) { const y = card.getBoundingClientRect().top; if (y < H) card.style.setProperty('--cut', `${Math.max(0, brink - y)}px`) }
    } else if ($('hero').style.opacity) $('hero').style.opacity = document.querySelector('header').style.opacity = ''
    // The player shows once the reader is on the thread, and its rail follows them.
    const on = !!trip && lists.length === 1 && trip.near > .6; if (trip) at = trip.s
    if ($('player').inert === on) $('player').inert = !on
    if (on) { const rail = $('rail'), n = last(); rail.max = n; if (document.activeElement !== rail || riding || !rail.matches(':active')) rail.value = at; $('done').style.scale = `${Math.max(.0001, at / n)} 1`; rail.setAttribute('aria-valuetext', lists[0].steps[Math.round(at)].card.querySelector('h3').textContent) }
    world.travel(trip && { ...trip, low: low ? Math.max(.2, Math.min(H, brink) / H) : 0 })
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
    const steps = lists[0]?.steps ?? [], cards = steps.map(s => s.card), place = card => spotOf(cards.indexOf(card)); let stop = from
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

  // ---- The card beside a point ----
  let pinned = null
  function pin(node, x = 0, y = 0) { pinned = node; $('tip').hidden = node === null; if (node !== null) card(node, x, y, true) }
  const card = (i, x, y, open) => describe(ix.nodes[i], [when(ix.nodes[i]), count(degree[i], 'link')].join(', '), x, y, open)
  function describe(n, facts, x, y, open) {
    const tip = $('tip')
    tip.hidden = false; tip.classList.toggle('open', open)
    tip.replaceChildren(el('b', {}, n.title), el('span', {}, facts), n.about ? el('span', {}, n.about) : '',
      open ? el('div', {}, button('From here', () => set('from', n.title)), button('To here', () => set('to', n.title))) : '')
    size = [tip.offsetWidth, tip.offsetHeight]; beside(x, y)
  }
  let size = [0, 0]
  /** Keep the card beside its point while the camera moves. */
  function beside(x, y) {
    spot = [x, y]
    const [w, h] = size, top = y + 20 + h > innerHeight - 10 ? Math.max(10, y - 20 - h) : y + 20
    $('tip').style.translate = `${Math.max(10, Math.min(innerWidth - w - 10, x - w / 2))}px ${top}px`
  }
  /** One of the points around the graph. The server knows which. */
  const stars = new Map(); let wanted = 0
  async function star(k, x, y, press) {
    if (!press && pinned !== null) return
    const now = ++wanted; spot = [x, y]
    if (!stars.has(k)) stars.set(k, await call(`/api/star?k=${k}`).catch(() => null))
    const p = stars.get(k); if (!p || now !== wanted) return
    places.set(p.title, p); if (press) pinned = -1
    describe(p, when(p), ...spot, press)
  }
  let spot = [0, 0]
  function point(i, x, y, press) {
    wanted++
    if (press) pin(i < 0 ? null : i, x, y)
    else if (pinned === null) i < 0 ? ($('tip').hidden = true) : card(i, x, y, false)
  }

  /** A phone's own share sheet where there is one, the clipboard elsewhere. */
  function sharer() {
    if (!navigator.share || !matchMedia('(pointer: coarse)').matches) return copier('Copy link', () => location.href)
    return button('Share', () => navigator.share({ title: document.title, url: location.href }).catch(() => {}))
  }
  function copier(label, text) {
    const b = button(label, async () => {
      b.textContent = await navigator.clipboard.writeText(text()).then(() => 'Copied', () => 'Copying was blocked')
      setTimeout(() => { b.textContent = label }, 1600)
    })
    return b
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
      const reject = () => { if (v.lead) { state.not.add(leadIds.get(pair(ix.nodes[e.from].title, next))); loose.links = loose.links.filter(l => pair(l.cause, l.effect) !== pair(ix.nodes[e.from].title, next)); layers() } else state.banned.add(i); scrollTo(0, 0); run() }
      return step(e.from,
        el('p', { className: 'how' }, el('b', {}, v.lead ? { caused: 'May have caused', enabled: 'May have made possible', contributed: 'May have contributed to', weakened: 'May have weakened' }[v.relation] : VERB[v.relation] ?? 'Led to', path.leaps.includes(k) ? ' (a leap)' : ''), ` ${next}${how ? `: ${how}` : ''}`),
        el('blockquote', {}, /^["“]/.test(v.quote) ? v.quote : `“${v.quote}”`),
        el('div', { className: 'source' },
          el('span', {}, 'From ', el('a', { href: rev ? `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(article)}&oldid=${rev}` : wiki(article) }, article), e.evidence.length > 1 ? ` and ${count(e.evidence.length - 1, 'other article')}` : '', v.lead ? ', not checked' : v.mine ? ', checked by your model' : ''),
          button('I don’t buy it, find another way', reject)))
    }), step(ix.edges[path.edges.at(-1)].to, ending(path)))
  }

  /** Where a case ends, the next begins. */
  function ending(path) {
    const all = along(ix, path), a = all[0], b = all.at(-1), years = (ix.nodes[b].year ?? 0) - (ix.nodes[a].year ?? 0), dated = ix.nodes[a].year !== null && ix.nodes[b].year !== null
    const on = (label, near, pick) => near.length > 2 && button(label, () => pick() || surprise(), {})
    return el('div', { className: 'end' }, el('p', { className: 'how' }, el('b', {}, count(path.edges.length, 'step')), dated && years > 0 ? `, ${count(years, 'year')}.` : '.'),
      el('div', { className: 'bar' }, on('What came next?', ix.out[b], () => beyond(b, true)), on('What came before?', ix.in[a], () => beyond(a, false)), ix.out[a].length > 2 && el('a', { href: `${server ? 'see' : 'see.html'}#after/${slug(ix.nodes[a].title)}` }, 'All it led to'), button('Random case', surprise), server && sharer()))
  }
  /** A new case from one end of this one: the longest good chain among many tried. */
  function beyond(i, forward) {
    const known = ix.nodes.flatMap((n, j) => (degree[j] >= 4 && n.kind !== 'phenomenon' && n.year !== null && j !== i ? [j] : [])), till = performance.now() + 120; let best = null
    while (known.length && performance.now() < till) {
      const j = known[Math.floor(Math.random() * known.length)], [a, b] = forward ? [i, j] : [j, i]
      if (ix.nodes[b].kind === 'person' || (ix.nodes[a].year ?? -1e9) > (ix.nodes[b].year ?? 1e9)) continue
      const found = chains(ix, a, b), steps = found.findIndex(Boolean)
      if (steps < 2 || verb(ix, found[steps]) !== 'led to' || (best && steps <= best.steps)) continue
      best = { a, b, steps }; if (steps >= 5) break
    }
    if (!best) return false
    state.from = ix.nodes[best.a].title; state.to = ix.nodes[best.b].title; state.steps = 0; state.banned.clear(); state.not.clear(); scrollTo(0, 0); run()
    return true
  }

  // The rest of Wikipedia arrives when the page has settled. A small screen gets the best-known part of it.
  if (follows) setTimeout(() => fetch(`field.bin${Math.min(screen.width, screen.height) < 700 || navigator.connection?.saveData ? '?few' : ''}`).then(r => (r.ok ? r.arrayBuffer() : null)).then(b => b && world.setDust(new Int16Array(b))).catch(() => {}), 700)

  // ---- Address: /fall-of-rome/blockchain/6 on our own server, #fall-of-rome--blockchain--6 as a plain page ----
  let here = null
  function setAddress(headline) {
    document.title = headline ? `${headline} · Clews` : 'Clews'
    const ends = [state.from, state.to].map(slug), parts = [...ends, ...(state.steps ? [state.steps] : [])], to = server ? `/${parts.map(encodeURIComponent).join('/')}` : `#${parts.join('--')}`
    // A new pair is a new page to go back from. Another length of the same pair isn't.
    const fresh = here !== null && here !== ends.join(); here = ends.join()
    if ((server ? location.pathname : decodeURIComponent(location.hash)) !== to) history[fresh ? 'pushState' : 'replaceState'](null, '', to)
  }
  async function readAddress() {
    const [a, b, n] = (server ? location.pathname.slice(1).split('/') : location.hash.slice(1).split('--')).map(p => { try { return decodeURIComponent(p) } catch { return '' } })
    if (!a || !b) return false
    const ends = await Promise.all([a, b].map(async s => {
      if (bySlug.has(s)) return ix.nodes[bySlug.get(s)].title
      const [p] = follows ? await call(`/api/find?q=${encodeURIComponent(s.replaceAll('-', ' '))}`).catch(() => []) : []
      if (p) places.set(p.title, p)
      return p?.title
    }))
    if (ends.some(t => !t)) return false
    const steps = Number(n) || 0, same = ends.map(slug).join() === here
    if (same && state.steps === steps) return true
    here = ends.map(slug).join(); Object.assign(state, { from: ends[0], to: ends[1], steps }); state.banned.clear(); state.not.clear(); run()
    return true
  }
  addEventListener('popstate', readAddress)
  const asked = server ? location.pathname.length > 1 : location.hash.length > 1
  if (!(await readAddress())) {
    const a = bySlug.get('treaty-of-versailles'), b = bySlug.get('internet')
    if (a !== undefined && b !== undefined && chains(ix, a, b).some(Boolean)) { state.from = ix.nodes[a].title; state.to = ix.nodes[b].title; run() } else surprise()
    if (asked) $('answer').append(note('Clews doesn’t know one of the names in that address, so here is another case.'))
  }
}

const load = await fetch('graph.json').then(r => (r.ok ? r.json() : Promise.reject(r.status))).catch(e => {
  $('status').textContent = `The graph didn't load (${e}). Reload the page to try again.`
})
if (load) await start(load)
$('dotted').hidden = !follows
if (server) navigator.serviceWorker?.register('/sw.js').catch(() => {})
