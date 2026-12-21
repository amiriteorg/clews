/** Where the rest of Wikipedia's causes and effects hang in the space around the checked graph. */
import { index, type Graph } from '../web/search.js'
import { layout, radius, wind } from '../web/ball.js'

export interface Links { from: Uint32Array; dest: Uint32Array; p: Float32Array }
/** `of` gives, for a concept outside the graph, its place in `points`; `points` holds x, y and z as parts of 8 in 16 bits, best known first. */
export interface Field { points: Int16Array; of: Int32Array; /** And the other way: which concept each place in `points` is. */ who: number[] }

const noise = (i: number, salt: number) => (Math.imul(i + salt, 2654435761) >>> 0) / 2 ** 32

/**
 * Concepts in the graph stay where the page puts them. Each other one is pulled towards what it is joined to, then all are
 * spread out again so that they fill the same ball. Its date says how far out it is.
 */
export function field(graph: Graph, titles: string[], years: (number | null)[], fame: number[], { from, dest, p }: Links): Field {
  const n = titles.length, ix = index(graph), { at, time, dated } = layout(ix), known = new Map(graph.nodes.map((g, i) => [g.title, i])), pinned = titles.map(t => known.get(t) ?? -1)
  const x = new Float32Array(n), to = [0, 1, 2].map(() => new Float32Array(n)), floor = dated.map((i: number) => ({ x: time[i]!, year: graph.nodes[i]!.year! }))
  const along = (year: number) => { let lo = 0, hi = floor.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; floor[mid]!.year < year ? lo = mid + 1 : hi = mid } return floor[lo]?.x ?? 0 }
  for (let i = 0; i < n; i++) {
    const g = pinned[i]!, year = years[i]!
    if (g >= 0) { x[i] = time[g]!; const r = Math.hypot(at[g * 3]!, at[g * 3 + 1]!, at[g * 3 + 2]!); to.forEach((v, d) => { v[i] = at[g * 3 + d]! / r }); continue }
    const h = noise(i, 3) * 2 - 1, turn = noise(i, 91) * Math.PI * 2, ring = Math.sqrt(1 - h * h)
    to[0]![i] = Math.cos(turn) * ring; to[1]![i] = h; to[2]![i] = Math.sin(turn) * ring
    // A year is a stretch and not a sheet: the busiest are wide enough to see.
    x[i] = year === null ? NaN : along(year) + (along(year + 1) - along(year)) * noise(i, 77) + (noise(i, 41) - .5) * .008
  }
  const sum = [0, 1, 2, 3].map(() => new Float32Array(n)), weight = new Float32Array(n)
  for (let round = 0; round < 8; round++) {
    for (const s of sum) s.fill(0); weight.fill(0)
    for (let e = 0; e < from.length; e++) {
      const w = p[e]!; if (w < .2) continue
      for (const [i, j] of [[from[e]!, dest[e]!], [dest[e]!, from[e]!]] as const) {
        if (pinned[i]! >= 0 || Number.isNaN(x[j]!)) continue
        for (let d = 0; d < 3; d++) sum[d]![i]! += to[d]![j]! * w
        sum[3]![i]! += x[j]! * w; weight[i]! += w
      }
    }
    for (let i = 0; i < n; i++) if (weight[i]) {
      if (years[i] === null && pinned[i]! < 0) x[i] = sum[3]![i]! / weight[i]! + (noise(i, 13) - .5) * .035
      for (let d = 0; d < 3; d++) to[d]![i] = .35 * to[d]![i]! + .65 * sum[d]![i]! / weight[i]!
    }
  }
  const rest = Array.from({ length: n }, (_, i) => i).filter(i => pinned[i]! < 0), points = new Int16Array(rest.length * 3), of = new Int32Array(n).fill(-1), place = new Float32Array(n * 3)
  for (const i of rest) if (Number.isNaN(x[i]!)) x[i] = .05 + .9 * noise(i, 29)
  const order = [...rest].sort((a, b) => x[a]! - x[b]!), BIN = 500, high = (i: number) => to[1]![i]! / (Math.hypot(to[0]![i]!, to[1]![i]!, to[2]![i]!) || 1)
  for (let s = 0; s < order.length; s += BIN) {
    const part = order.slice(s, s + BIN).sort((a, b) => high(a) - high(b))
    part.forEach((i, k) => {
      const h = (k + noise(i, 17)) / part.length * 2 - 1, turn = Math.atan2(to[2]![i]!, to[0]![i]!) + (noise(i, 7) - .5) * .5, ring = Math.sqrt(1 - h * h)
      // A few hang a little way off the ball, so that it has no hard edge.
      const r = radius(x[i]!) * (1 + .16 * noise(i, 23) ** 6)
      place.set(wind([Math.cos(turn) * ring * r, h * r, Math.sin(turn) * ring * r]), i * 3)
    })
  }
  rest.sort((a, b) => fame[b]! - fame[a]! || a - b)
  rest.forEach((i, k) => { of[i] = k; for (let d = 0; d < 3; d++) points[k * 3 + d] = Math.round(Math.max(-1, Math.min(1, place[i * 3 + d]! / 8)) * 32767) })
  return { points, of, who: rest }
}
