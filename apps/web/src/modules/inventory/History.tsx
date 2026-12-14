import { useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { INV_TXN_LABELS } from '@cfo/domain'
import { Button, Card, CenterLoader, Empty, Input, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { TxnTable, useInv, useInvRefresh, useLocations } from './shared'
import type { TxnRow } from './types'

/** Stock movements: the whole ledger, newest first, filtered by product words, kind and location. */
export function History() {
  const { url, key } = useInv()
  const refresh = useInvRefresh()
  const locations = useLocations()
  const [q, setQ] = useState('')
  const [type, setType] = useState('')
  const [locationId, setLocationId] = useState('')
  const params = new URLSearchParams({ limit: '100' })
  if (q) params.set('q', q)
  if (type) params.set('type', type)
  if (locationId) params.set('locationId', locationId)
  const list = useInfiniteQuery({
    queryKey: key('history', params.toString()),
    initialPageParam: '',
    queryFn: ({ pageParam }) => api.get<{ transactions: TxnRow[]; next: string | null }>(url(`/transactions?${params.toString()}${pageParam ? `&before=${pageParam}` : ''}`)),
    getNextPageParam: (last) => last.next ?? undefined
  })
  const rows = list.data?.pages.flatMap((p) => p.transactions) ?? []
  return (
    <div className="stack">
      <div className="inv-toolbar">
        <div className="inv-grow">
          <Input type="search" aria-label="Search movements" placeholder="Search by product or reason…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select aria-label="Kind" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Every kind</option>
          {Object.entries(INV_TXN_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
        {(locations.data?.locations.length ?? 0) > 1 ? (
          <Select aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">Every location</option>
            {(locations.data?.locations ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        ) : null}
      </div>
      <Card flush>
        {list.isLoading ? (
          <CenterLoader />
        ) : list.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(list.error)}</Notice>
          </div>
        ) : !rows.length ? (
          <Empty title="No movements" />
        ) : (
          <div className="table-scroll">
            <TxnTable rows={rows} onChanged={() => void refresh()} />
          </div>
        )}
      </Card>
      {list.hasNextPage ? (
        <div>
          <Button loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            Show older
          </Button>
        </div>
      ) : null}
    </div>
  )
}
