// The visitor's own model, which checks leads for them. The key stays in this browser: requests go from here to the address they gave.
// The links it finds to hold are kept in this browser too, and laid over the shared graph.

const $ = id => document.getElementById(id)

/** name, address, where to get a key, a model to suggest, extra settings */
const PROVIDERS = [
  ['DeepSeek', 'https://api.deepseek.com', 'https://platform.deepseek.com/api_keys', /flash/, { thinking: { type: 'disabled' } }],
  ['OpenAI', 'https://api.openai.com/v1', 'https://platform.openai.com/api-keys', /mini$/],
  ['OpenRouter', 'https://openrouter.ai/api/v1', 'https://openrouter.ai/keys', /deepseek.*flash/],
  ['Anthropic', 'https://api.anthropic.com/v1', 'https://platform.claude.com/settings/keys', /haiku/],
  ['Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', 'https://aistudio.google.com/apikey', /flash/],
  ['Groq', 'https://api.groq.com/openai/v1', 'https://console.groq.com/keys', /70b|120b/],
  ['Mistral', 'https://api.mistral.ai/v1', 'https://console.mistral.ai/api-keys', /small/],
  ['xAI', 'https://api.x.ai/v1', 'https://console.x.ai', /mini|fast/],
  ['Together', 'https://api.together.xyz/v1', 'https://api.together.ai/settings/api-keys', /70b/i],
  ['Ollama on this computer', 'http://localhost:11434/v1', '', /./],
  ['LM Studio on this computer', 'http://localhost:1234/v1', '', /./],
  ['Another address', '', '', /./],
]
const NOT_CHAT = /embed|whisper|tts|dall|image|audio|moderation|realtime|transcribe|rerank|guard|video|speech/i
const isLocal = base => /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(base)

// ---- What it has found, in IndexedDB ----
const store = mode => new Promise((ok, no) => {
  const open = indexedDB.open('clews', 1)
  open.onupgradeneeded = () => open.result.createObjectStore('kept')
  open.onerror = () => no(open.error)
  open.onsuccess = () => ok(open.result.transaction('kept', mode).objectStore('kept'))
})
const settled = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const loadMine = () => store('readonly').then(s => settled(s.get('mine'))).catch(() => undefined)
const saveMine = mine => store('readwrite').then(s => settled(mine ? s.put(mine, 'mine') : s.delete('mine')))

/** @param forgotten called when what the visitor's model found has been thrown away */
export function createOwn(forgotten) {
  const KEY = 'clews-model', lib = () => import('./read/browser.js')
  const stored = () => { try { return JSON.parse(localStorage.getItem(KEY) ?? sessionStorage.getItem(KEY)) } catch { return null } }
  let config = stored(), then = null

  const button = $('own'), box = $('model'), field = id => $(`m-${id}`)
  button.hidden = false
  const label = () => { button.textContent = config ? config.model.split('/').at(-1) : 'Use your model'; button.classList.toggle('on', !!config); button.setAttribute('aria-label', config ? `Your model: ${config.model}` : 'Use your own model') }
  label()

  const provider = () => PROVIDERS[field('provider').value]
  field('provider').append(...PROVIDERS.map(([name], i) => new Option(name, i)))

  function hint() {
    const base = field('base').value, [, , keys] = provider(), out = field('hint')
    out.replaceChildren()
    if (isLocal(base)) out.append(/:11434/.test(base) ? 'Ollama only answers pages it has been told about. Start it with ' : 'Let your server accept requests from this page (CORS). In LM Studio that is a switch under Developer. ',
      ...(/:11434/.test(base) ? [Object.assign(document.createElement('code'), { textContent: `OLLAMA_ORIGINS=${location.origin}` }), ' set. A model of 8B or more works best.'] : []))
    else if (/^http:/.test(base)) out.append('Browsers block plain http from a secure page unless it is this computer. Give that machine an https address, or tunnel it to localhost.')
    else if (keys) out.append(Object.assign(document.createElement('a'), { href: keys, target: '_blank', rel: 'noopener', textContent: 'Get a key' }))
    else out.append('Any server that speaks the OpenAI chat format and allows requests from this page (CORS).')
  }

  let asked = 0
  /** Offer the models this address has, when it says. Failing quietly is fine: the name can be typed. */
  async function offer() {
    const now = ++asked, base = field('base').value.trim(), key = field('key').value.trim()
    if (!base || (!key && !isLocal(base))) return
    try {
      const names = (await (await lib()).listModels({ base, key })).filter(n => !NOT_CHAT.test(n))
      if (now !== asked) return
      field('models').replaceChildren(...names.map(n => new Option(n)))
      if (!field('model').value) field('model').value = names.find(n => provider()[3].test(n)) ?? names[0] ?? ''
    } catch { /* typed by hand instead */ }
  }

  field('provider').addEventListener('change', () => { field('base').value = provider()[1]; field('key').value = ''; field('model').value = ''; field('models').replaceChildren(); says(''); hint(); offer() })
  field('base').addEventListener('input', hint)
  field('base').addEventListener('change', offer)
  field('key').addEventListener('change', offer)
  const says = text => { field('says').textContent = text }

  async function open(next = null) {
    then = next; const mine = await loadMine()
    const at = config ? PROVIDERS.findIndex(p => p[1] === config.base) : 0
    field('provider').value = String(at < 0 ? PROVIDERS.length - 1 : at)
    field('base').value = config?.base ?? provider()[1]; field('key').value = config?.key ?? ''; field('model').value = config?.model ?? ''
    field('keep').checked = !!localStorage.getItem(KEY); field('off').hidden = !config; says(''); hint(); offer()
    const n = mine?.links.length ?? 0
    field('mine').hidden = !n; field('mine').firstChild.textContent = `Your model has found ${n.toLocaleString('en')} link${n === 1 ? '' : 's'} that hold. They are kept in this browser.`
    box.showModal()
  }
  button.addEventListener('click', () => open())
  field('close').addEventListener('click', () => box.close())
  box.addEventListener('click', e => { if (e.target === box) box.close() })

  box.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault()
    const go = box.querySelector('.go'), base = field('base').value.trim().replace(/\/+$/, ''), key = field('key').value.trim(), [, home, , , extra] = provider()
    const next = { base, model: field('model').value.trim(), ...(key && { key }), ...(extra && base === home && { extra }) }
    go.disabled = true; says('Asking it one question…')
    try {
      await (await lib()).tryModel(next)
      config = next; localStorage.removeItem(KEY); sessionStorage.removeItem(KEY)
      ;(field('keep').checked ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(config))
      label(); box.close(); const after = then; then = null; after?.()
    } catch (err) {
      const unreachable = /could not reach/.test(err.message)
      says(unreachable ? `Nothing answered at ${base}. ${isLocal(base) ? 'Check that it is running and accepts requests from this page.' : 'Check the address. It may also refuse requests from web pages.'}` : `That didn’t work: ${err.message}`)
    } finally { go.disabled = false }
  })
  field('off').addEventListener('click', () => { config = null; localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); label(); box.close() })
  field('mine').querySelector('button').addEventListener('click', async () => { await saveMine(null); box.close(); forgotten() })

  return {
    connected: () => !!config,
    open,
    /** Judges links with the visitor's model. */
    judge: async signal => (await lib()).ownJudge(config, signal),
    load: loadMine, save: saveMine,
  }
}
