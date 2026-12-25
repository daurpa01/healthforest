import { describe, expect, it } from 'vitest'
import { toCsv, toXlsx } from './export'

describe('csv', () => {
  it('escribe miles con punto y decimales con coma', () => {
    const csv = toCsv([{ estrategia: 'A', costo: 1234.5, efecto: 0.2 }], 'es')
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv).toContain('estrategia;costo;efecto')
    expect(csv).toContain('1.234,5')
    expect(csv).toContain('0,2')
  })

  it('keeps a comma thousands separator in English', () => {
    const csv = toCsv([{ cost: 1234.5 }], 'en')
    expect(csv).toContain('1,234.5')
  })

  it('arma un xlsx con la firma ZIP', async () => {
    const blob = toXlsx([{ estrategia: 'A', costo: 10 }])
    const bytes = new Uint8Array(await blob.arrayBuffer())
    expect(bytes[0]).toBe(0x50)
    expect(bytes[1]).toBe(0x4b)
  })
})
