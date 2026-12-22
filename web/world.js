// The whole graph as one ball of thread. Its core is the oldest thing we know of and its surface is today, so causes lie
// further in than what came of them, and threads wind outward. The case on screen is the red thread in it. The camera travels along
// that thread as the page scrolls, with the past below and the future above. Point at anything and its own threads light up where
// it is: what it led to in red, outward, and what it came from in ink, inward. At each stop of the case, threads leave the ball and
// weave a picture of the thing. When the last has been read, the whole thread lights up in the ball.
// Everything shown here is also in the text, so the canvases are hidden from screen readers.
import { yearText } from './search.js'
import { between, layout, R, radius, unwind, wind, WIND } from './ball.js'
import { BufferAttribute, BufferGeometry, Color, DataTexture, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, Matrix4, Mesh, PerspectiveCamera, Points, Quaternion, RawShaderMaterial, RedFormat, Scene, Vector3, WebGLRenderer } from './vendor/three.js'

/** When the text goes beside the scene and not below it: wide windows, and phones held sideways. */
export const BESIDE_IT = '(min-width: 900px), (min-width: 640px) and (max-height: 520px)'
const NEAR = .05, FOV = 1.55, STEPS = 44, BENDS = 14 // near plane, focal length, points along a link of the case and along any other
const calmer = matchMedia('(prefers-reduced-motion: reduce)'), still = () => calmer.matches
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t) }
const noise = (i, salt) => (Math.imul(i + salt, 2654435761) >>> 0) / 2 ** 32
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l) }, plus = (a, b, k = 1) => a.map((v, d) => v + b[d] * k)

/** Years with a ring of their own, the most useful first. */
const TICKS = [1900, 1000, 1, 1500, 1800, 2000, 1950, -1000, 1700, 1970, 1600, 500, 1850, 1400, 1930, 1990, 1200, 1980, 1920, 1940, 1960, 1750, 2010, 1910, 1880, 1860, 1830, 1650, 1300]

const SEEN = `precision highp float;
uniform mat4 viewMatrix, projectionMatrix; uniform vec2 view; uniform float focus, grown, full, night, hub; uniform vec3 sun;
const float R = ${R.toFixed(1)}, WIND = ${WIND.toFixed(2)};
vec3 wound(vec3 p) { float a = WIND * length(p) / R, c = cos(a), s = sin(a); return vec3(p.x * c + p.z * s, p.y, p.z * c - p.x * s); }
vec3 seen(vec3 p) { vec3 v = (viewMatrix * vec4(p, 1.)).xyz; v.z = -v.z; return v; }
vec4 place(vec3 v) { return projectionMatrix * vec4(v.xy, -v.z, 1.); }
float air(float z) { float far = max(0., z - focus) / (focus * .34 + 1.7); return exp(-far * far) * smoothstep(focus * .14, focus * .42, z); }
float size(float z) { return ${FOV} * view.y * .5 / max(z, .05); }
// Seen whole, the ball is a solid thing: crisp in front, faint behind, and lit from one side. On white the shade is drawn, in the dark the light is.
float globe(vec3 p, float z) { float front = 1. - smoothstep(-.75, .55, (z - hub) / R), l = dot(normalize(p + 1e-5), sun) * .5 + .5;
  return mix(1., mix(.07, 1.3, front) * mix(1.75 - 1.5 * l, .22 + 1.5 * l * l, night), full); }
`
const FRAGMENT = `precision highp float; uniform vec3 ink, thread; uniform float alpha, held; uniform vec4 hole; out vec4 o;
// Nothing runs across a picture while it hangs there. hole is its middle and half its size, held how much of it is woven.
float clearing() { vec2 d = hole.zw - abs(gl_FragCoord.xy - hole.xy); float e = max(12., hole.w * .12); return 1. - held * smoothstep(-e, e * .6, min(d.x, d.y)); }
`
const SHADERS = {
  // Every concept in the graph. `lit` is how brightly, how late and how red it shows because of what is being pointed at; `was` the same for what was before.
  dots: [SEEN + `in vec3 p; in float wide; in vec3 lit; in vec2 was; uniform float wave, gone; out float soft, a, red, on;
void main() { vec3 q = wound(p), v = seen(q); gl_Position = place(v); on = lit.x * smoothstep(0., .25, wave - lit.y); float off = was.x * gone; red = on > off ? lit.z : was.y; on = max(on, off);
  float px = size(v.z), blur = abs(1. / max(v.z, .1) - 1. / focus) * view.y * .009, r = min(max(1.1, wide * (1. + on * .5) * px), view.y * .011); // out of focus, a point is larger and fainter
  gl_PointSize = min(2. * (r + blur) + 2., 160.); soft = (blur + 1.) / (r + blur + 1.); a = air(v.z) * r * r / ((r + blur) * (r + blur)); a = max(a, .1 * air(v.z)) * step(length(p), grown) * mix(globe(q, v.z) * mix(.4, 1.5, smoothstep(.012, .04, wide)), 1., on); // what has a story to tell is easier to see
  if (a < .004) gl_Position = vec4(2., 2., 2., 1.); }`,
  FRAGMENT + `in float soft, a, red, on; void main() { float d = length(gl_PointCoord - .5) * 2.; o = vec4(mix(ink, thread, red * on), mix(alpha, 1., on) * a * (1. - smoothstep(1. - soft, 1., d)) * clearing()); }`],
  // Everything else Wikipedia says caused or was caused by something. Fainter and smaller the less it is known.
  dust: [SEEN + `in vec3 p; uniform float born, count; out float a;
void main() { vec3 q = p * 8., v = seen(q * mix(.86, 1., born)); gl_Position = place(v); float rank = float(gl_VertexID) / count, px = size(v.z), r = mix(.0085, .0032, sqrt(rank)) * px, least = .62 * view.y / 900.;
  a = air(v.z) * mix(1.25, .42, pow(rank, .3)) * min(1., r * r / (least * least)) * smoothstep(.15, .9, v.z) * step(length(q), grown) * globe(q, v.z); r = clamp(r, least, 5.); gl_PointSize = 2. * r + 1.; if (a < .02) gl_Position = vec4(2., 2., 2., 1.); }`,
  FRAGMENT + `in float a; void main() { float d = length(gl_PointCoord - .5) * 2.; o = vec4(ink, alpha * a * (1. - smoothstep(.45, 1., d)) * clearing()); }`],
  // Every link, as a band that winds round the ball from its cause out to its effect.
  links: [SEEN + `in vec2 uv; in vec3 a, b; in float seed; in vec3 lit; in vec2 was; uniform float wave, gone, only; out float shade, side, w, u, r, on, red; flat out float key;
vec3 at(float t) { float la = length(a), lb = length(b); vec3 p = a / la, q = b / lb; float g = acos(clamp(dot(p, q), -1., 1.)), s = sin(g);
  vec3 d = s < .01 ? mix(p, q, t) : (sin((1. - t) * g) * p + sin(t * g) * q) / s; return wound(d * mix(la, lb, t * t * (3. - 2. * t))); }
void main() { u = uv.x; vec3 p = at(u), v = seen(p), n = seen(at(u + (u < .5 ? .02 : -.02))); r = length(p); v.z = max(v.z, ${NEAR}); n.z = max(n.z, ${NEAR}); vec4 c = place(v), e = place(n);
  vec2 dir = normalize((e.xy / e.w - c.xy / c.w) * view + 1e-6);
  on = lit.x * smoothstep(0., .3, (wave - lit.y) * 1.6 - u); float off = was.x * gone; red = on > off ? lit.z : was.y; on = max(on, off); shade = air(v.z) * mix(globe(p, v.z), 1., on * .85); key = seed;
  w = mix(.42, 1.15, on) * view.y / 900. * clamp(focus / v.z, .7, 2.) + .18; side = uv.y * (w + 1.); c.xy += vec2(-dir.y, dir.x) * side / view * 2. * c.w; gl_Position = (on > .004) == (only > .5) ? c : vec4(2., 2., 2., 1.); }`,
  FRAGMENT + `in float shade, side, w, u, r, on, red; flat in float key; uniform float beat, flow, grown;
void main() { if (r > grown) discard;
  // Now and then a light runs along a link, from cause to effect. While the ball is being wound, its end glows.
  float turn = beat * .21 + fract(key * .61803), t = fract(turn) * 7., go = step(.93, fract(sin(key * 12.9898 + floor(turn) * 78.233) * 43758.5453)), d = t - u, run = flow * go * exp(-max(d, 0.) * 7.) * smoothstep(-.02, 0., d), end = smoothstep(.45, 0., grown - r);
  float hot = max(run * .8, end * .7), k = max(red * on, hot); o = vec4(mix(ink, thread, k), shade * max(mix(alpha, 1., on), hot) * clamp(w + .5 - abs(side), 0., 1.) * mix(1., clearing(), .94)); }`],
  // The thread of the case: a flat band that always faces the camera. t runs 0 to 1 along each link, k numbers the links.
  thread: [SEEN + `in vec3 p, along; in float side; in vec2 tk; in float leap; uniform float thick, glow; out float s, w, dash, a; out vec2 at;
void main() { vec3 v = seen(p), n = seen(p + along * .01); v.z = max(v.z, ${NEAR}); n.z = max(n.z, ${NEAR}); vec4 c = place(v), e = place(n);
  vec2 dir = normalize((e.xy / e.w - c.xy / c.w) * view + 1e-6);
  w = clamp(thick * size(v.z), (1.6 * step(.004, thick) + .7) * view.y / 900. * step(.004, thick) + .7 * step(thick, .004), 15. * view.y / 1600. + 6.) * (leap > 1.5 ? .55 : 1.) * (1. + glow * 5.);
  c.xy += vec2(-dir.y, dir.x) * side * (w + 1.) / view * 2. * c.w; gl_Position = c; s = side * (w + 1.); at = tk; dash = leap; float far = max(0., v.z - focus) / (focus * .5 + 2.6); a = smoothstep(.1, .5, v.z) * mix(1., exp(-far * far), .55); }`,
  FRAGMENT + `in float s, w, dash, a; in vec2 at; uniform vec3 hue, hot; uniform vec2 drawn; uniform float torn, beat, pulse, glow, way;
void main() { float u = at.x + at.y; if (u > drawn.x) discard; if (dash > 1.5 ? fract(at.x * 30.) > .5 : dash > .5 && fract(at.x * 14.) > .52) discard;
  if (torn > 0. && abs(at.x - .5) < torn * .5) discard;
  float lag = mod(beat - u * way, 2.), lit = pulse * max(exp(-lag * 5.), exp((lag - 2.) * 30.)) * (u > drawn.y ? .4 : 1.); // a pulse runs from cause to effect, which is towards the start of a thread that was followed back
  float edge = abs(s) / (w + 1.), shape = glow > 0. ? exp(-edge * edge * 5.) * (1. - edge) * (.6 + lit) : clamp(w + .5 - abs(s), 0., 1.);
  o = vec4(mix(hue, hot, glow > 0. ? lit * .3 : lit), alpha * a * shape * (u > drawn.y ? .32 * clearing() : 1.)); }`],
  // A picture of a stop, woven of threads that come out of the ball: each runs across the picture and is as thick as the picture is dark there.
  weave: [SEEN + `in vec2 us; uniform vec3 mid, rx, ry, rz; uniform float woven, rows, turned; uniform sampler2D pic; out float side, pitch, u, v, loose, a;
float tone(vec2 p) { float l = textureLod(pic, vec2(p.x, 1. - p.y), 4.).r; // the broad shapes only, or every thread would tremble
  return turned > .5 ? l : 1. - l; }
vec3 spun(vec3 d, vec3 axis, float a) { return d * cos(a) + cross(axis, d) * sin(a) + axis * dot(axis, d) * (1. - cos(a)); }
vec3 at(float x, float y, float seed, float t) {
  float over = max(0., abs(x - .5) - .5), l = tone(clamp(vec2(x, y), 0., 1.));
  vec3 flush = mid + rx * (x * 2. - 1.) + ry * (y * 2. - 1.) + rz * (l * .07 - .03) * step(over, 0.) - rz * over * over * 9. + ry * (seed - .5) * over * 5.;
  // Unwoven, it is one more thread on the ball, wound round it past this place.
  vec3 d = normalize(mid), axis = normalize(cross(d, vec3(sin(seed * 40.), cos(seed * 23.), sin(seed * 71.)) + 1e-3)); float far = length(mid) * (.72 + .42 * fract(seed * 7.3));
  return mix(spun(d, axis, (x - .5) * 2.6 + (seed - .5)) * far, flush, t); }
void main() { u = us.x; v = (float(gl_InstanceID) + .5) / rows; float seed = fract(sin(v * 91.7 + .3) * 437.585), t = smoothstep(0., 1., clamp(woven * 1.8 - seed * .8, 0., 1.)); loose = 1. - t;
  vec3 p = seen(at(u, v, seed, t)), n = seen(at(u + .012, v, seed, t)); p.z = max(p.z, ${NEAR}); n.z = max(n.z, ${NEAR}); vec4 c = place(p), e = place(n); vec2 dir = normalize((e.xy / e.w - c.xy / c.w) * view + 1e-6);
  pitch = 2. * length(ry) / rows * size(p.z); float w = max(1., pitch * .5) + 1.; side = us.y * w; c.xy += vec2(-dir.y, dir.x) * side / view * 2. * c.w; gl_Position = c;
  a = smoothstep(.15, .6, p.z) * smoothstep(0., .25, woven) * (1. - smoothstep(0., .34, max(0., abs(u - .5) - .5))) * mix(1., .5, loose); }`,
  FRAGMENT + `in float side, pitch, u, v, loose, a; uniform sampler2D pic; uniform float turned; uniform vec3 paper;
void main() { float l = texture(pic, vec2(u, 1. - v)).r, k = turned > .5 ? l : 1. - l, seed = fract(sin(v * 57.3) * 91.7), in_ = smoothstep(0., .05, u - seed * .03) * smoothstep(0., .05, 1. - seed * .03 - u) * smoothstep(0., .02, v) * smoothstep(0., .02, 1. - v);
  float th = mix(.45, pitch * .5 * mix(.07, 1., pow(k, 1.15)), in_ * (1. - loose)); o = vec4(ink, alpha * a * clamp(th + .5 - abs(side), 0., 1.)); }`],
}

