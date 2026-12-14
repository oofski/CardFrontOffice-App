import { describe, expect, it } from 'vitest'
import {
  historyActionWords,
  historyActiveMinutes,
  historyAddPing,
  historyAreaLabel,
  historyAreaOf,
  historyAreaPrefixes,
  historyChanges,
  historyHidesDetails,
  historyIsHidden,
  historyMinutesText,
  historyParseSpans,
  historyReadDay,
  historyRecordLabel,
  historySortPeople,
  historyUnionSpans,
  historyValueText,
  type HistorySpan
} from '../src'

const at = (hhmm: string) => `2026-01-15T${hhmm}:00.000Z`

describe('who did what, in words', () => {
  it('uses hand-written words, then a readable fallback', () => {
    expect(historyActionWords('note.update')).toBe('Edited a note')
    expect(historyActionWords('sales.order.void')).toBe('Order voided')
    expect(historyActionWords('inventory.product.create')).toBe('Product added')
    expect(historyActionWords('shipping.pack')).toBe('Shipping packed')
    expect(historyActionWords('')).toBe('Changed something')
  })

  it('puts invitations and members together under access', () => {
    expect(historyAreaOf('invitation.create')).toBe('access')
    expect(historyAreaOf('member.role.update')).toBe('access')
    expect(historyAreaPrefixes('access')).toEqual(['invitation', 'member'])
    expect(historyAreaLabel('access')).toBe('People & access')
    expect(historyAreaLabel('home')).toBe('Home')
    expect(historyAreaLabel('something_new')).toBe('Something new')
  })

  it('never shows console or platform lines, and hides a support visit’s details', () => {
    expect(historyIsHidden('admin.crm.activity.create')).toBe(true)
    expect(historyIsHidden('platform.reindex')).toBe(true)
    expect(historyIsHidden('note.create')).toBe(false)
    expect(historyHidesDetails('support.start')).toBe(true)
    expect(historyHidesDetails('note.create')).toBe(false)
  })

  it('lists what changed, money in dollars from cents, skipping bookkeeping', () => {
    expect(historyChanges({ body: 'a', updatedAt: 'x' }, { body: 'b', updatedAt: 'y' })).toEqual([{ field: 'body', label: 'Body', from: 'a', to: 'b' }])
    expect(historyChanges(null, { priceCents: 123456, urgent: true })).toEqual([
      { field: 'priceCents', label: 'Price', from: null, to: '$1,234.56' },
      { field: 'urgent', label: 'Urgent', from: null, to: 'yes' }
    ])
    expect(historyChanges({ same: 1 }, { same: 1 })).toEqual([])
    expect(historyValueText('amountCents', -5)).toBe('-$0.05')
    // People by name, other ids not at all.
    const names = new Map([['u-1', 'Pat Packer']])
    expect(historyChanges({ assigneeUserId: 'u-1', productId: 'p-1' }, { assigneeUserId: 'u-2', productId: 'p-2' }, names)).toEqual([
      { field: 'assigneeUserId', label: 'Assignee', from: 'Pat Packer', to: 'Someone no longer here' }
    ])
  })

  it('names the record from what was written with it', () => {
    expect(historyRecordLabel('note', null, { number: 1001, body: 'x' })).toBe('N-1001')
    expect(historyRecordLabel('home_recurring_task', { title: 'Run payroll' }, null)).toBe('Run payroll')
    expect(historyRecordLabel('home_todo', null, { body: 'Tape the boxes' })).toBe('Tape the boxes')
    expect(historyRecordLabel('x', null, null)).toBeNull()
  })
})

describe('time on the app', () => {
  it('stretches a span with pings close together and opens a new one after a pause', () => {
    let s: HistorySpan[] = []
    s = historyAddPing(s, at('14:00'))
    s = historyAddPing(s, at('14:04'))
    expect(s).toEqual([[at('14:00'), at('14:04')]])
    s = historyAddPing(s, at('14:20'))
    expect(s).toEqual([
      [at('14:00'), at('14:04')],
      [at('14:20'), at('14:20')]
    ])
    // A ping from the past changes nothing.
    expect(historyAddPing(s, at('14:10'))).toEqual(s)
  })

  it('puts devices together and reads stretches, idle gaps and away gaps', () => {
    const desk: HistorySpan[] = [[at('14:00'), at('15:00')]]
    const phone: HistorySpan[] = [
      [at('14:30'), at('15:10')],
      [at('15:30'), at('16:00')],
      [at('18:00'), at('18:30')]
    ]
    expect(historyUnionSpans([desk, phone])[0]).toEqual([at('14:00'), at('15:10')])
    const day = historyReadDay([desk, phone])
    // 14:00-16:00 with a 20-minute idle gap, then away for two hours, then 18:00-18:30.
    expect(day.stretches.length).toBe(2)
    expect(day.onAppMinutes).toBe(150)
    expect(day.idleMinutes).toBe(20)
    expect(historyActiveMinutes(day)).toBe(130)
    expect(day.firstAt).toBe(at('14:00'))
    expect(day.lastAt).toBe(at('18:30'))
    expect(day.now).toBeNull()
  })

  it('says whether someone is active, idle or away right now', () => {
    const spans: HistorySpan[][] = [[[at('14:00'), at('15:00')]]]
    expect(historyReadDay(spans, at('15:03')).now).toBe('active')
    expect(historyReadDay(spans, at('15:30')).now).toBe('idle')
    expect(historyReadDay(spans, at('17:00')).now).toBe('away')
    expect(historyReadDay(spans, at('15:30')).minutesSinceLast).toBe(30)
  })

  it('reads stored spans defensively and words minutes', () => {
    expect(historyParseSpans('not json')).toEqual([])
    expect(historyParseSpans([[at('15:00'), at('14:00')], ['x'], [at('14:00'), at('14:01')]])).toEqual([[at('14:00'), at('14:01')]])
    expect(historyMinutesText(0)).toBe('0m')
    expect(historyMinutesText(45)).toBe('45m')
    expect(historyMinutesText(120)).toBe('2h')
    expect(historyMinutesText(340)).toBe('5h 40m')
  })

  it('lists who came in first, then the rest by name', () => {
    const sorted = historySortPeople([
      { name: 'Zed', firstAt: null },
      { name: 'Bea', firstAt: at('15:00') },
      { name: 'Al', firstAt: null },
      { name: 'Cy', firstAt: at('14:00') }
    ])
    expect(sorted.map((p) => p.name)).toEqual(['Cy', 'Bea', 'Al', 'Zed'])
  })
})
