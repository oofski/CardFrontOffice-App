/**
 * A real, minimal PDF of invented packing slips, for tests that upload one.
 * Each page is a list of text lines in Helvetica, top to bottom. Plain ASCII
 * only. pdf.js reads it the same way it reads a marketplace's export.
 */

export interface SlipBuyer {
  handle: string
  name: string
  address: [string, string]
  tracking: string
  ounces: string
  isNew?: boolean
  /** "Break #1 Chicago Bears" style item lines; each gets an order number and price. */
  items: Array<{ text: string; price: string }>
}

let orderSeed = 100000000

/** The text lines of one buyer's slip page. */
export function slipLines(b: SlipBuyer): string[] {
  return [
    'Whatnot Packing Slip',
    `To: ${b.handle}`,
    ...(b.isNew ? ['NEW'] : []),
    b.name,
    b.address[0],
    b.address[1],
    `USPS Ground Advantage # ${b.tracking}`,
    `${b.ounces} oz`,
    ...b.items.map((i) => `${i.text} Order ${++orderSeed} $${i.price}`)
  ]
}

const BACKSLASH = String.fromCharCode(92)

function esc(s: string): string {
  return s
    .split(BACKSLASH)
    .join(BACKSLASH + BACKSLASH)
    .split('(')
    .join(`${BACKSLASH}(`)
    .split(')')
    .join(`${BACKSLASH})`)
}

/** Build a PDF with one page per entry of `pages` (each a list of lines). */
export function buildPdf(pages: string[][]): Buffer {
  const objects: string[] = []
  const add = (body: string) => {
    objects.push(body)
    return objects.length
  }
  const catalog = add('')
  const pagesObj = add('')
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const kids: number[] = []
  for (const lines of pages) {
    const ops = lines.map((l, i) => `BT /F1 11 Tf 40 ${760 - i * 16} Td (${esc(l)}) Tj ET`).join('\n')
    const content = add(`<< /Length ${Buffer.byteLength(ops)} >>\nstream\n${ops}\nendstream`)
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`))
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

/**
 * Two invented buyers across two NFL breaks, plus a loose giveaway. With
 * `flagged`, buyer two also has a card whose team the reader cannot match,
 * which raises one warning for a person to check.
 */
export function demoSlipPdf(trackingSuffix = '01', flagged = false): Buffer {
  return buildPdf([
    slipLines({
      handle: 'demo_buyer_one',
      name: 'Alex Sample',
      address: ['100 Example St', 'Springfield, IL 62701 US'],
      tracking: `9400 1000 0000 0000 00${trackingSuffix} 01`,
      ounces: '4.5',
      isNew: true,
      items: [
        { text: 'Break #1 Chicago Bears', price: '12.00' },
        { text: 'Break #1 Green Bay Packers / Detroit Lions', price: '25.01' },
        { text: 'Break #2 Dallas Cowboys', price: '15.00' },
        { text: 'Giveaway Card', price: '0.00' }
      ]
    }),
    slipLines({
      handle: 'demo_buyer_two',
      name: 'Sam Example',
      address: ['200 Sample Ave', 'Lakeside, WI 53000 US'],
      tracking: `9400 1000 0000 0000 00${trackingSuffix} 02`,
      ounces: '3',
      items: [
        { text: 'Break #1 Minnesota Vikings', price: '9.50' },
        { text: 'Break #2 Philadelphia Eagles', price: '20.00' },
        ...(flagged ? [{ text: 'Break #2 Gotham Rockets', price: '5.00' }] : [])
      ]
    })
  ])
}

/** A multipart body carrying the given files under the field "files", plus text fields. */
export function multipart(
  files: Array<{ name: string; type: string; data: Buffer }>,
  fields: Record<string, string> = {},
  field = 'files'
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = '----cfo-ship-test'
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  }
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`))
    parts.push(f.data)
    parts.push(Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

/** The smallest file that reads as a PNG: the signature and a few bytes. */
export function tinyPng(seed = 0): Buffer {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, seed)])
}
