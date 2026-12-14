import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  PRICING_NUMBER_FIELDS,
  PRICING_NUMBER_KEYS,
  PRICING_SOURCES,
  PRICING_SOURCE_LABEL,
  parseMoneyToCents,
  pricingParsePercent,
  pricingPercentText,
  type PricingNumberKey,
  type PricingSettings,
  type PricingSource
} from '@cfo/domain'
import { Button, Card, Checkbox, Field, Input, Notice } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { useWorkspace } from '../../lib/session'
import { pricingKey, type PricingPageData } from './api'

const HINTS: Partial<Record<PricingNumberKey, string>> = {
  marginBp: 'On top of our cost, after fees. 6 means a $100 box must bring in $106.',
  ebayFeeBp: "eBay's final value fee, percent.",
  ebayTierTopCents: 'Where the lower rate starts, dollars.',
  ebayFeeOverBp: 'Percent on the part above that.',
  ebayOrderFeeCents: 'Dollars per order.',
  ebayBuyerShipCents: '0 for free shipping.',
  ebayShipCostCents: 'What posting one sale costs us.',
  webFeeBp: 'The card fee on a website sale, percent.',
  webFeeFixedCents: 'Dollars per sale.',
  undercutBp: 'How far under the cheapest store the website price goes, percent.'
}

const textOf = (key: PricingNumberKey, v: number) => (PRICING_NUMBER_FIELDS[key].unit === 'bp' ? pricingPercentText(v) : (v / 100).toFixed(2))

/** Settings: the margin, the fees, where prices come from, and when things run by themselves. */
export function SettingsTab({ data }: { data: PricingPageData }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const s = data.settings
  const [nums, setNums] = useState<Record<PricingNumberKey, string>>(() => Object.fromEntries(PRICING_NUMBER_KEYS.map((k) => [k, textOf(k, s[k])])) as Record<PricingNumberKey, string>)
  const [times, setTimes] = useState(s.runTimes.join(', '))
  const [auto, setAuto] = useState(s.auto)
  const [at, setAt] = useState(s.dailyPricingAt)
  const [cats, setCats] = useState({ ebayBoxCategory: s.ebayBoxCategory, ebayCaseCategory: s.ebayCaseCategory, ebayPackCategory: s.ebayPackCategory })
  const [note, setNote] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const save = useMutation({
    mutationFn: (patch: Partial<PricingSettings>) => api.patch<{ settings: PricingSettings }>(orgApi(ws.org.slug, '/pricing/settings'), patch),
    onSuccess: () => {
      setNote({ tone: 'success', text: 'Saved.' })
      void qc.invalidateQueries({ queryKey: pricingKey(ws.org.slug) })
    },
    onError: (e) => setNote({ tone: 'error', text: errorMessage(e) })
  })

  const saveAll = () => {
    const patch: Partial<PricingSettings> = { runTimes: times as unknown as string[], auto, ...cats }
    for (const k of PRICING_NUMBER_KEYS) {
      const f = PRICING_NUMBER_FIELDS[k]
      const v = f.unit === 'bp' ? pricingParsePercent(nums[k]) : parseMoneyToCents(nums[k])
      if (v === null) {
        setNote({ tone: 'error', text: `${f.label}: type a number${f.unit === 'bp' ? ' (a percentage, at most two decimals)' : ' of dollars and cents'}.` })
        return
      }
      ;(patch as Record<string, unknown>)[k] = v
    }
    save.mutate(patch)
  }

  return (
    <div className="pr-settings">
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <Card title="Price sources">
        <p className="pr-muted">A website price is worked out from the sources switched on here, and only these stores are read.</p>
        <div className="pr-switches">
          {PRICING_SOURCES.map((src: PricingSource) => (
            <Checkbox
              key={src}
              label={PRICING_SOURCE_LABEL[src]}
              hint={src === 'ebay' ? (data.connected.ebay ? 'The cheapest matching Buy It Now listing.' : 'Not connected yet on this platform.') : undefined}
              checked={s.sources[src]}
              disabled={save.isPending}
              onChange={(e) => save.mutate({ sources: { ...s.sources, [src]: e.target.checked } })}
            />
          ))}
        </div>
      </Card>

      <Card title="Daily pricing">
        <Checkbox
          label="Price the website every day."
          hint="Reads the switched-on stores, then puts every price that makes the margin on the website. It runs while somebody has Pricing open at or after that time."
          checked={s.dailyPricing}
          disabled={save.isPending}
          onChange={(e) => save.mutate({ dailyPricing: e.target.checked })}
        />
        <div className="pr-inline">
          <Field label="Every day at" htmlFor="pr-daily-at" hint={`On the workspace clock (${data.timeZone}).`}>
            <Input id="pr-daily-at" type="time" value={at} onChange={(e) => setAt(e.target.value)} />
          </Field>
          <Button onClick={() => save.mutate({ dailyPricingAt: at })} loading={save.isPending}>
            Save time
          </Button>
        </div>
      </Card>

      <Card title="Margin and fees">
        <div className="pr-fields">
          {PRICING_NUMBER_KEYS.map((k) => (
            <Field key={k} label={`${PRICING_NUMBER_FIELDS[k].label}${PRICING_NUMBER_FIELDS[k].unit === 'bp' ? ' (%)' : ' ($)'}`} htmlFor={`pr-${k}`} hint={HINTS[k]}>
              <Input id={`pr-${k}`} inputMode="decimal" value={nums[k]} onChange={(e) => setNums((n) => ({ ...n, [k]: e.target.value }))} />
            </Field>
          ))}
        </div>
      </Card>

      <Card title="eBay scans">
        <Checkbox label="Scan eBay by itself" checked={auto} onChange={(e) => setAuto(e.target.checked)} hint="At the times below, while somebody has Pricing open." />
        <div className="pr-fields">
          <Field label="Scan eBay at" htmlFor="pr-times" hint="Times on the workspace clock, like 07:00, 14:00 (at most six).">
            <Input id="pr-times" value={times} onChange={(e) => setTimes(e.target.value)} />
          </Field>
          <Field label="eBay category for boxes" htmlFor="pr-cat-box">
            <Input id="pr-cat-box" inputMode="numeric" value={cats.ebayBoxCategory} onChange={(e) => setCats((c) => ({ ...c, ebayBoxCategory: e.target.value }))} />
          </Field>
          <Field label="eBay category for cases" htmlFor="pr-cat-case">
            <Input id="pr-cat-case" inputMode="numeric" value={cats.ebayCaseCategory} onChange={(e) => setCats((c) => ({ ...c, ebayCaseCategory: e.target.value }))} />
          </Field>
          <Field label="eBay category for packs" htmlFor="pr-cat-pack">
            <Input id="pr-cat-pack" inputMode="numeric" value={cats.ebayPackCategory} onChange={(e) => setCats((c) => ({ ...c, ebayPackCategory: e.target.value }))} />
          </Field>
        </div>
      </Card>

      <div className="pr-toolbar">
        <Button variant="primary" onClick={saveAll} loading={save.isPending}>
          Save settings
        </Button>
      </div>
    </div>
  )
}
