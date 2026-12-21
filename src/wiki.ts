const API = 'https://en.wikipedia.org/w/api.php' + ('document' in globalThis ? '?origin=*' : '')
/**
 * Wikimedia allows an anonymous client 10 requests a minute, and 200 to one that signs in (WIKI_TOKEN, a personal API
 * token) or whose User-Agent says how to reach its operator (WIKI_CONTACT, an email address or URL).
 * https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits
 */
const env: Record<string, string | undefined> = globalThis.process?.env ?? {}, BROWSER = 'document' in globalThis
const CONTACT = env.WIKI_CONTACT
const AGENT = CONTACT ? `clews/0.1 (${CONTACT})` : 'causal-graph/0.1'
const TOKEN = env.WIKI_TOKEN
// Checked before anything is sent, so that some other service's key pasted here by mistake never leaves the machine.
if (TOKEN && !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(TOKEN)) throw new Error('WIKI_TOKEN is not a Wikimedia access token (three parts joined by dots)')
// A browser sends its own User-Agent.
const HEADERS = { ...(!BROWSER && { 'User-Agent': AGENT }), ...(TOKEN && { Authorization: `Bearer ${TOKEN}` }) }
const PACE_MS = TOKEN || CONTACT ? 400 : 6200

let queue: Promise<unknown> = Promise.resolve()
let ready = 0

/** One request at a time, paced, waiting as long as the server asks to. */
function api(params: Record<string, string>): Promise<any> {
  const run = async () => {
    const body = new URLSearchParams({ format: 'json', formatversion: '2', ...params })
    for (let attempt = 1; ; attempt++) {
      await new Promise(r => setTimeout(r, Math.max(0, ready - Date.now())))
      ready = Date.now() + PACE_MS
      let problem: string
      try {
        const res = await fetch(API, { method: 'POST', headers: HEADERS, body, signal: AbortSignal.timeout(60_000) })
        if (res.ok) return await res.json()
        problem = `Wikipedia answered ${res.status}`
        if (res.status !== 429 && res.status < 500) throw new Error(problem)
        ready = Date.now() + Math.max(Number(res.headers.get('retry-after')) * 1000 || 0, 5000 * 2 ** attempt)
      } catch (e) { problem = String(e) }
      if (attempt >= 6) throw new Error(problem)
    }
  }
  const result = queue.then(run)
  queue = result.catch(() => {})
  return result
}

export interface Article { pageid: number; title: string; revid: number; text: string; origins: string; totalChars: number }

/** Up to 20 articles in one request, redirects followed. */
export async function fetchArticles(titles: string[], maxChars: number, originChars: number): Promise<Article[]> {
  const out: Article[] = []
  let more: Record<string, string> = {}
  do {
    const reply = await api({ action: 'query', prop: 'revisions', rvprop: 'ids|content', rvslots: 'main', redirects: '1', titles: titles.join('|'), ...more })
    for (const page of reply.query?.pages ?? []) {
      const rev = page.revisions?.[0], source = rev?.slots?.main?.content
      if (!source) continue
      const paragraphs = readParagraphs(source)
      out.push({
        pageid: page.pageid, title: page.title, revid: rev.revid,
        text: selectPassages(paragraphs, maxChars), origins: selectOrigins(paragraphs, originChars), totalChars: paragraphs.reduce((n, p) => n + p.text.length, 0),
      })
    }
    more = reply.continue
  } while (more)
  return out
}

export interface Paragraph { text: string; lead: boolean; section: string }

const SKIP = /^(see also|references|notes|footnotes|further reading|external links|bibliography|sources|citations|works cited|gallery)/i
const ENTITY: Record<string, string> = { nbsp: ' ', ndash: '–', mdash: '—', amp: '&', quot: '"', lt: '<', gt: '>', thinsp: ' ', minus: '−', times: '×', hellip: '…' }

