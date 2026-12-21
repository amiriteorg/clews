// The whole graph as a place. Time runs along x, and things that caused each other sit close together across it.
// The thread of the current case hangs in that space, and the camera travels along it as the page scrolls.
// Everything shown here is also in the text, so the canvases are hidden from screen readers.
import { yearText } from './search.js'

export const LONG = 15, WIDE = 2.5
/** When the text goes beside the scene and not below it: wide windows, and phones held sideways. */
export const BESIDE_IT = '(min-width: 900px), (min-width: 640px) and (max-height: 520px)'
const NEAR = .05, FOV = 1.55 // length of time, half-width of the space, near plane, focal length
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t) }
const noise = (i, salt) => (Math.imul(i + salt, 2654435761) >>> 0) / 2 ** 32

/** Where every concept goes. The same graph always gives the same place. */
export function layout(ix) {
  const n = ix.nodes.length, x = new Float32Array(n), year = i => ix.nodes[i].year
  const dated = ix.nodes.flatMap((v, i) => (v.year === null ? [] : [i])).sort((a, b) => year(a) - year(b) || a - b)
  const oldest = Math.max(-4000, dated.length ? year(dated[0]) : 0)
  // Half by order and half by age: the last two centuries get room without squeezing out antiquity.
  dated.forEach((i, k) => { x[i] = .62 * k / Math.max(1, dated.length - 1) + .38 * (1 - Math.log(2040 - Math.max(oldest, Math.min(2039, year(i)))) / Math.log(2040 - oldest)) })
  const near = ix.nodes.map((_, i) => [...ix.out[i].map(e => ix.edges[e].to), ...ix.in[i].map(e => ix.edges[e].from)])
  const mean = (list, of) => { let s = 0; for (const i of list) s += of[i]; return s / list.length }
  ix.nodes.forEach((v, i) => { if (v.year === null) { const known = near[i].filter(j => ix.nodes[j].year !== null); x[i] = known.length ? mix(mean(known, x), x[known[Math.floor(noise(i, 13) * known.length)]], .55) : .1 + .85 * noise(i, 29) } })
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => x[a] - x[b]), BIN = 120
  // Two passes of pulling neighbours together, each kept evenly spread so nothing collapses into a clump.
  const across = (salt, rounds) => {
    const v = Float32Array.from({ length: n }, (_, i) => noise(i, salt))
    const spread = firm => { for (let s = 0; s < n; s += BIN) order.slice(s, s + BIN).sort((a, b) => v[a] - v[b]).forEach((i, k, all) => { v[i] = mix(v[i], (k + noise(i, salt + 5)) / all.length, firm) }) }
    for (let r = 0; r < rounds; r++) {
      const was = v.slice()
      for (let i = 0; i < n; i++) if (near[i].length) v[i] = .3 * was[i] + .7 * mean(near[i], was)
      if (r % 3 === 2) spread(.85)
    }
    spread(.94)
    return v
  }
  const y = across(1, 30), z = across(9_001, 9), at = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    // The square becomes a disc, so that the whole is a tube with time running down it.
    const r = Math.sqrt(y[i]) * WIDE, turn = z[i] * Math.PI * 2
    at[i * 3] = (x[i] - .5) * LONG + (noise(i, 77) - .5) * .1; at[i * 3 + 1] = Math.sin(turn) * r * .82; at[i * 3 + 2] = Math.cos(turn) * r
  }
  return { at, dated }
}

const TICKS = [1, 1000, 1500, 1800, 1900, 2000, -1000, 1950, 1700, 1600, 500, -500, 1850, 1400, 1200, 1980, 1920, 1940, 1960, 1750, 1300, 2010, 1970, 1930, 1910, 1990, 1880, 1860, 1830, 1770, 1650, 1550, 1450, -2000, -3000]

const PROJECT = `#version 300 es
precision highp float;
uniform vec3 eye, right, up, ahead; uniform vec4 lens; uniform vec2 view; uniform float focus;
vec3 seen(vec3 p) { p -= eye; return vec3(dot(p, right), dot(p, up), dot(p, ahead)); }
vec4 place(vec3 v) { return vec4(v.x * lens.x + lens.z * v.z, v.y * lens.y + lens.w * v.z, v.z - ${2 * NEAR}, v.z); }
float air(float z) { float far = max(0., z - focus) / (focus * .5 + 2.6); return exp(-far * far) * smoothstep(focus * .2, focus * .55, z); }
`
const FRAGMENT = `#version 300 es
precision highp float; uniform vec4 colour; out vec4 o;
`
const SHADERS = {
  dots: [PROJECT + `in vec3 p; in float size; uniform float born; out float soft; out float a;
void main() { vec3 v = seen(p * mix(.82, 1., born)); gl_Position = place(v); float px = lens.y * view.y * .5 / max(v.z, .05);
  float blur = abs(1. / max(v.z, .1) - 1. / focus) * view.y * .011, r = min(max(1.1, size * px), view.y * .011); // out of focus, a point is larger and fainter
  gl_PointSize = min(2. * (r + blur) + 2., 160.); soft = (blur + 1.) / (r + blur + 1.); a = air(v.z) * r * r / ((r + blur) * (r + blur)); a = max(a, .1 * air(v.z)); if (a < .004) gl_Position = vec4(2., 2., 2., 1.); }`,
  FRAGMENT + `in float soft; in float a; void main() { float d = length(gl_PointCoord - .5) * 2.; o = vec4(colour.rgb, colour.a * a * (1. - smoothstep(1. - soft, 1., d))); }`],
  lines: [PROJECT + `in vec3 p; in float side; out float a; out float t; flat out float seed; void main() { vec3 v = seen(p); gl_Position = place(v); a = air(v.z); t = fract(side) * 2.; seed = floor(side); }`,
    FRAGMENT + `in float a; in float t; flat in float seed; uniform float beat; uniform float flow; uniform vec4 hot;
void main() { // now and then a light runs down a link, from cause to effect
  float turn = beat * .21 + fract(seed * .61803), u = fract(turn) * 7., on = step(.9, fract(sin(seed * 12.9898 + floor(turn) * 78.233) * 43758.5453)), d = u - t, lit = flow * on * exp(-max(d, 0.) * 9.) * smoothstep(-.02, 0., d);
  o = vec4(mix(colour.rgb, hot.rgb, lit), a * mix(colour.a, hot.a, lit)); }`],
  // Everything else Wikipedia says caused or was caused by something. Fainter and smaller the less it is known.
  dust: [PROJECT + `in vec3 p; uniform float born; uniform float count; out float a;
void main() { vec3 v = seen(p * 8. * mix(.7, 1., born)); gl_Position = place(v); float rank = float(gl_VertexID) / count, px = lens.y * view.y * .5 / max(v.z, .05), r = mix(.0085, .0032, sqrt(rank)) * px, least = .62 * view.y / 900.;
  a = air(v.z) * mix(1.25, .42, pow(rank, .3)) * min(1., r * r / (least * least)) * smoothstep(.15, .9, v.z); r = clamp(r, least, 5.); gl_PointSize = 2. * r + 1.; if (a < .02) gl_Position = vec4(2., 2., 2., 1.); }`,
  FRAGMENT + `in float a; void main() { float d = length(gl_PointCoord - .5) * 2.; o = vec4(colour.rgb, colour.a * a * (1. - smoothstep(.45, 1., d))); }`],
  // A flat band that always faces the camera. t runs 0 to 1 along each link, k numbers the links.
  thread: [PROJECT + `in vec3 p; in vec3 along; in float side; in vec2 tk; in float leap; uniform float thick; uniform float glow; out float s; out float w; out vec2 at; out float dash; out float a;
void main() { vec3 v = seen(p), n = seen(p + along * .01); v.z = max(v.z, ${NEAR}); n.z = max(n.z, ${NEAR});
  vec2 dir = normalize((n.xy / n.z - v.xy / v.z) * vec2(lens.x * view.x, lens.y * view.y) + 1e-6);
  w = clamp(thick * lens.y * view.y * .5 / v.z, 1.6 * step(.004, thick) + .7, 15. * view.y / 1600. + 6.) * (leap > 1.5 ? .55 : 1.) * (1. + glow * 5.); vec4 c = place(v);
  c.xy += vec2(-dir.y, dir.x) * side * (w + 1.) / view * 2. * c.w; gl_Position = c; s = side * (w + 1.); at = tk; dash = leap; float far = max(0., v.z - focus) / (focus * .5 + 2.6); a = smoothstep(.1, .5, v.z) * mix(1., exp(-far * far), .55); }`,
  FRAGMENT + `in float s; in float w; in vec2 at; in float dash; in float a; uniform vec2 drawn; uniform float torn; uniform vec3 hot; uniform float beat; uniform float pulse; uniform float glow;
void main() { float u = at.x + at.y; if (u > drawn.x) discard; if (dash > 1.5 ? fract(at.x * 30.) > .5 : dash > .5 && fract(at.x * 14.) > .52) discard;
  if (torn > 0. && abs(at.x - .5) < torn * .5) discard;
  float lag = mod(beat - u, 2.), lit = pulse * max(exp(-lag * 5.), exp((lag - 2.) * 30.)) * (u > drawn.y ? .4 : 1.); // a pulse runs from cause to effect
  float edge = abs(s) / (w + 1.), shape = glow > 0. ? exp(-edge * edge * 5.) * (1. - edge) * (.6 + lit) : clamp(w + .5 - abs(s), 0., 1.);
  o = vec4(mix(colour.rgb, hot, glow > 0. ? lit * .3 : lit), colour.a * a * shape * (u > drawn.y ? .32 : 1.)); }`],
}