/** One step of a spring that never overshoots, exact for any frame length. `s` holds x and v. */
function spring(s, to, w, dt) { const d = s.x - to, t = (s.v + w * d) * dt, e = Math.exp(-w * dt); s.v = (s.v - w * t) * e; s.x = to + (d + t) * e }
const ease = t => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
const AXES = ['x', 'y', 'z', 'dist', 'ox', 'oy']
/** Where a name can sit beside its point: above, below, right, left, and then the corners: upper right, upper left, lower right, lower left. */
const SLOTS = [(w, h, g) => [-w / 2, -g], (w, h, g) => [-w / 2, g + h * .8], (w, h, g) => [g, h * .33], (w, h, g) => [-g - w, h * .33],
  (w, h, g) => [g * .6, -g * .6], (w, h, g) => [-g * .6 - w, -g * .6], (w, h, g) => [g * .6, g * .6 + h * .8], (w, h, g) => [-g * .6 - w, g * .6 + h * .8]], BESIDE = SLOTS.slice(2, 4)
const sizeOf = links => .006 + Math.sqrt(links) * .0044, SUB = 14
/** The turn of a camera that looks along f with u up. */
function facing(f, u) {
  const z = unit(f).map(v => -v); let x = cross(u, z); if (Math.hypot(...x) < 1e-4) x = cross([.3, 1, .2], z); x = unit(x)
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(...x), new Vector3(...cross(z, x)), new Vector3(...z)))
}

/**
 * @param {HTMLCanvasElement} canvas @param {HTMLCanvasElement} words names and dates, drawn over it
 * @param {{ onPoint: (node: number, x: number, y: number, pinned: boolean) => void, onStar?: (k: number, x: number, y: number, pinned: boolean) => void, onMove?: (x: number, y: number) => void }} events
 *   onStar tells of a point outside the graph, by its place in what setDust was given.
 *   onPoint gives -1 when nothing is under the pointer. onMove follows the point being shown while the camera moves.
 */
