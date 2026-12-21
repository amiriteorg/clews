import { readFileSync } from 'node:fs'
import { connectModel, type Model, type Prompt } from './model.ts'

/** The operator's own model, set by environment. Defaults to DeepSeek's cheapest. */
const BASE = process.env.LLM_BASE_URL ?? 'https://api.deepseek.com'
/** The key itself, or a file holding it, so that a server never has it in its environment. */
export const KEY = process.env.LLM_API_KEY || (process.env.LLM_API_KEY_FILE ? readFileSync(process.env.LLM_API_KEY_FILE, 'utf8').trim() : '') || undefined
export const MODEL = process.env.LLM_MODEL ?? 'deepseek-flash'
const THINKING = process.env.LLM_THINKING ?? 'disabled' // DeepSeek-specific; "enabled" costs several times more output

/** DeepSeek charges double from 01:00 to 04:00 and 06:00 to 10:00 UTC, Monday to Friday. */
export const atPeak = (now = new Date()) => { const h = now.getUTCHours(), d = now.getUTCDay(); return d > 0 && d < 6 && ((h >= 1 && h < 4) || (h >= 6 && h < 10)) }
let waiting = false
/** With LLM_OFFPEAK=1, hold every request until the cheap hours. */
async function cheapHours() {
  while (process.env.LLM_OFFPEAK && atPeak()) {
    if (!waiting) { waiting = true; console.log('  waiting for off-peak prices (04:00 or 10:00 UTC)') }
    await new Promise(r => setTimeout(r, 60_000))
  }
  waiting = false
}

const model: Model = connectModel(
  { base: BASE, key: KEY, model: MODEL, extra: BASE.includes('deepseek') ? { thinking: { type: THINKING } } : {} },
  { before: cheapHours })
export const usage = model.usage
export async function ask<T>(p: Prompt): Promise<T[]> {
  if (!KEY && !process.env.LLM_BASE_URL) throw new Error('Set LLM_API_KEY (get one at https://platform.deepseek.com/api_keys)')
  return model.ask<T>(p)
}

/** Dollars at DeepSeek Flash's peak rate; half of this off-peak. */
export const cost = () => ((usage.input - usage.cached) * 0.3 + usage.cached * 0.006 + usage.output * 1.2) / 1e6
