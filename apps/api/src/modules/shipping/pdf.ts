import { shipGroupIntoLines, type ShipTextItem } from '@cfo/domain'
import { badRequest } from '../../platform/errors'

/**
 * Read a slip PDF's text, one string per page, with pdf.js (open source,
 * runs in-process; nothing leaves the server). A scan with no text layer is
 * refused with a sentence that says what to download instead.
 */

interface PdfPage {
  getTextContent(): Promise<{ items: Array<{ str?: string; transform?: number[] }> }>
  cleanup?(): void
}
interface PdfDoc {
  numPages: number
  getPage(n: number): Promise<PdfPage>
  destroy?(): Promise<void>
}
interface PdfJs {
  getDocument(src: { data: Uint8Array; useSystemFonts?: boolean; isEvalSupported?: boolean; verbosity?: number }): { promise: Promise<PdfDoc> }
}

let loaded: Promise<PdfJs> | null = null
function pdfjs(): Promise<PdfJs> {
  loaded ??= import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfJs>
  return loaded
}

export const SHIP_MAX_PDF_PAGES = 2000

export async function extractPdfPages(buffer: Buffer): Promise<string[]> {
  if (!buffer.length) throw badRequest('The uploaded file is empty.', 'empty_file')
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('That file is not a PDF. Upload the packing slips as a PDF.', 'not_pdf')
  const lib = await pdfjs()
  let doc: PdfDoc | null = null
  const pages: string[] = []
  try {
    doc = await lib.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false, verbosity: 0 }).promise
    if (doc.numPages > SHIP_MAX_PDF_PAGES) throw badRequest(`That PDF has ${doc.numPages} pages; the most one upload can read is ${SHIP_MAX_PDF_PAGES}.`, 'too_many_pages')
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const tc = await page.getTextContent()
      const items: ShipTextItem[] = []
      for (const it of tc.items) {
        if (!it.str || !it.transform) continue
        items.push({ x: it.transform[4] ?? 0, y: it.transform[5] ?? 0, s: it.str })
      }
      pages.push(shipGroupIntoLines(items).join('\n'))
      page.cleanup?.()
    }
  } catch (err) {
    if (err instanceof Error && 'status' in err) throw err
    throw badRequest(`Could not read the PDF: ${err instanceof Error ? err.message : String(err)}`, 'bad_pdf')
  } finally {
    await doc?.destroy?.().catch(() => undefined)
  }
  if (!pages.some((p) => p.trim().length > 0)) {
    throw badRequest('No text found in this PDF. It looks like a scan or an image-only export; download the packing slips again as a text PDF.', 'no_text')
  }
  return pages
}
