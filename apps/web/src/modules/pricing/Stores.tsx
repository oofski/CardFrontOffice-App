import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { PRICING_SOURCE_LABEL, PRICING_STORE_HOST, parseMoneyToCents, type PricingAvailability, type PricingStoreSource } from '@cfo/domain'
import { Button, Card, CopyButton, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { useWorkspace } from '../../lib/session'
import { pricingKey, type CaptureRead, type PricingPageData, type PricingRow } from './api'
import { AVAILABILITY_WORDS, ago, money, plural } from './parts'

/**
 * The bookmark a person drags to their bookmarks bar. On a store's product
 * page it copies only what the price reader needs (the structured-data blocks
 * and the price, availability and title tags) and opens this screen with it.
 * The person's own browser has already passed the store's bot check, which is
 * why this works where a server read is refused.
 */
export function bookmarklet(origin: string, slug: string): string {
  const target = `${origin}/${slug}/pricing/stores#cfocap=`
  const code =
    "(function(){var d=document,h='';d.querySelectorAll('script[type=\"application/ld+json\"]').forEach(function(s){h+='<script type=\"application/ld+json\">'+s.textContent+'</scr'+'ipt>'});" +
    "d.querySelectorAll('meta').forEach(function(m){var k=m.getAttribute('property')||m.getAttribute('name')||m.getAttribute('itemprop')||'';if(/price|availability|og:title/i.test(k))h+=m.outerHTML});" +
    `var p={u:location.href,t:d.title,h:h.slice(0,150000)};window.open(${JSON.stringify(target)}+encodeURIComponent(JSON.stringify(p)),'_blank')})()`
  return `javascript:${code}`
}

type View = 'todo' | 'all'

export function StoresTab({ data }: { data: PricingPageData }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: pricingKey(ws.org.slug) })
  const [view, setView] = useState<View>('todo')
  const [capture, setCapture] = useState<{ u: string; t: string; h: string } | null>(null)
  const [typing, setTyping] = useState<{ row: PricingRow; source: PricingStoreSource } | null>(null)
  const [note, setNote] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  // A page sent by the bookmark arrives in the address's hash, read once and cleared.
  useEffect(() => {
    const h = window.location.hash
    if (!h.startsWith('#cfocap=')) return
    try {
      const p = JSON.parse(decodeURIComponent(h.slice('#cfocap='.length))) as { u?: string; t?: string; h?: string }
      if (p.u) setCapture({ u: String(p.u), t: String(p.t ?? ''), h: String(p.h ?? '') })
    } catch {
      setNote({ tone: 'error', text: 'The page the bookmark sent could not be read. Try the bookmark again.' })
    }
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
  }, [])

  const read = useMutation({
    mutationFn: () => api.post(orgApi(ws.org.slug, '/pricing/store-read'), {}),
    onSuccess: () => void refresh(),
    onError: (e) => setNote({ tone: 'error', text: errorMessage(e) })
  })
  const forget = useMutation({
    mutationFn: (v: { productId: string; source: PricingStoreSource }) => api.post(orgApi(ws.org.slug, `/pricing/products/${v.productId}/forget`), { source: v.source }),
    onSuccess: () => void refresh(),
    onError: (e) => setNote({ tone: 'error', text: errorMessage(e) })
  })

  const on = (Object.keys(PRICING_STORE_HOST) as PricingStoreSource[]).filter((s) => data.settings.sources[s])
  const needsCheck = (r: PricingRow) => r.stores.some((c) => on.includes(c.source) && (!c.match || !c.quote || c.quote.stale))
  const todo = data.rows.filter(needsCheck)
  const rows = view === 'todo' ? todo : data.rows
  const running = data.stores.running
  const last = data.stores.last
  const mark = useMemo(() => bookmarklet(window.location.origin, ws.org.slug), [ws.org.slug])
  // React refuses a javascript: href in markup, so the bookmark's address is set on the element itself.
  const markRef = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    markRef.current?.setAttribute('href', mark)
  }, [mark])

  return (
    <div className="pr-stores-tab">
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <Card title="Send a store's price from your browser">
        <p className="pr-muted">
          Drag this button to your bookmarks bar. On a product page at {on.length ? on.map((s) => PRICING_SOURCE_LABEL[s]).join(', ') : 'one of the stores'}, click the bookmark: this screen opens
          with the price, and you say which of our products it is. The stores block reads from servers, so this is the way that always works.
        </p>
        <div className="pr-bookmark">
          <a ref={markRef} className="btn btn-secondary" onClick={(e) => e.preventDefault()} draggable>
            Send to CFO
          </a>
          <CopyButton text={mark} label="Copy the bookmark" />
        </div>
      </Card>

      <div className="pr-toolbar">
        <Button onClick={() => read.mutate()} disabled={!!running || !on.length} loading={read.isPending}>
          {running ? 'Reading the stores…' : 'Read the stores now'}
        </Button>
        <span className="pr-muted">
          {running
            ? `Reading: ${plural(running.pages ?? 0, 'page')} so far.`
            : last
              ? `Last read ${formatInstant(last.finishedAt ?? last.startedAt, data.timeZone)}: ${plural(last.pages ?? 0, 'page')}, ${plural(last.pricesRead ?? 0, 'price')} read.`
              : 'The stores have not been read from here yet.'}
        </span>
      </div>
      {last?.error && !running && <Notice tone="warning">{last.error}</Notice>}
      {data.can.manage && <TestPage />}

      <div className="pr-chips" role="group" aria-label="Show">
        <button type="button" className={`pr-chip${view === 'todo' ? ' on' : ''}`} aria-pressed={view === 'todo'} onClick={() => setView('todo')}>
          To check ({todo.length})
        </button>
        <button type="button" className={`pr-chip${view === 'all' ? ' on' : ''}`} aria-pressed={view === 'all'} onClick={() => setView('all')}>
          All ({data.rows.length})
        </button>
      </div>

      <Card flush>
        <table className="table pr-table">
          <thead>
            <tr>
              <th>Product</th>
              {on.map((s) => (
                <th key={s}>{PRICING_SOURCE_LABEL[s]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.productId}>
                <td data-label="Product" className="pr-product">
                  <strong>{r.name}</strong>
                  <span className="pr-muted">{r.onHand > 0 ? r.qtyText : `${r.incomingText} coming`}</span>
                </td>
                {r.stores
                  .filter((c) => on.includes(c.source))
                  .map((c) => (
                    <td key={c.source} data-label={PRICING_SOURCE_LABEL[c.source]} className="pr-store-cell">
                      {c.quote ? (
                        <span className={c.quote.stale ? 'pr-stale' : ''}>
                          {money(c.quote.priceCents)} · {AVAILABILITY_WORDS[c.quote.availability]} <span className="pr-muted">{ago(c.quote.seenAt)}</span>
                        </span>
                      ) : (
                        <span className="pr-muted">{c.match ? 'Not checked yet' : 'Not matched'}</span>
                      )}
                      <span className="pr-links">
                        {c.match ? (
                          <>
                            <a href={c.match.url} target="_blank" rel="noreferrer noopener">
                              Open the page
                            </a>
                            <button type="button" className="pr-link" onClick={() => forget.mutate({ productId: r.productId, source: c.source })}>
                              Not this product
                            </button>
                          </>
                        ) : (
                          <a href={c.findUrl} target="_blank" rel="noreferrer noopener">
                            Find it on {PRICING_SOURCE_LABEL[c.source]}
                          </a>
                        )}
                        <button type="button" className="pr-link" onClick={() => setTyping({ row: r, source: c.source })}>
                          Type a price
                        </button>
                      </span>
                    </td>
                  ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="pr-none">{view === 'todo' ? 'Every product has a current price from each store that is switched on.' : 'Nothing to price yet.'}</p>}
      </Card>

      {capture && <CaptureDialog sent={capture} rows={data.rows} onClose={() => setCapture(null)} onSaved={(text) => setNote({ tone: 'success', text })} />}
      {typing && <TypedPrice row={typing.row} source={typing.source} onClose={() => setTyping(null)} onSaved={(text) => setNote({ tone: 'success', text })} />}
    </div>
  )
}

const AVAILABILITY_CHOICES: PricingAvailability[] = ['in_stock', 'preorder', 'out_of_stock']

/** "Price from Dave & Adams": the page the bookmark sent, the price on it, and which product it is. */
function CaptureDialog({ sent, rows, onClose, onSaved }: { sent: { u: string; t: string; h: string }; rows: PricingRow[]; onClose: () => void; onSaved: (text: string) => void }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const [read, setRead] = useState<CaptureRead | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [price, setPrice] = useState('')
  const [availability, setAvailability] = useState<PricingAvailability>('in_stock')
  const [productId, setProductId] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => {
    let live = true
    api
      .post<CaptureRead>(orgApi(ws.org.slug, '/pricing/capture/read'), { url: sent.u, title: sent.t, html: sent.h })
      .then((r) => {
        if (!live) return
        setRead(r)
        if (r.priceCents !== null) setPrice((r.priceCents / 100).toFixed(2))
        if (r.availability !== 'unknown') setAvailability(r.availability)
        const pick = r.matchedProductId ?? (r.suggestions[0] && r.suggestions[0].score >= r.suggestAt ? r.suggestions[0].productId : '')
        setProductId(pick)
      })
      .catch((e) => live && setError(errorMessage(e)))
    return () => {
      live = false
    }
  }, [sent, ws.org.slug])
  const save = useMutation({
    mutationFn: () => {
      const cents = parseMoneyToCents(price)
      if (cents === null || cents <= 0) throw new Error('Type the price as dollars and cents, for example 149.95.')
      return api.post<{ product: { name: string } }>(orgApi(ws.org.slug, '/pricing/capture'), {
        productId,
        url: read!.url,
        priceCents: cents,
        availability,
        title: read!.title ?? undefined,
        how: read!.priceCents !== null && cents === read!.priceCents ? 'browser' : 'typed'
      })
    },
    onSuccess: (r) => {
      onSaved(`Saved ${price.startsWith('$') ? price : `$${price}`} from ${read!.sourceLabel} for ${r.product.name}.`)
      void qc.invalidateQueries({ queryKey: pricingKey(ws.org.slug) })
      onClose()
    }
  })
  const searched = useMemo(() => {
    const n = search.trim().toLowerCase()
    return n ? rows.filter((r) => r.name.toLowerCase().includes(n)).slice(0, 8) : []
  }, [rows, search])
  const choices = read ? [...read.suggestions.map((s) => ({ id: s.productId, name: s.name, extra: `${s.byUpc ? 'same UPC' : `${s.score}% alike`}` })), ...searched.filter((r) => !read.suggestions.some((s) => s.productId === r.productId)).map((r) => ({ id: r.productId, name: r.name, extra: '' }))] : []
  return (
    <Modal
      title={read ? `Price from ${read.sourceLabel}` : 'Price from a store'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!read || !productId || !price} loading={save.isPending} onClick={() => save.mutate()}>
            Save this price
          </Button>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!read && !error && <p className="pr-muted">Reading the page…</p>}
      {read && (
        <div className="pr-capture">
          <p>
            <strong>{read.title ?? read.url}</strong>
            <br />
            <span className="pr-muted">{read.priceCents !== null ? `The page says ${money(read.priceCents)}.` : 'No price was found on the page: type it below.'}</span>
          </p>
          <div className="pr-capture-fields">
            <Field label="Price on the page" htmlFor="pr-cap-price">
              <Input id="pr-cap-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            </Field>
            <Field label="On the page it is" htmlFor="pr-cap-av">
              <Select id="pr-cap-av" value={availability} onChange={(e) => setAvailability(e.target.value as PricingAvailability)}>
                {AVAILABILITY_CHOICES.map((a) => (
                  <option key={a} value={a}>
                    {AVAILABILITY_WORDS[a]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div role="radiogroup" aria-label="Which of our products is it?" className="pr-choices">
            {choices.map((c) => (
              <label key={c.id} className={`pr-choice${productId === c.id ? ' on' : ''}`}>
                <input type="radio" name="pr-cap-product" checked={productId === c.id} onChange={() => setProductId(c.id)} />
                <span>{c.name}</span>
                {c.extra && <span className="pr-muted">{c.extra}</span>}
                {read.matchedProductId === c.id && <span className="pr-muted">matched before</span>}
              </label>
            ))}
            {choices.length === 0 && <p className="pr-muted">None of our products looks like this page.</p>}
          </div>
          <Field label="Not listed? Search our products" htmlFor="pr-cap-search">
            <Input id="pr-cap-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type part of the name" />
          </Field>
          {save.error && <Notice tone="error">{errorMessage(save.error)}</Notice>}
        </div>
      )}
    </Modal>
  )
}

/** A price read off the page by eye and typed in, with the page's link. */
function TypedPrice({ row, source, onClose, onSaved }: { row: PricingRow; source: PricingStoreSource; onClose: () => void; onSaved: (text: string) => void }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const cell = row.stores.find((c) => c.source === source)
  const [url, setUrl] = useState(cell?.match?.url ?? '')
  const [price, setPrice] = useState('')
  const [availability, setAvailability] = useState<PricingAvailability>('in_stock')
  const save = useMutation({
    mutationFn: () => {
      const cents = parseMoneyToCents(price)
      if (cents === null || cents <= 0) throw new Error('Type the price as dollars and cents, for example 149.95.')
      return api.post(orgApi(ws.org.slug, '/pricing/capture'), { productId: row.productId, url, priceCents: cents, availability, how: 'typed' })
    },
    onSuccess: () => {
      onSaved(`Saved the ${PRICING_SOURCE_LABEL[source]} price for ${row.name}.`)
      void qc.invalidateQueries({ queryKey: pricingKey(ws.org.slug) })
      onClose()
    }
  })
  return (
    <Modal
      title={`${PRICING_SOURCE_LABEL[source]} price for ${row.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!url || !price} loading={save.isPending} onClick={() => save.mutate()}>
            Save this price
          </Button>
        </>
      }
    >
      <Field label="Link to the product page" htmlFor="pr-typed-url" hint={`On ${PRICING_STORE_HOST[source]}`}>
        <Input id="pr-typed-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={`https://${PRICING_STORE_HOST[source]}/…`} />
      </Field>
      <div className="pr-capture-fields">
        <Field label="Price on the page" htmlFor="pr-typed-price">
          <Input id="pr-typed-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <Field label="On the page it is" htmlFor="pr-typed-av">
          <Select id="pr-typed-av" value={availability} onChange={(e) => setAvailability(e.target.value as PricingAvailability)}>
            {AVAILABILITY_CHOICES.map((a) => (
              <option key={a} value={a}>
                {AVAILABILITY_WORDS[a]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {save.error && <Notice tone="error">{errorMessage(save.error)}</Notice>}
    </Modal>
  )
}

/** Try the server's reader on one page, to see whether the store lets it in. */
function TestPage() {
  const ws = useWorkspace()
  const [url, setUrl] = useState('')
  const test = useMutation({
    mutationFn: () =>
      api.post<{ ok: boolean; priceCents: number | null; availability: PricingAvailability; title: string | null; error: string | null; matched: { name: string } | null }>(
        orgApi(ws.org.slug, '/pricing/store-test'),
        { url }
      )
  })
  return (
    <details className="pr-test">
      <summary>Test a page with the server&apos;s reader</summary>
      <div className="pr-test-row">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.dacardworld.com/…" aria-label="Page to test" />
        <Button size="sm" disabled={!url} loading={test.isPending} onClick={() => test.mutate()}>
          Test it
        </Button>
      </div>
      {test.error && <Notice tone="error">{errorMessage(test.error)}</Notice>}
      {test.data &&
        (test.data.ok ? (
          <Notice tone="success">
            Read {money(test.data.priceCents)} ({AVAILABILITY_WORDS[test.data.availability]}) from &ldquo;{test.data.title}&rdquo;
            {test.data.matched ? `, matched to ${test.data.matched.name}` : ', not matched to a product yet'}.
          </Notice>
        ) : (
          <Notice tone="warning">{test.data.error}</Notice>
        ))}
    </details>
  )
}
