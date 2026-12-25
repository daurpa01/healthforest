import type { Lang } from './format'

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

/** Minimal .xlsx (Office Open XML) with one sheet of text and numbers. */
export function toXlsx(rows: Record<string, unknown>[], sheet = 'Resultados'): Blob {
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  const sheetRows = [headers, ...rows.map((row) => headers.map((header) => row[header] ?? ''))]
  const cells = sheetRows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => cellXml(value, r + 1, c + 1)).join('')}</row>`).join('')
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells}</sheetData></worksheet>`
  const workbook = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(sheet).slice(0, 31)}" sheetId="1" r:id="rId1"/></sheets></workbook>`
  const files: Record<string, string> = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': workbook,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': sheetXml,
  }
  const bytes = zipStore(files)
  return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export function reportHtml(title: string, sections: { heading: string; body: string }[]): string {
  const blocks = sections.map((section) => `<h2>${escapeXml(section.heading)}</h2>${section.body}`).join('\n')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeXml(title)}</title>
  <style>body{font-family:"Noto Sans",sans-serif;color:#1a2332;background:#faf8f2;margin:32px} h1{color:#206CEF} table{border-collapse:collapse;width:100%} td,th{border:1px solid #c5c0b4;padding:6px 8px;text-align:left} .num{text-align:right;font-variant-numeric:tabular-nums}</style>
  </head><body><h1>${escapeXml(title)}</h1><p>HealthForest · Uribe-Parra D.</p>${blocks}</body></html>`
}

function cellXml(value: unknown, row: number, col: number): string {
  const ref = `${columnName(col)}${row}`
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`
  return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(value ?? ''))}</t></is></c>`
}

function columnName(index: number): string {
  let n = index
  let name = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    name = String.fromCharCode(65 + rem) + name
    n = Math.floor((n - 1) / 26)
  }
  return name
}

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function zipStore(files: Record<string, string>): Uint8Array {
  const encoder = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const data = encoder.encode(content)
    const nameBytes = encoder.encode(name)
    const crc = crc32(data)
    const local = new Uint8Array(30 + nameBytes.length + data.length)
    const view = new DataView(local.buffer)
    view.setUint32(0, 0x04034b50, true)
    view.setUint16(8, 0, true)
    view.setUint32(14, crc, true)
    view.setUint32(18, data.length, true)
    view.setUint32(22, data.length, true)
    view.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    local.set(data, 30 + nameBytes.length)
    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(10, 0, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    locals.push(local)
    centrals.push(central)
    offset += local.length
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, locals.length, true)
  ev.setUint16(10, locals.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  const out = new Uint8Array(offset + centralSize + 22)
  let cursor = 0
  for (const part of locals) { out.set(part, cursor); cursor += part.length }
  for (const part of centrals) { out.set(part, cursor); cursor += part.length }
  out.set(end, cursor)
  return out
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

export function toCsv(rows: Record<string, unknown>[], lang: Lang): string {
  const sep = lang === 'es' ? ';' : ','
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  const lines = [headers.join(sep)]
  for (const row of rows) {
    lines.push(headers.map((header) => cell(row[header], sep, lang)).join(sep))
  }
  return `\uFEFF${lines.join('\n')}`
}

function cell(value: unknown, sep: string, lang: Lang): string {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'number' ? formatCsvNumber(value, lang) : String(value)
  if (text.includes(sep) || text.includes('"') || text.includes('\n')) return `"${text.replaceAll('"', '""')}"`
  return text
}

/** Spanish Excel wants a comma decimal and a period for thousands. The column separator is already a semicolon. */
function formatCsvNumber(value: number, lang: Lang): string {
  if (!Number.isFinite(value)) return ''
  return new Intl.NumberFormat(lang === 'es' ? 'es-CO' : 'en-US', {
    maximumFractionDigits: 6,
    useGrouping: true,
  }).format(value)
}

export async function svgToPng(svg: SVGSVGElement, scale = 2): Promise<Blob> {
  const clone = svg.cloneNode(true) as SVGSVGElement
  const box = svg.viewBox.baseVal
  const width = box?.width || svg.clientWidth || 1200
  const height = box?.height || svg.clientHeight || 800
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  clone.style.color = '#1a2420'
  clone.style.background = '#ffffff'
  const xml = new XMLSerializer().serializeToString(clone)
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const image = await loadImage(url)
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(width * scale)
    canvas.height = Math.ceil(height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('png'))), 'image/png'))
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function svgToPdf(svg: SVGSVGElement, title: string): Promise<Blob> {
  const png = await svgToPng(svg, 2)
  const jpeg = await pngBlobToJpeg(png)
  const bytes = pdfBytes(jpeg.bytes, jpeg.width, jpeg.height, title)
  return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'application/pdf' })
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('image'))
    image.src = url
  })
}

async function pngBlobToJpeg(png: Blob): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const bitmap = await createImageBitmap(png)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0)
  const url = canvas.toDataURL('image/jpeg', 0.92)
  const binary = atob(url.split(',')[1] ?? '')
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return { bytes, width: canvas.width, height: canvas.height }
}

function pdfBytes(jpeg: Uint8Array, width: number, height: number, title: string): Uint8Array {
  const pageW = 792
  const pageH = Math.max(280, Math.round((pageW * height) / width))
  const content = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im Do\nQ\n`
  const objects: (string | Uint8Array)[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Contents 4 0 R /Resources << /XObject << /Im 5 0 R >> >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    null as unknown as Uint8Array,
  ]
  const imageDict = `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  const offsets: number[] = [0]
  let size = 0
  const push = (part: Uint8Array) => {
    chunks.push(part)
    size += part.length
  }
  push(encoder.encode(`%PDF-1.4\n%âãÏÓ\n`))
  const body = [objects[0], objects[1], objects[2], objects[3]]
  body.forEach((object, index) => {
    offsets.push(size)
    push(encoder.encode(`${index + 1} 0 obj\n${object}\nendobj\n`))
  })
  offsets.push(size)
  push(encoder.encode(`5 0 obj\n${imageDict}`))
  push(jpeg)
  push(encoder.encode(`\nendstream\nendobj\n`))
  const xref = size
  let xrefTable = `xref\n0 6\n0000000000 65535 f \n`
  for (let i = 1; i <= 5; i++) xrefTable += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  push(encoder.encode(`${xrefTable}trailer\n<< /Size 6 /Root 1 0 R /Info << /Title (${title.replace(/[()\\]/g, '')}) >> >>\nstartxref\n${xref}\n%%EOF`))
  const out = new Uint8Array(size)
  let cursor = 0
  for (const chunk of chunks) {
    out.set(chunk, cursor)
    cursor += chunk.length
  }
  return out
}
