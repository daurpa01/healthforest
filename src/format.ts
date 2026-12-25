import { isEngineError } from './engine/errors'

export type Lang = 'es' | 'en'

export function formatNum(value: number, digits: number, lang: Lang): string {
  if (!Number.isFinite(value)) return '—'
  return new Intl.NumberFormat(lang === 'es' ? 'es-CO' : 'en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value)
}

/** Rare pathway probabilities must not collapse to 0,000. Below 0,001 the value is shown in scientific notation. */
export function formatProb(value: number, lang: Lang): string {
  if (!Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (abs > 0 && abs < 0.001) {
    return new Intl.NumberFormat(lang === 'es' ? 'es-CO' : 'en-US', {
      notation: 'scientific',
      maximumSignificantDigits: 3,
    }).format(value)
  }
  const digits = abs > 0 && abs < 0.01 ? 4 : 3
  return formatNum(value, digits, lang)
}

export function formatMoney(value: number, symbol: string, digits: number, lang: Lang): string {
  if (!Number.isFinite(value)) return '—'
  const sign = value < 0 ? '−' : ''
  return `${sign}${symbol}${formatNum(Math.abs(value), digits, lang)}`
}

/** Readable COP scale for prose. Tables keep the exact amount. */
export function formatMoneyScale(value: number, symbol: string, lang: Lang): string {
  const abs = Math.abs(value)
  if (abs >= 1e9) return `${formatMoney(value / 1e9, symbol, 2, lang)} ${lang === 'es' ? 'mil millones' : 'billion'}`
  if (abs >= 1e6) return `${formatMoney(value / 1e6, symbol, 2, lang)} ${lang === 'es' ? 'millones' : 'million'}`
  return formatMoney(value, symbol, abs >= 100 ? 0 : 2, lang)
}

export function safeFileName(name: string): string {
  return name.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-|-$/g, '') || 'healthforest'
}

export function formatIcer(value: number | null, symbol: string, digits: number, lang: Lang): string {
  if (value === null || !Number.isFinite(value)) return '—'
  return formatMoney(value, symbol, digits, lang)
}

export function errorText(error: unknown, translate: (code: string, detail: string) => string): string {
  if (isEngineError(error)) return translate(error.code, error.detail ?? '')
  if (error instanceof Error) return error.message
  return String(error)
}
