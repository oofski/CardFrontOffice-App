/**
 * BOX AND CASE NUMBERS (RM's serials.ts).
 *
 * Every case received gets a number, and each box in it that number plus its
 * position: case 10042 holds 10042-01 … 10042-12. A box product's boxes each
 * get their own number. In CFO the case numbers come from the workspace's own
 * counter (series 'case_serial'), so they are unique per workspace and never
 * reused.
 */

export const INV_SERIAL_SEP = '-'
export type InvSerialKind = 'case' | 'box'
export type InvSerialStatus = 'on_hand' | 'gone'
export type InvSerialEventKind = 'received' | 'sold' | 'used' | 'adjusted' | 'moved' | 'restored' | 'corrected' | 'counted'

export function invBoxIndexWidth(boxesPerCase: number | null | undefined): number {
  const n = Number(boxesPerCase)
  if (!Number.isFinite(n) || n <= 0) return 2
  return Math.max(2, String(Math.trunc(n)).length)
}

export function invFormatBoxSerial(caseSerial: string, index: number, boxesPerCase: number | null | undefined): string | null {
  const base = String(caseSerial ?? '').trim()
  const i = Math.trunc(Number(index))
  if (!base || !Number.isFinite(i) || i < 1) return null
  return `${base}${INV_SERIAL_SEP}${String(i).padStart(invBoxIndexWidth(boxesPerCase), '0')}`
}

export interface InvParsedSerial {
  serial: string
  kind: InvSerialKind
  caseSerial: string
  boxIndex: number | null
}

/** What a person typed off a carton ("10042", "10042-07", "10042 7"), or null. */
export function invParseSerial(raw: string): InvParsedSerial | null {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[‐-―/\\_\s]+/g, INV_SERIAL_SEP)
  if (!cleaned) return null
  const m = /^(\d{4,9})(?:-(\d{1,3}))?$/.exec(cleaned)
  if (!m) return null
  const caseSerial = String(Number(m[1]))
  if (m[2] === undefined) return { serial: caseSerial, kind: 'case', caseSerial, boxIndex: null }
  const index = Number(m[2])
  if (!Number.isFinite(index) || index < 1) return null
  return { serial: `${caseSerial}${INV_SERIAL_SEP}${m[2]}`, kind: 'box', caseSerial, boxIndex: index }
}

export function invCaseSerialOf(serial: string): string {
  const at = String(serial ?? '').indexOf(INV_SERIAL_SEP)
  return at === -1 ? String(serial ?? '') : String(serial).slice(0, at)
}

export function invCompareSerials(a: string, b: string): number {
  const ca = invCaseSerialOf(a)
  const cb = invCaseSerialOf(b)
  if (ca !== cb) return Number(ca) - Number(cb) || ca.localeCompare(cb)
  const ia = Number(a.slice(ca.length + 1)) || 0
  const ib = Number(b.slice(cb.length + 1)) || 0
  return ia - ib
}

/** In words, where a numbered unit is now. */
export function invSerialStatusWords(status: string, lastEvent?: { kind: string; refLabel: string | null } | null): string {
  if (status === 'on_hand') return 'On the shelf'
  if (!lastEvent) return 'Gone'
  const what: Record<string, string> = { sold: 'Sold', used: 'Used', adjusted: 'Counted off', moved: 'Moved', corrected: 'Corrected' }
  const verb = what[lastEvent.kind] ?? 'Gone'
  return lastEvent.refLabel ? `${verb} — ${lastEvent.refLabel}` : verb
}

/** Case-label text: a long product name wrapped to at most three lines of about 26 characters. */
export function invWrapLabelName(name: string, width = 26, maxLines = 3): string[] {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    if (!line) line = w
    else if ((line + ' ' + w).length <= width) line += ' ' + w
    else {
      lines.push(line)
      line = w
    }
  }
  if (line) lines.push(line)
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    kept[maxLines - 1] = kept[maxLines - 1]!.replace(/\s*\S*$/, '') + '…'
    return kept
  }
  return lines
}
