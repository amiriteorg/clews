// Everything one concept led to, or came from, each by a shortest chain that keeps the rules in search.js.
import { fits } from './search.js'

/** @typedef {import('./search.js').Index} Index */
/** @param {number} year */
const slack = year => (year > 1900 ? 1 : year > 1500 ? 10 : year > 500 ? 40 : 100)

/**
 * `step` says how many links away each concept is (0 for the root, -1 when no chain gets there), and `via` which link and which neighbour lead back to it.
 * @param {Index} ix @param {number} root @param {boolean} [back] what it came from, not what it led to @param {number} [most]
 */
export function spread(ix, root, back = false, most = 10) {
  const step = new Array(ix.nodes.length).fill(-1), via = /** @type {({ edge: number, from: number }|undefined)[]} */ (new Array(ix.nodes.length)), at = i => /** @type {import('./search.js').Node} */ (ix.nodes[i])
  // Going forward, how late the chain has got. Going back, how late whatever comes before may be.
  const year = new Float64Array(ix.nodes.length), first = at(root), ended = v => (v.end === null ? Infinity : v.end + slack(v.end))
  step[root] = 0; year[root] = back ? ended(first) : first.year ?? -Infinity
  let ring = [root]
  for (let d = 1; d <= most && ring.length; d++) {
    /** @type {number[]} */
    const next = []
    for (const i of ring) {
      const here = at(i)
      // A general phenomenon, or something long established, can end a chain but not carry it on.
      if (d > 1 && here.kind === 'phenomenon') continue
      if (!back && here.kind === 'development' && here.year !== null && /** @type {number} */ (year[i]) > here.year + slack(/** @type {number} */ (year[i]))) continue
      const till = back && here.kind === 'development' && here.year !== null && d > 1 ? Math.min(/** @type {number} */ (year[i]), here.year + slack(here.year)) : /** @type {number} */ (year[i])
      for (const k of (back ? ix.in : ix.out)[i] ?? []) {
        const e = /** @type {import('./search.js').Edge} */ (ix.edges[k]), j = back ? e.from : e.to, there = at(j)
        if (step[j] !== -1) continue
        if (back ? (there.year ?? -Infinity) > till || (e.weakens && i !== root) : !fits(till, there)) continue
        step[j] = d; via[j] = { edge: k, from: i }
        year[j] = back ? Math.min(till, ended(there)) : Math.max(till, there.year ?? -Infinity)
        // What was weakened can't go on to act.
        if (back || !e.weakens) next.push(j)
      }
    }
    ring = next
  }
  return { root, step, via }
}
