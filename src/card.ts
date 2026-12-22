import { Resvg } from '@resvg/resvg-js'
import { fileURLToPath } from 'node:url'
import { DAY, fan, scene } from '../web/scene.js'

const font = (w: number) => fileURLToPath(new URL(`../brand/FamiljenGrotesk-${w}.ttf`, import.meta.url))
const escape = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

/** Break a headline into lines that fit, at the largest size that needs no more than three. */
function headline(text: string, width: number) {
  for (const size of [68, 58, 50, 42]) {
    const max = Math.floor(width / (size * .52)), lines = ['']
    for (const w of text.split(' ')) { const l = lines.at(-1)!; if (l && l.length + w.length + 1 > max) lines.push(w); else lines[lines.length - 1] = l ? `${l} ${w}` : w }
    if (lines.length <= (size > 42 ? 2 : 3) || size === 42) return { size, lines: lines.slice(0, 3) }
  }
  throw new Error('unreachable')
}

/** The picture a shared chain shows in a feed: 1200 by 630, always in the daylight colours. */
export const cardSvg = (title: string, stops: { title: string; when: string }[] | null) => sheet(title, scene(stops, 1080, 340, DAY, 1.3))

function sheet(title: string, picture: string) {
  const { size, lines } = headline(title, 1080)
  const top = 150 + size * .3
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<style>text{font-family:'Familjen Grotesk';font-weight:700;fill:${DAY.ink}} .pic text{font-size:21px} .pic .y{font-weight:400}</style>
<rect width="1200" height="630" fill="${DAY.paper}"/>
<text x="60" y="82" font-size="34" letter-spacing="-.6">Clews</text>
${lines.map((l, i) => `<text x="60" y="${top + i * size * 1.06}" font-size="${size}" letter-spacing="${-size * .018}">${escape(l)}</text>`).join('')}
<g class="pic" transform="translate(60 ${lines.length > 2 ? 290 : 262})">${picture}</g></svg>`
}

export const cardPng = (title: string, stops: { title: string; when: string }[] | null) =>
  toPng(cardSvg(title, stops), 1200)

/** The same for all that led to one thing, or came of it. */
export const fanPng = (title: string, ways: { near: string; far: string }[], back: boolean) => toPng(sheet(title, fan(ways, back, 1080, 340, DAY)), 1200)

export const toPng = (svg: string, width: number) =>
  new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { fontFiles: [400, 500, 700].map(font), loadSystemFonts: false, defaultFontFamily: 'Familjen Grotesk' } }).render().asPng()
