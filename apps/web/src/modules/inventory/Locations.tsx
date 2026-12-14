import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Badge, Button, Card, CenterLoader, Field, Input, Modal, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { money, useInv, useInvAccess, useInvRefresh, useLocations } from './shared'
import type { LocationRow } from './types'

/** Where stock sits. The pinned one is where new stock goes unless somebody picks another. Retired, never deleted. */
export function Locations() {
  const { url } = useInv()
  const access = useInvAccess()
  const refresh = useInvRefresh()
  const list = useLocations()
  const [name, setName] = useState('')
  const [renaming, setRenaming] = useState<LocationRow | null>(null)
  const [newName, setNewName] = useState('')
  const add = useMutation({
    mutationFn: () => api.post(url('/locations'), { name: name.trim() }),
    onSuccess: () => {
      setName('')
      void refresh()
    }
  })
  const patch = useMutation({
    mutationFn: (a: { id: string; body: Record<string, unknown> }) => api.patch(url(`/locations/${a.id}`), a.body),
    onSuccess: () => {
      setRenaming(null)
      void refresh()
    }
  })
  if (list.isLoading) return <CenterLoader />
  if (list.isError || !list.data) return <Notice tone="error">{errorMessage(list.error)}</Notice>
  const { locations, limit, active } = list.data
  const full = limit !== null && active >= limit
  return (
    <div className="stack">
      {access.manage && access.locations ? (
        <Card>
          <form
            className="row wrap"
            onSubmit={(e) => {
              e.preventDefault()
              if (name.trim()) add.mutate()
            }}
          >
            <div className="grow">
              <Field label="New location" htmlFor="inv-loc-name" hint={limit !== null ? `${active} of ${limit} on this plan.` : undefined}>
                <Input id="inv-loc-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Back room, show case, warehouse…" disabled={full} />
              </Field>
            </div>
            <Button type="submit" variant="primary" loading={add.isPending} disabled={!name.trim() || full}>
              Add location
            </Button>
          </form>
          {add.isError ? <Notice tone="error">{errorMessage(add.error)}</Notice> : null}
          {full ? <Notice tone="info">This plan has room for {limit} locations. Retire one, or upgrade, to add another.</Notice> : null}
        </Card>
      ) : null}
      {patch.isError && !renaming ? <Notice tone="error">{errorMessage(patch.error)}</Notice> : null}
      <Card flush>
        <table className="table inv-cards" data-testid="locations-table">
          <thead>
            <tr>
              <th>Location</th>
              <th className="inv-num">Products</th>
              <th className="inv-num">Units</th>
              {access.costs ? <th className="inv-num">At cost</th> : null}
              {access.manage ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {locations.map((l) => (
              <tr key={l.id} className={l.retired ? 'dim' : ''}>
                <td>
                  <strong>{l.name}</strong> {l.pinned ? <Badge tone="brand">Default</Badge> : null} {l.retired ? <Badge>Retired</Badge> : null}
                </td>
                <td className="inv-num" data-label="Products">
                  {l.products ?? 0}
                </td>
                <td className="inv-num" data-label="Units">
                  {(l.units ?? 0).toLocaleString('en-US')}
                </td>
                {access.costs ? (
                  <td className="inv-num" data-label="At cost">
                    {money(l.valueCents)}
                  </td>
                ) : null}
                {access.manage ? (
                  <td className="inv-cell-action nowrap" style={{ textAlign: 'right' }}>
                    <Button size="sm" variant="ghost" onClick={() => { setRenaming(l); setNewName(l.name) }}>
                      Rename
                    </Button>
                    {!l.pinned && !l.retired ? (
                      <Button size="sm" variant="ghost" onClick={() => patch.mutate({ id: l.id, body: { pinned: true } })}>
                        Make default
                      </Button>
                    ) : null}
                    {access.locations ? (
                      <Button size="sm" variant="ghost" onClick={() => patch.mutate({ id: l.id, body: { retired: !l.retired } })}>
                        {l.retired ? 'Bring back' : 'Retire'}
                      </Button>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {renaming ? (
        <Modal
          title={`Rename ${renaming.name}`}
          onClose={() => setRenaming(null)}
          footer={
            <>
              <Button onClick={() => setRenaming(null)}>Cancel</Button>
              <Button variant="primary" disabled={!newName.trim()} loading={patch.isPending} onClick={() => patch.mutate({ id: renaming.id, body: { name: newName.trim() } })}>
                Save
              </Button>
            </>
          }
        >
          {patch.isError ? <Notice tone="error">{errorMessage(patch.error)}</Notice> : null}
          <Field label="Name" htmlFor="inv-loc-rename">
            <Input id="inv-loc-rename" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} />
          </Field>
        </Modal>
      ) : null}
    </div>
  )
}