/** One step of a spring that never overshoots, exact for any frame length. `s` holds x and v. */
function spring(s, to, w, dt) { const d = s.x - to, t = (s.v + w * d) * dt, e = Math.exp(-w * dt); s.v = (s.v - w * t) * e; s.x = to + (d + t) * e }
const ease = t => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
const AXES = ['x', 'y', 'z', 'dist', 'yaw', 'pitch', 'ox', 'oy'], FLOOR = -WIDE * .82 - .25
/** Where a name can sit beside its point: above, below, right, left. */
const SLOTS = [(w, h, g) => [-w / 2, -g], (w, h, g) => [-w / 2, g + h * .8], (w, h, g) => [g, h * .33], (w, h, g) => [-g - w, h * .33]], BESIDE = SLOTS.slice(2), UNDER = [(w, h) => [-w / 2, h + 8]]
const sizeOf = links => .008 + Math.sqrt(links) * .0032

/**
 * @param {HTMLCanvasElement} canvas @param {HTMLCanvasElement} words names and dates, drawn over it
 * @param {{ onPoint: (node: number, x: number, y: number, pinned: boolean) => void, onStar?: (k: number, x: number, y: number, pinned: boolean) => void, onMove?: (x: number, y: number) => void }} events
 *   onStar tells of a point outside the graph, by its place in what setDust was given.
 *   onPoint gives -1 when nothing is under the pointer. onMove follows the point being shown while the camera moves.
 */
