/**
 * Reads a marketplace's combined "labels + packing slips" export, page text
 * already extracted, into breaks, buyers, cards and parcels.
 *
 * Pages are grouped by the "To:" handle under each slip header. Each order line
 * gives a break label (Break #11, Break #11A, or a bare "#11" line), a team and
 * a price. A spot that names several teams ("Bears / Lions") is split into one
 * card per team with the price shared to the cent. A free order is a giveaway;
 * an order printed outside any break is kept as a loose card with a warning.
 * Nothing a slip printed is ever dropped: an unreadable team is kept as
 * printed and flagged for a person to check.
 */
import { parseMoneyToCents } from '../money'
import type {
  ShipBatchUrl,
  ShipBreakAudit,
  ShipBreakCollision,
  ShipLooseKind,
  ShipParsedBreak,
  ShipParsedCustomer,
  ShipParsedDataset,
  ShipParsedShipment,
  ShipParsedSlot,
  ShipSport,
  ShipSportOption,
  ShipWarningInput
} from './types'
import { SHIP_SPORTS, SHIP_SPORT_LABELS } from './types'
import { SLATE_DETECTION_MIN_SCORE, createNullTeamMatcher, createTeamMatcher, detectSportDetailed, isAnyLeagueTeam, type TeamMatcher } from './teams'

/** "4.5" ounces to 45 tenths. Returns null for anything that is not a plain number. */
export function ounceTextToTenths(raw: string): number | null {
  const m = /^(\d{1,5})(?:\.(\d+))?$/.exec(raw.trim())
  if (!m) return null
  const whole = Number(m[1])
  const frac = m[2] ?? ''
  const tenth = frac ? Number(frac[0]) : 0
  const roundUp = frac.length > 1 && Number(frac[1]) >= 5 ? 1 : 0
  return whole * 10 + tenth + roundUp
}

