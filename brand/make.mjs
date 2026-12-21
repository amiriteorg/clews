// Writes every logo file, app icon and the default share card from web/scene.js. Run: npm run brand
import { readFileSync, writeFileSync } from 'node:fs'
import opentype from 'opentype.js'
import { clew, DAY, NIGHT, weave } from '../web/scene.js'
import { answer, index, slugs, stops } from '../web/search.js'
import { cardPng, toPng } from '../src/card.ts'

const here = p => new URL(p, import.meta.url)
const buffer = readFileSync(here('FamiljenGrotesk-700.ttf'))
const font = opentype.parse(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
const SIZE = 150, SPACING = { letterSpacing: -.035 }
/** Outlined, so the wordmark needs no font installed. */
const word = fill => `<path d="${font.getPath('Clews', 0, 0, SIZE, SPACING).toPathData(2)}" fill="${fill}"/>`
const wordWidth = font.getAdvanceWidth('Clews', SIZE, SPACING)
const svg = (x, y, w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[x, y, w, h].map(n => +n.toFixed(1)).join(' ')}">${body}</svg>\n`

/** The mark: the wound circle with its loose strand, ending in the effect. */
const { width, exit } = weave(5)
const mark = colour => `<path d="M60,${exit.toFixed(2)}H176" stroke="${colour}" stroke-width="${width.toFixed(2)}"/>${clew(colour)}<circle cx="184" cy="${exit.toFixed(2)}" r="24" fill="${colour}"/>`
const files = {
  mark: svg(-104, -104, 316, 208, mark(DAY.thread)),
  'mark-black': svg(-104, -104, 316, 208, mark('#000')),
  'mark-white': svg(-104, -104, 316, 208, mark('#fff')),
  wordmark: svg(0, -112, wordWidth, 118, word(DAY.ink)),
}
const lockup = (thread, ink) => svg(-78, -78, 78 + 186 + wordWidth, 156, `<g transform="scale(.75)">${mark(thread)}</g><g transform="translate(184 53)">${word(ink)}</g>`)
files.logo = lockup(DAY.thread, DAY.ink)
files['logo-night'] = lockup(NIGHT.thread, NIGHT.ink)
files['logo-black'] = lockup('#000', '#000')
files['logo-white'] = lockup('#fff', '#fff')
for (const [name, body] of Object.entries(files)) writeFileSync(here(`logo/${name}.svg`), body)

// In an app icon the strand runs off the edge: the rest of the thread is inside.
// Four strands instead of five, so they survive at 16 pixels.
const bold = weave(4)
const icon = (radius, s) => svg(0, 0, 512, 512, `<clipPath id="tile"><rect width="512" height="512" rx="${radius}"/></clipPath><g clip-path="url(#tile)"><rect width="512" height="512" fill="${DAY.thread}"/><g transform="translate(236 256) scale(${s})"><path d="M60,${bold.exit.toFixed(2)}H400" stroke="#fff" stroke-width="${bold.width.toFixed(2)}"/>${clew('#fff', 4)}</g></g>`)
// The same ball and strand with no tile behind them, in the red of the thread. And the ball by itself.
const strand = `<path d="M60,${bold.exit.toFixed(2)}H170" stroke="${DAY.thread}" stroke-width="${bold.width.toFixed(2)}"/>`, bare = { ball: svg(-100, -100, 270, 200, strand + clew(DAY.thread, 4)), 'ball-only': svg(-100, -100, 200, 200, clew(DAY.thread, 4)) }
for (const [name, body] of Object.entries(bare)) { writeFileSync(here(`logo/${name}.svg`), body); writeFileSync(here(`logo/${name}.png`), toPng(body, name === 'ball' ? 1350 : 1000)) }
writeFileSync(here('../web/ball.svg'), bare.ball)
writeFileSync(here('../web/icon.svg'), icon(112, 1.62))
writeFileSync(here('../assets/icon.svg'), icon(112, 1.62))
for (const [name, size, radius, s] of [['icon-192', 192, 112, 1.62], ['icon-512', 512, 112, 1.62], ['icon-maskable', 512, 0, 1.35], ['apple-touch-icon', 180, 0, 1.55]])
  writeFileSync(here(`../web/${name}.png`), toPng(icon(radius, s), size))

// For browser tabs. Safari and older browsers don't read the SVG, so they get PNGs, three of them packed in one .ico.
writeFileSync(here('../web/icon-96.png'), toPng(icon(112, 1.62), 96))
const small = [16, 32, 48].map(size => ({ size, png: toPng(icon(size === 16 ? 72 : 112, size === 16 ? 1.95 : 1.75), size) })), head = Buffer.alloc(6 + 16 * small.length)
head.writeUInt16LE(1, 2); head.writeUInt16LE(small.length, 4)
let offset = head.length
small.forEach(({ size, png }, i) => { const at = 6 + i * 16; head.set([size, size], at); head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6); head.writeUInt32LE(png.length, at + 8); head.writeUInt32LE(offset, at + 12); offset += png.length })
writeFileSync(here('../web/favicon.ico'), Buffer.concat([head, ...small.map(s => s.png)]))

// The brand's own example comes out of the graph like any other chain, so it can't show one that doesn't exist.
const ix = index(JSON.parse(readFileSync(here('../web/graph.json'), 'utf8'))), at = slugs(ix)
const { path, headline } = answer(ix, at.get('treaty-of-versailles'), at.get('internet'), 5)
if (!path || path.leaps.length) throw new Error('The brand chain is no longer in the graph: pick another')
writeFileSync(here('../web/card.png'), cardPng(headline, stops(ix, path)))
const guide = readFileSync(here('index.html'), 'utf8')
writeFileSync(here('index.html'), guide.replace(/\/\*CHAIN\*\/.*?\/\*END\*\//, () => `/*CHAIN*/${JSON.stringify(stops(ix, path))}/*END*/`))
console.log(Object.keys(files).map(f => `logo/${f}.svg`).join(' '), '+ icons, card and guide')