export function createWorld(canvas, words, { onPoint, onMove, onStar }) {
  // Sized before anything is compiled: a new size later would have to wait for all of it.
  const fit = (c, by) => { const w = Math.round(canvas.clientWidth * by), h = Math.round(canvas.clientHeight * by); if (c.width !== w || c.height !== h) { c.width = w; c.height = h } }
  fit(canvas, Math.min(2, devicePixelRatio)); fit(words, Math.min(2, devicePixelRatio))
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'high-performance' }), pen = words.getContext('2d')
  const none = () => {}
  if (!gl) return { setGraph: none, show: none, travel: none, probe: none, fitBetween: none, setDust: none } // the text tells the whole story without it
  // Compiling can take most of a second on Windows. It goes on in the background, and drawing starts when it's done.
  const PLACES = ['p', 'size', 'along', 'side', 'tk', 'leap']
  let programs, dust = null, few = 1, compiled = false, later = null
  function compile() {
    compiled = false; later = gl.getExtension('KHR_parallel_shader_compile') // asked for again each time, as a lost context forgets it
    programs = Object.fromEntries(Object.entries(SHADERS).map(([name, [v, f]]) => {
      const p = gl.createProgram()
      for (const [type, source] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s) }
      PLACES.forEach((name, i) => gl.bindAttribLocation(p, i, name)); gl.linkProgram(p)
      const where = new Map()
      return [name, { p, at: k => { if (!where.has(k)) where.set(k, gl.getUniformLocation(p, k)); return where.get(k) } }]
    }))
  }
  function canDraw() {
    if (compiled) return true
    const all = Object.entries(programs)
    if (later && !all.every(([, { p }]) => gl.getProgramParameter(p, later.COMPLETION_STATUS_KHR))) return false
    for (const [name, { p }] of all) if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${name}: ${gl.getProgramInfoLog(p)}${gl.getAttachedShaders(p).map(s => gl.getShaderInfoLog(s)).join('')}`)
    return compiled = true
  }
  compile()
  /** A vertex array from interleaved floats. */
  function mesh(data, parts) {
    const vao = gl.createVertexArray(), buffer = gl.createBuffer(), stride = parts.reduce((n, p) => n + p[1], 0)
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data instanceof Float32Array ? data : new Float32Array(data), gl.STATIC_DRAW)
    let off = 0
    for (const [name, n] of parts) { const at = PLACES.indexOf(name); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, n, gl.FLOAT, false, stride * 4, off * 4); off += n }
    return { vao, count: data.length / stride, free() { gl.deleteVertexArray(vao); gl.deleteBuffer(buffer) } }
  }

  let ix, at = new Float32Array(), dated = [], links = [], known = [], threads = [], marks = [], probes = [], meshes = {}
  /** What is on its way out: threads of the last case, and lines to neighbours no longer beside us. */
  let ghosts = []
  let W = 0, H = 0, ratio = 1, crisp = 1, frame = 0, last = 0, colour = {}, trip = null, drawn = 1, quiet = 0, sway = 0, beat = 0, born = 0, slow = 12, steady = 0
  let shownPoint = -1, hover = -1, seek = false, grip = null, fading = false, best = null, lastView = null
  const turn = { yaw: 0, pitch: 0, zoom: 1, vy: 0, vp: 0 }, cam = Object.fromEntries(AXES.map(k => [k, { x: 0, v: 0 }]))
  /** The place on the thread, eased, so that a notch of the wheel is a glide. */
  const ride = { t: 0, s: { x: 0, v: 0 }, near: { x: 0, v: 0 } }
  let firm = 10, ready = false, focus = 9, eye = [0, 0, 0], right = [1, 0, 0], up = [0, 1, 0], ahead = [0, 0, 1]
  const spot = i => [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]]
  let byTitle = new Map()
  const strays = new Map()
  /** Where something is, in the graph or not. Outside it, the date gives the x and the name the rest. */
  function locate({ title, year, at: own }) {
    const i = byTitle.get(title); if (i !== undefined) return spot(i)
    if (own) strays.set(title, own)
    if (!strays.has(title)) {
      let h = 7; for (const c of title) h = Math.imul(h ^ c.codePointAt(0), 16777619)
      const r = Math.sqrt(noise(h, 3)) * WIDE, turn = noise(h, 91) * Math.PI * 2
      strays.set(title, [(typeof year === 'number' ? xOf(year) : (noise(h, 5) - .5) * LONG * .5) + (noise(h, 77) - .5) * .1, Math.sin(turn) * r * .82, Math.cos(turn) * r])
    }
    return strays.get(title)
  }

  // ---- Shapes ----
  /** A smooth curve through the stops of a chain, as points with a direction and a place along the chain. */
  function curve(P, leaps = [], leads = []) {
    const n = P.length, STEPS = 44, out = []
    const slope = i => { const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)]; return a.map((v, d) => (b[d] - v) * (i === 0 || i === n - 1 ? .5 : .42)) }
    for (let k = 0; k < n - 1; k++) {
      // Where consecutive stops are close and the next is far, full slopes would loop, so they are held to the link's own length.
      const a = P[k], b = P[k + 1], len = Math.hypot(...a.map((v, d) => b[d] - v)) + 1e-4
      const [m0, m1] = [slope(k), slope(k + 1)].map(m => { const l = Math.hypot(...m) + 1e-6, f = Math.min(1, len * 1.1 / l); return m.map(v => v * f) })
      for (let s = 0; s <= STEPS; s++) {
        const t = s / STEPS, t2 = t * t, t3 = t2 * t
        out.push({ p: a.map((v, d) => (2 * t3 - 3 * t2 + 1) * v + (t3 - 2 * t2 + t) * m0[d] + (3 * t2 - 2 * t3) * b[d] + (t3 - t2) * m1[d]),
          d: a.map((v, d) => (6 * t2 - 6 * t) * v + (3 * t2 - 4 * t + 1) * m0[d] + (6 * t - 6 * t2) * b[d] + (3 * t2 - 2 * t) * m1[d]), t, k, leap: leads.includes(k) ? 2 : leaps.includes(k) ? 1 : 0 })
      }
    }
    return out
  }
  function band(points) {
    const data = []
    for (const { p, d, t, k, leap } of points) { const l = Math.hypot(...d) || 1; for (const side of [-1, 1]) data.push(...p, d[0] / l, d[1] / l, d[2] / l, side, t, k, leap) }
    return mesh(data, [['p', 3], ['along', 3], ['side', 1], ['tk', 2], ['leap', 1]])
  }

  // ---- Camera ----
  const beside = matchMedia(BESIDE_IT), wide = () => beside.matches
  /** On a narrow screen, the stretch below the question where a whole case is shown, in pixels from the top. */
  let room = [460, 800]
  /** Beside the thread, where the text begins, as a part of the height. */
  let low = 1
  /** The scene keeps above the text that rises over it, so that there is never an empty page between two things to look at. */
  const above = rest => low * .53 + (rest - low * .53) * smooth((low - .62) / .38)
  /** The part of the screen the text leaves free, in fractions of it: centre and half-size. */
  const free = over => (wide() ? { x: .72, y: .5, w: .23, h: .34 } : over ? { x: .5, y: above((room[0] + room[1]) / 2 / H), w: .4, h: clamp((room[1] - room[0]) * .36 / H, .08, .2) } : { x: .5, y: above(.53), w: .4, h: Math.min(.6, low) * .28 })
  function facing(c) {
    const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch), cy = Math.cos(c.yaw), sy = Math.sin(c.yaw)
    const f = [cp * sy, -sp, cp * cy], r = [cy, 0, -sy], u = [sp * sy, cp, sp * cy]
    return { f, r, u, e: [c.x - f[0] * c.dist, c.y - f[1] * c.dist, c.z - f[2] * c.dist] }
  }
  /** Stand back far enough to see all of these. */
  function overlook(P, yaw = .5, pitch = .2) {
    const c = { x: 0, y: 0, z: 0, dist: 1, yaw, pitch, ox: 0, oy: 0 }, box = free(true)
    for (let d = 0; d < 3; d++) c['xyz'[d]] = (Math.min(...P.map(p => p[d])) + Math.max(...P.map(p => p[d]))) / 2
    let lo = 1.6, hi = 60
    for (let k = 0; k < 22; k++) {
      c.dist = (lo + hi) / 2; const { f, r, u, e } = facing(c)
      const fits = P.every(p => { const q = p.map((v, d) => v - e[d]), z = q[0] * f[0] + q[1] * f[1] + q[2] * f[2]; return z > .3 && Math.abs((q[0] * r[0] + q[2] * r[2]) * FOV * H / W / z) < box.w * 1.7 && Math.abs((q[0] * u[0] + q[1] * u[1] + q[2] * u[2]) * FOV / z) < box.h * 1.7 })
      fits ? hi = c.dist : lo = c.dist
    }
    return Object.assign(c, { dist: hi, ox: box.x * 2 - 1, oy: 1 - box.y * 2 })
  }
  /** Look from the side where the stops lie furthest apart on the screen, with time running left to right. */
  function bestView(stops, was) {
    const score = c => {
      const { f, r, u, e } = facing(c)
      const P = stops.map(p => { const q = p.map((v, d) => v - e[d]), z = q[0] * f[0] + q[1] * f[1] + q[2] * f[2]; return [(q[0] * r[0] + q[2] * r[2]) * H / W / z / free(true).w, (q[0] * u[0] + q[1] * u[1] + q[2] * u[2]) / z / free(true).h] })
      let gap = 9
      for (let i = 0; i < P.length; i++) for (let j = 0; j < i; j++) if (stops[i].join() !== stops[j].join()) gap = Math.min(gap, Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]))
      return gap + .12 * (P.at(-1)[0] - P[0][0])
    }
    let top = -Infinity, found
    for (const yaw of [-.55, -.4, .4, .55, .7, .85]) for (const pitch of [.16, .3, .45]) { const c = overlook(stops, yaw, pitch), s = score(c); if (s > top) { top = s; found = c } }
    // While a search adds links one by one, a slightly better side isn't worth swinging round for.
    if (was) { const c = overlook(stops, was.yaw, was.pitch); if (score(c) > top * .6) return c }
    return found
  }
  function pose() {
    const all = threads.length ? threads.flatMap(t => t.at) : marks.length || probes.length ? [...marks, ...probes.flatMap(p => p.ends)].map(locate) : null
    const back = all ? Object.assign(best ??= lastView = bestView(all, probes.length ? lastView : null), { oy: 1 - free(true).y * 2 }) : { x: 0, y: 0, z: 0, dist: 11, yaw: .5, pitch: .22, ox: free(true).x * 2 - 1, oy: 1 - free(true).y * 2 }
    const t = threads[ride.t], b = smooth(ride.near.x)
    if (!t || b < 1e-4) return back
    // Along the thread: look a little ahead in time, and swing gently from one stop to the next.
    const n = t.nodes.length - 1, s = clamp(ride.s.x, 0, n), k = Math.min(n - 1, Math.floor(s)), u = s - k, m = Math.min(43, Math.floor(u * 44)), f = u * 44 - m
    const p = t.points[k * 45 + m].p, q = t.points[k * 45 + m + 1].p, e = smooth(u)
    const span = j => { const i = clamp(j, 0, n - 1), a = t.at[i], b = t.at[i + 1]; return clamp(Math.hypot(...a.map((v, d) => b[d] - v)) * .8, 1.5, 3.4) }
    const swing = j => .82 + .3 * Math.sin(j * 2.2 + 1), tilt = j => .16 + .1 * Math.cos(j * 1.7)
    const close = { x: mix(p[0], q[0], f), y: mix(p[1], q[1], f), z: mix(p[2], q[2], f), dist: mix(span(k), span(k + 1), e) + 1.1 * Math.sin(Math.PI * u) ** 2, yaw: mix(swing(k), swing(k + 1), e), pitch: mix(tilt(k), tilt(k + 1), e), ox: free().x * 2 - 1, oy: 1 - free().y * 2 }
    return Object.fromEntries(AXES.map(key => [key, key === 'dist' ? Math.exp(mix(Math.log(back.dist), Math.log(close.dist), b)) : mix(back[key], close[key], b)]))
  }

  // ---- Frames ----
  const wake = () => { quiet = performance.now(); if (!frame && !document.hidden) { last = 0; frame = requestAnimationFrame(tick) } }
  function tick(now) {
    const raw = last ? now - last : 16, dt = clamp(raw / 1000, 0, .05), calm = still(); last = now; frame = 0
    if (!W || !ix || gl.isContextLost()) return
    if (!canDraw()) { last = 0; frame = requestAnimationFrame(tick); return }
    // A machine that can't keep up gets fewer pixels rather than fewer frames, and keeps them, so that it doesn't flicker.
    slow = mix(slow, Math.min(raw, 60), .04)
    if (++steady > 90 && slow > 21 && dust && few > .3) { few *= .5; slow = 12; steady = 0 }
    else if (steady > 90 && slow > 21 && ratio > .7) { ratio = Math.max(.7, ratio * .72); slow = 12; steady = 0; fit(canvas, ratio) }
    if (trip && trip.t !== ride.t) { ride.t = trip.t; ride.s = { x: trip.s, v: 0 } }
    if (calm) { ride.s.x = trip?.s ?? ride.s.x; ride.near.x = trip?.near ?? 0 }
    else { spring(ride.s, trip?.s ?? ride.s.x, 7, dt); spring(ride.near, trip?.near ?? 0, 7, dt) }
    const aim = pose(), moving = Math.abs(ride.s.v) + Math.abs(ride.near.v)
    firm = Math.min(10, firm + dt * 3)
    let far = moving, pace = 0
    for (const key of AXES) {
      const c = cam[key], to = key === 'dist' ? Math.log(aim.dist) : aim[key]
      if (calm || !ready) { c.x = to; c.v = 0 } else spring(c, to, key === 'oy' ? Math.max(firm, 16) : firm, dt)
      far = Math.max(far, Math.abs(to - c.x), Math.abs(c.v)); pace += Math.abs(c.v)
    }
    // A drag keeps some of its swing, and lets go once the thread moves on.
    if (!grip) { turn.yaw += turn.vy * dt; turn.pitch = clamp(turn.pitch + turn.vp * dt, -.9, .9); const keep = Math.exp(-dt * 4); turn.vy *= keep; turn.vp *= keep }
    if (moving > .15) { const keep = Math.exp(-dt * 2.2); turn.yaw *= keep; turn.pitch *= keep }
    ready = true; born = calm ? 1 : Math.min(1, born + dt / 1.6); drawn = calm ? 1 : Math.min(1, drawn + dt / 1.9)
    // A slow drift keeps depth readable. It comes to rest when nobody has touched the page for a while.
    const idle = calm ? 0 : clamp((45_000 - (now - quiet)) / 4000, 0, 1)
    sway += dt * idle / 5.2; beat += dt * idle * .85
    paint(now, dt, Math.sin(sway) * .075, calm, pace)
    if (seek && !grip) { seek = false; hoverAt() }
    if (shownPoint >= 0 || star >= 0) { const p = project(...pointed()); p ? onMove?.(p[0], p[1]) : tell(-1, true) }
    if (far > .001 || drawn < 1 || born < 1 || idle > 0 || probes.length || ghosts.length || fading || Math.abs(turn.vy) > .002) frame = requestAnimationFrame(tick)
  }

  function use(name) {
    const { p, at: u } = programs[name]
    gl.useProgram(p); gl.uniform3fv(u('eye'), eye); gl.uniform3fv(u('right'), right); gl.uniform3fv(u('up'), up); gl.uniform3fv(u('ahead'), ahead)
    gl.uniform4f(u('lens'), FOV * H / W, FOV, cam.ox.x, cam.oy.x); gl.uniform2f(u('view'), W * ratio, H * ratio); gl.uniform1f(u('focus'), focus)
    return u
  }
  const paintWith = (u, c, a) => gl.uniform4f(u('colour'), c[0] / 255, c[1] / 255, c[2] / 255, a)
  const draw = (kind, m) => { gl.bindVertexArray(m.vao); gl.drawArrays(kind, 0, m.count) }
  function paint(now, dt, drift, calm, pace) {
    const dist = Math.exp(cam.dist.x)
    focus = dist * turn.zoom
    const c = facing({ x: cam.x.x, y: cam.y.x, z: cam.z.x, yaw: cam.yaw.x + turn.yaw + drift, pitch: clamp(cam.pitch.x + turn.pitch, -1.2, 1.2), dist: focus })
    eye = c.e; right = c.r; up = c.u; ahead = c.f
    const { bg, ink, thread, hot, dark } = colour, busy = threads.length || probes.length || marks.length, near = smooth(ride.near.x), dawn = smooth(born)
    // The smaller the space is drawn, the more its points crowd, and the fainter each has to be.
    const crowd = clamp(H * FOV / dist / 250, .3, 1)
    neighbours(near)
    const beside = [...ghosts, ...(meshes.around ? [meshes.around] : [])]
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(bg[0] / 255, bg[1] / 255, bg[2] / 255, 1); gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    // The rest of history is scenery: it steps back when there is a case, and further when we are beside the thread.
    let u = use('lines')
    gl.uniform1f(u('beat'), beat); gl.uniform1f(u('flow'), calm ? 0 : dawn * (busy ? mix(.55, .8, near) : 1)); gl.uniform4f(u('hot'), thread[0] / 255, thread[1] / 255, thread[2] / 255, dark ? .8 : .7)
    paintWith(u, ink, (dark ? .085 : .07) * clamp(2.6 / dist, .22, 1) * (busy ? mix(.72, .5, near) : 1) * dawn); draw(gl.LINES, meshes.web)
    gl.uniform1f(u('flow'), 0); paintWith(u, ink, .3 * dawn); draw(gl.LINES, meshes.axis)
    for (const g of beside) if (g.lines) { paintWith(u, ink, (dark ? .34 : .3) * g.a); draw(gl.LINES, g.lines) }
    if (meshes.dust) {
      came = calm ? 1 : Math.min(1, came + dt / 2.4); const n = Math.round(meshes.dust.count * few)
      u = use('dust'); gl.uniform1f(u('born'), smooth(came)); gl.uniform1f(u('count'), meshes.dust.count)
      paintWith(u, ink, (dark ? .62 : .36) * clamp(3.4 / dist, .5, 1) * crowd * (busy ? .8 : 1) * smooth(came)); gl.bindVertexArray(meshes.dust.vao); gl.drawArrays(gl.POINTS, 0, n)
    }
    u = use('dots'); gl.uniform1f(u('born'), dawn)
    paintWith(u, ink, (busy ? mix(dark ? .34 : .28, dark ? .26 : .2, near) : dark ? .8 : .66) * mix(1, crowd, .6) * dawn); draw(gl.POINTS, meshes.dots)
    for (const g of beside) if (g.dots) { paintWith(u, ink, (dark ? .8 : .7) * g.a); draw(gl.POINTS, g.dots) }
    u = use('thread')
    const reach = ease(drawn), pulse = calm ? 0 : smooth((drawn - .9) * 10)
    gl.uniform3f(u('hot'), hot[0] / 255, hot[1] / 255, hot[2] / 255); gl.uniform1f(u('beat'), beat % 2); gl.uniform1f(u('pulse'), 0); gl.uniform1f(u('torn'), 0); gl.uniform1f(u('thick'), .021); gl.uniform1f(u('glow'), 0)
    for (const g of ghosts) if (g.thread) { paintWith(u, thread, g.a); gl.uniform2f(u('drawn'), g.reach, 99); draw(gl.TRIANGLE_STRIP, g.thread) }
    threads.forEach((t, i) => {
      const n = t.nodes.length - 1, mine = ride.t === i
      paintWith(u, thread, mine ? 1 : mix(1, .3, near)); gl.uniform1f(u('pulse'), pulse * (mine ? 1 : 1 - near))
      gl.uniform2f(u('drawn'), reach * n + .0001, mine ? mix(n + 1, ride.s.x, smooth(ride.near.x * 2)) : n + 1)
      gl.uniform1f(u('glow'), 1); paintWith(u, thread, (dark ? .34 : .16) * (mine ? 1 : mix(1, .3, near))); draw(gl.TRIANGLE_STRIP, t.mesh)
      gl.uniform1f(u('glow'), 0); paintWith(u, thread, mine ? 1 : mix(1, .3, near)); draw(gl.TRIANGLE_STRIP, t.mesh)
    })
    gl.uniform1f(u('pulse'), 0)
    // Leads being checked: thin while in doubt, full thread once they hold, torn apart when they don't.
    for (const p of probes) {
      const age = calm ? 9 : Math.max(0, now - p.since) / 1000, torn = p.state === 'torn', k = p.state === 'held' ? smooth(age / .35) : 0
      if (torn && age > 1.1) continue
      paintWith(u, ink.map((v, d) => mix(v, thread[d], k)), torn ? 1 - age / 1.1 : mix(.75 + .25 * Math.sin(now / 160), 1, k)); gl.uniform1f(u('thick'), mix(.007, .021, k))
      gl.uniform1f(u('torn'), torn ? smooth(age / .9) : 0); gl.uniform2f(u('drawn'), p.state === 'open' ? smooth(age / .5) : 2, 9); draw(gl.TRIANGLE_STRIP, p.mesh)
    }
    names(reach, dt, calm, pace, near)
    for (const g of ghosts) g.a -= calm ? 1 : dt / .45
    ghosts = ghosts.filter(g => g.a > 0 || (g.lines?.free(), g.dots?.free(), g.thread?.free(), false))
    if (meshes.around) meshes.around.a = calm ? near : mix(meshes.around.a, near, 1 - Math.exp(-dt * 5))
  }

  /** Where a point lands on the page, and how far away it is. */
  function project(x, y, z) {
    const a = x - eye[0], b = y - eye[1], c = z - eye[2], d = a * ahead[0] + b * ahead[1] + c * ahead[2]
    if (d < .1) return null
    return [(1 + (a * right[0] + c * right[2]) * FOV * H / W / d + cam.ox.x) * W / 2, (1 - (a * up[0] + b * up[1] + c * up[2]) * FOV / d - cam.oy.x) * H / 2, d]
  }
  const haze = d => { const far = Math.max(0, d - focus) / (focus * .5 + 2.6); return Math.exp(-far * far) * smooth((d / focus - .2) / .35) }

  // ---- Names ----
  // Each name on the screen is kept from frame to frame. It holds its side of the point while it can, glides when it must
  // move, and fades in and out, so nothing pops. A newcomer must have had room for a moment before it appears.
  /** @type {Map<string, any>} */ const tags = new Map()
  /** @type {Map<string, number>} */ const widths = new Map()
  function names(reach, dt, calm, pace, near) {
    const { bgText, ink, soft, thread } = colour, css = ([r, g, b]) => `rgb(${r} ${g} ${b})`, left = wide() ? W * .37 : 0, taken = [], floor = wide() ? H - 4 : mix(H - 4, H * low - 34, near)
    pen.setTransform(crisp, 0, 0, crisp, 0, 0); pen.clearRect(0, 0, W, H); pen.lineJoin = 'round'; pen.textRendering = 'geometricPrecision'
    const measure = (s, weight) => { const key = weight + s; let w = widths.get(key); if (w === undefined) { pen.font = `${weight} 100px ${font}`; widths.set(key, w = pen.measureText(s).width / 100) } return w }
    const clear = (b, pad) => !taken.some(t => b[0] - pad < t[2] && b[2] + pad > t[0] && b[1] - pad < t[3] && b[3] + pad > t[1])
    /** Ask for a name. True if it has a place. */
    function want(text, p, at, { key = text, size, weight, fill, a, gap, slots, rank, outline = true }) {
      let t = tags.get(key)
      const w = measure(text, weight) * size
      let here = t && t.a > .06, tries = t ? [t.slot, ...slots.keys()] : [...slots.keys()]
      if (!rank && line.length) {
        // The name of a stop goes where the thread runs through it least, and stays there unless somewhere else is much better.
        const crossed = slots.map((s, k) => { const [x, y] = s(w, size, gap), l = p[0] + x - 2, r = l + w + 4, u = p[1] + y - size * .8, d = p[1] + y + 3; let n = t?.slot === k ? -5 : 0; for (let i = 0; i < line.length; i += 2) if (line[i] > l && line[i] < r && line[i + 1] > u && line[i + 1] < d) n++; return n })
        tries = [...slots.keys()].sort((i, j) => crossed[i] - crossed[j] || i - j); if (t && pace > .5) tries.unshift(t.slot)
      }
      for (const k of tries) {
        if (k >= slots.length) continue
        const [x, y] = slots[k](w, size, gap), b = [p[0] + x - 4, p[1] + y - size, p[0] + x + w + 4, p[1] + y + 6]
        if (b[0] < left + 4 || b[2] > W - 6 || b[1] < 4 || b[3] > floor || !clear(b, here ? 0 : rank ? 9 : 2)) continue
        // It changes sides by fading out on one and in on the other, not by sliding across its point.
        if (here && t.slot !== k && slots.length > 1) { tags.set(`${key}/${t.slot}`, { ...t, on: false, seen: false }); tags.set(key, t = { a: 0, held: 1 }); here = false }
        if (!t) tags.set(key, t = { a: 0, held: 0 })
        if (!here) { t.ox = x; t.oy = y; t.size = size }
        t.held += dt
        Object.assign(t, { slot: k, text, weight, fill, to: a, x, y, at, want: size, outline, seen: true, on: calm || !rank || t.held > .16 })
        taken.push(b); return true
      }
      return false
    }
    for (const t of tags.values()) t.on = t.seen = false

    // The stops of the case
    const stops = [], going = near > .5
    threads.forEach((t, w) => t.nodes.forEach((i, k) => { const g = smooth((reach * (t.nodes.length - 1) - k) / .16 + 1); if (g > 0) stops.push({ title: ix.nodes[i].title, at: t.at[k], end: k === t.nodes.length - 1, g, now: !going || (w === ride.t && Math.abs(k - ride.s.x) < .75) }) }))
    if (!threads.length) for (const p of new Map([...probes.flatMap(p => (p.state === 'torn' ? [] : p.ends)), ...marks].map(p => [p.title, p])).values()) stops.push({ title: p.title, at: locate(p), end: marks.length > 1 && p.title === marks[1].title, g: 1, now: marks.some(m => m.title === p.title) })
    const ring = (at, end, g) => {
      const p = project(...at); if (!p) return null
      const r = clamp(26 / p[2] ** .8, 4.5, 15) * g
      pen.globalAlpha = Math.max(.35, haze(p[2])) * g; pen.beginPath(); pen.arc(p[0], p[1], r, 0, 7); pen.fillStyle = end ? css(thread) : bgText; pen.fill()
      if (end) { pen.beginPath(); pen.arc(p[0], p[1], r * .4, 0, 7); pen.fillStyle = bgText; pen.fill() } else { pen.strokeStyle = css(ink); pen.lineWidth = Math.max(2, r * .34); pen.stroke() }
      return [p, r]
    }
    for (const g of ghosts) for (const s of g.stops ?? []) ring(s.at, s.end, clamp(g.a, 0, 1))
    for (const s of stops) { const q = ring(s.at, s.end, s.g); if (!q) continue; [s.p, s.r] = q }
    const line = []
    for (const t of threads) for (let i = 0; i < t.points.length; i += 3) { const q = project(...t.points[i].p); if (q) line.push(q[0], q[1]) }
    // The stop being visited has its name placed first, whatever passes behind it. The others keep clear of every ring.
    let rings = false
    for (const s of stops.filter(s => s.p && s.g > .5).sort((a, b) => b.now - a.now || b.end - a.end || a.p[2] - b.p[2])) {
      if (!rings && !(going && s.now)) { rings = true; for (const { p, r } of stops) if (p) taken.push([p[0] - r, p[1] - r, p[0] + r, p[1] + r]) }
      want(s.title.length > 40 ? s.title.slice(0, 38) + '…' : s.title, s.p, s.at, { key: s.title, size: clamp(s.now ? 46 / s.p[2] ** .7 : 15, 15, 25), weight: 700, fill: css(ink), a: Math.max(.55, haze(s.p[2])), gap: s.r + 9, slots: SLOTS, rank: 0 })
    }
    // Dates along the floor
    const placed = []
    for (const year of TICKS) {
      const at = [xOf(year), FLOOR, 0], p = project(...at), key = `year ${year}`, had = tags.has(key); if (!p || placed.some(q => Math.abs(q - p[0]) < (had ? 62 : 80))) continue
      const a = haze(p[2]) * .95; if (a < (had ? .1 : .2)) continue
      if (want(yearText(year), p, at, { key, size: clamp(60 / p[2], 13, 30), weight: 500, fill: css(soft), a, gap: 0, slots: UNDER, rank: 1, outline: false })) placed.push(p[0])
    }
    // What the stop beside us is joined to, or else well-known concepts wherever there is room. Those on screen go first.
    const close = near > .4 && around.length > 0, shown = new Set(stops.map(s => s.title)), limit = close ? 11 : Math.min(26, W * H / 38_000) * (threads.length || probes.length ? .4 : 1)
    const list = close ? around : near > .1 ? [] : known, had = i => tags.has(ix.nodes[i].title)
    let count = 0
    for (const i of [...list.filter(had), ...(pace > .9 || (steady % 6 && !calm) ? [] : list.filter(i => !had(i)))]) {
      if (count >= limit) break
      const text = ix.nodes[i].title; if (shown.has(text) || text.length > 34) continue
      const p = project(...spot(i)); if (!p || p[0] < left || p[0] > W || p[1] < 0 || p[1] > H) continue
      const a = haze(p[2]); if (a < (had(i) ? .25 : .4)) continue
      if (want(text, p, spot(i), { size: 14, weight: close ? 500 : 400, fill: css(soft), a: a * (threads.length && !close ? .9 : 1), gap: sizeOf(links[i]) * FOV * H / 2 / p[2] + 5, slots: BESIDE, rank: 2 })) { count++; shown.add(text) }
    }

    fading = false
    const k = calm ? 1 : 1 - Math.exp(-dt * 9)
    for (const [key, t] of tags) {
      const to = t.on ? 1 : 0, p = project(...t.at)
      if (!t.seen) t.held = 0
      t.a = calm ? to : mix(t.a, to, 1 - Math.exp(-dt * (t.on ? 7 : 9)))
      if (!p || (!t.seen && t.a < .02)) { tags.delete(key); continue }
      t.size = mix(t.size, t.want, k); t.ox = mix(t.ox, t.x, k); t.oy = mix(t.oy, t.y, k)
      if (Math.abs(to - t.a) > .01 || (t.seen && !t.on)) fading = true
      if (t.a < .02) continue
      const x = p[0] + t.ox, y = p[1] + t.oy
      pen.font = `${t.weight} ${t.size.toFixed(2)}px ${font}`; pen.globalAlpha = t.a * t.to
      if (t.outline) { pen.strokeStyle = bgText; pen.lineWidth = 5; pen.strokeText(t.text, x, y) }
      pen.fillStyle = t.fill; pen.fillText(t.text, x, y)
    }
    if (shownPoint >= 0 || star >= 0) { const p = project(...pointed()); if (p) { pen.globalAlpha = 1; pen.beginPath(); pen.arc(p[0], p[1], 9, 0, 7); pen.strokeStyle = css(ink); pen.lineWidth = 2.5; pen.stroke() } }
    pen.globalAlpha = 1
  }
  /** Where the stops of a case hang: at their own points, but never so close that one hides another. */
  function apart(paths) {
    const P = new Map(paths.flat().map(i => [i, spot(i)])), all = [...P.keys()], GAP = .62
    for (let round = 0; round < 40; round++) for (let i = 0; i < all.length; i++) for (let j = 0; j < i; j++) {
      const a = P.get(all[i]), b = P.get(all[j]), d = a.map((v, k) => v - b[k]), l = Math.hypot(...d)
      if (l >= GAP) continue
      const by = (GAP - l) / 2 / (l || 1), away = l > .01 ? d : [0, 1, 0]
      away.forEach((v, k) => { a[k] += v * by; b[k] -= v * by })
    }
    return P
  }
  let floorAt = [], font = 'sans-serif', around = [], centre = -1
  const letGo = () => { if (meshes.around) ghosts.push(meshes.around); meshes.around = null; around = []; centre = -1 }
  /** Mark what the stop being visited is joined to. The last stop's lines fade as the next one's appear. */
  function neighbours(near) {
    const t = near > .05 ? threads[ride.t] : null, k = t ? Math.round(clamp(ride.s.x, 0, t.nodes.length - 1)) : 0, i = t ? t.nodes[k] : -1
    if (i === centre) return
    letGo(); centre = i
    if (i < 0) return
    const joined = [...ix.out[i], ...ix.in[i]].map(e => ix.edges[e]), others = [...new Set(joined.map(e => (e.from === i ? e.to : e.from)))]
    meshes.around = { a: 0, lines: mesh(joined.flatMap(e => [...t.at[k], ...spot(e.from === i ? e.to : e.from)]), [['p', 3]]), dots: mesh(others.flatMap(j => [...spot(j), sizeOf(links[j])]), [['p', 3], ['size', 1]]) }
    around = others.sort((a, b) => links[b] - links[a]).slice(0, 18)
  }

  function xOf(year) {
    let lo = 0, hi = floorAt.length - 1
    while (lo < hi) { const mid = (lo + hi) >> 1; floorAt[mid].year < year ? lo = mid + 1 : hi = mid }
    return floorAt[lo]?.x ?? 0
  }

  // ---- Pointer: drag to look around, point or tap to see what something is ----
  function nearest(px, py, reach) {
    let best = -1, d = reach * reach
    const [ex, ey, ez] = eye, [fx, fy, fz] = ahead, [rx, , rz] = right, [ux, uy, uz] = up, by = FOV * H / 2, cx = (1 + cam.ox.x) * W / 2, cy = (1 - cam.oy.x) * H / 2
    for (let i = 0, k = 0; i < links.length; i++, k += 3) {
      const a = at[k] - ex, b = at[k + 1] - ey, c = at[k + 2] - ez, z = a * fx + b * fy + c * fz; if (z < .1) continue
      const x = cx + (a * rx + c * rz) * by / z - px, y = cy - (a * ux + b * uy + c * uz) * by / z - py, e = x * x + y * y
      if (e < d && haze(z) > .25) { d = e; best = i }
    }
    return best
  }
  /** The same among everything outside the graph. Looked for only when the pointer rests, as there are hundreds of thousands. */
  function nearestStar(px, py, reach) {
    if (!dust) return -1
    let best = -1, d = reach * reach
    const [ex, ey, ez] = eye, [fx, fy, fz] = ahead, [rx, , rz] = right, [ux, uy, uz] = up, by = FOV * H / 2, cx = (1 + cam.ox.x) * W / 2, cy = (1 - cam.oy.x) * H / 2, part = 8 / 32767
    for (let i = 0, k = 0, n = dust.length / 3 * few; i < n; i++, k += 3) {
      const a = dust[k] * part - ex, b = dust[k + 1] * part - ey, c = dust[k + 2] * part - ez, z = a * fx + b * fy + c * fz; if (z < .3) continue
      const x = cx + (a * rx + c * rz) * by / z - px, y = cy - (a * ux + b * uy + c * uz) * by / z - py, e = x * x + y * y
      if (e < d && haze(z) > .3) { d = e; best = i }
    }
    return best
  }
  const mouse = { x: 0, y: 0 }
  let star = -1, rest = 0
  const pointed = () => (star >= 0 ? [0, 1, 2].map(d => dust[star * 3 + d] * 8 / 32767) : spot(shownPoint))
  function tellStar(k, pinned) { shownPoint = -1; star = k; const p = k >= 0 ? project(...pointed()) : null; if (p) onStar?.(k, p[0], p[1], pinned); else star = -1; wake() }
  const tell = (i, pinned) => { star = -1; clearTimeout(rest); const p = i >= 0 ? project(...spot(i)) : null; shownPoint = p ? i : -1; if (!p) hover = -1; onPoint(shownPoint, p?.[0] ?? 0, p?.[1] ?? 0, pinned) }
  /** Once a frame at most, however fast the mouse reports. */
  function hoverAt() { const i = nearest(mouse.x, mouse.y, 15); canvas.style.cursor = i >= 0 ? 'pointer' : 'grab'; if (i !== hover || star >= 0) { hover = i; tell(i, false) }
    clearTimeout(rest); if (i < 0) rest = setTimeout(() => { const k = nearestStar(mouse.x, mouse.y, 9); if (k >= 0) tellStar(k, false) }, 110) }
  canvas.addEventListener('pointerdown', e => { grip = { x: e.clientX, y: e.clientY, moved: false, t: e.timeStamp }; turn.vy = turn.vp = 0; if (e.pointerType === 'mouse') canvas.setPointerCapture(e.pointerId) })
  canvas.addEventListener('pointermove', e => {
    if (grip) {
      const dx = e.clientX - grip.x, dy = e.clientY - grip.y
      if (!grip.moved && Math.hypot(dx, dy) < 6) return
      if (!grip.moved) tell(-1, true)
      const by = -dx * .0045, bp = e.pointerType === 'mouse' ? dy * .0035 : 0, dt = Math.max(4, e.timeStamp - grip.t) / 1000
      turn.yaw += by; turn.pitch = clamp(turn.pitch + bp, -.9, .9)
      turn.vy = mix(turn.vy, clamp(by / dt, -3, 3), .35); turn.vp = mix(turn.vp, clamp(bp / dt, -2, 2), .35)
      grip = { x: e.clientX, y: e.clientY, moved: true, t: e.timeStamp }; return
    }
    if (e.pointerType === 'mouse' && ix) { mouse.x = e.clientX; mouse.y = e.clientY; seek = true }
  })
  canvas.addEventListener('pointerup', e => { if (grip && !grip.moved && ix) { const i = nearest(e.clientX, e.clientY, e.pointerType === 'mouse' ? 15 : 26), k = i < 0 ? nearestStar(e.clientX, e.clientY, 20) : -1; k < 0 ? tell(i, true) : tellStar(k, true) } else if (grip && e.timeStamp - grip.t > 80) turn.vy = turn.vp = 0; grip = null; wake() })
  canvas.addEventListener('pointercancel', () => { grip = null; wake() })
  canvas.addEventListener('pointerleave', () => { seek = false; clearTimeout(rest); if (hover >= 0 || star >= 0) { tell(-1, false); wake() } })
  // A plain wheel travels. Pinching a trackpad, or holding Ctrl, zooms.
  canvas.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); turn.zoom = clamp(turn.zoom * Math.exp(e.deltaY * .008), .35, 2.6); wake() } }, { passive: false })
  addEventListener('pointermove', wake, { passive: true })

  // ---- Size and colours ----
  function readColours() {
    const v = k => { probe.style.color = `var(${k})`; return getComputedStyle(probe).color.match(/[\d.]+/g).slice(0, 3).map(Number) }
    const bg = v('--bg'), dark = bg[0] < 128
    colour = { bg, ink: v('--ink'), soft: v('--soft'), thread: v('--thread'), hot: dark ? [255, 226, 228] : [110, 0, 16], dark, bgText: `rgb(${bg.join(' ')})` }; font = getComputedStyle(canvas).fontFamily
  }
  const probe = document.createElement('i'); probe.style.display = 'none'; canvas.after(probe); readColours()
  new ResizeObserver(() => {
    W = canvas.clientWidth; H = canvas.clientHeight; const full = Math.min(2, devicePixelRatio); ratio = ready ? Math.min(ratio, full) : full; crisp = full
    fit(canvas, ratio); fit(words, crisp)
    best = null; quiet = performance.now(); cancelAnimationFrame(frame); last = 0; tick(performance.now()) // now, or the emptied canvases would flash
  }).observe(canvas)
  const recolour = () => { readColours(); wake() }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', recolour)
  new MutationObserver(recolour).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  document.fonts?.ready.then(() => { widths.clear(); readColours(); wake() })
  document.addEventListener('visibilitychange', wake)
  // The browser may take the graphics card away, after sleep for one. Everything is built again when it comes back.
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(frame); frame = 0 })
  canvas.addEventListener('webglcontextrestored', () => {
    compile(); ghosts = []; meshes = {}; centre = -1; if (!ix) return
    build(); for (const t of threads) t.mesh = band(t.points); for (const p of probes) p.mesh = band(curve(p.ends.map(locate))); wake()
  })

  /** Let go of the case on screen. It fades while the next one is drawn. */
  function clearThreads() {
    const reach = ease(drawn)
    for (const t of threads) { const n = t.nodes.length - 1; ghosts.push({ a: 1, thread: t.mesh, reach: reach * n + .0001, stops: t.nodes.map((_, k) => ({ at: t.points[k ? k * 45 - 1 : 0].p, end: k === n })).filter((_, k) => k <= reach * n) }) }
    for (const p of probes) p.state === 'held' ? ghosts.push({ a: 1, thread: p.mesh, reach: 9 }) : p.mesh.free()
    threads = []; probes = []
  }
  let came = 0
  function scatter() {
    if (!dust) return null
    const vao = gl.createVertexArray(), buffer = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, dust, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.SHORT, true, 6, 0)
    return { vao, count: dust.length / 3 }
  }
  /** The scenery: every concept, every link, and the line of time. */
  function build() {
    const n = links.length, dots = new Float32Array(n * 4), web = new Float32Array(ix.edges.length * 8)
    for (let i = 0; i < n; i++) { dots.set(at.subarray(i * 3, i * 3 + 3), i * 4); dots[i * 4 + 3] = sizeOf(links[i]) }
    ix.edges.forEach((e, k) => { web.set(at.subarray(e.from * 3, e.from * 3 + 3), k * 8); web[k * 8 + 3] = k; web.set(at.subarray(e.to * 3, e.to * 3 + 3), k * 8 + 4); web[k * 8 + 7] = k + .5 })
    const axis = [-LONG / 2, FLOOR, 0, LONG / 2, FLOOR, 0]
    for (const y of TICKS) axis.push(xOf(y), FLOOR, 0, xOf(y), FLOOR - .09, 0)
    meshes = { dots: mesh(dots, [['p', 3], ['size', 1]]), web: mesh(web, [['p', 3], ['side', 1]]), axis: mesh(axis, [['p', 3]]), around: null, dust: meshes.dust ?? scatter() }
  }
  return {
    setGraph(next) {
      letGo(); clearThreads(); for (const k of ['dots', 'web', 'axis']) meshes[k]?.free()
      const old = at, was = byTitle
      if (!ix) { ({ at, dated } = layout(next)); floorAt = dated.map(i => ({ x: at[i * 3], year: next.nodes[i].year })) }
      else { at = new Float32Array(next.nodes.length * 3); next.nodes.forEach((n, i) => { const j = was.get(n.title); if (j === undefined) at.set(locate(n), i * 3); else at.set(old.subarray(j * 3, j * 3 + 3), i * 3) }) }
      ix = next; byTitle = new Map(ix.nodes.map((n, i) => [n.title, i])); marks = []; hover = shownPoint = -1
      links = ix.nodes.map((_, i) => ix.out[i].length + ix.in[i].length); known = links.map((_, i) => i).sort((a, b) => links[b] - links[a]).slice(0, 700)
      build(); wake()
    },
    /** Hang up a case. With no thread, only mark its two ends. @param {{ nodes: number[], leaps: number[] }[]} next @param {{ title: string, year: number|null }[]} [ends] */
    show(next, ends = []) {
      letGo(); clearThreads()
      const P = apart(next.map(t => t.nodes))
      threads = next.map(t => { const at = t.nodes.map(i => P.get(i)), points = curve(at, t.leaps, t.leads); return { ...t, at, points, mesh: band(points) } })
      trip = null; Object.assign(ride, { t: 0, s: { x: 0, v: 0 }, near: { x: 0, v: 0 } })
      cam.yaw.x += turn.yaw; cam.pitch.x += turn.pitch; Object.assign(turn, { yaw: 0, pitch: 0, zoom: 1, vy: 0, vp: 0 })
      marks = ends; drawn = 0; best = null; firm = ready ? 2.4 : 10; wake()
    },
    fitBetween(top, bottom) { if (top === room[0] && bottom === room[1]) return; room = [top, bottom]; best = null; wake() },
    /** Everything outside the graph, as x, y and z in 16 bits each, best known first. */
    setDust(points) { dust = points; if (ix) { meshes.dust = scatter(); wake() } },
    /** Go to a place on a thread: s counts stops from its start, near runs from 0 (the whole case) to 1 (beside the thread). */
    travel(next) { trip = next; low = next?.low || 1; wake() },
    /** Show a link being checked. The same key again changes its state: 'open', 'held' or 'torn'. */
    probe(key, ends, state) {
      const there = probes.find(p => p.key === key)
      if (there) { if (there.state !== state) { there.state = state; there.since = performance.now() } }
      else { probes.push({ key, ends, state, since: performance.now(), mesh: band(curve(ends.map(locate))) }); best = null; firm = Math.min(firm, 3) }
      wake()
    },
  }
}
