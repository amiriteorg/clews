// History as one ball of thread, wound from the inside out: the oldest things are at its core and today is its surface. A cause
// is as a rule further in than its effect, and things that caused each other lie in the same direction from the middle.
export const R = 5, CORE = .8, WIND = 2.5
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t
const noise = (i, salt) => (Math.imul(i + salt, 2654435761) >>> 0) / 2 ** 32

/** How far from the middle a time lies, for a time from 0, the oldest, to 1, today. */
export const radius = t => CORE + (R - CORE) * clamp(t, 0, 1) ** .6
/** The ball is wound: the further out something is, the further round it has turned. The shaders do the same. @param {number[]} p @param {number} [by] @returns {number[]} */
export function wind(p, by = 1) { const [x = 0, y = 0, z = 0] = p; const a = by * WIND * Math.hypot(x, y, z) / R, c = Math.cos(a), s = Math.sin(a); return [x * c + z * s, y, z * c - x * s] }
/** @param {number[]} p */
export const unwind = p => wind(p, -1)
/** A direction from its height, -1 to 1, and its turn, 0 to 1. Even heights and turns make an even sphere. */
export function direction(h, turn) { const ring = Math.sqrt(Math.max(0, 1 - h * h)), a = turn * Math.PI * 2; return [Math.cos(a) * ring, h, Math.sin(a) * ring] }

/**
 * Where every concept goes, before the winding. The same graph always gives the same place.
 * `time` is 0 for the oldest and 1 for today, and `dated` lists the concepts with a year, oldest first.
 */
export function layout(ix) {
  const n = ix.nodes.length, time = new Float32Array(n), year = i => ix.nodes[i].year
  const dated = ix.nodes.flatMap((v, i) => (v.year === null ? [] : [i])).sort((a, b) => year(a) - year(b) || a - b)
  const oldest = Math.max(-4000, dated.length ? year(dated[0]) : 0)
  // Half by order and half by age: the last two centuries get room without squeezing out antiquity.
  dated.forEach((i, k) => { time[i] = .62 * k / Math.max(1, dated.length - 1) + .38 * (1 - Math.log(2040 - clamp(year(i), oldest, 2039)) / Math.log(2040 - oldest)) })
  const near = ix.nodes.map((_, i) => [...ix.out[i].map(e => ix.edges[e].to), ...ix.in[i].map(e => ix.edges[e].from)])
  const mean = (list, of) => { let s = 0; for (const i of list) s += of[i]; return s / list.length }
  ix.nodes.forEach((v, i) => { if (v.year === null) { const known = near[i].filter(j => ix.nodes[j].year !== null); time[i] = known.length ? mix(mean(known, time), time[known[Math.floor(noise(i, 13) * known.length)]], .55) : .1 + .85 * noise(i, 29) } })
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => time[a] - time[b]), BIN = 120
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
  const h = ix.spot?.h ?? across(1, 30), turn = ix.spot?.turn ?? across(9_001, 9), at = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) { const r = radius(time[i] + (noise(i, 77) - .5) * .012); direction(h[i] * 2 - 1, turn[i]).forEach((v, d) => { at[i * 3 + d] = v * r }) }
  return { at, time, dated, h, turn }
}

/** A direction part of the way from one to another, along the shortest way round. */
export function between(a, b, t) {
  const c = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1), w = Math.acos(c)
  if (w < .01) return a.map((v, d) => mix(v, b[d], t))
  if (w > 3.1) { const side = Math.abs(a[1]) < .9 ? [-a[2], 0, a[0]] : [0, a[2], -a[1]], l = Math.hypot(...side), m = side.map(v => v / l); return t < .5 ? between(a, m, t * 2) : between(m, b, t * 2 - 1) }
  const s = Math.sin(w), p = Math.sin((1 - t) * w) / s, q = Math.sin(t * w) / s
  return a.map((v, d) => v * p + b[d] * q)
}
