import { useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { invDescribeQty } from '@cfo/domain'
import { Badge, Button, Card, Field, Input, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { SubLink } from '../kit'
import { ProductForm } from './ProductForm'
import { useInv, useInvAccess, useInvRefresh, useLocations } from './shared'
import type { ProductRow } from './types'

interface Match {
  how: 'upc' | 'sku' | 'serial'
  product: ProductRow
  serial: { serial: string; kind: string; status: string } | null
}

interface Line {
  product: ProductRow
  quantity: number
  rawCode: string
}

interface ScanRow {
  id: string
  rawCode: string
  direction: 'in' | 'out'
  productId: string | null
  productName: string | null
  quantity: number
  actorName: string | null
  createdAt: string
  undoneAt: string | null
  canUndo: boolean
}

const newToken = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

/**
 * THE SCAN STATION. Scan (or type) a barcode, SKU or box number and press
 * Enter; each scan adds one to the list. Nothing moves until "Add to stock"
 * or "Take out of stock" is pressed, and then the whole list moves at once.
 */
export function ScanStation() {
  const { url, key } = useInv()
  const access = useInvAccess()
  const refresh = useInvRefresh()
  const locations = useLocations()
  const inputRef = useRef<HTMLInputElement>(null)
  const [direction, setDirection] = useState<'in' | 'out'>('in')
  const [locationId, setLocationId] = useState('')
  const [code, setCode] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [choices, setChoices] = useState<{ code: string; matches: Match[] } | null>(null)
  const [flash, setFlash] = useState<{ text: string; bad?: boolean } | null>(null)
  const [unknown, setUnknown] = useState<string | null>(null)
  const [creating, setCreating] = useState<string | null>(null)
  const [token, setToken] = useState(newToken)
  const recent = useQuery({ queryKey: key('scans'), queryFn: () => api.get<{ scans: ScanRow[] }>(url('/scans?limit=30')) })
  const active = (locations.data?.locations ?? []).filter((l) => !l.retired)
  const loc = locationId || active[0]?.id || ''
  const lookup = useMutation({ mutationFn: (c: string) => api.get<{ code: string; matches: Match[] }>(url(`/scan/lookup?code=${encodeURIComponent(c)}`)) })
  const commit = useMutation({
    mutationFn: () => api.post<{ scans: string[] }>(url('/scans'), { direction, clientToken: token, lines: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity, locationId: loc, rawCode: l.rawCode })) }),
    onSuccess: () => {
      const total = lines.reduce((n, l) => n + l.quantity, 0)
      setFlash({ text: `${direction === 'in' ? 'Added' : 'Took out'} ${total} unit${total === 1 ? '' : 's'} across ${lines.length} product${lines.length === 1 ? '' : 's'}.` })
      setLines([])
      setToken(newToken())
      void refresh()
      inputRef.current?.focus()
    }
  })
  const undo = useMutation({
    mutationFn: (id: string) => api.post<{ productName: string; quantity: number }>(url(`/scans/${id}/undo`)),
    onSuccess: (r) => {
      setFlash({ text: `Undid ${r.quantity} × ${r.productName}.` })
      void refresh()
    },
    onError: (e) => setFlash({ text: errorMessage(e), bad: true })
  })

  const addLine = (product: ProductRow, rawCode: string) => {
    setLines((prev) => {
      const at = prev.findIndex((l) => l.product.id === product.id)
      if (at === -1) return [...prev, { product, quantity: 1, rawCode }]
      return prev.map((l, i) => (i === at ? { ...l, quantity: l.quantity + 1 } : l))
    })
    setFlash({ text: `${product.name}` })
  }

  const onScan = async (e: FormEvent) => {
    e.preventDefault()
    const c = code.trim()
    if (!c) return
    setCode('')
    setChoices(null)
    setUnknown(null)
    try {
      const r = await lookup.mutateAsync(c)
      if (!r.matches.length) {
        setFlash({ text: `Nothing in the catalog has the code ${c}.`, bad: true })
        setUnknown(c)
      } else if (r.matches.length === 1) addLine(r.matches[0]!.product, c)
      else setChoices({ code: c, matches: r.matches })
    } catch (err) {
      setFlash({ text: errorMessage(err), bad: true })
    }
    inputRef.current?.focus()
  }

  const shelfQty = (p: ProductRow) => p.byLocation.find((s) => s.locationId === loc)?.quantity ?? 0
  const over = direction === 'out' ? lines.filter((l) => l.quantity > shelfQty(l.product)) : []

  return (
    <div className="inv-scan">
      <div className="stack">
        <Card>
          <form className="stack" onSubmit={(e) => void onScan(e)}>
            <div className="row wrap between">
              <div className="inv-scan-dir" role="group" aria-label="Direction">
                <Button className={direction === 'in' ? 'is-on' : ''} aria-pressed={direction === 'in'} onClick={() => setDirection('in')}>
                  Stock in
                </Button>
                <Button className={direction === 'out' ? 'is-on' : ''} aria-pressed={direction === 'out'} onClick={() => setDirection('out')}>
                  Stock out
                </Button>
              </div>
              <Select aria-label="Location" value={loc} onChange={(e) => setLocationId(e.target.value)} style={{ width: 'auto' }}>
                {active.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="inv-scan-input">
              <Field label="Scan a barcode, or type one and press Enter" htmlFor="inv-scan-code">
                <input id="inv-scan-code" className="input" ref={inputRef} autoFocus autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Barcode, SKU or box number" />
              </Field>
            </div>
            {flash ? (
              <div className={`inv-flash${flash.bad ? ' bad' : ''}`} role="status" data-testid="scan-flash">
                {flash.text}
              </div>
            ) : null}
            {unknown && access.manage ? (
              <div>
                <Button size="sm" onClick={() => setCreating(unknown)}>
                  Add {unknown} as a new product
                </Button>
              </div>
            ) : null}
            {choices ? (
              <div className="stack tight">
                <span className="muted small">{choices.matches.length} products have that code. Which one?</span>
                {choices.matches.map((m) => (
                  <Button key={m.product.id} onClick={() => { addLine(m.product, choices.code); setChoices(null) }}>
                    {m.product.name} {m.product.sku ? `(${m.product.sku})` : ''}
                  </Button>
                ))}
              </div>
            ) : null}
          </form>
        </Card>
        <Card title={lines.length ? `To ${direction === 'in' ? 'add' : 'take out'}` : 'Nothing scanned yet'} flush>
          {lines.length ? (
            <>
              <ul className="inv-scan-lines" data-testid="scan-lines">
                {lines.map((l, i) => (
                  <li key={l.product.id}>
                    <span className="grow">
                      <strong>{l.product.name}</strong>
                      <span className="inv-sub">
                        {invDescribeQty(l.product, shelfQty(l.product))} here now{l.product.sku ? ` · ${l.product.sku}` : ''}
                      </span>
                    </span>
                    <Input
                      aria-label={`How many ${l.product.name}`}
                      inputMode="numeric"
                      value={String(l.quantity)}
                      onChange={(e) => {
                        const n = Math.max(0, Math.trunc(Number(e.target.value) || 0))
                        setLines(lines.map((x, j) => (j === i ? { ...x, quantity: n } : x)))
                      }}
                    />
                    <Button size="sm" variant="ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
              <div className="card-body stack tight">
                {over.length ? <Notice tone="warning">Only {over.map((l) => `${invDescribeQty(l.product, shelfQty(l.product))} of ${l.product.name}`).join(', ')} here. Taking out more is refused.</Notice> : null}
                {commit.isError ? <Notice tone="error">{errorMessage(commit.error)}</Notice> : null}
                <div className="row between">
                  <Button variant="ghost" onClick={() => setLines([])}>
                    Clear
                  </Button>
                  <Button variant="primary" loading={commit.isPending} disabled={!access.manage || lines.every((l) => l.quantity === 0)} onClick={() => commit.mutate()}>
                    {direction === 'in' ? 'Add to stock' : 'Take out of stock'}
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <div className="card-body muted small">Each scan adds one. Change the number to scan a whole carton at once.</div>
          )}
        </Card>
      </div>
      <Card title="Recent scans" flush>
        {recent.data?.scans.length ? (
          <ul className="inv-timeline">
            {recent.data.scans.map((s) => (
              <li key={s.id}>
                <span>
                  <Badge tone={s.direction === 'in' ? 'success' : 'neutral'}>{s.direction === 'in' ? 'In' : 'Out'}</Badge> {s.quantity} ×{' '}
                  {s.productId ? (
                    <SubLink to={`products/${s.productId}`} className="inv-name">
                      {s.productName}
                    </SubLink>
                  ) : (
                    s.productName
                  )}{' '}
                  {s.undoneAt ? <Badge>Undone</Badge> : null}
                </span>
                <span className="muted small">
                  {[s.actorName, formatInstant(s.createdAt)].filter(Boolean).join(' · ')}
                  {s.canUndo && access.manage ? (
                    <>
                      {' · '}
                      <button type="button" className="link-button" onClick={() => undo.mutate(s.id)}>
                        Undo
                      </button>
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="card-body muted small">No scans yet.</div>
        )}
      </Card>
      {creating ? (
        <ProductForm
          product={null}
          preset={/^\d{6,14}$/.test(creating) ? { upc: creating } : { sku: creating }}
          onClose={() => setCreating(null)}
          onSaved={async () => {
            const c = creating
            setCreating(null)
            setUnknown(null)
            const r = await lookup.mutateAsync(c)
            if (r.matches[0]) addLine(r.matches[0].product, c)
          }}
        />
      ) : null}
    </div>
  )
}