/** Prose only. Links stay as [[Target|shown]] so the model can name concepts by their real article titles. */
export function readParagraphs(wikitext: string): Paragraph[] {
  let s = wikitext
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref\b[^>]*\/>/gi, '')
    .replace(/<(ref|math|gallery|syntaxhighlight|timeline|score|chem|imagemap)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
  for (let before = ''; before !== s;) { before = s; s = s.replace(/\{\{([^{}]*)\}\}/g, (_, t: string) => inlineTemplate(t)) }
  for (let before = ''; before !== s;) { before = s; s = s.replace(/\{\|(?:(?!\{\|)[\s\S])*?\n\s*\|\}/g, '') }
  s = dropMedia(s)
    .replace(/\[(?:https?:)?\/\/[^\s\]]+\s*([^\]]*)\]/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ').replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/'{2,}/g, '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&([a-z]+);/gi, (m, n) => ENTITY[n] ?? m)

  const out: Paragraph[] = []
  let lead = true, skip = false, section = ''
  for (const line of s.split('\n')) {
    const heading = line.match(/^(={2,6})\s*(.*?)\s*\1\s*$/)
    if (heading) { if (heading[1]!.length === 2) { lead = false; section = heading[2]!; skip = SKIP.test(section) } continue }
    if (skip || /^\s*[|!{}]/.test(line)) continue
    const text = line.replace(/^[*#:;\s]+/, '').replace(/\(\s*[;,]?\s*\)/g, '').replace(/\s+/g, ' ').replace(/ ([,.;:])/g, '$1').trim()
    if (text.length > 60) out.push({ text, lead, section })
  }
  return out
}

/** Most templates are furniture. A few stand for words in the middle of a sentence. */
function inlineTemplate(source: string): string {
  const [name = '', ...rest] = source.replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '[[$1\u0001$2]]').split('|').map(p => p.trim().replaceAll('\u0001', '|'))
  const args = rest.filter(a => !/^[\w-]+\s*=/.test(a))
  switch (name.toLowerCase().replaceAll('_', ' ')) {
    case 'lang': case 'transliteration': case 'translit': return args[1] ?? ''
    case 'convert': case 'cvt': return `${args[0] ?? ''} ${args[1] ?? ''}`
    case 'circa': case 'c.': case 'ca.': return `c. ${args.join('–')}`
    case 'nowrap': case 'nobr': case 'em': case 'abbr': case 'quote': case 'blockquote': case 'nobold': return args[0] ?? ''
    case 'snd': case 'spaced ndash': case 'spnd': return ' – '
    case 'ndash': case 'en dash': return '–'
    case 'bce': case 'bc': return `${args[0] ?? ''} BC`
    case 'circa bc': return `c. ${args[0] ?? ''} BC`
    default: return ''
  }
}

/** Remove [[File:…]], whose captions may hold links of their own, and category links. */
function dropMedia(s: string): string {
  const open = /\[\[\s*(?:File|Image|Category)\s*:/gi
  let out = '', from = 0
  for (let m; (m = open.exec(s));) {
    let depth = 0, i = m.index
    for (; i < s.length; i++) {
      if (s.startsWith('[[', i)) { depth++; i++ } else if (s.startsWith(']]', i)) { depth--; i++; if (!depth) break }
    }
    out += s.slice(from, m.index); from = i + 1; open.lastIndex = from
  }
  return out + s.slice(from)
}

const CUE = /\b(caus\w*|led to|leads? to|leading to|result(?:ed|ing|s)? (?:in|from)|because|due to|owing to|trigger\w*|spark\w*|contribut\w*|enabl\w*|g[ai]ve[sn]? rise|allow(?:ed|ing) |made possible|prompt(?:ed|ing)|provok\w*|inspir\w*|influenc\w*|consequen\w*|therefore|thus|stimulat\w*|accelerat\w*|precipitat\w*|paved the way|brought about|undermin\w*|weaken\w*|drove|driven by|fuel(?:l)?ed|foster\w*|encourag\w*|factor\w*|impact\w*|effect\w*|aftermath|legacy|response to|reaction to|motivat\w*|origins?|emerged from|spurr?\w*|in turn|forced)\b/gi

/** The lead, then the paragraphs densest in causal language, back in reading order, up to maxChars. */
export function selectPassages(paragraphs: Paragraph[], maxChars: number): string {
  const ranked = paragraphs
    .map((p, i) => ({ ...p, i, cues: p.text.match(CUE)?.length ?? 0 }))
    .filter(p => p.lead || p.cues > 0)
    .sort((a, b) => Number(b.lead) - Number(a.lead) || b.cues / Math.sqrt(b.text.length) - a.cues / Math.sqrt(a.text.length))
  const kept: typeof ranked = []
  let used = 0
  for (const p of ranked) {
    if (used + p.text.length > maxChars) continue
    kept.push(p); used += p.text.length
  }
  return kept.sort((a, b) => a.i - b.i).map(p => p.text).join('\n\n')
}

const ORIGIN = /histor|origin|background|cause|etiolog|develop|precursor|predecessor|invent|prelude|emergence|early|beginning|root|formation|founding|conception|influence|context|discovery|evolution/i

/** The lead, then the sections on where the subject came from, in reading order: articles say most about origins early on. */
export function selectOrigins(paragraphs: Paragraph[], maxChars: number): string {
  let used = 0
  return paragraphs.filter(p => (p.lead || ORIGIN.test(p.section)) && (used + p.text.length <= maxChars) && (used += p.text.length)).map(p => p.text).join('\n\n')
}

export interface Resolved { title: string | null; description: string }

/**
 * Follow redirects to the article a title really names. A redirect into a *section* keeps its own name:
 * the section's article is a broader concept, and merging them would weld unrelated chains together.
 */
export async function resolveTitles(raws: string[]): Promise<Map<string, Resolved>> {
  const out = new Map<string, Resolved>()
  const askable = raws.filter(r => r.length < 200 && !/[|<>[\]{}#]/.test(r))
  for (const raw of raws) out.set(raw, { title: null, description: '' })
  for (let i = 0; i < askable.length; i += 50) {
    const slice = askable.slice(i, i + 50)
    const { query } = await api({
      action: 'query', titles: slice.join('|'), redirects: '1', prop: 'pageprops', ppprop: 'disambiguation|wikibase-shortdesc', pplimit: 'max',
    })
    const normal = new Map<string, string>((query?.normalized ?? []).map((n: any) => [n.from, n.to]))
    const redirect = new Map<string, any>((query?.redirects ?? []).map((r: any) => [r.from, r]))
    const pages = new Map<string, any>((query?.pages ?? []).map((p: any) => [p.title, p]))
    for (const raw of slice) {
      const name = normal.get(raw) ?? raw
      const hop = redirect.get(name)
      const page = pages.get(hop?.to ?? name)
      const ok = page && !page.missing && !page.invalid && page.ns === 0 && page.pageprops?.disambiguation === undefined
      const section = hop?.tofragment
      out.set(raw, {
        title: ok ? (section ? name : page.title) : null,
        description: ok && !section ? page.pageprops?.['wikibase-shortdesc'] ?? '' : '',
      })
    }
  }
  return out
}

/** Other names people use for each article, so that "Fall of Rome" finds "Fall of the Western Roman Empire". */
export async function fetchAliases(titles: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(titles.map(t => [t, []]))
  for (let i = 0; i < titles.length; i += 50) {
    let more: Record<string, string> = {}
    do {
      const reply = await api({ action: 'query', titles: titles.slice(i, i + 50).join('|'), prop: 'redirects', rdprop: 'title', rdnamespace: '0', rdshow: '!fragment', rdlimit: 'max', ...more })
      for (const page of reply.query?.pages ?? []) for (const r of page.redirects ?? []) out.get(page.title)?.push(r.title)
      more = reply.continue
    } while (more)
  }
  return out
}
