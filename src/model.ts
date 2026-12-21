/** Any OpenAI-compatible chat endpoint: a provider, or a model on the reader's own machine. Runs in Node and in a browser. */

/** `example` doubles as the shape check: every key in it must come back. JSON mode doesn't enforce a schema. */
export interface Prompt { system: string; user: string; list: string; example: Record<string, unknown> }
export interface ModelConfig { base: string; key?: string; model: string; extra?: Record<string, unknown> }
export interface Usage { calls: number; input: number; cached: number; output: number }
export interface Model { ask<T>(p: Prompt): Promise<T[]>; usage: Usage }

export const headersFor = ({ base, key }: Pick<ModelConfig, 'base' | 'key'>): Record<string, string> => ({
  'Content-Type': 'application/json', ...(key && { Authorization: `Bearer ${key}` }),
  ...(new URL(base).hostname === 'api.anthropic.com' && { 'anthropic-dangerous-direct-browser-access': 'true' }),
})

/** Extras that some servers refuse. When one is named in a refusal, it is left out from then on. */
const OPTIONAL = ['response_format', 'temperature', 'max_tokens', 'thinking'] as const

export function connectModel(config: ModelConfig, { before, signal, tries = 5 }: { before?: () => Promise<void>; signal?: AbortSignal; tries?: number } = {}): Model {
  const usage: Usage = { calls: 0, input: 0, cached: 0, output: 0 }
  const settings: Record<string, unknown> = { max_tokens: 16000, temperature: 0, response_format: { type: 'json_object' }, ...config.extra }

  async function ask<T>(p: Prompt): Promise<T[]> {
    await before?.()
    let last = ''
    for (let attempt = 0; attempt < tries;) {
      signal?.throwIfAborted()
      if (attempt) await new Promise(r => setTimeout(r, 1000 * 2 ** attempt + Math.random() * 1000))
      attempt++
      let res: Response
      try {
        const limit = AbortSignal.timeout(300_000) // a home machine can be slow
        res = await fetch(`${config.base.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST', headers: headersFor(config), signal: signal ? AbortSignal.any([signal, limit]) : limit,
          body: JSON.stringify({
            model: config.model, ...settings,
            messages: [
              { role: 'system', content: `${p.system}\n\nReply with JSON only, in this shape:\n${JSON.stringify({ [p.list]: [p.example] })}` },
              { role: 'user', content: p.user },
            ],
          }),
        })
      } catch (e) { signal?.throwIfAborted(); last = `could not reach the model (${(e as Error).message})`; continue }
      if (!res.ok) {
        const text = await res.text()
        last = `the model's server answered ${res.status}: ${text.slice(0, 200)}`
        if (res.status === 429 || res.status >= 500) continue
        const refused = res.status === 400 || res.status === 422 ? OPTIONAL.find(k => k in settings && text.includes(k)) : undefined
        if (!refused) throw new Error(last) // a bad key or an empty balance won't fix itself
        if (refused === 'max_tokens' && text.includes('max_completion_tokens')) settings.max_completion_tokens = settings.max_tokens
        delete settings[refused]; attempt--
        continue
      }
      const reply: any = await res.json().catch(() => null)
      if (!reply) { last = 'unreadable reply'; continue }
      usage.calls++
      usage.input += reply.usage?.prompt_tokens ?? 0
      usage.cached += reply.usage?.prompt_cache_hit_tokens ?? reply.usage?.prompt_tokens_details?.cached_tokens ?? 0
      usage.output += reply.usage?.completion_tokens ?? 0
      const items = readItems<T>(reply.choices?.[0]?.message?.content ?? '', p)
      if (items) return items
      last = `the reply was not the requested JSON (${reply.choices?.[0]?.finish_reason})`
    }
    throw new Error(last)
  }
  return { ask, usage }
}

/** The well-formed items, or null when the reply as a whole is unusable. */
export function readItems<T>(content: string, p: Pick<Prompt, 'list' | 'example'>): T[] | null {
  // Without JSON mode, models like to think aloud first or wrap the JSON in a code fence.
  const json = content.replace(/^[\s\S]*<\/think>/, '').replace(/^[^{]*/, '').replace(/[^}]*$/, '')
  let list: unknown
  try { list = JSON.parse(json)?.[p.list] } catch { return null }
  if (!Array.isArray(list)) return null
  const keys = Object.entries(p.example)
  return list.filter(item => item && keys.every(([k, v]) => item[k] === null ? k === 'year' || k === 'end' : typeof item[k] === typeof v))
}
