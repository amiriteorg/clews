/**
 * Finding possible causes without a model. A sentence like "The [[Treaty of Versailles]] led to [[hyperinflation]]" already
 * names both ends and says which way it runs. These are leads, not facts: many are wrong, and a model checks the ones that
 * matter for a case against the sentence before anyone sees them.
 */
import type { Kind } from '../web/search.js'

export type Relation = 'caused' | 'enabled' | 'contributed' | 'weakened'
export interface Lead { cause: string; effect: string; relation: Relation; weight: number; quote: string; cue: string; left: number; right: number }

const forms = (rows: [string, Relation, number][]) => rows.map(([source, relation, weight]) => ({ re: new RegExp(`\\b(?:${source})\\b`, 'gi'), relation, weight }))
/** The cause comes first. Weight is how often such a sentence really is causal, 1 to 9. */
const FORWARD = forms([
  ['led (?:directly |ultimately |eventually |indirectly |in turn )?to|leads to|leading to|resulted in|resulting in|results in|gave rise to|brought about|triggered(?! by)|sparked(?! by)|precipitated(?! by)|caused(?! by)|causes(?! of)|causing', 'caused', 8],
  ['paved the way for|made possible|ma(?:de|kes) .{1,25} possible|enabled(?! by)|laid the (?:foundations?|groundwork|basis) (?:for|of)|set the stage for|ushered in|gave birth to|opened the way (?:for|to)', 'enabled', 8],
  ['contributed (?:significantly |greatly |directly |heavily )?to|contributing to|contributes to|helped (?:to )?(?:create|cause|spark|bring about|establish|spread|shape|trigger)|prompted(?! by)|provoked(?! by)|spurred(?! by)|stimulated(?! by)|accelerated(?! by)|fuell?ed(?! by)|encouraged(?! by)|fostered|hastened|inspired(?! by)|influenced(?! by)|popularized|shaped(?! by)', 'contributed', 6],
  ['weakened(?! by)|undermined(?! by)|brought an end to|put an end to|led to the (?:end|collapse|decline|fall|abolition|dissolution) of|discredited|displaced(?! by)|replaced(?! by)|superseded(?! by)', 'weakened', 5],
])
/** The effect comes first. */
const BACKWARD = forms([
  ['caused by|triggered by|sparked by|precipitated by|resulted from|resulting from|results from|(?:as a|the|a) (?:direct |indirect |partial )?(?:result|consequence) of|brought about by|because of|due to|owing to', 'caused', 8],
  ['made possible by|enabled by|thanks to|grew out of|arose (?:from|out of)|emerged (?:from|out of)|stemmed from|stems from|originated (?:in|from|with)|developed from|evolved from|descended from|based on|built on', 'enabled', 6],
  ['prompted by|provoked by|spurred by|stimulated by|accelerated by|fuell?ed by|driven by|encouraged by|inspired by|influenced by|shaped by|(?:in|as a|a) (?:direct )?(?:response|reaction) to|motivated by|in the wake of|in the aftermath of', 'contributed', 6],
  ['weakened by|undermined by|replaced by|superseded by|displaced by', 'weakened', 5],
])
const ANY = new RegExp([...FORWARD, ...BACKWARD].map(f => f.re.source).join('|'), 'i')

interface Mention { title: string; at: number; end: number }
const LINK = /\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g
export const tidy = (t: string) => { const s = t.replaceAll('_', ' ').replace(/\s+/g, ' ').trim().replace(/^:/, ''); return s.charAt(0).toUpperCase() + s.slice(1) }
/** Titles that name a year, a list or a page of another kind can't be a cause. */
export const usable = (t: string) => t.length > 1 && t.length < 120 && !/^(?:\d{1,4}s?(?: BC| AD)?|(?:January|February|March|April|May|June|July|August|September|October|November|December) \d.*|\d+(?:st|nd|rd|th)[ -]century.*|(?:List|Lists|Timeline|Index|Outline|History|Glossary) of .*|(?:Category|File|Image|Wikipedia|Template|Help|Portal|Draft|Module|wikt|s|Special|commons|User|Talk):.*)$/i.test(t)

