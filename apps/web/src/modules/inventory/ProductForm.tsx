import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { INV_UNIT_TYPES, invBoxesPerCaseFromName, invUnitTypeFromName } from '@cfo/domain'
import { Button, Field, Input, Modal, Notice, Select, Textarea } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { centsOf, centsText, MoneyInput, QtyFields, unitsFrom, useInv, useInvAccess, useInvRefresh, useLocations } from './shared'
import type { ProductRow } from './types'

const UNIT_LABELS: Record<string, string> = { case: 'Case', box: 'Box', pack: 'Pack', single: 'Single card', other: 'Other' }

interface Draft {
  name: string
  sku: string
  upc: string
  category: string
  brand: string
  setName: string
  year: string
  unitType: string
  boxesPerCase: string
  packsPerBox: string
  reorderPoint: string
  salePrice: string
  highBid: string
  avgCost: string
  notes: string
  serial: string
}

const draftOf = (p: ProductRow | null, preset?: Partial<Draft>): Draft => ({
  name: p?.name ?? '',
  sku: p?.sku ?? '',
  upc: p?.upc ?? '',
  category: p?.category ?? '',
  brand: p?.brand ?? '',
  setName: p?.setName ?? '',
  year: p?.year ?? '',
  unitType: p?.unitType ?? 'case',
  boxesPerCase: p?.boxesPerCase ? String(p.boxesPerCase) : '',
  packsPerBox: p?.packsPerBox ? String(p.packsPerBox) : '',
  reorderPoint: p ? String(p.reorderPoint) : '0',
  salePrice: centsText(p?.salePriceCents),
  highBid: centsText(p?.highBidCents),
  avgCost: centsText(p?.avgCostCents),
  notes: p?.notes ?? '',
  serial: p?.serial ?? '',
  ...preset
})

