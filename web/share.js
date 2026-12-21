// Something to send on: a picture of the case, made at once, and a short clip of its thread being drawn, filmed from the scene itself.
// Both are made in this browser. Nothing is uploaded.

const W = 1080, H = 1350, SIDE = 72, LONG = 8800
/** Where the case goes in the picture, in fractions of it. */
const BOX = { x: .5, y: .4, w: .47, h: .285 }
const smooth = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t) }
const nap = ms => new Promise(r => setTimeout(r, ms))

/** @param {any} world @param {() => { headline: string, tale: string, facts: string, name: string, dare?: string, link?: string }} about what to write on it, and for a thread pulled by hand what to say to a friend */
export function createShare(world, about) {
  const dialog = document.getElementById('share'), stage = document.getElementById('s-stage'), says = document.getElementById('s-says'), bar = document.getElementById('s-bar')
  const logo = new Image(); logo.src = 'ball.svg'
  let file = null, link = ''

  /** Lines that fit, at the largest size that needs no more than `most`. */
  function lay(pen, text, sizes, most) {
    for (const size of sizes) {
      pen.font = `700 ${size}px 'Familjen Grotesk', sans-serif`; pen.letterSpacing = `${-size * .03}px`
      const lines = ['']; for (const w of text.split(' ')) { const l = lines.at(-1); if (l && pen.measureText(`${l} ${w}`).width > W - 2 * SIDE) lines.push(w); else lines[lines.length - 1] = l ? `${l} ${w}` : w }
      if (lines.length <= most || size === sizes.at(-1)) return { size, lines: lines.slice(0, most + 1) }
    }
  }
  /** The words round the scene. `shown` brings the tale in, from 0 to 1. */
  function letter(pen, colours, shown = 1) {
    const { headline, tale, facts } = about(), [bg, ink, soft, accent] = colours
    const fade = pen.createLinearGradient(0, H * .62, 0, H * .78); fade.addColorStop(0, `${bg}00`); fade.addColorStop(1, bg); pen.fillStyle = fade; pen.fillRect(0, H * .62, W, H * .38)
    pen.textBaseline = 'alphabetic'
    if (logo.complete && logo.naturalWidth) pen.drawImage(logo, SIDE, 62, 84, 62)
    pen.font = "700 46px 'Familjen Grotesk', sans-serif"; pen.letterSpacing = '-1.4px'; pen.fillStyle = ink; pen.fillText('Clews', SIDE + 104, 108)
    pen.letterSpacing = '0px'; pen.font = "500 28px 'Familjen Grotesk', sans-serif"; pen.fillStyle = soft; const site = 'clews.app', wide = pen.measureText(site).width; pen.fillText(site, W - SIDE - wide, 106)
    const { size, lines } = lay(pen, tale, [62, 54, 47, 41], 4), foot = H - 76 - 52, top = foot - (lines.length - 1) * size * 1.1
    pen.globalAlpha = shown; pen.fillStyle = ink; lines.forEach((l, i) => pen.fillText(l, SIDE, top + i * size * 1.1 + (1 - shown) * 24))
    pen.letterSpacing = '0px'; pen.font = "500 30px 'Familjen Grotesk', sans-serif"; pen.fillStyle = soft; pen.fillText(facts, SIDE, H - 70)
    pen.globalAlpha = 1
    // The headline keeps its place above the tale, and stands at the foot until that comes.
    const head = lay(pen, headline, [44, 38, 33], 1), y = (top - size - 16) * shown + (H - 90) * (1 - shown); pen.fillStyle = accent; head.lines.forEach((l, i) => pen.fillText(l, SIDE, y - (head.lines.length - 1 - i) * head.size * 1.1)); pen.letterSpacing = '0px'
  }
  const colours = () => ['--bg', '--ink', '--soft', '--accent'].map(k => { const p = document.createElement('i'); p.style.color = `var(${k})`; dialog.append(p); const c = getComputedStyle(p).color.match(/[\d.]+/g).slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, '0')).join(''); p.remove(); return `#${c}` })
  function sheet() { const c = document.createElement('canvas'); c.width = W; c.height = H; return c }

  function buttons(...list) { bar.replaceChildren(...list.map(([label, on, go]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (go) b.className = 'go'; b.onclick = () => on(b); return b })) }
  function show(thing, blob, ext) {
    if (link) URL.revokeObjectURL(link)
    link = URL.createObjectURL(blob); thing.src = link; file = new File([blob], `clews-${about().name}.${ext}`, { type: blob.type.split(';')[0] })
    stage.replaceChildren(thing); const clip = ext !== 'png'
    const send = navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches
    buttons(
      ...(send ? [['Share', () => navigator.share({ files: [file], title: about().headline, ...(about().dare && { text: about().dare }), url: about().link ?? location.href }).catch(() => {}), true]] : []),
      [clip ? 'Save clip' : 'Save picture', () => { const a = document.createElement('a'); a.href = link; a.download = file.name; a.click() }, !send],
      ...(clip ? [['Back to the picture', picture]] : kind() ? [['Make a clip', film]] : []),
      [about().dare ? 'Dare a friend' : 'Copy link', async b => { const { dare, link: to } = about(), was = b.textContent; b.textContent = await navigator.clipboard.writeText(dare ? `${dare} ${to}` : location.href).then(() => 'Copied', () => 'Copying was blocked'); await nap(1600); b.textContent = was }],
      ['Close', () => dialog.close()])
  }
  async function picture() {
    says.textContent = ''
    const c = sheet(), pen = c.getContext('2d'), paint = colours(); pen.fillStyle = paint[0]; pen.fillRect(0, 0, W, H)
    await document.fonts.ready; world.snap(pen, W, H, BOX); letter(pen, paint)
    const blob = await new Promise(r => c.toBlob(r, 'image/png')), image = new Image(); image.alt = `${about().headline}. ${about().tale}`; show(image, blob, 'png')
  }
  const kind = () => (globalThis.MediaRecorder && HTMLCanvasElement.prototype.captureStream ? ['video/mp4;codecs=avc1.42E01F', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) : undefined)

  /** Film the scene while it draws the thread once more. The visitor watches it being made. */
  async function film() {
    const c = sheet(), pen = c.getContext('2d'), paint = colours(), type = kind(), parts = []
    dialog.close(); document.body.classList.add('filming'); await nap(60)
    const record = new MediaRecorder(c.captureStream(30), { mimeType: type, videoBitsPerSecond: 7_000_000 }), start = performance.now(); let stopped = false
    record.ondataavailable = e => { if (e.data.size) parts.push(e.data) }
    const over = new Promise(r => { record.onstop = r })
    const stop = e => { if (e && e.type === 'keydown' && e.key !== 'Escape') return; stopped = !!e; if (record.state !== 'inactive') record.stop() }
    addEventListener('keydown', stop); document.addEventListener('visibilitychange', stop)
    world.film((scene, words) => {
      const t = performance.now() - start
      pen.fillStyle = paint[0]; pen.fillRect(0, 0, W, H); pen.drawImage(scene, 0, 0, W, H); pen.drawImage(words, 0, 0, W, H); letter(pen, paint, smooth((t - 4600) / 900))
      if (t > LONG && record.state === 'recording') stop()
    }, BOX)
    record.start()
    await over
    removeEventListener('keydown', stop); document.removeEventListener('visibilitychange', stop); world.film(null); document.body.classList.remove('filming')
    if (stopped) return
    const video = document.createElement('video'); Object.assign(video, { controls: true, loop: true, muted: true, autoplay: true, playsInline: true }); show(video, new Blob(parts, { type }), type.includes('mp4') ? 'mp4' : 'webm'); dialog.showModal()
  }
  dialog.addEventListener('close', () => { stage.querySelector('video')?.pause() })
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close() })
  return { open() { dialog.showModal(); return picture().catch(e => { says.textContent = `The picture couldn’t be made: ${e.message}` }) } }
}