export function createWorld(canvas, words, { onPoint, onMove, onStar }) {
  const none = () => {}, pen = words.getContext('2d')
  let gl
  try { gl = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' }) }
  catch { return { setGraph: none, show: none, travel: none, probe: none, fitBetween: none, setDust: none, select: none, finish: none, hang: none, film: none, pull: none, tug: none, snap: () => false } } // the text tells the whole story without it
  gl.outputColorSpace = LinearSRGBColorSpace // our shaders give the colours as they should appear
  const scene = new Scene(), lens = new PerspectiveCamera()
  /** What every shader knows. */
  const all = Object.fromEntries(Object.entries({ view: [1, 1], focus: 9, grown: 0, ink: [0, 0, 0], thread: [1, 0, 0], beat: 0, wave: 0, gone: 0, hot: [1, 1, 1], full: 1, night: 0, hub: 13, sun: [0, 1, 0], hole: [0, 0, 1, 1], held: 0 }).map(([k, value]) => [k, { value }]))
  const material = (name, own = {}) => { const [vertexShader, fragmentShader] = SHADERS[name]; return new RawShaderMaterial({ glslVersion: GLSL3, vertexShader, fragmentShader, uniforms: { ...all, alpha: { value: 1 }, ...Object.fromEntries(Object.entries(own).map(([k, value]) => [k, { value }])) }, transparent: true, depthTest: false, depthWrite: false, side: 2 }) }
  const inks = { dots: material('dots'), dust: material('dust', { born: 0, count: 1 }), links: material('links', { flow: 1, only: 0 }), lit: material('links', { flow: 1, only: 1 }) }
  const band = () => material('thread', { hue: [1, 0, 0], drawn: [0, 99], torn: 0, pulse: 0, glow: 0, way: 1, thick: .021 })
  const loom = () => material('weave', { mid: [0, 0, 1], rx: [1, 0, 0], ry: [0, 1, 0], rz: [0, 0, 1], woven: 0, rows: 90, turned: 0, pic: null })
  function add(thing, order) { thing.frustumCulled = false; thing.renderOrder = order; thing.matrixAutoUpdate = false; scene.add(thing); return thing }
  const drop = thing => { if (!thing) return; scene.remove(thing); thing.geometry.dispose(); if (!Object.values(inks).includes(thing.material)) thing.material.dispose() }
  const fit = (c, by) => { const w = Math.round(canvas.clientWidth * by), h = Math.round(canvas.clientHeight * by); if (c.width !== w || c.height !== h) { c.width = w; c.height = h } }
  const fitScene = () => { gl.setPixelRatio(ratio); gl.setSize(W, H, false) }
  // Compiling can take most of a second on Windows. It goes on in the background, and drawing starts when it's done.
  let compiled = false
  function compile() {
    const g = new BufferGeometry().setAttribute('p', new BufferAttribute(new Float32Array(9), 3)), trial = new Scene()
    for (const m of [...Object.values(inks), band(), loom()]) trial.add(new Mesh(g, m))
    gl.compileAsync(trial, lens).then(async () => {
      // The first time each is drawn, the card is handed all it needs, which holds a slow phone up for a third of a second. So one at a time.
      const pause = () => globalThis.scheduler?.yield?.() ?? new Promise(r => setTimeout(r))
      for (const one of trial.children) { one.frustumCulled = false; const alone = new Scene(); alone.children.push(one); await pause(); gl.render(alone, lens) }
      g.dispose(); compiled = true; warm()
    })
  }

  /** The same for the graph itself, once there is one. */
  async function warm() {
    if (!compiled || !web) return wake()
    for (const one of [dots, web]) { const others = scene.children.filter(c => c !== one && c.visible); for (const c of others) c.visible = false; one.geometry.setDrawRange(0, 0); gl.render(scene, lens); one.geometry.setDrawRange(0, Infinity); for (const c of others) c.visible = true; await (globalThis.scheduler?.yield?.() ?? new Promise(r => setTimeout(r))) }
    wake()
  }

  let ix, home = new Float32Array(), at = new Float32Array(), dated = [], links = [], known = [], threads = [], marks = [], probes = []
  /** What is on its way out: threads of the last case. */
  let ghosts = [], dots = null, web = null, over = null, cloud = null, dust = null, few = 1
  let W = canvas.clientWidth, H = canvas.clientHeight, ratio = Math.min(2, devicePixelRatio), crisp = ratio, frame = 0, last = 0, colour = {}, trip = null, drawn = 1, quiet = performance.now(), sway = 0, beat = 0, born = 0, came = 0, slow = 12, steady = 0
  let shownPoint = -1, hover = -1, seek = false, grip = null, fading = false, best = null, font = 'sans-serif', floorAt = []
  const turn = { yaw: 0, pitch: 0, zoom: 1, vy: 0, vp: 0 }, cam = Object.fromEntries(AXES.map(k => [k, { x: 0, v: 0 }])), heading = [new Quaternion(), new Quaternion()]
  /** The place on the thread, eased, so that a notch of the wheel is a glide. */
  const ride = { t: 0, s: { x: 0, v: 0 }, near: { x: 0, v: 0 } }
  let firm = 10, ready = false, focus = 9, eye = [0, 0, 0], right = [1, 0, 0], up = [0, 1, 0], ahead = [0, 0, -1]
  // `home` is where things lie before the ball is wound, which is what the shaders take. `at` is where they are seen.
  const spot = i => [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]], root = i => [home[i * 3], home[i * 3 + 1], home[i * 3 + 2]]
  function hang(i, p) { p.forEach((v, d) => { home[i * 3 + d] = v }); wind(p).forEach((v, d) => { at[i * 3 + d] = v }) }
  /** While somebody pulls the thread themselves: what they can choose from, where it should end, and how cold it has gone. */
  let game = null, kept = null, whole = 0
  /** While several threads hang from one thing: which that is, and which of them is under the finger. */
  let fan = null
  let byTitle = new Map()
  const strays = new Map()
  /** Where something is, in the graph or not. Outside it, the date says how far out and the name says which way. */
  function locate({ title, year, at: own }) {
    const i = byTitle.get(title); if (i !== undefined) return spot(i)
    if (own) strays.set(title, own)
    if (!strays.has(title)) {
      let h = 7; for (const c of title) h = Math.imul(h ^ c.codePointAt(0), 16777619)
      const y = noise(h, 3) * 2 - 1, a = noise(h, 91) * Math.PI * 2, ring = Math.sqrt(1 - y * y), r = radius(typeof year === 'number' ? timeOf(year) : .3 + .5 * noise(h, 5))
      strays.set(title, wind([Math.cos(a) * ring * r, y * r, Math.sin(a) * ring * r]))
    }
    return strays.get(title)
  }
  const times = new Map()
  /** Asked for the same few years on every frame. */
  const timeOf = year => { let t = times.get(year); if (t === undefined) times.set(year, t = search(year)); return t }
  function search(year) {
    let lo = 0, hi = floorAt.length - 1
    while (lo < hi) { const mid = (lo + hi) >> 1; floorAt[mid].year < year ? lo = mid + 1 : hi = mid }
    return floorAt[lo]?.x ?? 0
  }

  // ---- The thread ----
  /** A smooth curve through the stops of a chain, which goes round the core and not through it. Points with a direction and a place along the chain. */
  function curve(P, leaps = [], leads = []) {
    const n = P.length, out = [], way = P.map(unit), far = P.map(p => Math.hypot(...p)), rise = far.map(v => [v])
    // Where consecutive stops are close and the next is far, full slopes would loop, so they are held to the link's own length.
    const slope = (V, i, len) => { const a = V[Math.max(0, i - 1)], b = V[Math.min(n - 1, i + 1)], m = a.map((v, d) => (b[d] - v) * (i === 0 || i === n - 1 ? .5 : .42)), f = Math.min(1, len * 1.1 / (Math.hypot(...m) + 1e-6)); return m.map(v => v * f) }
    for (let k = 0; k < n - 1; k++) {
      const a = way[k], b = way[k + 1], len = Math.hypot(...plus(b, a, -1)) + 1e-4, m0 = slope(way, k, len), m1 = slope(way, k + 1, len), loose = clamp((dot(a, b) + .7) / .7, 0, 1), step = Math.abs(far[k + 1] - far[k])
      const [r0] = slope(rise, k, step), [r1] = slope(rise, k + 1, step)
      for (let s = 0; s <= STEPS; s++) {
        const t = s / STEPS, t2 = t * t, t3 = t2 * t, h = [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, 3 * t2 - 2 * t3, t3 - t2]
        const free = unit(a.map((v, d) => h[0] * v + h[1] * m0[d] + h[2] * b[d] + h[3] * m1[d])), dir = loose < 1 ? unit(between(a, b, t).map((v, d) => mix(v, free[d], loose))) : free
        const r = h[0] * far[k] + h[1] * r0 + h[2] * far[k + 1] + h[3] * r1
        out.push({ p: dir.map(v => v * r), t, k, leap: leads.includes(k) ? 2 : leaps.includes(k) ? 1 : 0 })
      }
    }
    out.forEach((q, i) => { q.d = plus(out[q.t < 1 ? i + 1 : i].p, out[q.t ? i - 1 : i].p, -1) })
    return out
  }
  /** A band along a curve, with a wide soft one under it when `soft`. */
  function string(points, soft = false) {
    const n = points.length, p = new Float32Array(n * 6), along = new Float32Array(n * 6), side = new Float32Array(n * 2), tk = new Float32Array(n * 4), leap = new Float32Array(n * 2), index = []
    points.forEach((q, i) => {
      const d = unit(q.d)
      for (const j of [i * 2, i * 2 + 1]) { p.set(q.p, j * 3); along.set(d, j * 3); side[j] = j % 2 ? 1 : -1; tk[j * 2] = q.t; tk[j * 2 + 1] = q.k; leap[j] = q.leap }
      if (points[i + 1]?.k === q.k) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
    })
    const g = new BufferGeometry(); for (const [name, data, size] of [['p', p, 3], ['along', along, 3], ['side', side, 1], ['tk', tk, 2], ['leap', leap, 1]]) g.setAttribute(name, new BufferAttribute(data, size))
    g.setIndex(index)
    const mesh = add(new Mesh(g, band()), 6), glow = soft ? add(new Mesh(g, band()), 5) : null; if (glow) glow.material.uniforms.glow.value = 1
    return { mesh, set(props, haze = 0) { for (const m of [mesh, glow]) if (m) for (const [k, v] of Object.entries(props)) m.material.uniforms[k].value = m === glow && k === 'alpha' ? v * haze : v }, free() { drop(mesh); if (glow) { scene.remove(glow); glow.material.dispose() } } }
  }

  // ---- Camera ----
  const beside = matchMedia(BESIDE_IT), wide = () => beside.matches
  /** On a narrow screen, the stretch below the question where the ball is shown, in pixels from the top. */
  let room = [70, 700], coda = [70, 600], ended = 0, done = false, encore = 0
  /** Beside the thread, where the text begins, as a part of the height. */
  let low = 1
  /** The scene keeps above the text that rises over it, so that there is never an empty page between two things to look at. */
  const above = rest => low * .53 + (rest - low * .53) * smooth((low - .62) / .38)
  /** The part of the screen the text leaves free, in fractions of it: centre and half-size. */
  const free = whole => {
    if (cut) return cut
    if (!whole) return wide() ? { x: .71, y: .5, w: .27, h: .45 } : { x: .5, y: above(.53), w: .4, h: Math.min(.6, low) * .28 }
    if (chosen >= 0 && !wide()) return { x: .5, y: .4, w: .5, h: .32 }
    const t = smooth(ended), a = mix(room[0], coda[0], t), b = mix(room[1], coda[1], t), y = (a + b) / 2 / H
    // On a phone held sideways the ending's words stand beside the ball.
    if (wide() && H < 521 && done && chosen < 0) return { x: .75, y: .5, w: .24, h: .42 }
    return { x: chosen >= 0 ? .42 : .5, y: wide() ? y : above(y), w: .48, h: clamp((b - a) * .5 / H, .12, .48) }
  }
  /** Set while a picture or a clip is made, which have a shape of their own. */
  let cut = null
  const lay = box => ({ ox: box.x * 2 - 1, oy: 1 - box.y * 2 })
  /** How far back to stand for a ball this large to fit. */
  const back = (r, box) => { const s = Math.min(box.h * 2, box.w * 2 * W / H); return Math.sqrt((r * FOV / s) ** 2 + r * r) }
  /** The side of the ball where the stops are nearest us and furthest apart, turned so that the thread runs up and to the right. */
  function bestSide(P, was = null) {
    if (!P.length) return facing([-.35, -.38, -1], [0, 1, 0])
    let top = -Infinity, found
    for (let k = 0; k < 160; k++) {
      const y = 1 - (k + .5) / 80, a = k * 2.399963, ring = Math.sqrt(1 - y * y), f = [Math.cos(a) * ring, y, Math.sin(a) * ring], x = unit(cross(f, Math.abs(y) > .9 ? [1, 0, 0] : [0, 1, 0])), z = cross(x, f)
      const flat = P.map(p => [dot(p, x), dot(p, z), -dot(p, f)]); let gap = 1.6
      for (let i = 0; i < flat.length; i++) for (let j = 0; j < i; j++) gap = Math.min(gap, Math.hypot((flat[i][0] - flat[j][0]) * .75, flat[i][1] - flat[j][1]))
      const way = [flat.at(-1)[0] - flat[0][0], flat.at(-1)[1] - flat[0][1]], score = gap * 1.6 + .05 * Math.hypot(...way) + .16 * flat.reduce((s, q) => s + Math.min(q[2], 2), 0) / flat.length + (was ? .3 * dot(f, was) : 0)
      if (score > top) { top = score; const by = Math.atan2(way[1], way[0]) - (W > H ? .4 : .95); found = [f, plus(z.map(v => v * Math.cos(by)), x, -Math.sin(by))] }
    }
    return facing(...found)
  }
  /** Seen from the side, with the way out from the middle pointing up, and `toward` running to the right. */
  function fromSide(p, toward, tilt, was) {
    const u = unit(p); let across = plus(toward, u, -dot(toward, u)); if (Math.hypot(...across) < .2) across = cross(u, [.4, .2, 1])
    let f = unit(cross(u, across)); if (was && dot(f, was) < -.35) f = f.map(v => -v)
    return { f, q: facing(plus(f.map(v => v * Math.cos(tilt)), u, -Math.sin(tilt)), u) }
  }
  function pose() {
    const box = free(true), stops = game ? game.spots : threads.length ? threads.flatMap(t => t.at) : marks.map(locate), q = best ??= fan?.side ?? bestSide(stops, game?.was), whole = { x: 0, y: 0, z: 0, dist: back(R * 1.02, box), q, ...lay(box) }
    if ((threads.length || game) && chosen < 0) {
      // Come as close as the case allows, so that its thread fills the room there is and the ball runs on past the edges.
      const [x, y, z] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(v => axis.set(...v).applyQuaternion(q).toArray()), flat = stops.map(p => [dot(p, x), dot(p, y), dot(p, z)]), side = k => { const v = flat.map(p => p[k]); return (Math.min(...v) + Math.max(...v)) / 2 }
      const cx = side(0) * .75, cy = side(1) * .75, need = Math.max(...flat.map(([a, b, c]) => c + Math.max(Math.abs(a - cx) * FOV * H / W / (box.w * 1.62), (Math.abs(b - cy) + .25) * FOV / (box.h * 1.7))))
      const near = clamp(need, whole.dist * (wide() ? .6 : .74), whole.dist * 1.02), part = clamp((whole.dist - near) / (whole.dist * .2), 0, 1)
      Object.assign(whole, { dist: near }, Object.fromEntries(['x', 'y', 'z'].map((k, d) => [k, (x[d] * cx + y[d] * cy) * part])))
    }
    if (chosen >= 0) {
      // What was picked stays where it is in the ball. The camera comes round to its side, its past below it and its future above.
      const p = spot(chosen), mid = p.map(v => v * .22)
      return { x: mid[0], y: mid[1], z: mid[2], dist: back(R * .94, box), q: side ??= fromSide(p, right, .62).q, ...lay(box) }
    }
    const t = threads[ride.t], b = smooth(ride.near.x)
    if (!t || b < 1e-4) return whole
    // Along the thread: the past below, the future above, and a gentle swing from one stop to the next.
    const n = t.nodes.length - 1, s = clamp(ride.s.x, 0, n), k = Math.min(n - 1, Math.floor(s)), u = s - k, m = Math.min(STEPS - 1, Math.floor(u * STEPS)), f = u * STEPS - m
    const p = t.points[k * (STEPS + 1) + m].p, r = t.points[k * (STEPS + 1) + m + 1].p, e = smooth(u)
    const span = j => { const i = clamp(j, 0, n - 1); return clamp(Math.hypot(...plus(t.at[i + 1], t.at[i], -1)) * .8, 1.7, 3.2) }
    // Where there is a picture, look at that and not at the knot it hangs from.
    const lean = [0, 1, 2].map(d => (t.lean[k]?.[d] ?? 0) * (1 - e) + (t.lean[k + 1]?.[d] ?? 0) * e)
    const close = { x: mix(p[0], r[0], f) + lean[0], y: mix(p[1], r[1], f) + lean[1], z: mix(p[2], r[2], f) + lean[2], dist: mix(t.far[k] = span(k), t.far[k + 1] = span(k + 1), e) + 1.5 * Math.sin(Math.PI * u) ** 2, ...lay(free()) }
    return { ...Object.fromEntries(AXES.map(key => [key, key === 'dist' ? Math.exp(mix(Math.log(whole.dist), Math.log(close.dist), b)) : mix(whole[key], close[key], b)])), q: whole.q.clone().slerp(t.sides[k].clone().slerp(t.sides[k + 1], e), b) }
  }

  // ---- What is lit: the threads of whatever is picked, pointed at, or being visited ----
  let chosen = -1, side = null, wave = 9, gone = 0, lit = '', around = [], reach = null, veil = 0 // how far the case has stepped back for what was picked
  function relight(near) {
    const t = near > .05 ? threads[ride.t] : null, stop = t ? t.nodes[Math.round(clamp(ride.s.x, 0, t.nodes.length - 1))] : -1
    const how = chosen >= 0 ? 'all' : hover >= 0 ? 'near' : 'stop', i = game ? -1 : { all: chosen, near: hover, stop }[how], key = `${how} ${i}`
    if (key === lit || !web) return
    lit = key
    for (const g of [web, dots]) {
      const now = g.geometry.attributes.lit, was = g.geometry.attributes.was
      for (let k = 0; k < now.count; k++) { was.array[k * 2] = now.array[k * 3 + 1] < wave ? now.array[k * 3] : 0; was.array[k * 2 + 1] = now.array[k * 3 + 2]; now.array[k * 3] = 0 }
      now.needsUpdate = was.needsUpdate = true
    }
    wave = still() ? 99 : 0; gone = still() ? 0 : 1; around = []
    if (i < 0) return
    const L = web.geometry.attributes.lit.array, D = dots.geometry.attributes.lit.array, put = (A, k, bright, late, red) => { if (bright > A[k * 3]) { A[k * 3] = bright; A[k * 3 + 1] = late; A[k * 3 + 2] = red } }
    put(D, i, 1, 0, how === 'stop' ? 0 : 1)
    if (how === 'all' && reach) {
      const steps = []
      for (const [tree, red] of [[reach.before, 0], [reach.after, 1]]) tree.step.forEach((d, j) => { if (d < 1) return; const bright = Math.max(.24, .74 ** (d - 1)) * (red ? 1 : .8); put(L, tree.via[j].edge, bright, (d - 1) * .3, red); put(D, j, Math.max(.3, bright), (d - .4) * .3, red); steps.push([d - Math.log2(links[j] + 1) * .22, j]) })
      around = [...new Set(steps.sort((a, b) => a[0] - b[0]).map(s => s[1]))].slice(0, 60)
      return
    }
    for (const [list, red, end] of [[ix.in[i], 0, 'from'], [ix.out[i], how === 'near' ? 1 : 0, 'to']]) for (const e of list) { const j = ix.edges[e][end]; put(L, e, how === 'near' ? .85 : .5, 0, red); put(D, j, .8, .1, red); if (how === 'stop') around.push(j) }
    around = [...new Set(around)].sort((a, b) => links[b] - links[a]).slice(0, 18)
  }

  // ---- Frames ----
  const wake = () => { quiet = performance.now(); if (!frame && !document.hidden) { last = 0; frame = requestAnimationFrame(tick) } }
  function tick(now) {
    const raw = last ? now - last : 16, dt = clamp(raw / 1000, 0, .05), calm = still(); last = now; frame = 0
    if (!W || !ix || !compiled || gl.getContext().isContextLost()) return
    // A machine that can't keep up gets fewer pixels rather than fewer frames, and keeps them, so that it doesn't flicker.
    slow = mix(slow, Math.min(raw, 60), .04)
    if (++steady > 90 && slow > 21 && dust && few > .3) { few *= .5; slow = 12; steady = 0 }
    else if (steady > 90 && slow > 21 && ratio > .7) { ratio = Math.max(.7, ratio * .72); slow = 12; steady = 0; fitScene() }
    if (trip && trip.t !== ride.t) { ride.t = trip.t; ride.s = { x: trip.s, v: 0 } }
    if (calm) { ride.s.x = trip?.s ?? ride.s.x; ride.near.x = trip?.near ?? 0 }
    else { const k = wide() ? 7 : 11; spring(ride.s, trip?.s ?? ride.s.x, k, dt); spring(ride.near, trip?.near ?? 0, k, dt) } // a thumb scrolls faster than a wheel
    const aim = pose(), moving = Math.abs(ride.s.v) + Math.abs(ride.near.v)
    firm = Math.min(10, firm + dt * 3)
    let far = moving, pace = 0
    for (const key of AXES) {
      const c = cam[key], to = key === 'dist' ? Math.log(aim.dist) : aim[key]
      if (calm || !ready) { c.x = to; c.v = 0 } else spring(c, to, key === 'oy' ? Math.max(firm, 16) : firm, dt)
      far = Math.max(far, Math.abs(to - c.x), Math.abs(c.v)); pace += Math.abs(c.v)
    }
    // Two turns in a row, each catching up with the one before, start and stop as gently as a spring.
    const step = calm || !ready ? 1 : 1 - Math.exp(-firm * dt); far = Math.max(far, heading[1].angleTo(aim.q)); pace += heading[1].angleTo(heading[0]) * 4
    heading[0].slerp(aim.q, step); heading[1].slerp(heading[0], step)
    // A drag keeps some of its swing, and lets go once the thread moves on.
    if (!grip) { turn.yaw += turn.vy * dt; turn.pitch += turn.vp * dt; const keep = Math.exp(-dt * 3); turn.vy *= keep; turn.vp *= keep }
    if (moving > .15) { const keep = Math.exp(-dt * 2.2); turn.yaw *= keep; turn.pitch *= keep }
    // The ball winds itself up first, and then the red thread is drawn through it.
    ready = true; born = calm ? 1 : Math.min(1, born + dt / 2.6); if (born > .72) drawn = calm ? 1 : Math.min(1, drawn + dt / (filming ? 3.6 : game ? .75 : 2.1)); if (filming && drawn === 1) done = true
    ended = calm ? +done : mix(ended, +done, 1 - Math.exp(-dt * 2.6)); if (Math.abs(ended - +done) > .004) far = 1; encore += dt
    veil = calm ? +(chosen >= 0) : mix(veil, +(chosen >= 0), 1 - Math.exp(-dt * 6))
    wave += dt; gone = Math.max(0, gone - dt / .35)
    // A slow drift keeps depth readable. It comes to rest when nobody has touched the page for a while.
    const idle = calm ? 0 : clamp((45_000 - (now - quiet)) / 4000, 0, 1)
    sway += dt * idle / 5.2; beat += dt * idle * .85
    paint(now, dt, calm, pace); filming?.(canvas, words)
    if (seek && !grip) { seek = false; hoverAt() }
    if (shownPoint >= 0 || star >= 0) { const p = project(...pointed()); p ? onMove?.(p[0], p[1]) : tell(-1, false) }
    if (far > .001 || drawn < 1 || born < 1 || idle > 0 || probes.length || ghosts.length || fading || gone > 0 || weaving || filming || Math.abs(turn.vy) > .002) frame = requestAnimationFrame(tick)
  }

  const swing = new Quaternion(), twist = new Quaternion(), X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), axis = new Vector3()
  function paint(now, dt, calm, pace) {
    const dist = Math.exp(cam.dist.x), near = smooth(ride.near.x)
    focus = dist * turn.zoom
    swing.copy(heading[1]).multiply(twist.setFromAxisAngle(Y, turn.yaw + Math.sin(sway) * mix(.16, .07, near) + Math.sin(encore * .5) * (wide() ? .42 : .24) * ended)).multiply(twist.setFromAxisAngle(X, turn.pitch + Math.sin(sway * .8) * .04))
    ;[right, up, ahead] = [[1, 0, 0], [0, 1, 0], [0, 0, -1]].map(v => axis.set(...v).applyQuaternion(swing).toArray())
    eye = plus([cam.x.x, cam.y.x, cam.z.x], ahead, -focus)
    lens.position.set(...eye); lens.quaternion.copy(swing); lens.updateMatrixWorld()
    lens.projectionMatrix.set(FOV * H / W, 0, -cam.ox.x, 0, 0, FOV, -cam.oy.x, 0, 0, 0, -1, -2 * NEAR, 0, 0, -1, 0)
    const { thread, dark } = colour, ink = all.ink.value, busy = threads.length || probes.length || marks.length || game
    // The smaller the ball is drawn, the more its points crowd, and the fainter each has to be.
    const cover = weave(dt, calm), crowd = clamp(H * FOV / dist / 200, .3, 1), hush = (chosen >= 0 ? .55 : 1) * mix(1, .3, cover) * mix(1, .5, smooth(ended)) * (game ? .72 : 1)
    relight(near)
    all.full.value = (1 - near) * (chosen >= 0 ? .75 : 1); all.night.value = dark ? 1 : 0; all.hub.value = -dot(eye, ahead); all.sun.value = unit(plus(plus(right.map(v => v * -.55), up, .75), ahead, -.6))
    const set = (m, props) => { for (const [k, v] of Object.entries(props)) m.uniforms[k].value = v }
    all.view.value = [W * ratio, H * ratio]; all.focus.value = focus; all.grown.value = born < 1 ? .3 + ease(born) * R * 1.25 : 99; all.beat.value = beat % 1000; all.wave.value = wave; all.gone.value = gone
    for (const m of [inks.links, inks.lit]) set(m, { alpha: mix(dark ? .15 : .19, dark ? .11 : .15, near) * clamp(5 / dist, .55, 1.15) * clamp(R * FOV * H / 2 / dist / 330, .45, 1) * mix(1, .62, near) * hush, flow: calm ? 0 : mix(1, .8, near) })
    set(inks.dots, { alpha: (busy ? mix(dark ? .5 : .42, dark ? .3 : .24, near) : dark ? .8 : .66) * mix(1, crowd, .6) * hush })
    if (cloud) { came = calm ? 1 : Math.min(1, came + dt / 2.4); cloud.geometry.setDrawRange(0, Math.round(dust.length / 3 * few)); set(inks.dust, { born: smooth(came), count: dust.length / 3, alpha: (dark ? .5 : .3) * clamp(4 / dist, .5, 1) * crowd * (busy ? .8 : 1) * smooth(came) * hush }) }
    const drawnTo = mix(whole, 1, ease(drawn)), pulse = calm ? 0 : smooth((drawn - .9) * 10), dim = 1 - veil
    for (const g of ghosts) g.string.set({ alpha: g.a, drawn: [g.reach, 99], pulse: 0 })
    if (game) { game.chill = calm ? +game.cold : mix(game.chill, +game.cold, 1 - Math.exp(-dt * 4)); if (Math.abs(game.chill - +game.cold) > .01) fading = true }
    const red = game ? thread.map((v, d) => mix(v, colour.soft[d] / 255, game.chill)) : thread
    threads.forEach((t, i) => {
      const n = t.nodes.length - 1, mine = ride.t === i || !!fan
      if (fan) { const to = fan.lit >= 0 && fan.lit !== i ? .22 : 1; t.lit = calm ? to : mix(t.lit ?? 1, to, 1 - Math.exp(-dt * 10)); if (Math.abs(t.lit - to) > .01) fading = true }
      t.string.set({ way: game?.back ? -1 : 1, alpha: (mine ? 1 : mix(1, .3, near)) * dim * (t.lit ?? 1), hue: red, pulse: (game ? 1 - game.chill : 1) * pulse * (mine ? 1 : 1 - near), drawn: [drawn ? drawnTo * n + .0001 : -1, mine ? mix(n + 1, ride.s.x, smooth(ride.near.x * 2)) : n + 1], thick: mix(mix(.034, .021, near), .06, smooth(ended)) }, mix(dark ? .4 : .18, dark ? .85 : .4, smooth(ended)))
    })
    // What can be pulled: thin strands from where the thread has got to, the one under the finger red.
    for (const [k, o] of (game?.offers ?? []).entries()) {
      const age = calm ? 9 : (now - game.since) / 1000 - .25 - k * .07; o.warm = calm ? +(game.tug === o.i) : mix(o.warm, +(game.tug === o.i), 1 - Math.exp(-dt * 12)); o.g = smooth(age / .5)
      o.string.set({ hue: ink.map((v, d) => mix(v, thread[d], o.warm)), alpha: .85, thick: mix(.011, .026, o.warm), drawn: [age > 0 ? smooth(age / .5) : -1, 9] })
      if (age < 1 || Math.abs(o.warm - +(game.tug === o.i)) > .01) weaving = true
    }
    // Leads being checked: thin while in doubt, full thread once they hold, torn apart when they don't.
    for (const p of probes) {
      const age = calm ? 9 : Math.max(0, now - p.since) / 1000, torn = p.state === 'torn', k = p.state === 'held' ? smooth(age / .35) : 0
      p.string.mesh.visible = !(torn && age > 1.1)
      p.string.set({ hue: ink.map((v, d) => mix(v, thread[d], k)), alpha: torn ? Math.max(0, 1 - age / 1.1) : mix(.75 + .25 * Math.sin(now / 160), 1, k), thick: mix(.009, .03, k), torn: torn ? smooth(age / .9) : 0, drawn: [p.state === 'open' ? smooth(age / .5) : 2, 9] })
    }
    gl.render(scene, lens)
    names(drawnTo, dt, calm, pace, near)
    for (const g of ghosts) g.a -= calm ? 1 : dt / .45
    ghosts = ghosts.filter(g => g.a > 0 || (g.string.free(), false))
  }

  /** Where a point lands on the page, and how far away it is. */
  function project(x, y, z) {
    const a = x - eye[0], b = y - eye[1], c = z - eye[2], d = a * ahead[0] + b * ahead[1] + c * ahead[2]
    if (d < .1) return null
    return [(1 + (a * right[0] + b * right[1] + c * right[2]) * FOV * H / W / d + cam.ox.x) * W / 2, (1 - (a * up[0] + b * up[1] + c * up[2]) * FOV / d - cam.oy.x) * H / 2, d]
  }
  const haze = d => { const far = Math.max(0, d - focus) / (focus * .34 + 1.7); return Math.exp(-far * far) * smooth((d / focus - .14) / .28) }

  // ---- Rings: how far out each year lies, like those of a tree ----
  /** @type {Map<number, number>} */ const rings = new Map()
  let dial = -.9
  /** Draw them, and give back the room their dates take. */
  function years(dt, calm, near, css, clear) {
    const target = [cam.x.x, cam.y.x, cam.z.x], to = chosen >= 0 || near > .5 ? Math.atan2(dot(target, up), dot(target, right)) + (wide() ? -.42 : -.3) : -.9, boxes = [], placed = [], shown = smooth((born - .5) * 2)
    dial += Math.atan2(Math.sin(to - dial), Math.cos(to - dial)) * (calm ? 1 : 1 - Math.exp(-dt * 4))
    const on = (r, a) => { const x = Math.cos(a) * r, y = Math.sin(a) * r; return project(...right.map((v, d) => v * x + up[d] * y)) }
    const least = mix(threads.length ? 84 : 62, 40, near)
    for (const year of TICKS) {
      const r = radius(timeOf(year)), p = on(r, dial), was = rings.get(year) ?? 0, room = p && p[0] > (wide() ? mix(24, W * .38, near) : 24) && p[0] < W - 24 && p[1] > 0 && p[1] < H && placed.every(q => Math.hypot(q[0] - p[0], q[1] - p[1]) > (was > .05 ? least : least * 1.35)) && clear([p[0] - 18, p[1] - 9, p[0] + 18, p[1] + 7], was > .05 ? 0 : 6)
      const shows = room && chosen < 0 ? covered < .3 && !(threads.length && near < .4) : room, a = mix(was, shows ? 1 : 0, calm ? 1 : 1 - Math.exp(-dt * 5)); rings.set(year, a)
      if (room) placed.push(p)
      if (Math.abs(a - (shows ? 1 : 0)) > .02) fading = true
      if (a * shown < .02) continue
      pen.globalAlpha = a * shown * .22; pen.strokeStyle = css(colour.ink); pen.lineWidth = 1; pen.beginPath(); let down = false
      const bends = W < 640 ? 64 : 120; for (let k = 0; k <= bends; k++) { const q = on(r, k / bends * 2 * Math.PI); if (q) down ? pen.lineTo(q[0], q[1]) : pen.moveTo(q[0], q[1]); down = !!q }
      pen.stroke()
      if (!p) continue
      const text = yearText(year); pen.globalAlpha = a * shown; pen.font = `500 13px ${font}`
      const w = pen.measureText(text).width; pen.strokeStyle = colour.bgText; pen.lineWidth = 6; pen.strokeText(text, p[0] - w / 2, p[1] + 4); pen.fillStyle = css(colour.soft); pen.fillText(text, p[0] - w / 2, p[1] + 4)
      boxes.push([p[0] - w / 2 - 3, p[1] - 10, p[0] + w / 2 + 3, p[1] + 8])
    }
    pen.globalAlpha = 1
    return boxes
  }

  // ---- Names ----
  // Each name on the screen is kept from frame to frame. It holds its side of the point while it can, glides when it must
  // move, and fades in and out, so nothing pops. A newcomer must have had room for a moment before it appears.
  /** @type {Map<string, any>} */ const tags = new Map()
  /** @type {Map<string, number>} */ const widths = new Map()
  function names(reach, dt, calm, pace, near) {
    const { bgText, ink, soft, red: thread } = colour, css = ([r, g, b]) => `rgb(${r} ${g} ${b})`, left = wide() && !cut ? W * .37 * near : 0, taken = [], floor = cut ? H * .74 : mix(chosen >= 0 ? H - 4 : mix(room[1], wide() && H < 521 ? H - 10 : coda[1], ended) + 26, wide() ? H - 4 : H * low - 34, near)
    pen.setTransform(crisp, 0, 0, crisp, 0, 0); pen.clearRect(0, 0, W, H); pen.lineJoin = 'round'; pen.textRendering = 'geometricPrecision'; fading = false
    const line = []
    const measure = (s, weight) => { const key = weight + s; let w = widths.get(key); if (w === undefined) { pen.font = `${weight} 100px ${font}`; widths.set(key, w = pen.measureText(s).width / 100) } return w }
    const clear = (b, pad) => !taken.some(t => b[0] - pad < t[2] && b[2] + pad > t[0] && b[1] - pad < t[3] && b[3] + pad > t[1])
    /** Ask for a name. True if it has a place. */
    function want(text, p, at, { key = text, size, weight, fill, a, gap, slots, rank, outline = true, sub = '', yet = true }) {
      let t = tags.get(key)
      const w = Math.max(measure(text, weight) * size, sub && measure(sub, 500) * SUB), more = sub ? SUB + 3 : 0
      let here = t && t.a > .06, tries = t ? [t.slot, ...slots.keys()] : [...slots.keys()]
      if (!rank && line.length) {
        // The name of a stop goes where the thread runs through it least, and stays there unless somewhere else is much better.
        const crossed = slots.map((s, k) => { const [x, y] = s(w, size, gap), l = p[0] + x - 2, r = l + w + 4, u = p[1] + y - size * .8, d = p[1] + y + 3; let n = t?.slot === k ? -5 : 0; for (let i = 0; i < line.length; i += 2) if (line[i] > l && line[i] < r && line[i + 1] > u && line[i + 1] < d) n++; return n })
        tries = [...slots.keys()].sort((i, j) => crossed[i] - crossed[j] || i - j); if (t && pace > .5) tries.unshift(t.slot)
      }
      for (const k of tries) {
        if (k >= slots.length) continue
        const [x0, y0] = slots[k](w, size, gap), x = !rank && k < 2 && slots === SLOTS ? clamp(x0, Math.min(x0 + w / 2, left + 10 - p[0]), Math.max(x0 - w / 2, W - 12 - w - p[0])) : x0, y = y0 - more * [1, 0, .5, .5, 1, 1, 0, 0][k], b = [p[0] + x - 4, p[1] + y - size, p[0] + x + w + 4, p[1] + y + 6 + more]
        if (b[0] < left + 4 || b[2] > W - 6 || b[1] < 4 || b[3] > floor || !clear(b, here ? 0 : rank ? 9 : 2)) continue
        // It changes sides by fading out on one and in on the other, not by sliding across its point.
        if (here && t.slot !== k && slots.length > 1) { tags.set(`${key}/${t.slot}`, { ...t, on: false, seen: false }); tags.set(key, t = { a: calm ? 0 : -.8, held: 1 }); here = false }
        if (!t) tags.set(key, t = { a: 0, held: 0 })
        if (!here) { t.ox = x; t.oy = y; t.size = size }
        t.held += dt
        Object.assign(t, { slot: k, sub, wide: w, text, weight, fill, to: a, x, y, at, want: size, outline, seen: true, on: yet && (calm || !rank || t.held > .16) })
        taken.push(b); return true
      }
      return false
    }
    for (const t of tags.values()) t.on = t.seen = false

    // The stops of the case
    const stops = [], going = near > .5 && chosen < 0
    threads.forEach((t, w) => t.nodes.forEach((i, k) => { const g = smooth((reach * (t.nodes.length - 1) - k) / .16 + 1); if (born > .72 && veil < .9) stops.push({ title: ix.nodes[i].title, n: k + 1, year: ix.nodes[i].year, at: t.at[k], end: k === t.nodes.length - 1, g, now: chosen < 0 && (!going || (w === ride.t && Math.abs(k - ride.s.x) < .75)) }) }))
    if (fan) {
      // What touches it is named first, then where each thread begins. The thing itself is drawn once.
      const once = new Set(); let w = -1
      for (const s of stops) { if (s.n === 1) w++; const t = threads[w], root = s.title === ix.nodes[fan.root].title; s.now = root || t.nodes[fan.back ? t.nodes.length - 2 : 1] === byTitle.get(s.title); s.end = root; s.past = !s.now; s.w = w; s.n = s.now && !root ? w + 1 : undefined }
      stops.splice(0, stops.length, ...stops.filter(s => !once.has(s.title) && once.add(s.title)))
      if (fan.lit >= 0) for (const s of stops) if (s.w !== fan.lit && !s.end) s.faint = true; else s.tugged = !s.end
    } else if (game) {
      const [goal, start] = [ix.nodes[game.goal], ix.nodes[game.start]]
      for (const s of stops) { const asked = game.goal < 0 && s.n === 1; s.now = s.n === stops.length || asked; s.end = asked; s.past = !s.now; if (game.back) s.n = undefined } // the last one leads on, and those before it step back to dots on the thread
      if (!threads.length) stops.push({ title: start.title, n: game.goal < 0 ? undefined : 1, end: game.goal < 0, year: start.year, at: spot(game.start), g: 1, now: true })
      if (goal) stops.push({ title: goal.title, year: goal.year, at: spot(game.goal), end: true, g: 1, now: true })
      for (const o of game.offers) if (o.i !== game.goal) stops.push({ title: ix.nodes[o.i].title, year: ix.nodes[o.i].year, at: spot(o.i), g: o.g ?? 0, offer: true, tugged: o.i === game.tug })
    } else if (!threads.length) for (const p of new Map([...probes.flatMap(p => (p.state === 'torn' ? [] : p.ends)), ...marks].map(p => [p.title, p])).values()) stops.push({ title: p.title, at: locate(p), end: marks.length > 1 && p.title === marks[1].title, g: 1, now: marks.some(m => m.title === p.title) })
    // Each stop has its number, so that which way the thread runs is never in doubt.
    const ring = (at, end, g, n, past = false, faint = false) => {
      const p = project(...at); if (!p) return null; if (faint) past = true
      let r = (n ? mix(W < 640 ? 10.5 : 13, clamp(26 / p[2] ** .8, 5, 15), smooth(near)) : clamp(26 / p[2] ** .8, 4.5, 15)), full = r; r *= g; if (g < .01) return [p, full]
      if (past) { pen.globalAlpha = haze(p[2]) * g * (faint ? .3 : 1); pen.beginPath(); pen.arc(p[0], p[1], 5, 0, 7); pen.fillStyle = css(game?.cold ? soft : thread); pen.fill(); return [p, 5] }
      pen.globalAlpha = Math.max(near > .5 ? .35 : 1, haze(p[2])) * g; pen.beginPath(); pen.arc(p[0], p[1], r, 0, 7); pen.fillStyle = end ? css(thread) : bgText; pen.fill()
      if (n && r > 8) { if (!end) { pen.strokeStyle = css(thread); pen.lineWidth = 2.5; pen.stroke() } pen.fillStyle = end ? '#fff' : css(ink); pen.font = `700 ${(r * 1.12).toFixed(1)}px ${font}`; const w = pen.measureText(n).width; pen.fillText(n, p[0] - w / 2, p[1] + r * .38) }
      else if (end) { pen.beginPath(); pen.arc(p[0], p[1], r * .4, 0, 7); pen.fillStyle = bgText; pen.fill() } else { pen.strokeStyle = css(ink); pen.lineWidth = Math.max(2, r * .34); pen.stroke() }
      return [p, full]
    }
    for (const g of ghosts) for (const s of g.stops ?? []) ring(s.at, s.end, clamp(g.a, 0, 1))
    // Only the stop being visited may stand on its picture.
    const [hx, hy, hw, hh] = all.hole.value, on = p => p && all.held.value > .01 && Math.abs(p[0] * ratio - hx) < hw + 14 && Math.abs((H - p[1]) * ratio - hy) < hh + 14
    for (const s of stops) { const q = ring(s.at, s.end, s.g * (1 - veil) * (!s.now && on(project(...s.at)) ? 1 - all.held.value : 1), s.n, s.past, s.faint); if (!q) continue; [s.p, s.r] = q }
    for (const t of threads) for (let i = 0; i < t.points.length; i += 3) { const q = project(...t.points[i].p); if (q) line.push(q[0], q[1]) }
    const picked = chosen >= 0 ? project(...spot(chosen)) : null
    if (picked) want(ix.nodes[chosen].title, picked, spot(chosen), { key: ix.nodes[chosen].title, size: 24, weight: 700, fill: css(ink), a: 1, gap: 16, slots: SLOTS, rank: 0 })
    if (chosen >= 0 && hover >= 0 && hover !== chosen) { const p = project(...spot(hover)); if (p) want(ix.nodes[hover].title, p, spot(hover), { key: ix.nodes[hover].title, size: 17, weight: 700, fill: css(ink), a: 1, gap: 14, slots: SLOTS, rank: 0 }) }
    // The stop being visited has its name placed first, whatever passes behind it. The others keep clear of every ring.
    let rings = false
    // On a narrow screen the text below names the stop being visited, and the names of the others wait until the ball has come to rest.
    const slim = !wide() && !cut, passing = slim && threads.length && near > .05 && near <= .5
    for (const s of stops.filter(s => s.p && chosen < 0 && !passing && !(going && covered > .3)).sort((a, b) => (b.tugged ?? 0) - (a.tugged ?? 0) || b.now - a.now || b.end - a.end || (a.past ?? 0) - (b.past ?? 0) || a.p[2] - b.p[2])) {
      if (!rings && !(going && s.now)) { rings = true; for (const { p, r } of stops) if (p) taken.push([p[0] - r, p[1] - r, p[0] + r, p[1] + r]) }
      if (s.faint || (slim && (going && s.now || s.past && !s.tugged))) continue
      const name = s.title.length > 40 ? s.title.slice(0, 38) + '…' : s.title
      const found = want(name, s.p, s.at, { key: s.title, size: near < .5 ? (W < 640 ? 15 : fan && s.past ? 15 : 18) : clamp(s.now ? 46 / s.p[2] ** .7 : 15, 15, 25), sub: near < .5 && s.year != null && !s.offer && !s.past ? yearText(s.year) : '', weight: 700, fill: css(ink), a: Math.max(.55, haze(s.p[2])), gap: s.r + 9, slots: SLOTS, rank: 0, yet: s.g > .5 })
      if (!found && near < .5) want(name, s.p, s.at, { key: s.title, size: 13, weight: 700, fill: css(ink), a: 1, gap: s.r + 4, slots: SLOTS, rank: 0, yet: s.g > .5 })
    }
    taken.push(...years(dt, calm, near, css, clear))
    // What the stop beside us is joined to, or else well-known concepts wherever there is room. Those on screen go first.
    const close = (near > .4 || chosen >= 0) && around.length > 0, shown = new Set([...stops.map(s => s.title), ...(chosen >= 0 ? [ix.nodes[chosen].title] : [])]), limit = close ? (chosen >= 0 ? Math.min(20, W * H / 45_000) : 11) : threads.length || probes.length || game ? 0 : Math.min(26, W * H / 38_000)
    const list = close ? (covered > .3 && chosen < 0 ? [] : around) : near > .1 || chosen >= 0 || born < 1 ? [] : known, had = i => tags.has(ix.nodes[i].title)
    let count = 0
    for (const i of [...list.filter(had), ...(pace > .9 || (steady % 6 && !calm) ? [] : list.filter(i => !had(i)))]) {
      if (count >= limit) break
      const text = ix.nodes[i].title; if (shown.has(text) || text.length > 34) continue
      const p = project(...spot(i)); if (!p || p[0] < left || p[0] > W || p[1] < 0 || p[1] > H) continue
      const a = haze(p[2]); if (a < (had(i) ? .25 : .4)) continue
      if (want(text, p, spot(i), { size: 14, weight: close ? 500 : 400, fill: css(soft), a: a * (threads.length && !close ? .9 : 1), gap: sizeOf(links[i]) * FOV * H / 2 / p[2] + 5, slots: BESIDE, rank: 2 })) { count++; shown.add(text) }
    }

    const k = calm ? 1 : 1 - Math.exp(-dt * 9)
    for (const [key, t] of tags) {
      const to = t.on ? 1 : 0, p = project(...t.at)
      if (!t.seen) t.held = 0
      t.a = calm ? to : mix(t.a, to, 1 - Math.exp(-dt * (t.on ? 7 : 18)))
      if (!p || (!t.seen && t.a < .02)) { tags.delete(key); continue }
      t.size = mix(t.size, t.want, k); t.ox = mix(t.ox, t.x, k); t.oy = mix(t.oy, t.y, k)
      if (Math.abs(to - t.a) > .01 || (t.seen && !t.on)) fading = true
      if (t.a < .02) continue
      const x = p[0] + t.ox, y = p[1] + t.oy
      pen.font = `${t.weight} ${t.size.toFixed(2)}px ${font}`; pen.globalAlpha = t.a * t.to
      if (t.outline) { pen.strokeStyle = bgText; pen.lineWidth = 5; pen.strokeText(t.text, x, y) }
      pen.fillStyle = t.fill; pen.fillText(t.text, x, y)
      if (t.sub) { const at = [3, 5, 7].includes(t.slot) ? x + t.wide - measure(t.sub, 500) * SUB : t.slot < 2 ? x + (t.wide - measure(t.sub, 500) * SUB) / 2 : x; pen.font = `500 ${SUB}px ${font}`; pen.lineWidth = 5; pen.strokeText(t.sub, at, y + SUB + 2); pen.fillStyle = css(soft); pen.fillText(t.sub, at, y + SUB + 2) }
    }
    if (shownPoint >= 0 || star >= 0) { const p = project(...pointed()); if (p) { pen.globalAlpha = 1; pen.beginPath(); pen.arc(p[0], p[1], 9, 0, 7); pen.strokeStyle = css(ink); pen.lineWidth = 2.5; pen.stroke() } }
    pen.globalAlpha = 1
  }
  // ---- Pointer: drag to look around, point or tap to see what something is ----
  function nearest(px, py, reach) {
    let best = -1, d = Infinity
    // From outside, only what is on the near half can be picked. The rest is behind it.
    const inside = smooth(ride.near.x), half = -dot(eye, ahead) + .8
    const [ex, ey, ez] = eye, [fx, fy, fz] = ahead, [rx, ry, rz] = right, [ux, uy, uz] = up, by = FOV * H / 2, cx = (1 + cam.ox.x) * W / 2, cy = (1 - cam.oy.x) * H / 2
    if (game || fan) { for (const i of game ? game.offers.map(o => o.i) : threads.flatMap(t => t.nodes)) { const p = project(...spot(i)), f = p && Math.hypot(p[0] - px, p[1] - py); if (p && f < reach + 14 && f < d) { d = f; best = i } } return best }
    for (let i = 0, k = 0; i < links.length; i++, k += 3) {
      const a = at[k] - ex, b = at[k + 1] - ey, c = at[k + 2] - ez, z = a * fx + b * fy + c * fz; if (z < .1) continue
      const x = cx + (a * rx + b * ry + c * rz) * by / z - px, y = cy - (a * ux + b * uy + c * uz) * by / z - py, f = x * x + y * y, e = f + Math.max(0, z - focus + 2) * 9 - Math.min(900, links[i] * 32) // what is in front goes first, and what has a story to tell
      const r = reach + Math.min(14, links[i]); if (f < r * r && e < d && haze(z) > .25 && (inside > .5 || z < half)) { d = e; best = i }
    }
    return best
  }
  /** The same among everything outside the graph. Looked for only when the pointer rests, as there are hundreds of thousands. */
  function nearestStar(px, py, reach) {
    if (!dust || game || fan) return -1
    let best = -1, d = reach * reach
    const [ex, ey, ez] = eye, [fx, fy, fz] = ahead, [rx, ry, rz] = right, [ux, uy, uz] = up, by = FOV * H / 2, cx = (1 + cam.ox.x) * W / 2, cy = (1 - cam.oy.x) * H / 2, part = 8 / 32767
    for (let i = 0, k = 0, n = dust.length / 3 * few; i < n; i++, k += 3) {
      const a = dust[k] * part - ex, b = dust[k + 1] * part - ey, c = dust[k + 2] * part - ez, z = a * fx + b * fy + c * fz; if (z < .3) continue
      const x = cx + (a * rx + b * ry + c * rz) * by / z - px, y = cy - (a * ux + b * uy + c * uz) * by / z - py, e = x * x + y * y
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
      if (!grip.moved) tell(-1, false)
      const by = -dx * .0048, bp = e.pointerType === 'mouse' ? -dy * .0048 : 0, dt = Math.max(4, e.timeStamp - grip.t) / 1000
      turn.yaw += by; turn.pitch += bp
      turn.vy = mix(turn.vy, clamp(by / dt, -3, 3), .35); turn.vp = mix(turn.vp, clamp(bp / dt, -2, 2), .35)
      grip = { x: e.clientX, y: e.clientY, moved: true, t: e.timeStamp }; return
    }
    if (e.pointerType === 'mouse' && ix) { mouse.x = e.clientX; mouse.y = e.clientY; seek = true }
  })
  canvas.addEventListener('pointerup', e => { if (grip && !grip.moved && ix) { const i = nearest(e.clientX, e.clientY, e.pointerType === 'mouse' ? 20 : 34), k = i < 0 ? nearestStar(e.clientX, e.clientY, 20) : -1; k < 0 ? tell(i, true) : tellStar(k, true) } else if (grip && e.timeStamp - grip.t > 80) turn.vy = turn.vp = 0; grip = null; wake() })
  canvas.addEventListener('pointercancel', () => { grip = null; wake() })
  canvas.addEventListener('pointerleave', () => { seek = false; clearTimeout(rest); if (hover >= 0 || star >= 0) { tell(-1, false); wake() } })
  // A plain wheel travels. Pinching a trackpad, or holding Ctrl, zooms.
  canvas.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); turn.zoom = clamp(turn.zoom * Math.exp(e.deltaY * .008), .35, 2.6); wake() } }, { passive: false })
  addEventListener('pointermove', wake, { passive: true })

  // ---- Size and colours ----
  let filming = null
  const probe = document.createElement('i'), paper = new Color(); probe.style.display = 'none'; canvas.after(probe)
  function readColours() {
    const v = k => { probe.style.color = `var(${k})`; return getComputedStyle(probe).color.match(/[\d.]+/g).slice(0, 3).map(Number) }
    const bg = v('--bg'), dark = bg[0] < 128, part = c => c.map(v => v / 255)
    colour = { bg, ink: v('--ink'), soft: v('--soft'), red: v('--thread'), thread: part(v('--thread')), dark, bgText: `rgb(${bg.join(' ')})` }; font = getComputedStyle(canvas).fontFamily
    all.ink.value = part(colour.ink); all.thread.value = colour.thread; all.hot.value = part(dark ? [255, 226, 228] : [110, 0, 16])
    gl.setClearColor(paper.setRGB(...part(bg), LinearSRGBColorSpace), 1)
  }
  readColours()
  // Sized before anything is compiled: a new size later would have to wait for all of it.
  fitScene(); fit(words, crisp); compile()
  new ResizeObserver(() => {
    W = canvas.clientWidth; H = canvas.clientHeight; const full = Math.min(2, devicePixelRatio); ratio = ready ? Math.min(ratio, full) : full; crisp = full; if (filming) ratio = crisp = 1080 / W // as fine as the clip
    fitScene(); fit(words, crisp)
    quiet = performance.now(); cancelAnimationFrame(frame); last = 0; tick(performance.now()) // now, or the emptied canvases would flash
  }).observe(canvas)
  const recolour = () => { readColours(); wake() }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', recolour)
  new MutationObserver(recolour).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  document.fonts?.ready.then(() => { widths.clear(); recolour() })
  document.addEventListener('visibilitychange', wake)
  // The browser may take the graphics card away, after sleep for one. three.js builds everything again when it comes back.
  canvas.addEventListener('webglcontextlost', () => { cancelAnimationFrame(frame); frame = 0 })
  canvas.addEventListener('webglcontextrestored', () => { readColours(); fitScene(); wake() })

  // ---- Pictures: at a stop that has one, threads come out of the ball and weave it, and go back as the reader moves on ----
  /** @type {Map<string, any>} */ const pictures = new Map(), looms = [0, 1].map(() => null)
  let covered = 0, weaving = false
  const LOOM = 200
  function loomFor(k) {
    if (looms[k]) return looms[k]
    const g = new InstancedBufferGeometry(), us = [], index = [], n = 120
    for (let i = 0; i <= n; i++) { const u = -.34 + 1.68 * i / n; us.push(u, -1, u, 1); if (i < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2) }
    g.setAttribute('us', new BufferAttribute(new Float32Array(us), 2)); g.setIndex(index); g.instanceCount = LOOM
    return looms[k] = add(new Mesh(g, loom()), 4)
  }
  function corner(t, k, x, y) {
    const near = [-1, 1].flatMap(way => [6, 14, 24].flatMap(d => { const p = t.points[k * (STEPS + 1) + way * d]?.p; return p ? [unit([dot(plus(p, t.at[k], -1), x), dot(plus(p, t.at[k], -1), y), 0])] : [] }))
    const cost = ([a, b]) => Math.max(0, ...near.map(d => Math.min(d[0] * a, d[1] * b) + .35)) + (b < 0 ? .12 : 0) + (a > 0 ? .05 : 0)
    return [[-1, 1], [1, 1], [-1, -1], [1, -1]].sort((a, b) => cost(a) - cost(b))[0]
  }
  /** Weave what is near. Gives back how much of the view a picture has. */
  function weave(dt, calm) {
    const t = threads[ride.t], near = smooth(ride.near.x), s = ride.s.x; covered = all.held.value = 0; weaving = false
    looms.forEach(m => { if (m) m.visible = false })
    if (!t || near < .01 || chosen >= 0) return 0
    const n = t.nodes.length - 1, k0 = clamp(Math.floor(s), 0, n)
    for (const k of [k0, k0 + 1]) {
      const pic = k <= n && pictures.get(ix.nodes[t.nodes[k]].title); if (!pic) continue
      // One that arrives late still takes its time.
      pic.shown = calm ? 1 : Math.min(1, pic.shown + dt / 1.3); if (pic.shown < 1) weaving = true
      const box = free(), far = t.far[k] ?? 2.4, high = 2 * far / FOV, tall = Math.min(box.h * 1.62, box.w * 1.7 * W / H / pic.shape) * high / 2, across = tall * pic.shape, rise = smooth(pic.shown)
      const [x, y, z] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(v => axis.set(...v).applyQuaternion(t.sides[k]).toArray()), knot = t.at[k]
      // It hangs from its knot by the corner that keeps it clear of the thread, which comes in on one side and goes out on another.
      const [sx, sy] = t.corner[k] ??= corner(t, k, x, y), mid = plus(plus(knot, x, across * .95 * sx), y, tall * .95 * sy); t.lean[k] = plus(x.map(v => v * across * .95 * sx), y, tall * .95 * sy).map(v => v * rise)
      const woven = smooth(clamp(1.45 - Math.abs(s - k) * 2.3, 0, 1)) * near * rise; if (woven < .004) continue
      const m = loomFor(k % 2), rows = Math.round(clamp(tall * 2 * FOV * H * ratio / 2 / far / (ratio > 1.4 ? 4.4 : 3.3), 40, LOOM)); m.visible = true; m.geometry.instanceCount = rows
      for (const [key, value] of Object.entries({ mid, rx: x.map(v => v * across), ry: y.map(v => v * tall), rz: z, woven, rows, pic: pic.texture, turned: colour.dark && !pic.paper ? 1 : 0, alpha: 1 })) m.material.uniforms[key].value = value
      const c = woven > covered ? project(...mid) : null, by = c ? FOV * H / 2 / c[2] * ratio : 0
      if (c) { all.hole.value = [c[0] * ratio, (H - c[1]) * ratio, across * by, tall * by]; all.held.value = smooth(woven) }
      covered = Math.max(covered, woven)
    }
    return smooth(covered)
  }

  /** Let go of the case on screen. It fades while the next one is drawn. */
  function clearThreads() {
    const far = mix(whole, 1, ease(drawn)); whole = 0
    if (game) { for (const o of game.offers) o.string.free(); game = null }
    fan = null
    for (const t of threads) { const n = t.nodes.length - 1; ghosts.push({ a: 1, string: t.string, reach: far * n + .0001, stops: t.at.map((at, k) => ({ at, end: k === n })).filter((_, k) => k <= far * n) }) }
    for (const p of probes) p.state === 'held' ? ghosts.push({ a: 1, string: p.string, reach: 9 }) : p.string.free()
    threads = []; probes = []
    for (const [i, p] of moved) hang(i, p)
    if (moved.size) { moved.clear(); tie() }
  }
  /** Where stops really hang when a case has moved them. */
  const moved = new Map()
  /** Stops of a case that lie too close together are moved apart, with every thread tied to them. Only sideways: how far out something hangs is its date. */
  function apart(paths, still = new Set()) {
    const all = [...new Set(paths.flat())], P = new Map(all.map(i => [i, spot(i)])), far = new Map(all.map(i => [i, Math.max(1.05, Math.hypot(...spot(i)))])), GAP = 1.15
    for (let round = 0; round < 60; round++) for (let i = 0; i < all.length; i++) for (let j = 0; j < i; j++) {
      const a = P.get(all[i]), b = P.get(all[j]), d = plus(a, b, -1), l = Math.hypot(...d)
      if (l >= GAP) continue
      const by = (GAP - l) / 2 / (l || 1), away = l > .01 ? d : [.3, 1, .2]
      for (const [k, s] of [[all[i], 1], [all[j], -1]]) if (!still.has(k)) P.set(k, unit(plus(P.get(k), away, by * s)).map(v => v * far.get(k)))
    }
    for (const i of all) { if (still.has(i)) continue; if (!moved.has(i)) moved.set(i, root(i)); hang(i, unwind(P.get(i))) }
    if (all.length) tie()
  }
  /**
   * Threads that hang from one thing fan out from it, each in a lane of its own, the first at the top. How far out something hangs is still its date.
   * Gives back the side they are best seen from: time runs to the right.
   */
  function fanOut(paths, { root: hub, back }) {
    const u = unit(spot(hub)), e1 = unit(cross(u, Math.abs(u[1]) > .8 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(u, e1), n = paths.length, top = back ? -1 : 1, seen = new Set([hub])
    paths.forEach((path, w) => {
      const lane = (n > 1 ? 1 - 2 * w / (n - 1) : 0) * (n > 2 ? 1.25 : .8) * top, way = plus(e1.map(v => v * Math.cos(lane)), e2, Math.sin(lane)), out = back ? [...path].reverse() : path
      out.forEach((i, k) => {
        if (seen.has(i)) return
        seen.add(i); const turn = .62 + (k - 1) * .4 + (w % 2) * .12, r = Math.max(R * .34, Math.hypot(...spot(i))) // the very old would all lie on one another
        if (!moved.has(i)) moved.set(i, root(i)); hang(i, unwind(plus(u.map(v => v * Math.cos(turn)), way, Math.sin(turn)).map(v => v * r)))
      })
    })
    tie(); return facing(plus(u, e1, 1.15).map(v => -v), e2.map(v => v * top))
  }
  /** Give the graphics card the place of every concept and both ends of every link. */
  function tie() {
    const { a, b } = web.geometry.attributes, { p } = dots.geometry.attributes
    ix.edges.forEach((e, k) => { for (let d = 0; d < 3; d++) { a.array[k * 3 + d] = home[e.from * 3 + d]; b.array[k * 3 + d] = home[e.to * 3 + d] } })
    p.array.set(home); a.needsUpdate = b.needsUpdate = p.needsUpdate = true
  }
  function build() {
    drop(dots); drop(web); drop(over); lit = ''
    const n = links.length, m = ix.edges.length, g = new BufferGeometry(), w = new InstancedBufferGeometry(), uv = [], index = []
    for (const [name, size] of [['p', 3], ['lit', 3], ['was', 2]]) g.setAttribute(name, new BufferAttribute(new Float32Array(n * size), size))
    g.setAttribute('wide', new BufferAttribute(Float32Array.from(links, sizeOf), 1))
    for (let k = 0; k <= BENDS; k++) { uv.push(k / BENDS, -1, k / BENDS, 1); if (k < BENDS) index.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2) }
    w.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2)); w.setIndex(index); w.instanceCount = m
    for (const [name, size] of [['a', 3], ['b', 3], ['lit', 3], ['was', 2]]) w.setAttribute(name, new InstancedBufferAttribute(new Float32Array(m * size), size))
    w.setAttribute('seed', new InstancedBufferAttribute(Float32Array.from({ length: m }, (_, k) => k), 1))
    dots = add(new Points(g, inks.dots), 3); web = add(new Mesh(w, inks.links), 2); over = add(new Mesh(w, inks.lit), 4); tie()
  }
  /** What the visitor turned by hand becomes where the camera is, so that its next move starts from there. */
  function settle() {
    for (const q of heading) q.multiply(twist.setFromAxisAngle(Y, turn.yaw)).multiply(twist.setFromAxisAngle(X, turn.pitch))
    cam.dist.x += Math.log(turn.zoom); Object.assign(turn, { yaw: 0, pitch: 0, zoom: 1, vy: 0, vp: 0 })
  }
  return {
    setGraph(next) {
      const held = game && { chill: game.chill, still: [...new Set([...game.still, ...game.offers.map(o => o.i)])].map(i => [ix.nodes[i].title, spot(i)]), had: threads[0]?.nodes.length ?? 1 }
      if (ix) clearThreads()
      const n = next.nodes.length
      if (!ix) { const l = layout(next); home = l.at; floorAt = l.dated.map(i => ({ x: l.time[i], year: next.nodes[i].year })); times.clear() }
      else { const places = next.nodes.map(v => { const i = byTitle.get(v.title); return i === undefined ? unwind(locate(v)) : root(i) }); home = new Float32Array(places.flat()) }
      at = new Float32Array(n * 3); for (let i = 0; i < n; i++) hang(i, root(i))
      ix = next; byTitle = new Map(ix.nodes.map((v, i) => [v.title, i])); marks = []; hover = shownPoint = chosen = -1
      links = ix.nodes.map((_, i) => ix.out[i].length + ix.in[i].length); known = links.map((_, i) => i).sort((a, b) => links[b] - links[a]).slice(0, 700)
      build(); wake()
      // Somebody is following a thread, and more was found: what hangs on the screen stays where it is.
      kept = held && { ...held, offers: [], still: held.still.flatMap(([t, p]) => { const i = byTitle.get(t); if (i === undefined) return []; moved.set(i, root(i)); hang(i, unwind(p)); return [i] }) }; if (kept) tie()
    },
    /** Hang up a case. With no thread, only mark its two ends. With a `hub`, all the threads hang from that one thing, and are looked at together. @param {{ nodes: number[], leaps: number[] }[]} next @param {{ title: string, year: number|null }[]} [ends] @param {{ root: number, back: boolean }|null} [hub] */
    show(next, ends = [], hub = null) {
      kept = null; clearThreads(); fan = hub && { ...hub, lit: -1, side: fanOut(next.map(t => t.nodes), hub) }; if (!fan) apart(next.map(t => t.nodes)); chosen = -1
      threads = next.map(t => {
        const at = t.nodes.map(spot), points = curve(at, t.leaps, t.leads); let was = null
        const sides = at.map((p, k) => { const s = fromSide(p, at[k + 1] ? plus(at[k + 1], p, -1) : plus(p, at[k - 1] ?? [1, 0, 0], -1), .3 + .12 * Math.cos(k * 1.7), was); was = s.f; return s.q })
        return { ...t, at, points, sides, lean: [], far: [], corner: [], string: string(points, true) }
      })
      trip = null; Object.assign(ride, { t: 0, s: { x: 0, v: 0 }, near: { x: 0, v: 0 } })
      settle(); marks = ends; drawn = 0; best = null; firm = ready ? 2 : 10; wake()
    },
    /**
     * Let somebody pull the thread themselves: `path` is what they have so far, `offers` what they can go on to, `goal` where it should end.
     * What hangs there already stays where it is, and only the new piece is drawn. `cold` when the end is out of reach.
     * With `back` the thread is followed the other way, from an effect to its causes. `goal` is -1 when there is none.
     */
    pull({ path, offers, goal, cold, back = false }) {
      const before = game ?? kept, had = game ? threads[0]?.nodes.length ?? 1 : kept?.had ?? 1, ends = goal < 0 ? [] : [goal]; kept = null
      if (!before) { clearThreads(); chosen = -1; trip = null; marks = []; Object.assign(ride, { t: 0, s: { x: 0, v: 0 }, near: { x: 0, v: 0 } }) }
      else { for (const o of before.offers) ghosts.push({ a: 1, string: o.string, reach: 9 }); for (const t of threads) ghosts.push({ a: 1, string: t.string, reach: t.nodes.length - 1 }) }
      apart([[...path, ...offers, ...ends]], new Set(before ? [...before.still, ...before.offers.map(o => o.i)] : []))
      const n = path.length - 1, last = path.at(-1), points = n > 0 ? curve(path.map(spot)) : []
      threads = n > 0 ? [{ nodes: path, leaps: [], leads: [], at: path.map(spot), points, sides: [], lean: [], far: [], corner: [], string: string(points, true) }] : []
      whole = n > 0 && path.length > had ? (n - 1) / n : 1; drawn = 0; settle()
      game = { goal, back, start: path[0], cold, chill: before?.chill ?? 0, tug: -1, since: performance.now(), was: before ? [...ahead] : null, still: [...path, ...ends], spots: [...(back || !ends.length ? path.slice(-2) : [last]), ...offers, ...ends].map(spot), offers: offers.map(i => ({ i, warm: 0, g: 0, string: string(curve([spot(last), spot(i)])) })) }
      best = null; hover = shownPoint = -1; firm = ready ? 2.4 : 10; wake()
    },
    /** The one under the finger. -1 for none. */
    tug(i) { if (game && game.tug !== i) { game.tug = i; wake() } if (fan) { const w = i === fan.root ? -1 : threads.findIndex(t => t.nodes.includes(i)); if (w !== fan.lit) { fan.lit = w; wake() } } },
    /** The last stop has been read: stand back, and let the whole thread light up. */
    finish(on, top = coda[0], bottom = coda[1]) { coda = [top, bottom]; if (on === done || filming) return; done = on; if (on) encore = 0; if (on) settle(); wake() },
    /** One picture of the whole case, w by h, drawn into `page`, with the case in `box`. The screen is put back before anyone can see. */
    snap(page, w, h, box) {
      if (!compiled || !threads.length) return
      const was = { W, H, ratio, crisp, ended, veil, drawn, born, chosen, best, near: ride.near.x, encore, sway }, cams = AXES.map(k => cam[k].x), heads = heading.map(q => q.clone()), turned = { ...turn }, held = new Map(tags)
      W = w / 2; H = h / 2; ratio = crisp = 2; cut = box; ended = drawn = born = 1; veil = ride.near.x = encore = sway = 0; chosen = -1; best = null; Object.assign(turn, { yaw: 0, pitch: 0, zoom: 1 }); tags.clear()
      fitScene(); words.width = w; words.height = h
      const aim = pose(); for (const k of AXES) cam[k].x = k === 'dist' ? Math.log(aim.dist) : aim[k]
      for (const q of heading) q.copy(aim.q)
      paint(performance.now(), .016, true, 0); page.drawImage(canvas, 0, 0, w, h); page.drawImage(words, 0, 0, w, h)
      ;({ W, H, ratio, crisp, ended, veil, drawn, born, chosen, best, encore, sway } = was); ride.near.x = was.near; cut = null; AXES.forEach((k, i) => { cam[k].x = cams[i] }); heading.forEach((q, i) => q.copy(heads[i])); Object.assign(turn, turned); tags.clear(); for (const [k, t] of held) tags.set(k, t)
      fitScene(); fit(words, crisp); paint(performance.now(), .016, still(), 0); wake()
    },
    /** Draw the case once more from its start, handing over each frame. null ends it. */
    film(each, box = null) {
      filming = each; cut = box; best = null; done = !each; if (!each) { drawn = 1; ratio = crisp = Math.min(2, devicePixelRatio); fitScene(); fit(words, crisp); wake(); return }
      trip = null; Object.assign(ride, { t: 0, s: { x: 0, v: 0 }, near: { x: 0, v: 0 } }); drawn = ended = encore = 0; ready = false; wake()
    },
    /** Give a stop its picture, as shades() makes them. */
    hang(title, { grey, width, height, paper }) {
      if (pictures.has(title)) return
      const texture = new DataTexture(grey, width, height, RedFormat); texture.minFilter = LinearMipmapLinearFilter; texture.magFilter = LinearFilter; texture.generateMipmaps = true; texture.unpackAlignment = 1; texture.needsUpdate = true
      pictures.set(title, { texture, paper, shape: width / height, shown: 0 })
      if (pictures.size > 40) { const [old, p] = pictures.entries().next().value; p.texture.dispose(); pictures.delete(old) } // a long evening of cases shouldn't fill the graphics card
      wake()
    },
    fitBetween(top, bottom) { if (top === room[0] && bottom === room[1]) return; room = [top, bottom]; wake() },
    /** Everything outside the graph, as x, y and z in 16 bits each, best known first. */
    setDust(points) { dust = points; drop(cloud); cloud = add(new Points(new BufferGeometry().setAttribute('p', new BufferAttribute(dust, 3, true)), inks.dust), 1); wake() },
    /** Go to a place on a thread: s counts stops from its start, near runs from 0 (the whole case) to 1 (beside the thread). */
    travel(next) { trip = next; low = next?.low || 1; wake() },
    /** Light up all that one concept led to and came from, as spread() finds them, and come round to it. -1 lets go. */
    select(i, after, before) {
      if (i === chosen) return
      settle(); chosen = i; side = null; reach = i < 0 ? null : { after, before }; hover = -1; firm = 2.2; wake()
    },
    /** Show a link being checked. The same key again changes its state: 'open', 'held' or 'torn'. */
    probe(key, ends, state) {
      const there = probes.find(p => p.key === key)
      if (there) { if (there.state !== state) { there.state = state; there.since = performance.now() } }
      else probes.push({ key, ends, state, since: performance.now(), string: string(curve(ends.map(locate))) })
      wake()
    },
  }
}
