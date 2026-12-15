import { formatCents, type PricingAvailability } from '@cfo/domain'
import { relativeDays } from '../../lib/format'

export const money = (c: number | null | undefined): string => (c === null || c === undefined ? '—' : formatCents(c))

export const AVAILABILITY_WORDS: Record<PricingAvailability, string> = {
  in_stock: 'In stock',
  preorder: 'On pre-order',
  out_of_stock: 'Sold out',
  unknown: 'Not stated'
}

/** "today", "3 days ago": how old a price is. */
export function ago(iso: string | null | undefined): string {
  if (!iso) return ''
  return relativeDays(iso)
}

export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? word : many}`
}
