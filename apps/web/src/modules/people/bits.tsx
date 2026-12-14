import { useEffect, useRef, useState, type ReactNode } from 'react'
import { formatCents, isBusinessDate, type PeopleRangePreset } from '@cfo/domain'
import { Input, Notice, Select } from '@cfo/ui'

/** Small pieces every People screen shares. */

/** "0h", "45m", "6h", "6h 30m": hours the way a timesheet reads them. */
export function hoursText(minutes: number): string {
  if (!minutes || minutes <= 0) return '0h'
  const whole = Math.round(minutes)
  const h = Math.floor(whole / 60)
  const m = whole % 60
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h ${m}m`
}

export function money(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? '—' : formatCents(cents)
}

/** Cents as the text a money box starts with: 1250 → "12.50". */
export function centsInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return ''
  const whole = Math.floor(cents / 100)
  return `${whole}.${String(cents % 100).padStart(2, '0')}`
}

export function Tile({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'alert' }) {
  return (
    <div className={`tile pp-tile${tone === 'alert' ? ' tile-alert' : ''}`}>
      <span className="tile-sub">{label}</span>
      <span className="figure figure-md">{value}</span>
      {sub ? <span className="tile-foot">{sub}</span> : null}
    </div>
  )
}

/** A short message that goes away on its own after a few seconds. */
export function useFlash(): [string | null, (text: string) => void] {
  const [text, setText] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current)
    },
    []
  )
  const show = (t: string): void => {
    setText(t)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setText(null), 5000)
  }
  return [text, show]
}

export function Flash({ text }: { text: string | null }) {
  return text ? (
    <div role="status" className="pp-flash">
      <Notice tone="success">{text}</Notice>
    </div>
  ) : null
}

export interface Range {
  id: string
  from: string
  to: string
  label: string
}

/** The quick ranges and a custom one. A custom box hands on a finished date only. */
export function RangePicker({ presets, value, onChange }: { presets: PeopleRangePreset[]; value: Range; onChange: (r: Range) => void }) {
  const [from, setFrom] = useState(value.from)
  const [to, setTo] = useState(value.to)
  useEffect(() => {
    setFrom(value.from)
    setTo(value.to)
  }, [value.from, value.to])
  const commit = (f: string, t: string): void => {
    if (isBusinessDate(f) && isBusinessDate(t) && f <= t) onChange({ id: 'custom', from: f, to: t, label: `${f} to ${t}` })
  }
  return (
    <div className="row wrap pp-range">
      <Select
        aria-label="Range"
        value={value.id}
        onChange={(e) => {
          const p = presets.find((x) => x.id === e.target.value)
          if (p) onChange({ id: p.id, from: p.from, to: p.to, label: p.label })
          else onChange({ ...value, id: 'custom', label: `${value.from} to ${value.to}` })
        }}
      >
        {presets.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
        <option value="custom">Custom range</option>
      </Select>
      {value.id === 'custom' ? (
        <span className="row">
          <Input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} onBlur={() => commit(from, to)} />
          <span className="muted">to</span>
          <Input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} onBlur={() => commit(from, to)} />
        </span>
      ) : null}
    </div>
  )
}

/** The preset a screen starts on. */
export function startRange(presets: PeopleRangePreset[], id: PeopleRangePreset['id']): Range {
  const p = presets.find((x) => x.id === id) ?? presets[0]!
  return { id: p.id, from: p.from, to: p.to, label: p.label }
}
