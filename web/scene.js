// The brand's picture: a wound circle that one strand leaves, running through every cause to the effect.
// Shared by the share cards and the logo files, so there is only one drawing of it.

/** @typedef {{ thread: string, ink: string, paper: string }} Palette */
/** @type {Palette} */
export const DAY = { thread: '#ff1f35', ink: '#0b0b0d', paper: '#ffffff' }
/** @type {Palette} */
export const NIGHT = { thread: '#ff3347', ink: '#f5f5f6', paper: '#0b0b0d' }

/** Where the edge between two parts meets the rim. */
const SEAM = 100 * Math.sin(Math.PI / 3)
const f = (/** @type {number} */ n) => +n.toFixed(2)

/**
 * The clew: a disc of radius 100 in three equal parts, each filled with straight strands that run into the next part.
 * `strands` is how many fit from the middle to the edge.
 * @param {string} colour @param {number} [strands]
 */
export function clew(colour, strands = 5) {
  const { gap, width, pitch } = weave(strands)
  let d = ''
  for (let k = 0; k < strands; k++) {
    const a = gap + k * pitch, b = k === strands - 1 ? 100 : a + width
    const edge = (/** @type {number} */ h) => Math.sqrt(Math.max(0, 1e4 - h * h)), left = (/** @type {number} */ h) => Math.max(-h / Math.sqrt(3), -edge(h))
    // A strand ends on the next part's edge, or on the rim where that edge has run out.
    const rim = b > SEAM, start = a > SEAM ? `${f(left(a))},${f(a)}` : `-50,${f(SEAM)}L${f(left(a))},${f(a)}`
    d += `M${f(left(a))},${f(a)}L${f(edge(a))},${f(a)}A100,100 0 0 1 ${f(edge(b))},${f(b)}${b < 100 ? `L${f(left(b))},${f(b)}` : ''}${rim ? `A100,100 0 0 1 ${start}` : ''}Z`
  }
  return `<g class="clew" fill="${colour}">${[0, 120, 240].map(turn => `<path transform="rotate(${turn})" d="${d}"/>`).join('')}</g>`
}
/** Strand and gap sizes, and `exit`: how far below the middle the loose strand leaves. @param {number} strands */
export function weave(strands) {
  const pitch = 100 / (strands + .36), gap = pitch * .38, width = pitch - gap
  return { pitch, gap, width, exit: gap + width / 2 }
}

/** At most `rows` lines of about `max` characters. @param {string} text @param {number} max @param {number} [rows] */
export function wrap(text, max, rows = 2) {
  const lines = ['']
  for (const w of text.split(' ')) { const l = lines.at(-1) ?? ''; if (l && (l + ' ' + w).length > max) lines.push(w); else lines[lines.length - 1] = l ? l + ' ' + w : w }
  return lines.length > rows ? [...lines.slice(0, rows - 1), (lines[rows - 1] ?? '').slice(0, max - 1) + '…'] : lines
}

