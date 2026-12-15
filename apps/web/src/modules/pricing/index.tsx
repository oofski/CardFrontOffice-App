import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CenterLoader, Notice, PageHead } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { useWorkspace } from '../../lib/session'
import { ModuleTabs, useSubPath } from '../kit'
import { pricingKey, type PricingPageData, type WorkResult } from './api'
import { DailyPricing } from './Daily'
import { PricesTab } from './Prices'
import { SettingsTab } from './Settings'
import { StoresTab } from './Stores'
import { WebsiteTab } from './Website'
import './pricing.css'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = true

/**
 * PRICING: what each product should sell for on eBay and the website, against
 * the market and our cost. Ported from RM's Pricing module and its daily
 * pricing tab.
 *
 *   /pricing                the Prices tab: market, cost, suggestions, apply
 *   /pricing/stores         store prices: the bookmark, matches, reading the stores
 *   /pricing/daily[/future] high bids against cost, now and for what is coming
 *   /pricing/website        website pricing runs
 *   /pricing/settings       margin, fees, sources, timings (managers)
 */
export default function PricingModule() {
  const ws = useWorkspace()
  const sub = useSubPath()
  const page = sub[0] ?? ''
  const data = usePricingPage()
  useWorkLoop(data.data)
  const manage = data.data?.can.manage ?? false
  return (
    <div className="page wide pricing">
      <PageHead title="Pricing" sub="What each product should sell for on eBay and the website, against the market and our cost." />
      <ModuleTabs
        tabs={[
          { to: '', label: 'Prices' },
          { to: 'stores', label: 'Store prices' },
          { to: 'daily', label: 'Daily pricing' },
          { to: 'website', label: 'Website pricing' },
          { to: 'settings', label: 'Settings', hidden: !manage }
        ]}
      />
      {data.isLoading ? (
        <CenterLoader />
      ) : data.error || !data.data ? (
        <Notice tone="error">{errorMessage(data.error)}</Notice>
      ) : page === 'stores' ? (
        <StoresTab data={data.data} />
      ) : page === 'daily' ? (
        <DailyPricing future={sub[1] === 'future'} />
      ) : page === 'website' ? (
        <WebsiteTab data={data.data} />
      ) : page === 'settings' && manage ? (
        <SettingsTab key={ws.org.slug} data={data.data} />
      ) : (
        <PricesTab data={data.data} />
      )}
    </div>
  )
}

export function usePricingPage() {
  const ws = useWorkspace()
  return useQuery({ queryKey: pricingKey(ws.org.slug, 'page'), queryFn: () => api.get<PricingPageData>(orgApi(ws.org.slug, '/pricing')) })
}

/**
 * THE WORK LOOP. Runs are worked through a few products at a time by the API;
 * while the screen is open it asks for the next step, quickly while something
 * is running and once a minute otherwise (which is also when a timed scan or
 * the daily website pricing starts).
 */
function useWorkLoop(data: PricingPageData | undefined) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const busy = !!(data?.scan.running || data?.stores.running || data?.website.running)
  const inFlight = useRef(false)
  const loaded = !!data
  useEffect(() => {
    if (!loaded) return
    let stopped = false
    const step = async () => {
      if (inFlight.current || stopped) return
      inFlight.current = true
      try {
        const r = await api.post<WorkResult>(orgApi(ws.org.slug, '/pricing/work'), {})
        const still = r.scanning || r.readingStores || r.pricingWebsite
        if (busy || still || r.started.length) await qc.invalidateQueries({ queryKey: pricingKey(ws.org.slug) })
      } catch {
        // The next step tries again; the screen shows the run's own state.
      } finally {
        inFlight.current = false
      }
    }
    const timer = setInterval(step, busy ? 1500 : 60_000)
    void step()
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [busy, loaded, qc, ws.org.slug])
}
