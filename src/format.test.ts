import { describe, expect, it } from 'vitest'
import { formatProb } from './format'

describe('probabilidades pequeñas', () => {
  it('no redondea un evento raro a cero', () => {
    const text = formatProb(0.00042, 'es')
    expect(text).not.toMatch(/^0,0+$/)
    expect(text.replace(',', '.')).toMatch(/4[,.]2/)
    expect(formatProb(0.0042, 'es')).toBe('0,0042')
    expect(formatProb(0.25, 'es')).toBe('0,250')
  })
})