const safe = (/** @type {string} */ s) => s.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`)

/**
 * The whole picture as SVG markup.
 * @param {{ title: string, when: string }[] | null} stops the chain's concepts, or null before there is one
 * @param {number} W @param {number} H @param {Palette} c @param {number} [scale] of everything but the canvas
 */
export function scene(stops, W, H, c, scale = 1) {
  const n = stops ? stops.length - 1 : 0, wide = W / scale > 640, strands = wide ? 9 : 7
  const B = (wide ? 84 : 42) * scale, by = H * .5, { width, exit } = weave(strands)
  const w = width * B / 100, y0 = by + exit * B / 100, line18 = 18 * scale
  let labels = '', dots = '', d = `M${f(B)},${f(y0)}`
  if (!stops || !n) d += `H${f(W)}`
  else {
    const r = (wide ? 9 : 6) * scale, end = W - r * 2, first = n > 1 ? B * 2 + (wide ? 76 : 26) * scale : end
    const room = n > 1 ? (end - first) / (n - 1) : end - first, rise = Math.min(H * .17, 52 * scale)
    let x = B * 2, y = y0
    d += `H${f(x)}`
    for (let i = 0; i < n; i++) {
      const last = i === n - 1, up = i % 2 === 0, nx = first + room * i, ny = n === 1 ? y0 : by + (up ? -rise : rise), bend = (nx - x) / 2
      d += `C${f(x + bend)},${f(y)} ${f(nx - bend)},${f(ny)} ${f(nx)},${f(ny)}`
      x = nx; y = ny
      dots += last ? `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r * 2)}" fill="${c.thread}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(r * .75)}" fill="${c.paper}"/>`
        : `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${c.paper}" stroke="${c.ink}" stroke-width="${f(3.5 * scale)}"/>`
      const s = /** @type {{ title: string, when: string }} */ (stops[i + 1])
      // Neighbours sit on opposite sides of the line, so a name may be nearly two gaps wide.
      const fit = Math.floor((n > 2 ? room * 1.8 : room || W * .4) / scale / 8.6)
      const names = fit >= 13 && wide ? wrap(s.title, Math.min(fit, 26)) : []
      const all = [...names.map(l => [l, '']), ...(s.when && (names.length || room / scale > 22) ? [[s.when, 'y']] : [])]
      const clear = (last ? r * 2 : r) + 14 * scale, top = up ? y - clear - (all.length - 1) * line18 : y + clear + 12 * scale
      const anchor = last ? 'end' : i === 0 && n > 1 && wide ? 'start' : 'middle', tx = anchor === 'end' ? x + r * 2 : anchor === 'start' ? x - r : x
      labels += all.map(([l, cls], k) => `<text class="${cls}" text-anchor="${anchor}" x="${f(tx)}" y="${f(top + k * line18)}">${safe(l ?? '')}</text>`).join('')
    }
    if (wide) labels += wrap(stops[0]?.title ?? '', 24).map((l, k) => `<text text-anchor="start" x="0" y="${f(by + B + (28 + k * 18) * scale)}">${safe(l)}</text>`).join('')
  }
  return `<path class="thread" pathLength="1" d="${d}" fill="none" stroke="${c.thread}" stroke-width="${f(w)}"/><g transform="translate(${f(B)} ${f(by)}) scale(${B / 100})">${clew(c.thread, strands)}</g>${dots}${labels}`
}

/**
 * Several threads that run into one ball, or out of it. Each is named by what touches the ball and by where it begins or ends.
 * @param {{ near: string, far: string }[]} ways `far` is empty for a thread of one link
 * @param {boolean} back whether they lead into it @param {number} W @param {number} H @param {Palette} c
 */
export function fan(ways, back, W, H, c) {
  const B = 96, at = (/** @type {number} */ x) => f(back ? x : W - x), hub = W - B - 8, gap = Math.min(74, (H - 40) / Math.max(1, ways.length - 1)), top = H / 2 - gap * (ways.length - 1) / 2
  let lines = '', dots = '', names = ''
  ways.forEach(({ near, far }, k) => {
    const y = top + k * gap, x = far ? 330 : 520, end = H / 2 + (y - H / 2) * .42, dot = (/** @type {number} */ cx, /** @type {number} */ r) => `<circle cx="${at(cx)}" cy="${f(y)}" r="${r}" fill="${c.paper}" stroke="${c.ink}" stroke-width="4.5"/>`
    lines += `<path d="M${at(x)},${f(y)}H${at(560)}C${at(720)},${f(y)} ${at(hub - 190)},${f(end)} ${at(hub)},${f(end)}" fill="none" stroke="${c.thread}" stroke-width="7" stroke-linecap="round"/>`
    if (far) { dots += `<circle cx="${at(x)}" cy="${f(y)}" r="8" fill="${c.thread}"/>`; names += `<text class="y" text-anchor="${back ? 'end' : 'start'}" x="${at(x - 22)}" y="${f(y + 7)}">${safe(wrap(far, 30, 1)[0] ?? '')}</text>` }
    dots += dot(520, 11); names += `<text text-anchor="middle" x="${at(520)}" y="${f(y - 21)}">${safe(wrap(near, 34, 1)[0] ?? '')}</text>`
  })
  return `${lines}<circle cx="${at(hub)}" cy="${f(H / 2)}" r="${B}" fill="${c.paper}"/><g transform="translate(${at(hub)} ${f(H / 2)}) scale(${B / 100})">${clew(c.thread, 9)}</g>${dots}${names}`
}
