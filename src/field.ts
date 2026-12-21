/** Where the rest of Wikipedia's causes and effects hang in the space around the checked graph. */
import { index, type Graph } from '../web/search.js'
import { layout, LONG, WIDE } from '../web/world.js'

export interface Links { from: Uint32Array; dest: Uint32Array; p: Float32Array }
/** `of` gives, for a concept outside the graph, its place in `points`; `points` holds x, y and z as parts of 8 in 16 bits, best known first. */
export interface Field { points: Int16Array; of: Int32Array; /** And the other way: which concept each place in `points` is. */ who: number[] }

const noise = (i: number, salt: number) => (Math.imul(i + salt, 2654435761) >>> 0) / 2 ** 32

/**
 * Concepts in the graph stay where the page puts them. Each other one is pulled towards what it is joined to, then all are
 * spread out again so that they fill the same tube. Its date says how far along it is.
 */
export function field(graph: Graph, titles: string[], years: (number | null)[], fame: number[], { from, dest, p }: Links): Field {
  const n = titles.length, ix = index(graph), { at, dated } = layout(ix), known = new Map(graph.nodes.map((g, i) => [g.title, i])), pinned = titles.map(t => known.get(t) ?? -1)
  const x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n), floor = dated.map((i: number) => ({ x: at[i * 3]!, year: graph.nodes[i]!.year! }))
  const along = (year: number) => { let lo = 0, hi = floor.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; floor[mid]!.year < year ? lo = mid + 1 : hi = mid } return floor[lo]?.x ?? 0 }
  for (let i = 0; i < n; i++) {
    const g = pinned[i]!, year = years[i]!
    if (g >= 0) { x[i] = at[g * 3]!; y[i] = at[g * 3 + 1]! / .82 / WIDE; z[i] = at[g * 3 + 2]! / WIDE; continue }
    const r = Math.sqrt(noise(i, 3)), turn = noise(i, 91) * Math.PI * 2
    y[i] = Math.sin(turn) * r; z[i] = Math.cos(turn) * r
    // A year is a stretch and not a sheet: the busiest are wide enough to see.
    x[i] = year === null ? NaN : along(year) + (along(year + 1) - along(year)) * noise(i, 77) + (noise(i, 41) - .5) * .12
  }
  const sum = [0, 1, 2].map(() => new Float32Array(n)), weight = new Float32Array(n)
  for (let round = 0; round < 8; round++) {
    for (const s of sum) s.fill(0); weight.fill(0)
    for (let e = 0; e < from.length; e++) {
      const w = p[e]!; if (w < .2) continue
      for (const [i, j] of [[from[e]!, dest[e]!], [dest[e]!, from[e]!]] as const) {
        if (pinned[i]! >= 0 || Number.isNaN(x[j]!)) continue
        sum[0]![i]! += x[j]! * w; sum[1]![i]! += y[j]! * w; sum[2]![i]! += z[j]! * w; weight[i]! += w
      }
    }
    for (let i = 0; i < n; i++) if (weight[i]) {
      if (years[i] === null && pinned[i]! < 0) x[i] = sum[0]![i]! / weight[i]! + (noise(i, 13) - .5) * .5
      y[i] = .35 * y[i]! + .65 * sum[1]![i]! / weight[i]!; z[i] = .35 * z[i]! + .65 * sum[2]![i]! / weight[i]!
    }
  }
  const rest = Array.from({ length: n }, (_, i) => i).filter(i => pinned[i]! < 0)
  for (const i of rest) if (Number.isNaN(x[i]!)) x[i] = (noise(i, 29) - .5) * LONG * .9
  const order = [...rest].sort((a, b) => x[a]! - x[b]!), BIN = 500
  for (let s = 0; s < order.length; s += BIN) {
    const part = order.slice(s, s + BIN).sort((a, b) => Math.hypot(y[a]!, z[a]!) - Math.hypot(y[b]!, z[b]!))
    part.forEach((i, k) => {
      const turn = Math.atan2(y[i]!, z[i]!) + (noise(i, 7) - .5) * .5, r = Math.sqrt((k + noise(i, 17)) / part.length) * (1 + .16 * noise(i, 23) ** 3)
      y[i] = Math.sin(turn) * r; z[i] = Math.cos(turn) * r
    })
  }
  rest.sort((a, b) => fame[b]! - fame[a]! || a - b)
  const points = new Int16Array(rest.length * 3), of = new Int32Array(n).fill(-1), part = (v: number) => Math.round(Math.max(-1, Math.min(1, v / 8)) * 32767)
  rest.forEach((i, k) => { of[i] = k; points[k * 3] = part(x[i]!); points[k * 3 + 1] = part(y[i]! * WIDE * .82); points[k * 3 + 2] = part(z[i]! * WIDE) })
  return { points, of, who: rest }
}
