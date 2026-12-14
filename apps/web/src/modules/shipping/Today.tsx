import { useState } from 'react'
import { Badge, Button, Card, CenterLoader, Empty, Input, Modal, Notice } from '@cfo/ui'
import { SHIP_BREAK_STATUS_LABELS, SHIP_STAGE_LABELS, SHIP_STAGES, type ShipBreakSummary } from '@cfo/domain'
import { api } from '../../lib/api'
import { useEntitlements } from '../../lib/session'
import { SubLink } from '../kit'
import { ErrorLine, F, Progress, Tile, breakName, money, plural } from './common'
import { useShip, useShipWrite, type FloorResponse, type ShowSummary } from './data'

/**
 * Today: the floor at a glance. Which show everybody is working, how far each
 * one is, what is left to bag, pick and pack, and anything that needs a
 * person (a team sold twice, a flag from the slip reader, a package on hold).
 */
export function Today() {
  const floor = useShip<FloorResponse>('/floor', { refetchMs: 15_000 })
  const ent = useEntitlements()
  const [finishing, setFinishing] = useState<ShowSummary | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const activate = useShipWrite<string>((id, url) => api.post(url(`/shows/${id}/activate`)))
  const finish = useShipWrite<string, { label: string; snapshotName: string; packagesNotOut: number; next: { label: string } | null }>(
    (id, url) => api.post(url(`/shows/${id}/finish`)),
    (r) => {
      setFinishing(null)
      setDone(
        `${r.label} is finished and saved as the report “${r.snapshotName}”.${r.packagesNotOut ? ` ${plural(r.packagesNotOut, 'package was', 'packages were')} not yet with the carrier.` : ''}${r.next ? ` Next up: ${r.next.label}.` : ''}`
      )
    }
  )
  const [nightName, setNightName] = useState('')
  const [nightOpen, setNightOpen] = useState(false)
  const night = useShipWrite<string, { snapshotName: string }>(
    (name, url) => api.post(url('/finish-night'), { name: name || undefined }),
    (r) => {
      setNightOpen(false)
      setDone(`Tonight is saved as the report “${r.snapshotName}”. The slips have been cleared from storage.`)
    }
  )

  if (floor.isLoading) return <CenterLoader />
  if (floor.error || !floor.data) return <ErrorLine error={floor.error ?? new Error('Could not load the floor.')} />
  const f = floor.data
  const manage = f.can.manage

  if (!f.hasDataset) {
    return (
      <div className="stack">
        {done ? <Notice tone="success">{done}</Notice> : null}
        <Card>
          <Empty title="Nothing on the floor">
            <p>When a show's packing slips are uploaded, its breaks, buyers and packages appear here.</p>
            {manage ? (
              <SubLink to="slips" className="btn btn-primary">
                Upload packing slips
              </SubLink>
            ) : (
              <p className="muted">Ask whoever runs shipping to upload tonight's slips.</p>
            )}
          </Empty>
        </Card>
      </div>
    )
  }

  const active = f.shows.find((s) => s.id === f.activeShowId) ?? null
  const t = f.totals
  const shipped = (f.stageCounts.sent ?? 0) + (f.stageCounts.all_good ?? 0)
  const packed = t.packages - (f.stageCounts.to_pick ?? 0)

  return (
    <div className="stack">
      {done ? <Notice tone="success">{done}</Notice> : null}
      <ErrorLine error={activate.error ?? finish.error ?? night.error} />

      <Card title="Shows on the floor" actions={f.queueSentence ? <span className="muted small">{f.queueSentence}</span> : null}>
        <div className="ship-shows">
          {f.shows.map((s) => (
            <div key={s.id} className={`ship-show${s.id === f.activeShowId ? ' active' : ''}`} data-testid="show-row">
              <div className="ship-show-main">
                <div className="row wrap">
                  <strong>{s.label}</strong>
                  {s.id === f.activeShowId ? <Badge tone="brand">Being worked</Badge> : null}
                </div>
                <span className="muted small">
                  {plural(s.breaks, 'break')} · {s.breaksDone} off the bench · {s.packagesPacked}/{s.packages} packed · {s.packagesOut} with the carrier
                </span>
                <Progress done={s.packagesPacked} total={s.packages} label={`${s.label} packed`} />
              </div>
              {manage ? (
                <div className="row wrap ship-show-actions">
                  {s.id !== f.activeShowId ? (
                    <Button size="sm" loading={activate.isPending && activate.variables === s.id} onClick={() => activate.mutate(s.id)}>
                      Work this show
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => setFinishing(s)}>
                    Finish show
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </Card>

      <div className="ship-tiles">
        <Tile label="Packages" value={t.packages} sub={`${packed} packed · ${shipped} sent`} />
        <Tile label="Cards" value={t.cards} sub={t.cardsToBag ? `${t.cardsToBag} still to bag` : 'All bagged'} tone={t.cardsToBag ? undefined : 'good'} />
        {manage ? <Tile label="Card value" value={money(t.valueCents)} /> : null}
        <Tile label="On hold" value={t.onHold} sub={t.specialRequests ? plural(t.specialRequests, 'special request') : undefined} tone={t.onHold ? 'warn' : undefined} />
        <Tile label="Tracking numbers" value={`${t.withTracking}/${t.packages}`} />
        {t.looseCards ? <Tile label="Loose cards" value={`${t.looseBagged}/${t.looseCards}`} sub="bagged (giveaways, no break)" /> : null}
      </div>

      <Card title="Where the packages are">
        <div className="ship-stage-strip">
          {SHIP_STAGES.map((st) => (
            <div key={st} className={`ship-stage ship-stage-${st}`}>
              <span className="ship-stage-n">{f.stageCounts[st] ?? 0}</span>
              <span className="small">{SHIP_STAGE_LABELS[st]}</span>
            </div>
          ))}
        </div>
      </Card>

      {f.collisions.length ? (
        <Notice tone="warning">
          <strong>A team was sold twice.</strong>
          <ul className="plain-list">
            {f.collisions.map((c) => (
              <li key={`${c.breakId}-${c.teamName}`}>
                {breakName(c.breakLabel)}: {c.teamName} went to {c.handles.map((h) => `@${h}`).join(' and ')}
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {t.openWarnings ? (
        <Notice tone="warning">
          The slip reader raised {plural(t.openWarnings, 'flag')} to check against the paper. <SubLink to="slips">See the flags</SubLink>
        </Notice>
      ) : null}
      {ent.can('shipping.crewHandout') && t.unassignedBreaks && manage ? (
        <Notice tone="info">
          {plural(t.unassignedBreaks, 'break has', 'breaks have')} nobody handed it yet. <SubLink to="slips/crew">Hand out breaks</SubLink>
        </Notice>
      ) : null}

      <Card title={active ? `Breaks · ${active.label}` : 'Breaks'} actions={<SubLink to="orders">Open orders</SubLink>}>
        <BreakChips breaks={active ? f.breaks.filter((b) => b.showId === active.id) : f.breaks} />
      </Card>

      {manage && f.allPacked ? (
        <Card title="Every package is packed">
          <div className="row between wrap">
            <p className="muted">Save tonight as a report and clear the slip PDFs from storage. The packages stay on the floor until each show is finished.</p>
            <Button variant="primary" onClick={() => setNightOpen(true)}>
              Finish these orders
            </Button>
          </div>
        </Card>
      ) : null}

      {finishing ? (
        <Modal
          title={`Finish ${finishing.label}?`}
          onClose={() => setFinishing(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setFinishing(null)}>
                Cancel
              </Button>
              <Button variant="primary" loading={finish.isPending} onClick={() => finish.mutate(finishing.id)}>
                Finish and save the report
              </Button>
            </>
          }
        >
          <p>
            Its {plural(finishing.packages, 'package')} are saved as a report you can open from Reports, then the show leaves the floor with its slip and pack photos.
          </p>
          {finishing.packages - finishing.packagesOut > 0 ? (
            <Notice tone="warning">{plural(finishing.packages - finishing.packagesOut, 'package is', 'packages are')} not with the carrier yet.</Notice>
          ) : null}
          <ErrorLine error={finish.error} />
        </Modal>
      ) : null}
      {nightOpen ? (
        <Modal
          title="Finish these orders"
          onClose={() => setNightOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setNightOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" loading={night.isPending} onClick={() => night.mutate(nightName)}>
                Save the report
              </Button>
            </>
          }
        >
          <F label="Report name" hint="Leave blank to name it after tonight's shows.">
            <Input value={nightName} onChange={(e) => setNightName(e.target.value)} maxLength={200} />
          </F>
          <ErrorLine error={night.error} />
        </Modal>
      ) : null}
    </div>
  )
}

export function BreakChips({ breaks }: { breaks: ShipBreakSummary[] }) {
  if (!breaks.length) return <p className="muted">No breaks in this show; its cards are all loose (giveaways or orders outside a break).</p>
  return (
    <div className="ship-chips">
      {breaks.map((b) => (
        <SubLink key={b.id} to={`orders/break/${b.id}`} className={`ship-chip ship-chip-${b.ready ? 'ready' : b.status}`} data-testid="break-chip">
          <span className="ship-chip-head">
            <strong>{breakName(b.breakLabel)}</strong>
            {b.ready ? <Badge tone="success">Off the bench</Badge> : <Badge>{SHIP_BREAK_STATUS_LABELS[b.status]}</Badge>}
          </span>
          <span className="small muted">
            {b.baggedTeams}/{b.totalTeams} teams bagged · {plural(b.cards, 'card')}
          </span>
          <Progress done={b.baggedTeams} total={b.totalTeams} />
          {b.assignees.length ? <span className="small">{b.assignees.map((a) => a.name).join(', ')}</span> : null}
        </SubLink>
      ))}
    </div>
  )
}
