/**
 * Reads a whole Wikipedia dump for leads, with no model and no requests to Wikipedia.
 *   node src/scan.ts <pages-articles-multistream.xml.bz2> <offsets.gz> <out folder> [workers] [first block] [blocks]
 * offsets.gz: the start of every bz2 stream, one per line (column 1 of the dump's own index file).
 * Writes part-N.tsv files: A title, kind, year, end, length, description / R from, to / C article, cause, effect, relation, weight, cue, distances, quote,
 * and links.bin, how many links point at each title, by hash.
 */
import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { gunzipSync } from 'node:zlib'
import { describe, findLeads, tidy } from './cues.ts'
import { readParagraphs } from './wiki.ts'

/** Two hashes and the smaller count, so that a collision has to happen twice to matter. */
export const SLOTS = 2 ** 25
export function slotsOf(title: string): [number, number] {
  let a = 2166136261, b = 5381
  for (let i = 0; i < title.length; i++) { const c = title.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) + c) | 0 }
  return [(a >>> 0) % SLOTS, SLOTS + (Math.imul(b ^ (b >>> 15), 2654435761) >>> 0) % SLOTS]
}

const BATCH = 60 // bz2 streams at a time, 100 pages each
const xml = (s: string) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#039;', "'").replaceAll('&amp;', '&')
const flat = (s: string) => s.replace(/[\t\n\r]+/g, ' ')

if (isMainThread && process.argv[1]?.endsWith('scan.ts')) {
  const [dump, offsetsFile, out, workers = '14', first = '0', many = '1e9'] = process.argv.slice(2) as [string, string, string]
  const have = statSync(dump).size
  const offsets = gunzipSync(readFileSync(offsetsFile)).toString().trim().split('\n').map(Number).filter(o => o <= have)
  mkdirSync(out, { recursive: true })
  const counts = new SharedArrayBuffer(SLOTS * 2 * 4), end = Math.min(offsets.length - 1, Number(first) + Number(many)), t0 = Date.now()
  let next = Number(first), done = 0, leads = 0, articles = 0
  await Promise.all(Array.from({ length: Number(workers) }, (_, n) => new Promise<void>((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { dump, counts, out: join(out, `part-${n}.tsv`) } })
    const give = () => {
      if (next >= end) return w.postMessage(null)
      const last = Math.min(end, next + BATCH); w.postMessage([offsets[next], offsets[last]]); next = last
    }
    w.on('message', m => { done += m.streams ?? 0; leads += m.leads ?? 0; articles += m.articles ?? 0; if (m.streams && Math.floor(done / 6000) > Math.floor((done - m.streams) / 6000)) console.log(`${done}/${end - Number(first)} blocks, ${articles} articles, ${leads} leads, ${Math.round((Date.now() - t0) / 1000)} s`); give() })
    w.on('error', no); w.on('exit', () => ok())
  })))
  writeFileSync(join(out, 'links.bin'), new Uint8Array(counts))
  console.log(`${articles} articles, ${leads} leads, ${Math.round((Date.now() - t0) / 1000)} s`)
} else if (!isMainThread) {
  const { dump, counts, out } = workerData as { dump: string; counts: SharedArrayBuffer; out: string }
  const input = openSync(dump, 'r'), output = openSync(out, 'w'), links = new Uint32Array(counts)
  const count = (title: string) => { for (const s of slotsOf(title)) Atomics.add(links, s, 1) }
  parentPort!.on('message', async (range: [number, number] | null) => {
    if (!range) { closeSync(output); return parentPort!.close() }
    const packed = Buffer.alloc(range[1] - range[0]); readSync(input, packed, 0, packed.length, range[0])
    const text = await new Promise<string>((ok, no) => {
      const p = spawn('bzip2', ['-dc']), parts: Buffer[] = []
      p.stdout.on('data', d => parts.push(d)); p.on('error', no); p.stdin.on('error', () => {}); p.on('close', () => ok(Buffer.concat(parts).toString('utf8'))); p.stdin.end(packed)
    })
    let lines = '', leads = 0, articles = 0
    for (const page of text.split('<page>').slice(1)) {
      if (!page.includes('<ns>0</ns>')) continue
      const title = xml(/<title>([^<]*)/.exec(page)?.[1] ?? ''), to = /<redirect title="([^"]*)"/.exec(page)?.[1]
      if (to !== undefined) {
        // A redirect into a section keeps its own name: the section's article is a broader thing.
        if (!/#REDIRECT[^\]]*#/i.test(page)) lines += `R\t${title}\t${xml(to)}\n`
        continue
      }
      const at = page.indexOf('<text'), open = page.indexOf('>', at) + 1, wikitext = xml(page.slice(open, page.indexOf('</text>', open)))
      if (at < 0 || !wikitext) continue
      for (const t of new Set([...wikitext.matchAll(/\[\[([^\]|#<>[\n]+)/g)].map(m => tidy(m[1]!)))) count(t)
      articles++
      try {
        const paragraphs = readParagraphs(wikitext), about = describe(title, wikitext, (paragraphs[0]?.text ?? '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').slice(0, 400))
        if (about.kind === 'skip') continue
        lines += `A\t${title}\t${about.kind}\t${about.year ?? ''}\t${about.end ?? ''}\t${wikitext.length}\t${flat(about.description)}\n`
        for (const l of findLeads(title, paragraphs.map(p => p.text))) { leads++; lines += `C\t${title}\t${l.cause}\t${l.effect}\t${l.relation}\t${l.weight}\t${l.cue}\t${l.left}\t${l.right}\t${flat(l.quote)}\n` }
      } catch (e) { console.error(`${title}: ${(e as Error).message}`) }
    }
    writeSync(output, lines)
    parentPort!.postMessage({ streams: BATCH, leads, articles })
  })
  parentPort!.postMessage({})
}
