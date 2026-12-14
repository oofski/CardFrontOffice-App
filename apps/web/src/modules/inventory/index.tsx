import { PageHead } from '@cfo/ui'
import { ModuleTabs, useSubPath } from '../kit'
import { Boxes } from './Boxes'
import { Catalog } from './Catalog'
import { History } from './History'
import { Incoming } from './Incoming'
import { Labels } from './Labels'
import { Locations } from './Locations'
import { Overview } from './Overview'
import { ProductPage } from './ProductPage'
import { ScanStation } from './ScanStation'
import { useInvAccess } from './shared'
import { StockCount } from './StockCount'
import './inventory.css'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = true

const SUBTITLES: Record<string, string> = {
  '': 'What is on hand, what it cost and what it is worth.',
  products: 'Every product, with what is on hand and what it is worth.',
  history: 'Every movement of stock, newest first.',
  scan: 'Scan stock in or out with a barcode scanner or by typing.',
  incoming: 'Shipments on their way that are not on a purchase order.',
  boxes: 'Look up a case or box by its number.',
  labels: 'Number labels for the cases received.',
  count: 'Set stock to what was counted, from a spreadsheet.',
  locations: 'Where stock sits.'
}

/**
 * Inventory: overview (''), catalog ('products', 'products/<id>'), stock
 * movements, the scan station, incoming shipments, find a box, case labels,
 * stock count and locations.
 */
export default function InventoryModule() {
  const sub = useSubPath()
  const access = useInvAccess()
  const here = sub[0] ?? ''
  const productId = here === 'products' ? sub[1] : undefined
  // The printable label sheet is the page itself, nothing around it.
  if (here === 'labels' && sub[1] === 'print') {
    return (
      <div className="page">
        <Labels />
      </div>
    )
  }
  const tabs = [
    { to: '', label: 'Overview' },
    { to: 'products', label: 'Catalog' },
    { to: 'history', label: 'Stock movements' },
    { to: 'scan', label: 'Scan', hidden: !access.scanning || !access.manage },
    { to: 'incoming', label: 'Incoming' },
    { to: 'boxes', label: 'Find a box' },
    { to: 'labels', label: 'Case labels', hidden: !access.labels },
    { to: 'count', label: 'Stock count', hidden: !access.manage },
    { to: 'locations', label: 'Locations' }
  ]
  const body = productId ? (
    <ProductPage key={productId} id={productId} />
  ) : here === 'products' ? (
    <Catalog />
  ) : here === 'history' ? (
    <History />
  ) : here === 'scan' ? (
    <ScanStation />
  ) : here === 'incoming' ? (
    <Incoming />
  ) : here === 'boxes' ? (
    <Boxes />
  ) : here === 'labels' ? (
    <Labels />
  ) : here === 'count' ? (
    <StockCount />
  ) : here === 'locations' ? (
    <Locations />
  ) : (
    <Overview />
  )
  return (
    <div className="page">
      {productId ? null : <PageHead title="Inventory" sub={SUBTITLES[here] ?? ''} />}
      <ModuleTabs tabs={tabs} />
      <div style={{ marginTop: 14 }}>{body}</div>
    </div>
  )
}