const RE_PACKING_HEADER = /Whatnot\s+Packing\s+Slip/i
const RE_TO_HANDLE = /To:\s*(\S+)/
const RE_ORDER_ANY = /(?<![-\w])Order\s+(\d{9,})/i
const RE_ORDER_GLOBAL = /(?<![-\w])Order\s+(\d{9,})/gi
const RE_BREAK_HEAD = /Break\s*#?\s*=?\s*(\d{1,3})(?!\d)/i
const RE_BARE_HASH_LINE = /^[ \t]*#[ \t]*=?[ \t]*(\d{1,3})[ \t]*$/
const RE_SUFFIX_JOINED = /^(?:[ \t]*[-–—.][ \t]*|)([A-Za-z]{1,2})(?![A-Za-z0-9'’])/
const RE_SUFFIX_SPACED = /^[ \t]+([A-Za-z])[ \t]*(?=$|\n)/
const RE_SEPARATORS_ONLY = /^[\s\-–—.,:;|•·*_]*$/
function bareHashLabel(text: string): {
  label: string
  number: number
  end: number
  marker: boolean
} | null {
  let offset = 0
  for (const line of text.split('\n')) {
    const m = RE_BARE_HASH_LINE.exec(line)
    if (m) {
      const n = Number(m[1])
      return { label: String(n), number: n, end: offset + line.length, marker: true }
    }
    offset += line.length + 1
  }
  return null
}
export function readBreakLabel(text: string): {
  label: string
  number: number
  end: number
  marker: boolean
} | null {
  const heads = allBreakHeads(text)
  if (heads.length === 0)
    return bareHashLabel(text)
  return heads.find((h) => h.marker) ?? heads[0] ?? null
}
function allBreakHeads(text: string): Array<{
  label: string
  number: number
  end: number
  marker: boolean
}> {
  const scan = new RegExp(RE_BREAK_HEAD.source, 'gi')
  const out: Array<{
    label: string
    number: number
    end: number
    marker: boolean
  }> = []
  for (;;) {
    const head = scan.exec(text)
    if (!head)
      return out
    const one = judgeBreakHead(text, head)
    out.push(one)
    scan.lastIndex = Math.max(scan.lastIndex, one.end)
  }
}
function judgeBreakHead(text: string, head: RegExpExecArray): {
  label: string
  number: number
  end: number
  marker: boolean
} {
  const number = Number(head[1])
  const headStart = head.index ?? 0
  const headEnd = headStart + head[0].length
  const tail = text.slice(headEnd)
  const m = RE_SUFFIX_JOINED.exec(tail) ?? RE_SUFFIX_SPACED.exec(tail)
  const suffix = m ? (m[1] ?? '').toUpperCase() : ''
  const end = headEnd + (m ? m[0].length : 0)
  const lineStart = text.lastIndexOf('\n', headStart) + 1
  const nextBreak = text.indexOf('\n', end)
  const before = text.slice(lineStart, headStart)
  const after = text.slice(end, nextBreak < 0 ? text.length : nextBreak)
  const closed = /^[ \t]*[\])}>]/.test(after)
  const alone = RE_SEPARATORS_ONLY.test(before) && RE_SEPARATORS_ONLY.test(after)
  return { label: `${number}${suffix}`, number, end, marker: closed || alone }
}
const RE_COLUMN_MARK = /[\u25A0\u25AA\u25FC\u25FE\u2588\u25A1\u25AB]/
function stripGluedColumn(line: string, bannerTail = ''): string {
  let out = line
  if (bannerTail && RE_COLUMN_MARK.test(out.slice(-1))) {
    const body = out.slice(0, -1).trimEnd()
    if (body.endsWith(bannerTail))
      out = body.slice(0, body.length - bannerTail.length)
  }
  const at = out.search(RE_COLUMN_MARK)
  return (at >= 0 ? out.slice(0, at) : out).replace(/\s+/g, ' ').trim()
}
function trimGluedAddress(line: string): string {
  const lead = /^(US|USA)\b\s*\S/i.exec(line)
  if (lead)
    return lead[1] ?? line
  const m = /^(.*?[.,]\s*(?:US|USA)\b)\s*\S/i.exec(line)
  return m ? (m[1] ?? '').trim() : line
}
export function learnBannerTail(pages: string[]): string {
  const tails: string[] = []
  for (const text of pages) {
    for (const raw of text.split('\n')) {
      const line = raw.trimEnd()
      if (!RE_COLUMN_MARK.test(line.slice(-1)))
        continue
      const body = line.slice(0, -1).trimEnd()
      if (body)
        tails.push(body)
    }
  }
  if (tails.length < 2)
    return ''
  let common = tails[0] ?? ''
  for (let i = 1; i < tails.length && common; i++) {
    const other = tails[i] ?? ''
    let n = 0
    while (n < common.length && n < other.length && common[common.length - 1 - n] === other[other.length - 1 - n])
      n++
    common = common.slice(common.length - n)
  }
  const trimmed = common.replace(/^\S*\s+/, '').trim()
  return trimmed.length >= 6 ? trimmed : ''
}
const RE_DATE_ONLY = /^\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4}$/
const RE_ITEMS_NOISE = /^\d+\s*x?\s*items?$/i
const RE_USPS_SPACED = /USPS\s+([\w ®™]+?)\s+#\s*(\d+(?: \d+)*)(?![\d.])/i
const RE_USPS_STRICT = /USPS\s+([\w ®™]+?)\s+#\s*(\d{6,})/i
const RE_WEIGHT = /([\d.]+)\s*oz\b/i
const RE_PRICE = /\$\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/
const RE_PRICE_GLOBAL = /\$\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?/g
const RE_NEW_BADGE = /(?:^|\s)NEW(?!\s+(?:YORK|ORLEANS|ENGLAND|JERSEY|MEXICO|HAMPSHIRE))(?:\s|$|!|\*)/
const RE_ADDRESS_STOP = /(?:Order\s+\d+|USPS|Break\s*#?\s*\d|\d+(?:\.\d+)?\s*oz\b|\$|\d{1,2}\/\d{1,2}\/\d{2,4}|^Total\b|^Subtotal\b|^Items?\b|^Qty\b|Whatnot|Packing\s+Slip|Breaking\s+Slip|Tracking)/i
const NAME_STOPWORDS = new Set([
  'NEW',
  'USPS',
  'GROUND',
  'ADVANTAGE',
  'PRIORITY',
  'MAIL',
  'FIRST',
  'CLASS',
  'TOTAL',
  'SUBTOTAL',
  'ORDER',
  'ORDERS',
  'BREAK',
  'BREAKS',
  'WHATNOT',
  'SLIP',
  'PACKING',
  'BREAKING',
  'FROM',
  'TO',
  'QTY',
  'ITEM',
  'ITEMS',
  'SHIP',
  'SHIPPING',
  'TRACKING',
  'THANK',
  'THANKS',
  'RETURN',
  'WEIGHT',
  'DATE',
  'INVOICE',
  'SELLER',
  'BUYER',
  'ADDRESS'
])
export const USPS_BATCH_SIZE = 35
const USPS_TRACK_BASE = 'https://tools.usps.com/go/TrackConfirmAction?tLabels='
export interface PageRef {
  page: number
  text: string
}
interface PageLine {
  page: number
  text: string
}
export interface CustomerGroup {
  handle: string
  packingPages: PageRef[]
}
export interface GroupResult {
  groups: CustomerGroup[]
  warnings: ShipWarningInput[]
}
export interface PackingOrder {
  orderId: string
  breakLabel: string | null
  breakNumber: number | null
  team: string | null
  teamRaw: string | null
  matched: boolean
  priceCents: number
  hasPrice: boolean
  isGiveaway: boolean
  page: number
  lineIndex: number
}
export interface PackingSlip {
  handle: string
  realName: string
  address: string
  isNew: boolean
  trackingNumber: string | null
  carrier: string | null
  serviceType: string | null
  weightTenthsOz: number | null
  orders: PackingOrder[]
  warnings: ShipWarningInput[]
  packTitle: string | null
}
export interface ParsePagesOptions {
  sport?: ShipSportOption
  eventName?: string | null
  eventDate?: string | null
}
function cleanTeamText(raw: string | null | undefined): string {
  if (!raw)
    return ''
  return raw
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:;,.•·*_]+/, '')
    .replace(/[\s\-–—:;,•·*_]+$/, '')
    .trim()
}
const RE_SPOT_JOIN = /\s*(?:&|\+|\/|\band\b)\s*/i
export function spotTeams(raw: string | null | undefined, matcher: TeamMatcher | null | undefined): string[] | null {
  if (!raw || !matcher)
    return null
  const parts = raw
    .split(RE_SPOT_JOIN)
    .map((p) => cleanTeamText(p))
    .filter(Boolean)
  if (parts.length < 2)
    return null
  const teams: string[] = []
  for (const part of parts) {
    const team = matcher.matchTeam(part).team
    if (!team || teams.includes(team))
      return null
    teams.push(team)
  }
  return teams
}
/** Split one spot's price across its teams; the first teams take the odd cents. */
export function shareSpotPrice(cents: number, n: number): number[] {
  const base = Math.floor(cents / n)
  return Array.from({ length: n }, (_, i) => base + (i < cents - base * n ? 1 : 0))
}
function stripQty(raw: string): string {
  return raw
    .replace(/^\s*\d+\s*(?:x|×)?\s+/i, '')
    .replace(/\s+\d+\s*$/, '')
    .trim()
}
function stripPrices(raw: string): string {
  return raw.replace(RE_PRICE_GLOBAL, ' ')
}
const RE_BREAK_FRAGMENT = /[[({<]?\s*\bBreak\s*#?\s*\d{1,3}[A-Za-z]{0,2}\s*[\])}>]?/gi
function stripBreakMarkers(raw: string): string {
  return raw.replace(RE_BREAK_FRAGMENT, ' ')
}
function isTeamCandidateText(raw: string): boolean {
  return (raw.match(/[A-Za-z0-9]/g)?.length ?? 0) >= 2
}
function truncateCandidate(raw: string): string {
  let t = raw.split('\n')[0] ?? ''
  const dollar = t.indexOf('$')
  if (dollar >= 0)
    t = t.slice(0, dollar)
  const order = t.search(/\bOrder\b/i)
  if (order >= 0)
    t = t.slice(0, order)
  return cleanTeamText(t)
}
/** "1,234.5" to 123450 cents. Anything unreadable is a free card. */
export function toPriceCents(raw: string | null | undefined): number {
  if (!raw)
    return 0
  const cents = parseMoneyToCents(String(raw))
  return cents == null ? 0 : Math.max(0, cents)
}
function cleanHandle(raw: string | null | undefined): string | null {
  if (!raw)
    return null
  const h = raw
    .trim()
    .replace(/^@+/, '')
    .replace(/[.,:;)\]]+$/, '')
    .trim()
  if (h.length < 2)
    return null
  if (!/[A-Za-z0-9]/.test(h))
    return null
  return h
}
function toLines(pages: PageRef[]): PageLine[] {
  const out: PageLine[] = []
  for (const page of pages) {
    for (const raw of page.text.split('\n')) {
      const text = raw.trim()
      if (text)
        out.push({ page: page.page, text })
    }
  }
  return out
}
function firstLines(text: string, count = 3): string {
  return text.split('\n').slice(0, count).join(' | ').slice(0, 240)
}
const RE_PACK_YEAR = /\b(19|20)\d{2}\b/
function isPackTitleLine(line: string): boolean {
  if (!line || line.length < 6 || line.length > 90)
    return false
  const letters = line.replace(/[^A-Za-z]/g, '')
  if (letters.length < 4)
    return false
  const upper = letters.replace(/[^A-Z]/g, '').length / letters.length
  if (upper < 0.8)
    return false
  if (/^[A-Z .'-]+,?\s*[A-Z]{2}\s*\d{5}(-\d{4})?$/.test(line.trim()))
    return false
  return RE_PACK_YEAR.test(line) || /\b(BREAK|BREAKERS|RANDOM|PYT|MIXER|CASE|BOX|HOBBY|PACK|RIP)\b/.test(line)
}
function bestPackTitle(titles: string[]): string | null {
  if (!titles.length)
    return null
  const withYear = titles.filter((t) => RE_PACK_YEAR.test(t))
  const pool = withYear.length ? withYear : titles
  const counts = new Map<string, number>()
  for (const t of pool)
    counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] ?? null
}
function isProperNameLine(line: string): boolean {
  if (!line)
    return false
  if (line.length < 2 || line.length > 60)
    return false
  if (/\d/.test(line))
    return false
  if (/[$:@#]/.test(line))
    return false
  if (!/^[A-Za-z]/.test(line))
    return false
  if (!/^[A-Za-z][A-Za-z.'\u00C0-\u024F-]*(?:\s+[A-Za-z.'\u00C0-\u024F-]+)*$/.test(line))
    return false
  const words = line.split(/\s+/)
  if (words.length > 5)
    return false
  for (const w of words) {
    if (NAME_STOPWORDS.has(w.toUpperCase().replace(/[.'-]/g, '')))
      return false
  }
  return true
}
export function sanitizeRealName(raw: string | null | undefined): string {
  const cleaned = (raw ?? '').replace(/[☐☑✓✔❑▢◻◼□■•·*_]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!cleaned)
    return ''
  const isPackWord = (w: string): boolean => /\d/.test(w) || (w.length >= 4 && /^[A-Z][A-Z.'À-ɏ-]*$/.test(w))
  const words = cleaned.split(' ')
  if (words.every(isPackWord))
    return cleaned
  let run = words.length
  while (run > 1 && isPackWord(words[run - 1] ?? ''))
    run--
  const tail = words.slice(run)
  const year = tail.findIndex((w) => /\d/.test(w))
  if (year >= 0)
    return words.slice(0, run + year).join(' ')
  const keptWords = run
  if (tail.length >= 2 && keptWords >= 2)
    return words.slice(0, run).join(' ')
  return words.join(' ')
}
export function trackingUrl(tracking: string): string {
  return `${USPS_TRACK_BASE}${encodeURIComponent(tracking)}`
}
/** USPS tracks up to 35 numbers per page, so a night's parcels become a few links. */
export function buildBatchUrls(trackingNumbers: string[], batchSize = USPS_BATCH_SIZE): ShipBatchUrl[] {
  const unique: string[] = []
  const seen = new Set<string>()
  for (const t of trackingNumbers) {
    const v = (t ?? '').trim()
    if (!v || seen.has(v))
      continue
    seen.add(v)
    unique.push(v)
  }
  const out: ShipBatchUrl[] = []
  for (let i = 0; i < unique.length; i += batchSize) {
    const chunk = unique.slice(i, i + batchSize)
    out.push({
      batchNumber: out.length + 1,
      count: chunk.length,
      url: `${USPS_TRACK_BASE}${encodeURIComponent(chunk.join(','))}`
    })
  }
  return out
}
export function groupByCustomer(pages: string[]): GroupResult {
  const byHandle = new Map<string, CustomerGroup>()
  const groups: CustomerGroup[] = []
  const warnings: ShipWarningInput[] = []
  const ensure = (handle: string): CustomerGroup => {
    let g = byHandle.get(handle)
    if (!g) {
      g = { handle, packingPages: [] }
      byHandle.set(handle, g)
      groups.push(g)
    }
    return g
  }
  let currentHandle: string | null = null
  let inSlip = false
  pages.forEach((text, index) => {
    const page = index + 1
    if (!text || !text.trim())
      return
    const isPacking = RE_PACKING_HEADER.test(text)
    if (isPacking) {
      const handle = cleanHandle(text.match(RE_TO_HANDLE)?.[1])
      if (handle)
        currentHandle = handle
      inSlip = true
      if (!currentHandle) {
        warnings.push({
          page,
          message: 'Packing slip page has no "To:" handle — the page could not be attributed to a customer.',
          rawText: firstLines(text)
        })
        return
      }
      ensure(currentHandle).packingPages.push({ page, text })
      return
    }
    if (inSlip && currentHandle && RE_ORDER_ANY.test(text)) {
      ensure(currentHandle).packingPages.push({ page, text })
      return
    }
    if (!currentHandle) {
      warnings.push({
        page,
        message: 'Page appears before any slip header — skipped.',
        rawText: firstLines(text)
      })
    }
  })
  return { groups, warnings }
}
export function stitchWrappedBreakHeaders(lines: PageLine[]): PageLine[] {
  const out: PageLine[] = []
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i]!
    const next = lines[i + 1]
    if (next && /(?:^|\s)Break$/i.test(cur.text) && /^#\s*\d{1,3}(?:\s|$)/.test(next.text)) {
      out.push({ page: cur.page, text: `${cur.text} ${next.text}` })
      i++
      continue
    }
    out.push(cur)
  }
  return out
}
interface OrderPosition {
  lineIndex: number
  start: number
  end: number
  id: string
}
export type TeamMatcherFor = (breakLabel: string | null) => TeamMatcher | null
export function parsePackingSlip(handle: string, pages: PageRef[], matcherFor: TeamMatcherFor, bannerTail = ''): PackingSlip {
  const warnings: ShipWarningInput[] = []
  const slip: PackingSlip = {
    handle,
    realName: '',
    address: '',
    packTitle: null,
    isNew: false,
    trackingNumber: null,
    carrier: null,
    serviceType: null,
    weightTenthsOz: null,
    orders: [],
    warnings
  }
  if (!pages.length)
    return slip
  const firstLinesOfSlip = pages[0]!.text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const toIndex = firstLinesOfSlip.findIndex((l) => RE_TO_HANDLE.test(l))
  const fromIndex = firstLinesOfSlip.findIndex((l) => /^From:/i.test(l))
  const anchor = toIndex >= 0 ? toIndex : fromIndex
  if (anchor >= 0) {
    const addressLines: string[] = []
    const packTitles: string[] = []
    const beforeName: string[] = []
    for (let i = anchor + 1; i < firstLinesOfSlip.length; i++) {
      const line = trimGluedAddress(stripGluedColumn(firstLinesOfSlip[i] ?? '', bannerTail))
      if (!line)
        continue
      if (RE_DATE_ONLY.test(line))
        continue
      if (RE_ADDRESS_STOP.test(line))
        break
      if (!slip.realName) {
        if (/^NEW\b/i.test(line))
          continue
        if (isProperNameLine(line)) {
          slip.realName = sanitizeRealName(line) || line
          continue
        }
        beforeName.push(line)
        if (i - anchor > 5)
          break
        continue
      }
      if (isPackTitleLine(line)) {
        packTitles.push(line.replace(/\s+/g, ' ').trim())
        continue
      }
      addressLines.push(trimGluedAddress(line))
      if (addressLines.length >= 3)
        break
    }
    slip.address = (addressLines.length ? addressLines : beforeName).slice(0, 3).join(', ')
    slip.packTitle = bestPackTitle(packTitles)
  }
  if (toIndex >= 0) {
    for (let i = toIndex; i <= Math.min(toIndex + 2, firstLinesOfSlip.length - 1); i++) {
      if (RE_NEW_BADGE.test(firstLinesOfSlip[i] ?? '')) {
        slip.isNew = true
        break
      }
    }
  }
  for (const page of pages) {
    const spaced = page.text.match(RE_USPS_SPACED)
    const hit = spaced ?? page.text.match(RE_USPS_STRICT)
    if (hit) {
      slip.serviceType = (hit[1] ?? '').replace(/\s+/g, ' ').trim() || null
      slip.trackingNumber = (hit[2] ?? '').replace(/\s+/g, '') || null
      slip.carrier = 'USPS'
    }
    const weight = page.text.match(RE_WEIGHT)
    if (weight) {
      const tenths = ounceTextToTenths(weight[1] ?? '')
      if (tenths != null)
        slip.weightTenthsOz = tenths
    }
  }
  const lines = toLines(pages)
  const positions: OrderPosition[] = []
  lines.forEach((line, lineIndex) => {
    RE_ORDER_GLOBAL.lastIndex = 0
    for (const m of line.text.matchAll(RE_ORDER_GLOBAL)) {
      positions.push({
        lineIndex,
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        id: m[1] ?? ''
      })
    }
  })
  for (let j = 0; j < positions.length; j++) {
    const pos = positions[j]!
    const prev = positions[j - 1]
    const next = positions[j + 1]
    const lineText = lines[pos.lineIndex]!.text
    const sameLinePrev = prev && prev.lineIndex === pos.lineIndex
    const sameLineNext = next && next.lineIndex === pos.lineIndex
    const sliceStart = sameLinePrev ? prev.end : 0
    const sliceEnd = sameLineNext ? next.start : lineText.length
    const beforeOrder = lineText.slice(sliceStart, pos.start)
    const tail: string[] = []
    if (!sameLineNext) {
      const endLine = next ? next.lineIndex : lines.length
      for (let k = pos.lineIndex + 1; k < Math.min(endLine, pos.lineIndex + 8); k++) {
        tail.push(lines[k]!.text)
      }
    }
    const windowText = [lineText.slice(pos.start, sliceEnd), ...tail].join('\n')
    const fullWindow = `${beforeOrder}\n${windowText}`
    const parsedBreak = readBreakLabel(fullWindow)
    const breakLabel = parsedBreak?.label ?? null
    const breakNumber = parsedBreak?.number ?? null
    const candidates: string[] = []
    const offer = (candidate: string): void => {
      if (candidate && isTeamCandidateText(candidate))
        candidates.push(candidate)
    }
    if (parsedBreak && !parsedBreak.marker) {
      offer(truncateCandidate(fullWindow.slice(parsedBreak.end)))
    }
    const beforePre = cleanTeamText(stripBreakMarkers(stripPrices(beforeOrder)))
    const beforeCandidate = RE_ITEMS_NOISE.test(beforePre)
      ? ''
      : cleanTeamText(stripQty(beforePre))
    offer(beforeCandidate)
    if (!candidates.length) {
      for (const line of tail) {
        const text = cleanTeamText(stripQty(cleanTeamText(stripBreakMarkers(stripPrices(line)))))
        if (!isTeamCandidateText(text))
          continue
        if (matcherFor(breakLabel)?.matchTeam(text).team || isAnyLeagueTeam(text)) {
          candidates.push(text)
          break
        }
      }
    }
    let team: string | null = null
    let teamRaw: string | null = null
    let matched = false
    const spotCandidate = candidates.find((c) => !RE_ITEMS_NOISE.test(c) && spotTeams(c, matcherFor(breakLabel)))
    if (spotCandidate) {
      team = spotCandidate
      teamRaw = spotCandidate
    }
    for (const candidate of spotCandidate ? [] : candidates) {
      if (RE_ITEMS_NOISE.test(candidate))
        continue
      const slipMatcher = matcherFor(breakLabel)
      const hit = slipMatcher ? slipMatcher.matchTeam(candidate) : null
      if (hit?.team) {
        team = hit.team
        teamRaw = candidate
        matched = true
        break
      }
      if (!team) {
        team = candidate
        teamRaw = candidate
      }
    }
    let priceMatch = windowText.match(RE_PRICE)
    if (!priceMatch && !sameLinePrev)
      priceMatch = fullWindow.match(RE_PRICE)
    const priceCents = priceMatch ? toPriceCents(priceMatch[1]) : 0
    if (!priceMatch) {
      warnings.push({
        page: lines[pos.lineIndex]!.page,
        message: `No subtotal found for order ${pos.id} (@${handle}) — treated as a $0 giveaway.`,
        rawText: lineText.slice(0, 200)
      })
    }
    slip.orders.push({
      orderId: pos.id,
      breakLabel,
      breakNumber,
      team,
      teamRaw,
      matched,
      priceCents,
      hasPrice: Boolean(priceMatch),
      isGiveaway: priceCents === 0,
      page: lines[pos.lineIndex]!.page,
      lineIndex: pos.lineIndex
    })
  }
  return slip
}

interface CustomerEmit {
  slots: ShipParsedSlot[]
  warnings: ShipWarningInput[]
}

function emitCustomerRecords(handle: string, packing: PackingSlip | null, matcherFor: TeamMatcherFor): CustomerEmit {
  const slots: ShipParsedSlot[] = []
  const warnings: ShipWarningInput[] = []
  const packOrders = packing?.orders ?? []
  const packOrdinal = new Map<PackingOrder, number>()
  packOrders.forEach((o, i) => packOrdinal.set(o, i))
  const consumedPacks = new Set<PackingOrder>()
  const pushSlot = (
    breakLabel: string | null,
    breakNumber: number | null,
    loose: ShipLooseKind | null,
    teamName: string,
    pack: PackingOrder | null,
    forceGiveaway = false,
    shareCents?: number
  ): ShipParsedSlot => {
    const priceCents = forceGiveaway ? 0 : shareCents ?? pack?.priceCents ?? 0
    const slot: ShipParsedSlot = {
      breakLabel,
      breakNumber,
      loose,
      teamName,
      handle,
      orderRef: pack?.orderId ?? null,
      priceCents,
      isGiveaway: forceGiveaway || (pack?.isGiveaway ?? false),
      slipPage: pack?.page ?? null,
      slipPosition: pack ? (packOrdinal.get(pack) ?? null) : null
    }
    slots.push(slot)
    return slot
  }
  const labels = new Map<string, number>()
  for (const o of packOrders) {
    if (o.breakLabel != null && o.breakNumber != null) labels.set(o.breakLabel, o.breakNumber)
  }
  const spec = [...labels.entries()]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .map(([label, number]) => ({ label, number }))
  for (const { label, number: breakNumber } of spec) {
    const packsForBreak = packOrders.filter((o) => o.breakLabel === label)
    const teamsSeen = new Set<string>()
    for (const pack of packsForBreak) {
      consumedPacks.add(pack)
      const breakMatcher = matcherFor(label)
      const spot = spotTeams(pack.team, breakMatcher)
      if (spot) {
        const shares = shareSpotPrice(pack.priceCents, spot.length)
        spot.forEach((team, i) => {
          if (teamsSeen.has(team)) {
            warnings.push({
              page: pack.page,
              message: `@${handle} has ${team} twice in break #${label} — both cards kept, please verify.`,
              rawText: null
            })
          }
          teamsSeen.add(team)
          pushSlot(label, breakNumber, null, team, pack, false, shares[i])
        })
        continue
      }
      const hit = pack.team && breakMatcher ? breakMatcher.matchTeam(pack.team) : null
      const teamName = hit?.team || cleanTeamText(pack.team) || 'Unknown team'
      if (!hit?.team && pack.team) {
        warnings.push({
          page: pack.page,
          message: `Could not match “${pack.team}” (@${handle}, break #${label}) to a ${(breakMatcher?.sport ?? 'unknown').toUpperCase()} team — kept as printed.`,
          rawText: pack.team
        })
      }
      if (!pack.team) {
        warnings.push({
          page: pack.page,
          message: `No team could be read for order ${pack.orderId} (@${handle}, break #${label}) — the card is kept as “Unknown team”, please check the slip.`,
          rawText: null
        })
      }
      if (teamsSeen.has(teamName)) {
        warnings.push({
          page: pack.page,
          message: `@${handle} has ${teamName} twice in break #${label} — both cards kept, please verify.`,
          rawText: null
        })
      }
      teamsSeen.add(teamName)
      pushSlot(label, breakNumber, null, teamName, pack)
    }
  }
  for (const pack of packOrders) {
    if (consumedPacks.has(pack)) continue
    const canonical = pack.team ? matcherFor(pack.breakLabel)?.canonical(pack.team) ?? null : null
    if (pack.isGiveaway) {
      // A free order for a team this buyer already holds at $0 is the same card.
      if (canonical) {
        const existing = slots.find((s) => s.teamName === canonical && !s.isGiveaway && s.priceCents === 0)
        if (existing) {
          existing.isGiveaway = true
          existing.priceCents = 0
          consumedPacks.add(pack)
          continue
        }
      }
      const teamName = canonical || cleanTeamText(pack.team) || 'Giveaway'
      pushSlot(pack.breakLabel, pack.breakNumber, pack.breakLabel != null ? null : 'giveaway', teamName, pack, true)
      consumedPacks.add(pack)
      continue
    }
    const teamName = canonical || cleanTeamText(pack.team) || 'Unknown team'
    warnings.push({
      page: pack.page,
      message: `Order ${pack.orderId} (@${handle}, ${teamName}) sits outside any break on the packing slip — added as a loose card.`,
      rawText: null
    })
    pushSlot(pack.breakLabel, pack.breakNumber, pack.breakLabel != null ? null : 'nobreak', teamName, pack)
    consumedPacks.add(pack)
  }
  return { slots, warnings }
}

function buildBreakAudit(
  slots: ShipParsedSlot[],
  breakSpecs: { label: string; number: number }[],
  matcherFor: TeamMatcherFor
): ShipBreakAudit[] {
  return breakSpecs.map(({ label, number }) =>
    auditOneBreak(
      label,
      number,
      slots.filter((s) => s.breakLabel === label).map((s) => ({ teamName: s.teamName, handle: s.handle })),
      matcherFor(label)
    )
  )
}

/** Which of the league's teams a break's cards cover, and which team two buyers hold. */
export function auditOneBreak(
  breakLabel: string,
  breakNumber: number,
  slots: { teamName: string; handle: string }[],
  teamMatcher: TeamMatcher | null
): ShipBreakAudit {
  const matcher = teamMatcher ?? createNullTeamMatcher()
  const slate = new Set(matcher.teams)
  const byTeam = new Map<string, Set<string>>()
  for (const slot of slots) {
    let handles = byTeam.get(slot.teamName)
    if (!handles) {
      handles = new Set<string>()
      byTeam.set(slot.teamName, handles)
    }
    handles.add(slot.handle)
  }
  const captured = new Set<string>()
  for (const teamName of byTeam.keys()) if (slate.has(teamName)) captured.add(teamName)
  const missingTeams = matcher.teams.filter((t) => !captured.has(t))
  const collisions: ShipBreakCollision[] = []
  for (const [teamName, handles] of byTeam) {
    if (handles.size > 1 && slate.has(teamName)) collisions.push({ teamName, handles: [...handles].sort() })
  }
  collisions.sort((a, b) => a.teamName.localeCompare(b.teamName))
  return {
    breakLabel,
    breakNumber,
    teamCount: slots.length,
    distinctTeamCount: byTeam.size,
    maxTeams: matcher.maxTeams,
    missingCount: missingTeams.length,
    missingTeams,
    hasAll: missingTeams.length === 0,
    collisions
  }
}

export function collectTeamCandidates(groups: CustomerGroup[]): string[] {
  const out: string[] = []
  for (const names of collectTeamCandidatesByBreak(groups).values()) out.push(...names)
  return out
}

export function collectTeamCandidatesByBreak(groups: CustomerGroup[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const nullMatcherFor: TeamMatcherFor = () => null
  for (const group of groups) {
    if (!group.packingPages.length) continue
    const packing = parsePackingSlip(group.handle, group.packingPages, nullMatcherFor)
    for (const order of packing.orders) {
      if (!order.team) continue
      const key = order.breakLabel ?? ''
      const list = out.get(key)
      if (list) list.push(order.team)
      else out.set(key, [order.team])
    }
  }
  return out
}

function joinWithAnd(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function emptyDataset(eventName: string, eventDate: string): ShipParsedDataset {
  return {
    event: { name: eventName, date: eventDate },
    sport: null,
    breaks: [],
    customers: [],
    slots: [],
    shipments: [],
    breakAudit: [],
    warnings: []
  }
}

/** "NFL - 2025 Sample Hobby Box - 03/14" when nobody typed a name. */
export function buildAutoEventName(sport: ShipSport | null, packTitle: string | null, eventDate: string): string {
  const sportPart = sport ? SHIP_SPORT_LABELS[sport] : ''
  const packPart = packTitle
    ? packTitle
        .toLowerCase()
        .replace(/\b[a-z]/g, (c) => c.toUpperCase())
        .replace(/\s+/g, ' ')
        .trim()
    : ''
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(eventDate) ? eventDate : ''
  const datePart = iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}` : ''
  return [sportPart, packPart, datePart].filter(Boolean).join(' - ')
}

export const SHIP_NO_SLIPS_MESSAGE =
  'No “Whatnot Packing Slip” or “Whatnot - Breaking Slip” pages were found. Is this the combined labels + packing slips export?'

/** Parse a whole upload: one string of text per page, in page order. */
export function parsePages(pages: string[], options: ParsePagesOptions = {}): ShipParsedDataset {
  const eventName = (options.eventName ?? '').trim()
  const eventDate = (options.eventDate ?? '').trim()
  const { groups, warnings: groupWarnings } = groupByCustomer(pages)
  const bannerTail = learnBannerTail(pages)
  if (!groups.length) {
    const dataset = emptyDataset(eventName, eventDate)
    dataset.warnings = [...groupWarnings, { page: null, message: SHIP_NO_SLIPS_MESSAGE, rawText: null }]
    return dataset
  }
  const seenPackTitles: string[] = []
  const requested: ShipSportOption = options.sport ?? 'auto'
  let sport: ShipSport
  let blindDetection: ShipWarningInput | null = null
  if (requested === 'auto') {
    const harvested = collectTeamCandidates(groups)
    const detection = detectSportDetailed(harvested)
    sport = detection.sport
    if (harvested.length > 0 && Object.values(detection.scores).every((s) => s === 0)) {
      blindDetection = {
        page: null,
        message: `None of the ${harvested.length} names on these slips resolved to a team in any league, so the league could not be detected and everything was read as ${sport.toUpperCase()}. Choose the league by hand and re-import if the teams look wrong.`,
        rawText: null
      }
    }
  } else {
    sport = requested
  }
  const matcher = createTeamMatcher(sport)
  // A break whose own teams clearly name another league is matched against that league.
  const sportForBreak = new Map<string, ShipSport>()
  const overruled: { label: string; sport: ShipSport }[] = []
  for (const [label, names] of collectTeamCandidatesByBreak(groups)) {
    if (!label || names.length === 0) continue
    const detection = detectSportDetailed(names)
    const top = detection.scores[detection.sport]
    if (SHIP_SPORTS.some((s) => s !== detection.sport && detection.scores[s] >= top)) continue
    if (requested === 'auto') {
      sportForBreak.set(label, detection.sport)
      continue
    }
    if (detection.sport === sport) continue
    if (top < SLATE_DETECTION_MIN_SCORE) continue
    sportForBreak.set(label, detection.sport)
    overruled.push({ label, sport: detection.sport })
  }
  const matcherCache = new Map<ShipSport, TeamMatcher>([[sport, matcher]])
  const matcherForSport = (s: ShipSport): TeamMatcher => {
    const hit = matcherCache.get(s)
    if (hit) return hit
    const made = createTeamMatcher(s)
    matcherCache.set(s, made)
    return made
  }
  const sportOf = (breakLabel: string | null): ShipSport => (breakLabel && sportForBreak.get(breakLabel)) || sport
  const matcherFor: TeamMatcherFor = (breakLabel) => matcherForSport(sportOf(breakLabel))
  const customers: ShipParsedCustomer[] = []
  const shipments: ShipParsedShipment[] = []
  const slots: ShipParsedSlot[] = []
  const warnings: ShipWarningInput[] = [...groupWarnings]
  if (blindDetection) warnings.push(blindDetection)
  for (const league of SHIP_SPORTS) {
    const labels = overruled
      .filter((o) => o.sport === league)
      .map((o) => o.label)
      .sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0) || a.localeCompare(b))
      .map((l) => `#${l}`)
    if (!labels.length) continue
    const one = labels.length === 1
    warnings.push({
      page: null,
      message:
        `${one ? 'Break' : 'Breaks'} ${joinWithAnd(labels)} name ${SHIP_SPORT_LABELS[league]} teams, ` +
        `so ${one ? 'its' : 'their'} cards were matched against the ${SHIP_SPORT_LABELS[league]} list ` +
        `rather than the ${SHIP_SPORT_LABELS[sport]} chosen for this upload. Every card is kept and pickable.`,
      rawText: null
    })
  }
  for (const group of groups) {
    const packing = group.packingPages.length ? parsePackingSlip(group.handle, group.packingPages, matcherFor, bannerTail) : null
    if (packing) warnings.push(...packing.warnings)
    if (packing?.packTitle) seenPackTitles.push(packing.packTitle)
    const emitted = emitCustomerRecords(group.handle, packing, matcherFor)
    slots.push(...emitted.slots)
    warnings.push(...emitted.warnings)
    customers.push({
      handle: group.handle,
      realName: packing?.realName || '',
      address: packing?.address ?? '',
      isNew: packing?.isNew ?? false,
      pages: group.packingPages.map((p) => p.page)
    })
    shipments.push({
      handle: group.handle,
      trackingNumber: packing?.trackingNumber ?? null,
      carrier: packing?.carrier ?? null,
      serviceType: packing?.serviceType ?? null,
      weightTenthsOz: packing?.weightTenthsOz ?? null
    })
  }
  const byLabel = new Map<string, number>()
  for (const slot of slots) {
    if (slot.breakNumber == null || slot.breakLabel == null || slot.loose) continue
    byLabel.set(slot.breakLabel, slot.breakNumber)
  }
  const breakSpecs = [...byLabel.entries()]
    .map(([label, number]) => ({ label, number }))
    .sort((a, b) => a.number - b.number || a.label.localeCompare(b.label))
  const breaks: ShipParsedBreak[] = breakSpecs.map(({ label, number }) => ({
    breakLabel: label,
    breakNumber: number,
    sport: sportForBreak.get(label) ?? null
  }))
  const breakAudit = buildBreakAudit(slots, breakSpecs, matcherFor)
  for (const audit of breakAudit) {
    for (const collision of audit.collisions) {
      warnings.push({
        page: null,
        message: `Break #${audit.breakLabel}: ${collision.teamName} is assigned to ${collision.handles.length} customers (${collision.handles.map((h) => `@${h}`).join(', ')}).`,
        rawText: null
      })
    }
    const slate = audit.maxTeams
    if (slate > 0 && audit.teamCount > slate) {
      warnings.push({
        page: null,
        message: `Break #${audit.breakLabel} holds ${audit.teamCount} cards but ${SHIP_SPORT_LABELS[sportOf(audit.breakLabel)]} only has ${slate} teams — every card is kept and pickable. Check whether two breaks were labelled the same.`,
        rawText: null
      })
    }
  }
  // "#7A" and "#7B" that together make one slate may be one break labelled two ways.
  const siblingsByNumber = new Map<number, ShipBreakAudit[]>()
  for (const a of breakAudit) {
    const list = siblingsByNumber.get(a.breakNumber)
    if (list) list.push(a)
    else siblingsByNumber.set(a.breakNumber, [a])
  }
  for (const [number, siblings] of siblingsByNumber) {
    if (siblings.length < 2) continue
    const first = siblings[0]!
    const slate = first.maxTeams
    if (siblings.some((a) => a.maxTeams !== slate)) continue
    const labels = siblings.map((a) => `#${a.breakLabel}`).join(' and ')
    const together = siblings.reduce((n, a) => n + a.distinctTeamCount, 0)
    if (slate > 0 && together <= slate && siblings.every((a) => a.distinctTeamCount < slate)) {
      warnings.push({
        page: null,
        message: `${labels} together hold ${together} of the ${slate} ${SHIP_SPORT_LABELS[sportOf(first.breakLabel)]} teams and neither is a full slate on its own — they may be one break #${number} labelled two ways. Both are kept as separate breaks; nothing is blocked.`,
        rawText: null
      })
    }
  }
  const packTitle = bestPackTitle(seenPackTitles)
  const resolvedEventName = eventName || buildAutoEventName(sport, packTitle, eventDate)
  return {
    event: { name: resolvedEventName, date: eventDate },
    sport,
    breaks,
    customers,
    slots,
    shipments,
    breakAudit,
    warnings
  }
}

/** What an upload holds, for the import history. */
export function shipImportCounts(d: ShipParsedDataset): {
  customers: number
  breaks: number
  teamSlots: number
  shipments: number
  warnings: number
  giveaways: number
  cardValueCents: number
} {
  return {
    customers: d.customers.length,
    breaks: d.breaks.length,
    teamSlots: d.slots.length,
    shipments: d.shipments.length,
    warnings: d.warnings.length,
    giveaways: d.slots.filter((s) => s.isGiveaway).length,
    cardValueCents: d.slots.reduce((n, s) => n + s.priceCents, 0)
  }
}

/** Text positioned on a page, as a PDF reader reports it. */
export interface ShipTextItem {
  x: number
  y: number
  s: string
}

/** Items within this many points of each other vertically are one line. */
export const SHIP_LINE_TOLERANCE = 2

/** Put a page's text back into lines: top to bottom, then left to right. */
export function groupIntoLines(items: ShipTextItem[]): string[] {
  const sorted = [...items].sort((a, b) => b.y - a.y)
  const buckets: { y: number; row: ShipTextItem[] }[] = []
  for (const item of sorted) {
    const last = buckets[buckets.length - 1]
    if (last && Math.abs(last.y - item.y) <= SHIP_LINE_TOLERANCE) last.row.push(item)
    else buckets.push({ y: item.y, row: [item] })
  }
  return buckets.map(({ row }) =>
    row
      .sort((a, b) => a.x - b.x)
      .map((i) => i.s)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}
