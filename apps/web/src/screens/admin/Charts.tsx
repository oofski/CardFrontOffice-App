import { useState } from 'react'

/**
 * The console's charts, drawn in plain HTML so text stays crisp at any width.
 *
 * One series, one colour (the brand ramp), thin bars with rounded tops sitting
 * on a baseline, a few quiet gridlines, a tooltip on hover or keyboard focus,
 * and the same figures in a table for screen readers. A missing value (a month
 * before records began) draws no bar at all, which is different from zero.
 */
export interface BarDatum {
  key: string
  /** Under the bar. */
  label: string
  /** Long form for the tooltip and the table, e.g. "December 2026". */
  title: string
  value: number | null
}

export function BarChart({
  data,
  format,
  axisFormat = format,
  height = 168,
  labelEvery = 1,
  name,
  highlightLast = false
}: {
  data: BarDatum[]
  format: (v: number) => string
  axisFormat?: (v: number) => string
  height?: number
  /** Show every nth label under the bars (30 days need fewer than 12 months). */
  labelEvery?: number
  /** What the chart shows, for screen readers: "Monthly revenue by month". */
  name: string
  /** Mark the last bar as "now" (this month, today). */
  highlightLast?: boolean
}) {
  const [hover, setHover] = useState<number | null>(null)
  const values = data.map((d) => d.value).filter((v): v is number => v !== null)
  const top = niceMax(Math.max(0, ...values))
  const ticks = [0, top / 2, top]
  const active = hover !== null ? data[hover] : null

  return (
    <div className="bars" onMouseLeave={() => setHover(null)}>
      <div className="bars-area" style={{ height }} aria-hidden>
        <div className="bars-grid">
          {ticks
            .slice()
            .reverse()
            .map((t) => (
              <div className="bars-gridline" key={t}>
                <span>{axisFormat(t)}</span>
              </div>
            ))}
        </div>
        <div className="bars-plot">
          {data.map((d, i) => {
            const pct = d.value === null || top === 0 ? 0 : (d.value / top) * 100
            const last = highlightLast && i === data.length - 1
            return (
              <div
                key={d.key}
                className={`bar-slot ${hover === i ? 'is-hover' : ''}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                tabIndex={-1}
              >
                {d.value !== null ? <div className={`bar ${last ? 'is-now' : ''} ${d.value === 0 ? 'is-zero' : ''}`} style={{ height: `${Math.max(pct, d.value > 0 ? 1.5 : 0)}%` }} /> : null}
              </div>
            )
          })}
        </div>
        {active ? (
          <div className={`bars-tip ${tipSide((hover! + 0.5) / data.length)}`} style={{ left: `calc(44px + (100% - 44px) * ${(hover! + 0.5) / data.length})` }}>
            <strong>{active.value === null ? 'Not recorded' : format(active.value)}</strong>
            <span>{active.title}</span>
          </div>
        ) : null}
      </div>
      <div className="bars-x" aria-hidden>
        {data.map((d, i) => (
          <span key={d.key}>{i % labelEvery === (data.length - 1) % labelEvery ? d.label : ''}</span>
        ))}
      </div>
      <table className="sr-only">
        <caption>{name}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.key}>
              <th scope="row">{d.title}</th>
              <td>{d.value === null ? 'Not recorded' : format(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Keep the tooltip inside the chart: centred, or leaning in at either end. */
function tipSide(at: number): string {
  if (at < 0.2) return 'at-start'
  if (at > 0.8) return 'at-end'
  return ''
}

/** A round number at or above the largest value, so gridlines land on tidy figures. */
export function niceMax(v: number): number {
  if (v <= 0) return 0
  const pow = 10 ** Math.floor(Math.log10(v))
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * pow >= v) return step * pow
  }
  return 10 * pow
}

/** $1.2K, $15K, $1.3M: for axis labels, where space is short. */
export function compactMoney(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(cents / 100)
}
