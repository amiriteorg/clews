// Three ways to see the whole graph at once, made of the same threads: what one thing led to, all of it wound into a ball
// by date, and how far each cause reached. Changing the view moves every thread from where it was to where it goes.
import { BufferAttribute, BufferGeometry, Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OrbitControls, PerspectiveCamera, Points, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderer } from './vendor/three.js'
import { fold, index, slugs, yearText } from './search.js'
import { BESIDE_IT, layout, LONG } from './world.js'
import { spread } from './spread.js'

const $ = id => document.getElementById(id), server = document.querySelector('meta[name=clews-server]')
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); for (const [k, v] of Object.entries(props)) if (k.includes('-') || k === 'role') e.setAttribute(k, v); e.append(...kids.filter(k => k || k === 0)); return e }
const still = matchMedia('(prefers-reduced-motion: reduce)'), beside = matchMedia(BESIDE_IT), touch = matchMedia('(pointer: coarse)').matches
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t, ease = t => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
const noise = (i, salt) => (Math.imul(i + salt, 2654435761) >>> 0) / 2 ** 32, many = (n, one, more = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : more}`
const BALL = 3, WIDTH = 13

const graph = await fetch('graph.json').then(r => (r.ok ? r.json() : Promise.reject(r.status))).catch(e => { $('note').textContent = `The graph didn’t load (${e}). Reload the page to try again.` })
if (graph) start(index(graph))

function start(ix) {
  const n = ix.nodes.length, m = ix.edges.length, degree = ix.nodes.map((_, i) => ix.out[i].length + ix.in[i].length), bySlug = slugs(ix), slugOf = (own => i => own.get(i))(new Map([...bySlug].reverse().map(([s, i]) => [i, s])))
  const names = ix.nodes.map(v => [v.title, ...v.aka].map(fold)), space = layout(ix).at, famous = ix.nodes.map((_, i) => i).sort((a, b) => degree[b] - degree[a])

  // ---- Where everything goes in each view: a place for every concept, a bend for every link, and how strongly each shows ----
  const blank = () => ({ at: new Float32Array(n * 3), bend: new Float32Array(m * 3), dot: new Float32Array(n), line: new Float32Array(m), step: new Float32Array(n), late: new Float32Array(m), round: 0 })

  function ball() {
    const v = blank(); v.round = 1; v.dot.fill(1); v.line.fill(1)
    // Height is the order in time, evenly over the surface. The way round is where the main space has it, so related things are near.
    ix.nodes.map((_, i) => i).sort((a, b) => space[a * 3] - space[b * 3]).forEach((i, k) => {
      const y = 2 * (k + .5) / n - 1, r = Math.sqrt(1 - y * y), turn = Math.atan2(space[i * 3 + 1], space[i * 3 + 2]) + (noise(i, 3) - .5) * .5, R = BALL * (1 + (noise(i, 9) - .5) * .03)
      v.at.set([Math.cos(turn) * r * R, y * R, Math.sin(turn) * r * R], i * 3)
    })
    ix.edges.forEach((e, k) => { for (let d = 0; d < 3; d++) v.bend[k * 3 + d] = (v.at[e.from * 3 + d] + v.at[e.to * 3 + d]) / 2 + (noise(k, 40 + d) - .5) * 1.3 })
    return v
  }

  function reach(tall) {
    const v = blank(), across = tall ? WIDTH * .8 : WIDTH, dated = i => (ix.nodes[i].year === null ? 0 : 1)
    // What has no date can't say how long it took, so it stays out.
    ix.nodes.forEach((_, i) => { v.dot[i] = dated(i) }); ix.edges.forEach((e, k) => { v.line[k] = dated(e.from) * dated(e.to) })
    const put = (list, k, along, off, side) => list.set(tall ? [off, -along, side] : [along, off, side], k * 3)
    const x = i => space[i * 3] / LONG * across
    ix.nodes.forEach((_, i) => put(v.at, i, x(i), 0, (noise(i, 5) - .5) * .1))
    // The bend of an arc is twice its height. Each leans its own way, so that all together they make half a drum.
    ix.edges.forEach((e, k) => { const a = x(e.from), b = x(e.to), h = Math.abs(a - b) * .92 + .05, lean = (noise(k, 60) - .5) * 1.9; put(v.bend, k, (a + b) / 2, h * Math.cos(lean), h * Math.sin(lean)) })
    return v
  }

  function ripple(tree) {
    const v = blank(), rings = [], sure = i => (degree[i] ? 1 : 0)
    tree.step.forEach((d, i) => { if (d >= 0) (rings[d] ??= []).push(i) })
    // Every branch gets a slice of the circle as wide as what hangs from it.
    const kids = new Map(), weight = new Float32Array(n)
    for (let d = rings.length - 1; d > 0; d--) for (const i of rings[d]) { weight[i] += 1; const p = tree.via[i].from; weight[p] += weight[i] ** .8; (kids.get(p) ?? kids.set(p, []).get(p)).push(i) }
    const turn = new Float32Array(n), slice = (i, a, b) => { let at = a, sum = 0; const mine = kids.get(i) ?? []; for (const k of mine) sum += weight[k]; for (const k of mine) { const w = (b - a) * weight[k] / sum; turn[k] = at + w / 2; slice(k, at, at + w); at += w } }
    slice(tree.root, 0, Math.PI * 2)
    // Each ring has the room its concepts need, so all are equally dense.
    let edge = .35; const radius = new Float32Array(n)
    rings.forEach((ring, d) => {
      if (!d) return
      const out = Math.max(edge + .42, Math.sqrt(edge * edge + ring.length * .0085)), from = edge + .16
      ring.sort((a, b) => turn[a] - turn[b]).forEach((i, k) => { radius[i] = mix(from, out, (k * .61803) % 1) }); edge = out
    })
    const wide = BALL * 1.18 / edge
    rings.forEach((ring, d) => { for (const i of ring) { const r = radius[i] * wide; v.at.set([Math.cos(turn[i]) * r, (r / BALL) ** 2 * .42, Math.sin(turn[i]) * r], i * 3); v.dot[i] = sure(i); v.step[i] = d } })
    v.late.fill(99)
    for (const ring of rings.slice(1)) for (const i of ring) {
      const { edge: k, from: p } = tree.via[i], rp = Math.hypot(v.at[p * 3], v.at[p * 3 + 2]), rc = radius[i] * wide, a = tree.step[p] ? turn[p] : turn[i], r = mix(rp, rc, .55)
      let by = turn[i] - a; if (by > Math.PI) by -= Math.PI * 2; if (by < -Math.PI) by += Math.PI * 2
      v.bend.set([Math.cos(a + by * .3) * r, (r / BALL) ** 2 * .42 + (rc - rp) * .3, Math.sin(a + by * .3) * r], k * 3); v.line[k] = 1; v.late[k] = tree.step[p]
    }
    v.rings = rings.map(r => r.length)
    return v
  }

  // ---- Drawing ----
  const canvas = $('view'), renderer = new WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance' }), scene = new Scene(), camera = new PerspectiveCamera(32, 1, .1, 100)
  const shared = { move: { value: 1 }, wave: { value: 99 }, time: { value: 0 }, view: { value: new Vector2(1, 1) }, near: { value: 1 }, far: { value: 10 }, back: { value: .12 }, roundA: { value: 0 }, roundB: { value: 0 }, ink: { value: new Color() }, red: { value: new Color() }, chosen: { value: 0 }, way: { value: 1 }, ring: { value: -99 }, calm: { value: 0 }, dpr: { value: 1 } }
  const CURVE = `uniform float move, time, near, far, back, roundA, roundB, wave, chosen, way, dpr, ring, calm; uniform vec2 view;
    float air(float z) { return mix(1., back, smoothstep(near, far, z)); }
    vec3 bent(vec3 a, vec3 c, vec3 b, float u, float ball) { vec3 p = mix(mix(a, c, u), mix(c, b, u), u); float r = mix(length(a), length(b), u); vec3 q = normalize(p + 1e-5) * r * (1. + .05 * sin(3.14159 * u)); return mix(p, q, ball); }
    float turned(float seed) { return smoothstep(0., 1., clamp((move * 1.35 - seed * .35), 0., 1.)); }`
  const SEGMENTS = touch ? 14 : 22
  /** Links as bands a set number of pixels wide. `list` holds the links' numbers. */
  function threads(count, thick, colour) {
    const g = new InstancedBufferGeometry(), corner = [], order = []
    for (let s = 0; s <= SEGMENTS; s++) { corner.push(s / SEGMENTS, -1, 0, s / SEGMENTS, 1, 0); if (s) { const i = s * 2; order.push(i - 2, i - 1, i, i, i - 1, i + 1) } }
    g.setAttribute('position', new BufferAttribute(new Float32Array(corner), 3)); g.setIndex(order)
    for (const [name, size] of [['a0', 3], ['c0', 3], ['b0', 3], ['a1', 3], ['c1', 3], ['b1', 3], ['how', 4]]) g.setAttribute(name, new InstancedBufferAttribute(new Float32Array(count * size), size))
    g.instanceCount = 0
    const mat = new ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, side: 2, uniforms: { ...shared, thick: { value: thick }, full: { value: colour ? 1 : 0 } },
      vertexShader: `${CURVE} attribute vec3 a0, c0, b0, a1, c1, b1; attribute vec4 how; uniform float thick, full; varying float vA, vS, vW, vU, vLit;
      vec3 at(float u, float t) { return mix(bent(a0, c0, b0, u, roundA), bent(a1, c1, b1, u, roundB), t); }
      void main() { float u = position.x, seed = fract(how.w * .61803), t = turned(seed), grown = clamp(wave - how.z, 0., 1.), end = way > 0. ? u : 1. - u;
        vec4 p = modelViewMatrix * vec4(at(u, t), 1.), q = modelViewMatrix * vec4(at(u + .01, t), 1.), cp = projectionMatrix * p, cq = projectionMatrix * q;
        vec2 dir = normalize((cq.xy / cq.w - cp.xy / cp.w) * view + 1e-5); float strong = mix(how.x, how.y, t);
        float ball = mix(roundA, roundB, t), facing = abs(dot(normalize(at(u, t) + 1e-5), normalize(cameraPosition))); strong *= mix(1., mix(.3, 1., smoothstep(0., .55, facing)), ball);
        vW = thick * dpr; vS = position.y * (vW * .5 + 1.); cp.xy += vec2(-dir.y, dir.x) * vS / view * 2. * cp.w;
        float front = max(0., grown - end), young = (1. - calm) * (1. - smoothstep(1., 2.2, wave - how.z));
        float turn = time * .16 + seed, lamp = fract(turn) * 6. - u, on = step(.93, fract(sin(how.w * 12.9898 + floor(turn) * 78.233) * 43758.5453));
        vLit = max(on * exp(-max(lamp, 0.) * 7.) * smoothstep(-.03, 0., lamp), young * exp(-front * 5.));
        float ahead = way * (ring - how.z - end); vLit = max(vLit, .85 * exp(-max(ahead, 0.) * 2.6) * smoothstep(-.04, 0., ahead));
        vA = strong * air(-p.z) * mix(1. - chosen * .78, 1., full); vU = end - grown; gl_Position = strong < .004 || grown <= 0. ? vec4(2., 2., 2., 1.) : cp; }`,
      fragmentShader: `uniform vec3 ink, red; uniform float full, strength; varying float vA, vS, vW, vU, vLit;
      void main() { if (vU > 0.) discard; float edge = clamp(vW * .5 + .5 - abs(vS), 0., 1.); float lit = max(full, vLit);
        gl_FragColor = vec4(mix(ink, red, lit), vA * edge * mix(strength, 1., lit)); }` })
    mat.uniforms.strength = { value: .16 }
    const mesh = new Mesh(g, mat); mesh.frustumCulled = false; scene.add(mesh)
    return mesh
  }
  const web = threads(m, 1), chain = threads(16, 3.6, true); chain.renderOrder = 2

  const dots = new BufferGeometry()
  for (const [name, size] of [['position', 3], ['p1', 3], ['how', 4]]) dots.setAttribute(name, new BufferAttribute(new Float32Array(n * size), size))
  const dotMat = new ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { ...shared },
    vertexShader: `${CURVE} attribute vec3 p1; attribute vec4 how; varying float vA, vR, vLit;
    void main() { float t = turned(fract(position.x * 7.31 + position.y * 3.7)); vec4 p = modelViewMatrix * vec4(mix(position, p1, t), 1.); gl_Position = projectionMatrix * p;
      float old = wave - how.w + .12, born = smoothstep(-.1, .1, old), strong = mix(how.x, how.y, t) * born, r = max(.55 * dpr, how.z * projectionMatrix[1][1] * view.y * .5 / -p.z) * (1. + 1.4 * (1. - calm) * exp(-max(0., old) * 2.5) * step(.5, how.w));
      vR = r + 1.; gl_PointSize = 2. * vR; vLit = (1. - calm) * exp(-max(0., old) * 2.) * step(.5, how.w); vA = strong * air(-p.z) * (1. - chosen * .6); if (strong < .004) gl_Position = vec4(2., 2., 2., 1.); }`,
    fragmentShader: `uniform vec3 ink, red; varying float vA, vR, vLit; void main() { float d = length(gl_PointCoord - .5) * 2. * vR; gl_FragColor = vec4(mix(ink, red, vLit), vA * clamp(vR - .5 - d, 0., 1.)); }` })
  const cloud = new Points(dots, dotMat); cloud.frustumCulled = false; cloud.renderOrder = 1; scene.add(cloud)

  const controls = new OrbitControls(camera, canvas)
  Object.assign(controls, { enableDamping: true, dampingFactor: .07, rotateSpeed: .55, zoomSpeed: .7, enablePan: false, autoRotateSpeed: .35 })

  let now = null, from = null, moveT = 1, waveTo = 99, waveSpeed = 0, view = ''
  const state = { root: -1, back: false, target: -1, tree: null, most: 0 }

  /** Send everything to its place in another view. */
  function show(next, { grow = false } = {}) {
    from = now ?? next; now = next; moveT = now === from || still.matches ? 1 : 0
    shared.roundA.value = from.round; shared.roundB.value = now.round; shared.way.value = state.back && view === 'ripple' ? -1 : 1
    const g = web.geometry, set = (name, fill) => { const a = g.getAttribute(name); fill(a.array); a.needsUpdate = true }
    const ends = (key, src) => set(key, list => ix.edges.forEach((e, k) => { const i = key[0] === 'a' ? e.from : e.to; list[k * 3] = src.at[i * 3]; list[k * 3 + 1] = src.at[i * 3 + 1]; list[k * 3 + 2] = src.at[i * 3 + 2] }))
    ends('a0', from); ends('b0', from); ends('a1', now); ends('b1', now); set('c0', l => l.set(from.bend)); set('c1', l => l.set(now.bend))
    set('how', l => { for (let k = 0; k < m; k++) l.set([from.line[k], now.line[k], grow ? now.late[k] : 0, k], k * 4) }); g.instanceCount = m
    const put = (name, fill) => { const a = dots.getAttribute(name); fill(a.array); a.needsUpdate = true }
    put('position', l => l.set(from.at)); put('p1', l => l.set(now.at)); put('how', l => { for (let i = 0; i < n; i++) l.set([from.dot[i], now.dot[i], .009 + Math.sqrt(degree[i]) * .0032, grow ? now.step[i] : 0], i * 4) })
    // With threads arriving ring by ring, those that leave can go at once.
    if (grow) { shared.wave.value = still.matches ? 99 : -.25; waveTo = now.rings.length + 1.5; waveSpeed = 2.1 } else { shared.wave.value = waveTo = 99 }
    chain.geometry.instanceCount = 0; web.material.uniforms.strength.value = view === 'ripple' ? clamp(13 / Math.sqrt(now.rings.reduce((a, b) => a + b, 1)), .24, .7) : view === 'ball' ? .15 * clamp(Math.min(free().w, free().h) / 780, .5, 1) : .1 * clamp(free().w / 700, .6, 1)
    shared.back.value = view === 'ball' ? .07 : view === 'reach' ? .75 : .45
    for (const l of labels.values()) l.away()
  }

  // ---- The camera: the whole view fits in the part of the window the words leave free ----
  let W = 0, H = 0, dpr = Math.min(devicePixelRatio, 2), glide = null
  const free = () => (beside.matches ? { x: W * .38, y: 70, w: W * .62 - 24, h: H - 100 } : { x: 0, y: 64, w: W, h: Math.max(180, H - 64 - $('panel').offsetHeight) })
  const tall = () => { const f = free(); return f.h > f.w * 1.05 }
  function frame(jump) {
    const f = free(), tan = Math.tan(camera.fov * Math.PI / 360), fit = (w, h) => Math.max(h * H / (f.h * tan), w * H / (f.w * tan))
    const pose = view === 'reach' ? (tall() ? { at: [WIDTH * .13, 0, 0], dir: [.12, .0, 1], far: fit(WIDTH * .24, WIDTH * .45) } : { at: [0, WIDTH * .16, 0], dir: [.1, .16, 1], far: fit(WIDTH * .54, WIDTH * .26) })
      : view === 'ball' ? { at: [0, 0, 0], dir: [.3, .22, 1], far: fit(BALL * 1.1, BALL * 1.1) } : { at: [0, .1, 0], dir: [.2, tall() ? 1.5 : 1.15, 1], far: fit(BALL * 1.1, BALL * (tall() ? 1.1 : .94)) }
    const dir = new Vector3(...pose.dir).normalize(), to = { at: new Vector3(...pose.at), eye: new Vector3(...pose.at).addScaledVector(dir, pose.far), shift: [f.x + f.w / 2 - W / 2, f.y + f.h / 2 - H / 2] }
    controls.minDistance = pose.far * .25; controls.maxDistance = pose.far * 1.5; controls.enablePan = view === 'reach'; controls.screenSpacePanning = true
    controls.minAzimuthAngle = view === 'reach' ? -.9 : -Infinity; controls.maxAzimuthAngle = view === 'reach' ? .9 : Infinity; controls.maxPolarAngle = view === 'ripple' ? 1.45 : Math.PI
    if (jump || still.matches) { controls.target.copy(to.at); camera.position.copy(to.eye); shift = to.shift; glide = null; aim() } else glide = { ...to, t: 0, at0: controls.target.clone(), eye0: camera.position.clone(), shift0: shift }
  }
  let shift = [0, 0]
  const aim = () => { camera.setViewOffset(W, H, -shift[0], -shift[1], W, H); camera.updateProjectionMatrix() }
  function resize() {
    if (innerWidth === W && innerHeight === H) return
    W = innerWidth; H = innerHeight; camera.aspect = W / H; scale(); if (now) { if (view === 'reach') show(reach(tall())); frame(true) }
  }
  const scale = () => { renderer.setPixelRatio(dpr); renderer.setSize(W, H, false); shared.dpr.value = dpr; shared.view.value.set(W * dpr, H * dpr) }
  const dye = () => { const probe = el('i'); document.body.append(probe); const read = name => { probe.style.color = `var(${name})`; return new Color(getComputedStyle(probe).color) }; shared.ink.value.copy(read('--ink')).convertLinearToSRGB(); shared.red.value.copy(read('--thread')).convertLinearToSRGB(); probe.remove() }
  dye(); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setTimeout(dye, 50))

  // ---- Names ----
  const labels = new Map(), p3 = new Vector3(), away = new Vector3(), here = new Float32Array(3)
  /** Where a concept is on the screen, and whether it faces us. */
  function seen(i) {
    here.set(now.at.subarray(i * 3, i * 3 + 3)); p3.fromArray(here)
    const front = view !== 'ball' || away.copy(camera.position).normalize().dot(p3.clone().normalize()) > .22, z = -p3.clone().applyMatrix4(camera.matrixWorldInverse).z
    p3.project(camera); return { x: (p3.x + 1) / 2 * W, y: (1 - p3.y) / 2 * H, front, z }
  }
  function label(i, kind) {
    let l = labels.get(i)
    if (!l) {
      const span = el('span', { className: 'name', textContent: ix.nodes[i].title }); $('names').append(span)
      l = { span, w: span.offsetWidth, h: span.offsetHeight, away() { labels.delete(i); span.classList.remove('on'); setTimeout(() => span.remove(), 260) } }
      labels.set(i, l); requestAnimationFrame(() => span.classList.add('on'))
    }
    l.span.classList.toggle('main', kind === 1); return l
  }
  let pickedAt = 0, hovered = -1
  function writeNames(t) {
    const aside = view === 'reach' && tall() // time runs down the screen, so names go beside it
    const busy = moveT < 1 || (view === 'ripple' && shared.wave.value < 1), f = free(), top = beside.matches ? W * .36 : 0, low = beside.matches ? H : H - $('panel').offsetHeight
    if (t - pickedAt > 140 && !busy) {
      pickedAt = t
      const boxes = [], keep = new Set(), always = [hovered, ...(state.target >= 0 && view === 'ripple' ? pathTo(state.target).map(x => x.to).concat(state.root).reverse() : view === 'ripple' ? [state.root] : [])].filter(i => i >= 0)
      const most = always.length + (state.target >= 0 && view === 'ripple' ? 0 : W < 640 ? 7 : view === 'ripple' ? 16 : 13)
      const rest = [...labels.keys()].filter(i => !always.includes(i)), wanted = view === 'ripple' ? best : famous.slice(0, 260)
      for (const i of [...always, ...rest, ...wanted]) {
        if (keep.size >= most) break
        if (keep.has(i) || now.dot[i] < .5 || (view === 'ripple' && now.step[i] > shared.wave.value) || (rest.includes(i) && view === 'ripple' && now.step[i] > waveTo)) continue
        const s = seen(i), sure = always.includes(i); if (!s.front && !sure) continue
        const w = ix.nodes[i].title.length * 8.4 + 16, h = 24, box = aside ? [s.x + 6, s.y - h / 2, s.x + 6 + w, s.y + h / 2] : [s.x - w / 2, s.y - h - 8, s.x + w / 2, s.y - 4]
        if (box[0] < top + 4 || box[2] > W - 4 || box[1] < f.y - 6 || box[3] > low - 6) { if (!sure) continue }
        if (boxes.some(b => box[0] < b[2] + 10 && box[2] > b[0] - 10 && box[1] < b[3] + 8 && box[3] > b[1] - 8) && !(i === hovered)) continue
        boxes.push(box); keep.add(i); label(i, sure ? 1 : 0)
      }
      for (const [i, l] of labels) if (!keep.has(i)) l.away()
    }
    for (const [i, l] of labels) { const s = seen(i); l.span.style.transform = `translate(${clamp(aside ? s.x + 9 : s.x - l.w / 2, 6, W - l.w - 6).toFixed(1)}px, ${(aside ? s.y - l.h / 2 : s.y - l.h - 9).toFixed(1)}px)` }
    for (const k of ticks) { p3.set(...k.at).project(camera); k.span.style.transform = `translate(${((p3.x + 1) / 2 * W).toFixed(1)}px, ${((1 - p3.y) / 2 * H).toFixed(1)}px)`; k.span.classList.toggle('on', moveT > .8) }
  }
  let ticks = [], best = []
  function setTicks() {
    for (const k of ticks) k.span.remove(); ticks = []
    if (view !== 'reach') return
    const up = tall(), across = up ? WIDTH * .8 : WIDTH, dated = ix.nodes.flatMap((v, i) => (v.year === null ? [] : [i])).sort((a, b) => ix.nodes[a].year - ix.nodes[b].year); let last = -1e9
    for (const y of [-3000, -500, 500, 1300, 1500, 1700, 1800, 1850, 1900, 1950, 1980, 2000, 2020]) {
      const i = dated.find(j => ix.nodes[j].year >= y); if (i === undefined) continue
      const x = space[i * 3] / LONG * across; if (x - last < across * (up ? .055 : .07)) continue; last = x
      const span = el('span', { className: `tick${up ? ' left' : ''}`, textContent: yearText(y) }); $('names').append(span); ticks.push({ span, at: up ? [-.12, -x, 0] : [x, -.16, 0] })
    }
  }

  // ---- What one thing led to ----
  const pathTo = i => { const out = []; for (let k = i; k !== state.root;) { const v = state.tree.via[k]; out.unshift({ edge: v.edge, from: v.from, to: k }); k = v.from } return out }
  function lightUp() {
    const g = chain.geometry, path = view === 'ripple' && state.target >= 0 ? pathTo(state.target) : []
    g.instanceCount = Math.min(16, path.length); shared.chosen.value = path.length ? 1 : 0
    path.slice(0, 16).forEach(({ edge: k }, j) => {
      const e = ix.edges[k], at = i => now.at.subarray(i * 3, i * 3 + 3)
      for (const s of '01') { g.getAttribute(`a${s}`).array.set(at(e.from), j * 3); g.getAttribute(`b${s}`).array.set(at(e.to), j * 3); g.getAttribute(`c${s}`).array.set(now.bend.subarray(k * 3, k * 3 + 3), j * 3) }
      g.getAttribute('how').array.set([1, 1, 0, 1], j * 4)
    })
    for (const name of ['a0', 'b0', 'c0', 'a1', 'b1', 'c1', 'how']) g.getAttribute(name).needsUpdate = true
  }

  function setRoot(i, back = false, target = -1) {
    const tree = spread(ix, i, back)
    Object.assign(state, { root: i, back, tree, most: 0, target: target >= 0 && tree.step[target] > 0 ? target : -1 })
    best = famous.filter(j => tree.step[j] > 0).sort((a, b) => degree[b] / (1 + tree.step[b]) - degree[a] / (1 + tree.step[a])).slice(0, 160)
    go('ripple', true)
  }

  function go(next, fresh = false) {
    if (next === view && !fresh) return
    const was = view; view = next; hovered = -1; pickedAt = 0
    if (next === 'ripple' && state.root < 0) return setRoot(first())
    document.body.dataset.view = view; for (const b of $('views').children) b.setAttribute('aria-pressed', String(b.value === view))
    write(); show(view === 'ball' ? ball() : view === 'reach' ? reach(tall()) : ripple(state.tree), { grow: view === 'ripple' }); lightUp(); setTicks()
    if (was !== view) frame(!was)
    controls.autoRotate = view !== 'reach' && !still.matches; address()
  }
  const first = () => bySlug.get('printing-press') ?? famous[0]

  // ---- The words ----
  function write() {
    const ripple = view === 'ripple'; $('ask').hidden = !ripple; $('title').hidden = ripple; $('stops').replaceChildren(); $('rings').replaceChildren(); $('acts').replaceChildren()
    const button = (text, onclick, props = {}) => el('button', { type: 'button', textContent: text, onclick, ...props })
    if (view === 'ball') { $('title').textContent = 'Everything, wound by time'; $('note').textContent = `${many(n, 'thing')} and ${many(m, 'cause')} between them. The oldest are at the bottom and the newest at the top. ${touch ? 'Tap' : 'Click'} one to see what it led to.` }
    if (view === 'reach') { $('title').textContent = 'How far causes reach'; $('note').textContent = `Each arc runs from a cause to its effect. The bigger the arc, the longer it took. ${touch ? 'Tap' : 'Click'} a point to see what it led to.` }
    if (!ripple) return
    const { root, back, target, tree } = state, input = $('of'), title = ix.nodes[root].title, all = tree.step.reduce((c, d) => c + (d > 0), 0), deep = Math.max(0, ...tree.step)
    input.value = title; input.style.setProperty('--n', Math.max(9, title.length)); $('way').textContent = back ? 'came from' : 'led to'; $('way').setAttribute('aria-label', back ? 'Show what it led to instead' : 'Show what it came from instead')
    $('sum').textContent = target >= 0 ? ix.nodes[target].title : all ? many(all, 'thing') : 'nothing known'; $('sum').style.setProperty('--n', Math.max(9, $('sum').textContent.length))
    if (target < 0) {
      $('note').textContent = all ? `Each ring is one step further from ${title}. ${touch ? 'Tap' : 'Click'} a point to see the thread to it.` : `The checked graph has nothing that ${back ? `led to ${title}` : `${title} led to`}. Try the other way round.`
      if (deep > 1) for (let d = 1; d <= deep; d++) $('rings').append(button(String(d), () => limit(state.most === d ? 0 : d), { 'aria-pressed': String(state.most === d), title: many(now?.rings?.[d] ?? 0, 'thing') }))
      if (deep > 1) $('rings').append(el('span', { textContent: state.most ? `${many(tree.step.reduce((c, d) => c + (d > 0 && d <= state.most), 0), 'thing')} within ${many(state.most, 'step')}` : 'steps' }))
      $('acts').append(button('Something else', another))
    } else {
      const path = pathTo(target), a = back ? target : root, b = back ? root : target; $('note').textContent = ''
      const links = back ? path.slice().reverse() : path
      $('stops').append(...links.map(({ edge }) => { const e = ix.edges[edge]; return el('li', {}, el('b', { textContent: ix.nodes[e.to].title }), el('span', { textContent: e.evidence[0].how || (e.weakens ? 'weakened by it' : '') })) }))
      if (back) $('stops').prepend(el('li', {}, el('b', { textContent: ix.nodes[a].title })))
      $('acts').append(el('a', { className: 'go', href: server ? `/${slugOf(a)}/${slugOf(b)}/${path.length}` : `./#${slugOf(a)}--${slugOf(b)}--${path.length}`, textContent: 'Follow the thread' }), button('Start here', () => setRoot(target, back)), button('Back', () => { state.target = -1; write(); lightUp(); address() }))
    }
  }
  function limit(d) { state.most = d; write(); waveTo = d || now.rings.length + 1.5; waveSpeed = still.matches ? 1e3 : 3.4; pickedAt = 0 }
  function another() { const good = famous.slice(0, 900); for (let k = 0; k < 60; k++) { const i = good[Math.floor(Math.random() * good.length)]; if (i !== state.root && ix.nodes[i].kind !== 'phenomenon' && spread(ix, i, state.back).step.reduce((c, d) => c + (d > 0), 0) > 25) return setRoot(i, state.back) } }

  function address() {
    const parts = view === 'ripple' ? [state.back ? 'before' : 'after', slugOf(state.root), ...(state.target >= 0 ? [slugOf(state.target)] : [])] : [view], to = `#${parts.join('/')}`
    document.title = `${view === 'ripple' ? `What ${ix.nodes[state.root].title} ${state.back ? 'came from' : 'led to'}` : $('title').textContent} · Clews`
    if (decodeURIComponent(location.hash) !== to) history.replaceState(null, '', location.pathname + to)
  }
  function read() {
    let parts = []; try { parts = decodeURIComponent(location.hash.slice(1)).split('/') } catch {}
    if (parts[0] === 'ball' || parts[0] === 'reach') return go(parts[0])
    const root = bySlug.get(parts[1]), target = bySlug.get(parts[2]); setRoot(root ?? first(), parts[0] === 'before', target ?? -1)
  }

  for (const b of $('views').children) b.onclick = () => go(b.value)
  $('way').onclick = () => setRoot(state.root, !state.back)
  // Choosing a concept by name.
  const input = $('of'), list = $('of-list'); let shown = [], active = 0
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant') }, choose = i => { close(); input.blur(); setRoot(i, state.back) }
  function look() {
    const q = fold(input.value), scored = []; if (!q) return close()
    names.forEach((all, i) => { let s = 0; for (const [k, name] of all.entries()) s = Math.max(s, (name === q ? 100 : name.startsWith(q) ? 60 : name.includes(` ${q}`) ? 40 : 0) - (k ? 3 : 0)); if (s > 0) scored.push([s + Math.log2(1 + degree[i]) * 3, i]) })
    shown = scored.sort((a, b) => b[0] - a[0]).slice(0, 7).map(x => x[1]); active = clamp(active, 0, Math.max(0, shown.length - 1)); list.hidden = false; input.setAttribute('aria-expanded', 'true')
    list.replaceChildren(...(shown.length ? shown.map((i, k) => el('li', { id: `of-${k}`, role: 'option', 'aria-selected': String(k === active), onpointerdown: e => { e.preventDefault(); choose(i) } }, ix.nodes[i].title, el('small', { textContent: ix.nodes[i].about || yearText(ix.nodes[i].year) }))) : [el('li', { role: 'option', 'aria-disabled': 'true' }, 'Not in the checked graph', el('small', { textContent: 'Try a broader or more common name.' }))]))
    if (shown.length) input.setAttribute('aria-activedescendant', `of-${active}`)
  }
  input.addEventListener('focus', () => input.select()); input.addEventListener('input', () => { active = 0; look() }); input.addEventListener('blur', () => { close(); input.value = ix.nodes[state.root].title })
  input.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % Math.max(1, shown.length); look() } else if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden && shown.length) choose(shown[active]) } else if (e.key === 'Escape') { input.blur() } })
  $('ask').onsubmit = e => e.preventDefault()

  // ---- Pointing ----
  function under(x, y, reachOut) {
    let found = -1, least = 1e9; const e = camera.matrixWorldInverse.clone().premultiply(camera.projectionMatrix).elements, a = now.at, dir = view === 'ball' ? camera.position.clone().normalize() : null
    for (let i = 0; i < n; i++) {
      if (now.dot[i] < .5 || (view === 'ripple' && now.step[i] > shared.wave.value)) continue
      const px = a[i * 3], py = a[i * 3 + 1], pz = a[i * 3 + 2]; if (dir && px * dir.x + py * dir.y + pz * dir.z < .1 * BALL) continue
      const w = e[3] * px + e[7] * py + e[11] * pz + e[15], sx = ((e[0] * px + e[4] * py + e[8] * pz + e[12]) / w + 1) / 2 * W, sy = (1 - (e[1] * px + e[5] * py + e[9] * pz + e[13]) / w) / 2 * H, d = Math.hypot(sx - x, sy - y)
      if (d < reachOut && d - Math.sqrt(degree[i]) < least) { least = d - Math.sqrt(degree[i]); found = i }
    }
    return found
  }
  let down = null, pointer = null
  canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') pointer = e.buttons ? null : [e.clientX, e.clientY] })
  canvas.addEventListener('pointerleave', () => { pointer = null; hovered = -1; pickedAt = 0 })
  canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; controls.autoRotate = false; if (glide) { controls.target.copy(glide.at); shift = glide.shift; aim(); glide = null } })
  canvas.addEventListener('wheel', () => { controls.autoRotate = false }, { passive: true })
  canvas.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 7 || moveT < 1) return
    const i = under(e.clientX, e.clientY, touch ? 26 : 20)
    if (view !== 'ripple') { if (i >= 0) setRoot(i, !ix.out[i].length) } else if (i >= 0 && i !== state.root) { state.target = i; hovered = -1; pickedAt = 0; write(); lightUp(); address() } else if (state.target >= 0) { state.target = -1; write(); lightUp(); address() }
  })

  // ---- Every frame ----
  let last = 0, slow = 0
  function draw(t) {
    requestAnimationFrame(draw); if (document.hidden) { last = t; return }
    const dt = Math.min(.05, (t - last) / 1000 || .016), raw = t - last; last = t
    // A device that can't keep up gets fewer pixels rather than fewer frames.
    if (raw < 200) slow = slow * .96 + (raw > 21 ? 1 : 0) * .04; if (slow > .6 && dpr > 1) { dpr = Math.max(1, dpr * .8); slow = 0; scale() }
    shared.time.value = still.matches ? 0 : t / 1000
    if (moveT < 1) moveT = Math.min(1, moveT + dt / 1.5); shared.move.value = ease(moveT)
    if (view === 'ripple' && moveT > .55) { const w = shared.wave, by = waveTo - w.value; w.value += Math.sign(by) * Math.min(Math.abs(by), dt * waveSpeed); shared.calm.value = Math.abs(by) > 1e-3 ? 0 : Math.min(1, shared.calm.value + dt * 1.4) }
    // Now and then a light runs out along the rings, or in along them when we look at what something came from.
    const deep = (now.rings?.length ?? 0) + 3, beat = (t / 1000 * 1.5) % (deep + 2); shared.ring.value = view === 'ripple' && state.target < 0 && !still.matches && shared.wave.value > deep - 3 ? (state.back ? deep - beat : beat) : -99 * shared.way.value
    if (glide) { glide.t = Math.min(1, glide.t + dt / 1.5); const k = ease(glide.t); controls.target.lerpVectors(glide.at0, glide.at, k); camera.position.lerpVectors(glide.eye0, glide.eye, k); shift = [mix(glide.shift0[0], glide.shift[0], k), mix(glide.shift0[1], glide.shift[1], k)]; aim(); camera.lookAt(controls.target); if (glide.t >= 1) glide = null } else controls.update(dt)
    const away = camera.position.distanceTo(controls.target), half = view === 'reach' ? 4 : BALL; shared.near.value = away - half * (view === 'ball' ? .35 : .6); shared.far.value = away + half * (view === 'ball' ? .5 : 1)
    if (pointer && moveT >= 1) { const i = under(...pointer, 20); if (i !== hovered) { hovered = i; pickedAt = 0; canvas.style.cursor = i >= 0 ? 'pointer' : '' } }
    camera.updateMatrixWorld(); writeNames(t); renderer.render(scene, camera)
  }
  addEventListener('resize', resize); addEventListener('hashchange', read); new ResizeObserver(() => { if (!beside.matches && now) frame() }).observe($('panel'))
  resize(); read(); frame(true); requestAnimationFrame(draw); document.body.classList.add('ready')
}
