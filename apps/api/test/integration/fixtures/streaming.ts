import { must, type ModuleFixture } from './types'

/** A Whatnot ledger export: every field quoted, as Whatnot writes them. */
export const LEDGER_HEADER = 'Created Date,Amount,Listing ID,Order ID,Message,Status,Transaction Type,Completed Date'

export function ledgerLine(when: string, amount: string, listing: string, order: string, message: string, type: string): string {
  const q = (v: string): string => `"${v.replace(/"/g, '""')}"`
  return [when, amount, listing, order, message, 'COMPLETED', type, when].map(q).join(',')
}

/** One CSV upload as multipart/form-data, built by hand so the real upload path runs. */
export function multipartCsv(name: string, text: string): { payload: Buffer; headers: Record<string, string> } {
  const boundary = '----cfo-ledger-boundary'
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/csv\r\n\r\n`)
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  return { payload: Buffer.concat([head, Buffer.from(text, 'utf8'), tail]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

/** Streaming: a show with a break line, a planned show, two ledger uploads (one in the trash), a fee period, a statement and a closed month. */
export const streamingFixture: ModuleFixture = async ({ A, ids }) => {
  const base = `/api/o/${A.slug}/streaming`
  const show = must(await A.client.post(`${base}/shows`, { title: 'Alpha Night', day: '2026-07-16', start: '19:00', end: '23:30' }), 'show')
  ids.sessionId = show.body.id
  const item = must(await A.client.post(`${base}/shows/${ids.sessionId}/items`, { kind: 'break', productId: ids.productId, quantity: 1, locationId: ids.locationId, breakNumber: 1 }), 'break line')
  ids.itemId = item.body.id
  const plan = must(await A.client.post(`${base}/schedule`, { title: 'Alpha Next', day: '2026-07-20', start: '20:00' }), 'planned show')
  ids.scheduleId = plan.body.id

  const csv = [LEDGER_HEADER, ledgerLine('Jul 16, 2026, 8:15:00 PM', '$46.53', 'L1', 'O1', 'Earnings for selling a 3x Alpha Hobby Box - Break #1 - Dallas Cowboys', 'SALES')].join('\n')
  const up1 = multipartCsv('alpha-week.csv', csv)
  const imp = must(await A.client.req('POST', `${base}/ledger/imports`, undefined, { payload: up1.payload, headers: up1.headers }), 'ledger upload')
  ids.importId = imp.body.id
  const up2 = multipartCsv('alpha-extra.csv', [LEDGER_HEADER, ledgerLine('Jul 16, 2026, 9:15:00 PM', '$5.00', '', '', 'Tip', 'TIP')].join('\n'))
  const imp2 = must(await A.client.req('POST', `${base}/ledger/imports`, undefined, { payload: up2.payload, headers: up2.headers }), 'second ledger upload')
  const del = must(await A.client.req('DELETE', `${base}/ledger/imports/${imp2.body.id}`), 'ledger delete')
  ids.trashId = del.body.trashId

  const period = must(await A.client.post(`${base}/fee-periods`, { fromDate: '2026-01-01', toDate: null, commissionPpm: 80000, taxPpm: 51800, processingPpm: 29000, processingFlatCents: 30 }), 'fee period')
  ids.periodId = period.body.id
  const st = must(await A.client.post(`${base}/statements`, { fromDate: '2026-07-13', toDate: '2026-07-19', grossSalesCents: 5100 }), 'statement')
  ids.statementId = st.body.id
  const close = must(await A.client.post(`${base}/month-closes`, { month: '2026-07' }), 'month close')
  ids.closeId = close.body.id
}