/** Add a product (with optional opening stock) or edit one. Prices are per case for a case product, per box for a box. */
export function ProductForm({ product, preset, onClose, onSaved }: { product: ProductRow | null; preset?: Partial<Draft>; onClose: () => void; onSaved: (id: string) => void }) {
  const { url, key } = useInv()
  const access = useInvAccess()
  const refresh = useInvRefresh()
  const locations = useLocations()
  const cats = useQuery({ queryKey: key('categories'), queryFn: () => api.get<{ all: string[] }>(url('/categories')), staleTime: 60_000 })
  const [d, setD] = useState<Draft>(() => draftOf(product, preset))
  const [openCases, setOpenCases] = useState('')
  const [openBoxes, setOpenBoxes] = useState('')
  const [openLoc, setOpenLoc] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value })
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => (product ? api.patch<{ id: string }>(url(`/products/${product.id}`), body) : api.post<{ id: string }>(url('/products'), body)),
    onSuccess: (r) => {
      void refresh()
      onSaved(product?.id ?? r.id)
    }
  })
  const unitWord = d.unitType === 'case' ? 'case' : d.unitType

  const submit = () => {
    setProblem(null)
    const money = { salePriceCents: centsOf(d.salePrice), highBidCents: centsOf(d.highBid), avgCostCents: access.costs ? centsOf(d.avgCost) : null }
    if (Object.values(money).some((v) => Number.isNaN(v))) return setProblem('Prices are amounts like 12.50.')
    const int = (s: string) => (s.trim() ? Number(s) : null)
    const per = int(d.boxesPerCase)
    if (per !== null && (!Number.isInteger(per) || per < 1)) return setProblem('Boxes per case is a whole number.')
    const body: Record<string, unknown> = {
      name: d.name.trim(),
      sku: d.sku.trim(),
      upc: d.upc.trim() || null,
      category: d.category.trim(),
      brand: d.brand.trim(),
      setName: d.setName.trim(),
      year: d.year.trim(),
      unitType: d.unitType,
      boxesPerCase: d.unitType === 'case' ? per : null,
      packsPerBox: int(d.packsPerBox),
      reorderPoint: Number(d.reorderPoint) || 0,
      salePriceCents: money.salePriceCents,
      highBidCents: money.highBidCents,
      notes: d.notes.trim() || null,
      serial: d.serial.trim() || null
    }
    if (access.costs && money.avgCostCents !== null) body.avgCostCents = money.avgCostCents
    if (!product) {
      const units = unitsFrom({ unitType: d.unitType, boxesPerCase: per }, openCases, openBoxes)
      if (units === null || units < 0) return setProblem('Opening stock is a whole number.')
      if (units > 0) body.opening = { quantity: units, locationId: openLoc || undefined }
    }
    save.mutate(body)
  }

  return (
    <Modal
      title={product ? `Edit ${product.name}` : 'Add a product'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!d.name.trim()} onClick={submit}>
            {product ? 'Save' : 'Add product'}
          </Button>
        </>
      }
    >
      <div className="stack inv-modal-scroll">
        {problem ? <Notice tone="error">{problem}</Notice> : null}
        {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
        <div className="inv-form">
          <div className="inv-wide">
            <Field label="Product name" htmlFor="inv-p-name">
              <Input
                id="inv-p-name"
                value={d.name}
                onChange={(e) => {
                  const name = e.target.value
                  // A new product's unit and case size are guessed from its name ("… 12-Box Case") until changed by hand.
                  if (!product && !d.boxesPerCase) setD({ ...d, name, unitType: invUnitTypeFromName(name), boxesPerCase: String(invBoxesPerCaseFromName(name) ?? '') })
                  else setD({ ...d, name })
                }}
                maxLength={300}
              />
            </Field>
          </div>
          <Field label="SKU" htmlFor="inv-p-sku">
            <Input id="inv-p-sku" value={d.sku} onChange={set('sku')} maxLength={80} />
          </Field>
          <Field label="UPC / barcode" htmlFor="inv-p-upc">
            <Input id="inv-p-upc" value={d.upc} onChange={set('upc')} maxLength={48} inputMode="numeric" />
          </Field>
          <Field label="Category" htmlFor="inv-p-cat">
            <Input id="inv-p-cat" list="inv-p-cats" value={d.category} onChange={set('category')} maxLength={80} />
            <datalist id="inv-p-cats">
              {(cats.data?.all ?? []).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
          <Field label="Brand" htmlFor="inv-p-brand">
            <Input id="inv-p-brand" value={d.brand} onChange={set('brand')} maxLength={120} />
          </Field>
          <Field label="Set" htmlFor="inv-p-set">
            <Input id="inv-p-set" value={d.setName} onChange={set('setName')} maxLength={200} />
          </Field>
          <Field label="Year" htmlFor="inv-p-year">
            <Input id="inv-p-year" value={d.year} onChange={set('year')} maxLength={20} />
          </Field>
          <Field label="Sold as" htmlFor="inv-p-unit">
            <Select id="inv-p-unit" value={d.unitType} onChange={set('unitType')}>
              {INV_UNIT_TYPES.map((u) => (
                <option key={u} value={u}>
                  {UNIT_LABELS[u]}
                </option>
              ))}
            </Select>
          </Field>
          {d.unitType === 'case' ? (
            <Field label="Boxes per case" htmlFor="inv-p-bpc" hint="Stock is then counted in boxes: 1 case + 3 boxes.">
              <Input id="inv-p-bpc" inputMode="numeric" value={d.boxesPerCase} onChange={set('boxesPerCase')} />
            </Field>
          ) : null}
          {d.unitType === 'case' || d.unitType === 'box' ? (
            <Field label="Packs per box" htmlFor="inv-p-ppb">
              <Input id="inv-p-ppb" inputMode="numeric" value={d.packsPerBox} onChange={set('packsPerBox')} />
            </Field>
          ) : null}
          <Field label={`Reorder point (${unitWord}s)`} htmlFor="inv-p-reorder" hint="Shown as low stock at or below this.">
            <Input id="inv-p-reorder" inputMode="numeric" value={d.reorderPoint} onChange={set('reorderPoint')} />
          </Field>
          <Field label={`Sale price (per ${unitWord})`} htmlFor="inv-p-sale">
            <MoneyInput id="inv-p-sale" value={d.salePrice} onChange={(v) => setD({ ...d, salePrice: v })} />
          </Field>
          <Field label={`High bid (market, per ${unitWord})`} htmlFor="inv-p-bid">
            <MoneyInput id="inv-p-bid" value={d.highBid} onChange={(v) => setD({ ...d, highBid: v })} />
          </Field>
          {access.costs ? (
            <Field label={`Average cost (per ${unitWord})`} htmlFor="inv-p-cost" hint={product ? 'Only fills in stock carrying no cost; bought stock keeps its price.' : 'The cost of any opening stock.'}>
              <MoneyInput id="inv-p-cost" value={d.avgCost} onChange={(v) => setD({ ...d, avgCost: v })} />
            </Field>
          ) : null}
          <Field label="Serial number" htmlFor="inv-p-serial" hint="Only when this entry is one physical item.">
            <Input id="inv-p-serial" value={d.serial} onChange={set('serial')} maxLength={80} />
          </Field>
          {!product ? (
            <>
              <div className="inv-wide">
                <QtyFields product={{ unitType: d.unitType, boxesPerCase: Number(d.boxesPerCase) || null }} cases={openCases} boxes={openBoxes} onChange={(c, b) => { setOpenCases(c); setOpenBoxes(b) }} label="Opening stock" />
              </div>
              <Field label="Opening stock is at" htmlFor="inv-p-loc">
                <Select id="inv-p-loc" value={openLoc} onChange={(e) => setOpenLoc(e.target.value)}>
                  <option value="">The first location</option>
                  {(locations.data?.locations ?? []).filter((l) => !l.retired).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          ) : null}
          <div className="inv-wide">
            <Field label="Notes" htmlFor="inv-p-notes">
              <Textarea id="inv-p-notes" rows={3} value={d.notes} onChange={set('notes')} maxLength={5000} />
            </Field>
          </div>
        </div>
      </div>
    </Modal>
  )
}
