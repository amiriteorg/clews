// Pictures of the stops of a case, for the scene to weave: the lead image of each article where Wikipedia has a free one.
// They come straight from Wikipedia to the visitor's browser. Nothing here is kept.

const API = 'https://en.wikipedia.org/w/api.php?format=json&formatversion=2&origin=*&action=query'
const TALL = 1.28, WIDE = 1.65 // how far from square a picture may be before it is cut

/** @typedef {{ src: string, file: string, by: string, page: string }} Found */
/** @type {Map<string, Promise<Found|null>>} */ const known = new Map()
const plain = html => new DOMParser().parseFromString(html ?? '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim()

/** Where the pictures of these articles are, and who made them. @param {string[]} titles @returns {Promise<Map<string, Found>>} */
export async function find(titles) {
  const open = titles.filter(t => !known.has(t))
  if (open.length) {
    const asked = ask(open).catch(() => new Map())
    for (const t of open) known.set(t, asked.then(m => m.get(t) ?? null))
  }
  return new Map((await Promise.all(titles.map(async t => [t, await known.get(t)]))).filter(x => x[1]))
}

async function ask(titles) {
  const get = async query => (await (await fetch(`${API}&${query}`)).json()).query ?? {}
  const found = new Map(), said = await get(`prop=pageimages&piprop=thumbnail|name&pithumbsize=500&pilicense=free&redirects=1&titles=${encodeURIComponent(titles.join('|'))}`)
  // An article can have moved since the graph was made, so its new name is followed back to ours.
  const back = new Map([...(said.normalized ?? []), ...(said.redirects ?? [])].map(r => [r.to, r.from])), ours = t => { for (let k = 0; k < 4 && !titles.includes(t) && back.has(t); k++) t = back.get(t); return t }
  for (const p of said.pages ?? []) if (p.thumbnail && !/\.svg$/i.test(p.pageimage)) found.set(ours(p.title), { src: p.thumbnail.source, file: p.pageimage, by: '', page: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(p.pageimage)}` })
  if (!found.size) return found
  const about = await get(`prop=imageinfo&iiprop=extmetadata|url&iiextmetadatafilter=Artist|LicenseShortName&titles=${encodeURIComponent([...found.values()].map(f => `File:${f.file}`).join('|'))}`)
  const byName = new Map((about.pages ?? []).map(p => [p.title.replace(/^File:/, '').replaceAll(' ', '_'), p.imageinfo?.[0]]))
  for (const [title, f] of found) {
    const info = byName.get(f.file.replaceAll(' ', '_')), licence = plain(info?.extmetadata?.LicenseShortName?.value)
    // Nobody to thank and no licence to name: better no picture than one without its credit.
    if (!licence) { found.delete(title); continue }
    const who = plain(info.extmetadata.Artist?.value)
    f.by = [who.length > 60 ? `${who.slice(0, 58)}…` : who, licence].filter(Boolean).join(', '); f.page = info.descriptionurl ?? f.page
  }
  return found
}

/** A picture as so many shades of grey, spread from black to white, with whether it lies on white paper. @param {string} src */
export async function shades(src) {
  const image = await createImageBitmap(await (await fetch(src)).blob()), shape = Math.min(WIDE, Math.max(1 / TALL, image.width / image.height))
  const w = Math.min(image.width, image.height * shape), h = Math.min(image.height, image.width / shape), W = Math.round(Math.min(384, 384 * shape)) & ~3, H = Math.round(W / shape)
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H)
  // Cut from the sides evenly, and from the foot rather than the head.
  x.drawImage(image, (image.width - w) / 2, (image.height - h) * .22, w, h, 0, 0, W, H); image.close()
  const { data } = x.getImageData(0, 0, W, H), grey = new Uint8Array(W * H), tally = new Uint32Array(256)
  for (let i = 0; i < grey.length; i++) tally[grey[i] = Math.round(data[i * 4] * .3 + data[i * 4 + 1] * .59 + data[i * 4 + 2] * .11)]++
  const at = part => { let n = part * grey.length, v = 0; while (v < 255 && (n -= tally[v]) > 0) v++; return v }, low = at(.02), high = Math.max(low + 40, at(.98)), mid = Math.min(.75, Math.max(.25, (at(.5) - low) / (high - low))), bend = Math.log(.5) / Math.log(mid)
  let edge = 0; for (let k = 0; k < W; k++) edge += grey[k] + grey[(H - 1) * W + k]; for (let k = 0; k < H; k++) edge += grey[k * W] + grey[k * W + W - 1]
  const paper = edge / (W + H) / 2 > 226
  // The middle shade is brought half-way, so that dark and pale pictures weave equally well. Drawings on paper keep their paper.
  for (let i = 0; i < grey.length; i++) { const v = Math.min(1, Math.max(0, (grey[i] - low) / (high - low))); grey[i] = Math.round(255 * (paper ? v : v ** bend)) }
  return { grey, width: W, height: H, paper }
}