const sentences = (p: string) => p.split(/(?<=[a-z0-9\])%”"’'][.!?]["”’)]?)\s+(?=["“(]?(?:\[\[)?[A-Z0-9])/)

/** Every lead in one article. `paragraphs` still hold their links as [[Target|shown]]. */
export function findLeads(title: string, paragraphs: string[]): Lead[] {
  const names = new Map<string, string>(), own = title.replace(/ \([^)]*\)$/, ''), head = own.split(' ').at(-1)!.toLowerCase()
  names.set(own, title)
  const leads: Lead[] = [], seen = new Set<string>()
  for (const p of paragraphs) {
    // A thing is linked where it is first named, and only named after that, so its names are remembered as they come.
    for (const m of p.matchAll(LINK)) { const shown = (m[2] || m[1] || '').trim(), to = tidy(m[1] ?? ''); if (shown.length > 3 && /[A-Z]|\s/.test(shown) && usable(to) && !names.has(shown)) names.set(shown, to) }
    if (!ANY.test(p)) continue
    for (const raw of sentences(p)) {
      if (raw.length < 40 || raw.length > 900 || !ANY.test(raw)) continue
      const mentions: Mention[] = []
      let text = '', from = 0
      for (const m of raw.matchAll(LINK)) {
        text += raw.slice(from, m.index); const shown = m[2] || m[1] || '', to = tidy(m[1] ?? '')
        if (usable(to)) mentions.push({ title: to, at: text.length, end: text.length + shown.length })
        text += shown; from = m.index + m[0].length
      }
      text += raw.slice(from)
      if (text.length < 40 || text.length > 520) continue
      // Names without a link: up to five words that the article has linked before.
      const words = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’.–-]*/gu)]
      for (let i = 0; i < words.length; i++) for (let n = Math.min(6, words.length - i); n > 0; n--) {
        const at = words[i]!.index, last = words[i + n - 1]!, end = last.index + last[0].length, to = names.get(text.slice(at, end))
        if (!to || mentions.some(x => at < x.end && end > x.at)) continue
        mentions.push({ title: to, at, end }); i += n - 1; break
      }
      mentions.sort((a, b) => a.at - b.at)
      for (const [rows, forward] of [[FORWARD, true], [BACKWARD, false]] as const) for (const { re, relation, weight } of rows) for (const cue of text.matchAll(re)) {
        const start = cue.index, stop = start + cue[0].length
        // Only what is in the same clause counts, nearest first.
        const clause = (a: number, b: number) => b - a < 130 && !/[;:]|\. |, (?:but|while|whereas|although|which was|and (?:the|its|his|a|in) )/.test(text.slice(a, b))
        let before = mentions.filter(m => m.end <= start && clause(m.end, start)).reverse(), after = mentions.filter(m => m.at >= stop && clause(stop, m.at))
        let w = weight
        if (!before.length && !forward && /^\W*(?:partly |largely |mainly )?$/i.test(text.slice(0, start)) && after.length > 1) { // "As a result of X, Y …"
          before = after.slice(1).filter(m => text.slice(after[0]!.end, m.at).includes(',')).slice(0, 1); after = after.slice(0, 1)
        } else if (!before.length) {
          // "It led to …" and "The war led to …" are about the article's own subject.
          const opening = text.slice(0, start)
          if (opening.length < 60 && (/^(?:It|This|These|They|Its \w+)\b/.test(opening) || new RegExp(`^(?:The|This) (?:\\w+ )?${head.replace(/[^\p{L}\p{N}]/gu, '.')}\\b`, 'iu').test(opening))) { before = [{ title, at: 0, end: 0 }]; w -= 2 }
        }
        for (const [i, l] of before.slice(0, 2).entries()) for (const [j, r] of after.slice(0, 3).entries()) {
          const cause = forward ? l.title : r.title, effect = forward ? r.title : l.title, far = i * 2 + j
          const key = `${cause}\n${effect}\n${relation === 'weakened'}`
          if (cause === effect || seen.has(key) || w - far < 2) continue
          seen.add(key); leads.push({ cause, effect, relation, weight: w - far, quote: text.replace(/\s+/g, ' ').trim(), cue: cue[0].toLowerCase().replace(/\b(?:directly|ultimately|eventually|indirectly|in turn|significantly|greatly|heavily|direct|indirect|partial) /g, ''), left: Math.max(0, start - l.end), right: Math.max(0, r.at - stop) })
        }
      }
    }
  }
  return leads
}

