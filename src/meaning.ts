/**
 * Finds a concept from a description of it: "that volcano that ruined summer".
 * The model (potion-retrieval-32M, MIT) is a table with one vector for each piece of a word, and a text is the average of its pieces.
 * So there is no runtime, no service and nothing to store: every concept is placed when the server starts.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Embed = (text: string) => Float32Array

export function openModel(dir: string): Model | undefined {
  if (!existsSync(join(dir, 'model.safetensors')) || !existsSync(join(dir, 'tokenizer.json'))) return undefined
  const file = readFileSync(join(dir, 'model.safetensors')), head = Number(file.readBigUInt64LE(0))
  const { shape: [rows, size], data_offsets: [a, b], dtype } = JSON.parse(file.toString('utf8', 8, 8 + head)).embeddings as { shape: [number, number]; data_offsets: [number, number]; dtype: string }
  if (dtype !== 'F32') throw new Error(`The word vectors are ${dtype}, not F32.`)
  // Copied, because a Float32Array must start on a multiple of four bytes.
  const table = new Float32Array(new Uint8Array(file.subarray(8 + head + a, 8 + head + b)).buffer, 0, rows * size)
  const vocab = new Map(Object.entries(JSON.parse(readFileSync(join(dir, 'tokenizer.json'), 'utf8')).model.vocab as Record<string, number>))
  const known = new Map<string, number[]>()

  /** The longest pieces of a word that the table has, from the left. A word with a piece it lacks counts for nothing. */
  function pieces(word: string): number[] {
    const had = known.get(word)
    if (had) return had
    const out: number[] = []
    for (let i = 0; i < word.length; ) {
      let j = word.length, id: number | undefined
      for (; j > i; j--) if ((id = vocab.get((i ? '##' : '') + word.slice(i, j))) !== undefined) break
      if (id === undefined) { out.length = 0; break }
      out.push(id); i = j
    }
    if (known.size < 200_000) known.set(word, out)
    return out
  }

  function embed(text: string) {
    const v = new Float32Array(size)
    for (const word of text.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '').match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []) {
      if (word.length > 100) continue
      for (const id of pieces(word)) for (let k = 0, at = id * size; k < size; k++) v[k]! += table[at + k]!
    }
    let sum = 0
    for (const x of v) sum += x * x
    if (sum) for (let k = 0, by = 1 / Math.sqrt(sum); k < size; k++) v[k]! *= by
    return v
  }
  return { size, embed }
}

export type Model = { size: number; embed: Embed }
/** Links between concepts, by number, with how likely each is. */
export type Ties = { from: ArrayLike<number>; dest: ArrayLike<number>; weight: ArrayLike<number> }

/**
 * Concepts by what they are and by what they caused or came from. A one-line description rarely says that an eruption
 * ruined a summer, but the links do. `fame` is how many articles mention each concept.
 */
export function byMeaning({ size, embed }: Model, texts: string[], ties: Ties, fame: (i: number) => number) {
  const n = texts.length, own = new Float32Array(n * size), near = new Float32Array(n * size)
  texts.forEach((t, i) => own.set(embed(t), i * size))
  for (let e = 0; e < ties.from.length; e++) {
    const a = ties.from[e]! * size, b = ties.dest[e]! * size, w = ties.weight[e]!
    for (let k = 0; k < size; k++) { near[a + k]! += w * own[b + k]!; near[b + k]! += w * own[a + k]! }
  }
  // One byte a number is plenty for ranking, and keeps 100,000 concepts in 50 MB.
  const all = new Int8Array(n * size), SCALE = 300, lift = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let k = i * size; k < (i + 1) * size; k++) sum += near[k]! * near[k]!
    const by = .6 / (Math.sqrt(sum) || 1)
    for (let k = i * size; k < (i + 1) * size; k++) all[k] = Math.max(-127, Math.min(127, Math.round((own[k]! + by * near[k]!) * SCALE)))
    lift[i] = .09 * Math.log10(1 + fame(i))
  }
  return (text: string, count: number): number[] => {
    const q = embed(text), best: { i: number; score: number }[] = []
    if (!q.some(Boolean)) return []
    for (let i = 0, at = 0; i < n; i++, at += size) {
      let dot = 0
      for (let k = 0; k < size; k++) dot += q[k]! * all[at + k]!
      const score = dot / SCALE + lift[i]!
      if (best.length === count && score <= best[count - 1]!.score) continue
      let j = best.length
      while (j && best[j - 1]!.score < score) j--
      best.splice(j, 0, { i, score }); if (best.length > count) best.pop()
    }
    return best.map(b => b.i)
  }
}