export interface About { description: string; kind: Kind | 'place' | 'skip'; year: number | null; end: number | null }

const YEAR = /(?<![\d,.])(\d{3,4})(?:\s*(?:AD|CE))?(?![\d,]\d|%)|(?<![\d,.])(\d{1,4})\s*(?:BCE?|B\.C\.)/g
const years = (s: string) => [...s.matchAll(YEAR)].map(m => (m[2] ? -Number(m[2]) : Number(m[1]))).filter(y => y <= 2030)
/** The infobox alone: citations have dates too. */
function infobox(text: string): string {
  const from = text.search(/\{\{\s*Infobox/i)
  if (from < 0) return ''
  let depth = 0
  for (let i = from; i < Math.min(text.length, from + 20_000); i++) { if (text.startsWith('{{', i)) { depth++; i++ } else if (text.startsWith('}}', i)) { depth--; i++; if (!depth) return text.slice(from, i) } }
  return ''
}
const field = (text: string, names: string) => new RegExp(`^\\s*\\|\\s*(?:${names})\\s*=\\s*([^\\n]+)`, 'im').exec(text)?.[1]

/** What an article is about and when it happened, from its categories, infobox and short description. A guess, but a free one. */
export function describe(title: string, wikitext: string, opening: string): About {
  const cats = [...wikitext.matchAll(/\[\[\s*Category\s*:\s*([^\]|]+)/gi)].map(m => m[1]!.trim()), all = cats.join('\n')
  const card = infobox(wikitext)
  const description = (/\{\{\s*short description\s*\|\s*(?:1=)?([^}|]+)/i.exec(wikitext)?.[1] ?? '').trim().replace(/^none$/i, ''), box = /\{\{\s*Infobox\s+([^\n|}]+)/i.exec(wikitext)?.[1]?.trim().toLowerCase() ?? ''
  const is = (kind: About['kind'], year: number | null = null, end: number | null = null): About => ({ description: description.slice(0, 120), kind, year, end })
  if (!usable(title) || /\{\{\s*(?:disambig|disambiguation|dab|hndis|geodis|surname|given name|set index)/i.test(wikitext) || / \(disambiguation\)$/.test(title)) return is('skip')

  const born = /^(\d{1,4})(s)?( BC)? births$/m.exec(all), died = /^(\d{1,4})(?:s)?( BC)? deaths$/m.exec(all)
  if (born || died || /^Living people$/m.test(all)) {
    const b = born ? (born[3] ? -1 : 1) * Number(born[1]) : null, d = died ? (died[2] ? -1 : 1) * Number(died[1]) : null
    return is('person', b !== null ? b + 25 : d !== null ? d - 30 : null, d)
  }
  if (/^(?:settlement|country|former country|former subdivision|river|body of water|mountain|islands?|protected area|u\.?s\.? (?:state|county)|uk place|state|province|ethnic group|german|french commune|continent|geopolitical)/.test(box)
    || (/\b(?:city|town|village|country|river|municipality|county|province|island|suburb|commune|sovereign state|neighbou?rhood|ethnic group|continent|peninsula|census-designated place)\b(?: of| in| and|$)/i.test(description) || /\b(?:capital|state|region|district|sea|ocean) (?:of|in|between) (?:\w+ )?[A-Z]/.test(description)) && !/war|battle|crisis|revol|movement|system|history|period/i.test(description)) return is('place')

  const event = /conflict|battle|event|attack|earthquake|election|disaster|pandemic|outbreak|hurricane|storm|accident|protest|treaty|war|operation|recession|summit|eruption|famine/.test(box)
    || /^(?:\d{4}s? (?:disasters|in |riots|protests|treaties|earthquakes|crimes|coups|floods|fires|famines)|(?:Conflicts|Battles|Wars|Rebellions|Revolutions|Treaties|Famines|Coups|Massacres|Riots) (?:in|of|involving|entered) )/m.test(all)
    || /^(?:\d{4}|\w+ \d{4}|[\d–-]+) .*\b(?:war|battle|crisis|revolution|treaty|pandemic|event|conflict|disaster|uprising|coup|recession|famine|agreement|massacre)\b|\b(?:war|battle|crisis|revolution|treaty|pandemic|uprising|coup|recession|famine|massacre)\b.*\b\d{3,4}\b/i.test(description)
  const dates = field(card, 'date|dates?_?(?:signed|held)|start[_ ]date|election_date|duration|began') ?? ''
  const made = field(card, 'founded|foundation|established|formation|formed|inception|invented|invention[_ ]date|inventdate|introduced|released?|release[_ ]date|published|pub[_ ]date|first[_ ]?(?:appeared|published|flight|release)|launch[_ ]date|discovered|discovery[_ ]date|created|developed|date[_ ]?(?:created|signed|founded|effective)|yearenacted|enacted|date|start[_ ]date|service|commenced|year')
  const old = field(card, 'dissolved|defunct|disbanded|end[_ ]date|discontinued|abolished|repealed')
  const plain = (s: string) => s.replace(/<ref[\s\S]*?(?:<\/ref>|\/>)|https?:\S+/g, '').replace(/\{\{\s*(?:start|end|film|birth|launch)[^|}]*\|(?:df=\w+\|)?(\d{3,4})[^}]*\}\}/gi, '$1').replace(/\d+[,.]\d+/g, '')
  const boxed = years(plain(event ? dates || made || '' : made || dates))
  const tagged = cats.flatMap(c => { const m = /^(\d{1,4})(s)?( BC)? (?!births|deaths)\w/.exec(c) ?? /\b(?:in|of|established in|introduced in|disestablished in) (\d{3,4})(s)?( BC)?$/.exec(c); return m && !/disestablish|clean|articles|pages|dates from|sources/i.test(c) ? [(m[3] ? -1 : 1) * Number(m[1]) + (m[2] ? 5 : 0)] : [] })
  const century = cats.flatMap(c => { const m = /^(\d{1,2})(?:st|nd|rd|th)[- ]century( BC)?/i.exec(c); return m ? [m[2] ? -Number(m[1]) * 100 + 50 : Number(m[1]) * 100 - 50] : [] })
  const told = years(`${description} ${title}`), said = years((/\b(?:in|since|from|between|during|on|of|by|circa|c\.|around)\b[^.]{0,30}?\d{3,4}(?:\s*BCE?)?/i.exec(opening)?.[0] ?? '') + ' ')
  const year = told[0] ?? boxed[0] ?? (tagged.length ? Math.min(...tagged) : undefined) ?? said[0] ?? (century.length ? Math.min(...century) : undefined) ?? null
  if (year === null) return is('phenomenon')
  if (event) return is('event', year, Math.max(year, ...[told[0] !== undefined ? told[1] : undefined, boxed[1], old ? years(plain(old))[0] : undefined].filter((y): y is number => y !== undefined && y - year < 120)))
  // A named thing with no dated box or category, only a year in passing, is usually general.
  if (told[0] === undefined && !boxed.length && !tagged.length && !/[A-Z]/.test(title.slice(1))) return is('phenomenon')
  return is('development', year, old ? years(plain(old))[0] ?? null : null)
}
