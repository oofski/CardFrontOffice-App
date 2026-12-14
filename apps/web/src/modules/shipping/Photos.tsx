import { useRef, useState } from 'react'
import { Button, Notice } from '@cfo/ui'
import { SHIP_PHOTO_MAX_BYTES, SHIP_PHOTO_STEPS, SHIP_PHOTO_TYPES, type ShipPhotoKind } from '@cfo/domain'
import { api } from '../../lib/api'
import { usePermission } from '../../lib/session'
import { ErrorLine } from './common'
import { useShip, useShipWrite, type Photo } from './data'

/**
 * Pack photos for one package: what went in (products) and the open box.
 * Taken with the phone's camera or chosen from files; each one is stored under
 * the workspace's own folder and shown through a link that expires.
 */
export function PackPhotos({ shipmentId, required }: { shipmentId: string; required: boolean }) {
  const canPack = usePermission('shipping.pack')
  const q = useShip<{ photos: Photo[]; photoOverride: string | null }>(`/orders/${shipmentId}/photos`)
  const [tooBig, setTooBig] = useState<string | null>(null)
  const upload = useShipWrite<{ kind: ShipPhotoKind; file: File }>(({ kind, file }, url) => {
    const fd = new FormData()
    fd.append('kind', kind)
    fd.append('file', file, file.name || `${kind}.jpg`)
    return api.post(url(`/orders/${shipmentId}/photos`), fd)
  })
  const remove = useShipWrite<string>((id, url) => api.del(url(`/photos/${id}`)))
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})

  const photos = q.data?.photos ?? []
  const pick = (kind: ShipPhotoKind, files: FileList | null) => {
    setTooBig(null)
    const file = files?.[0]
    if (!file) return
    if (file.size > SHIP_PHOTO_MAX_BYTES) {
      setTooBig('That photo is larger than 5 MB. Take it again at a lower size.')
      return
    }
    upload.mutate({ kind, file })
  }

  return (
    <div className="stack tight" data-testid="pack-photos">
      {required ? <p className="small muted">Photos are required before this package can be marked packed.</p> : null}
      {q.data?.photoOverride ? (
        <Notice tone="warning">Packed without photos: {q.data.photoOverride}</Notice>
      ) : null}
      {SHIP_PHOTO_STEPS.map((step) => {
        const mine = photos.filter((p) => p.kind === step.kind)
        return (
          <div key={step.kind} className="ship-photo-step">
            <div className="row between wrap">
              <strong>
                {step.label} <span className="muted small">({mine.length})</span>
              </strong>
              {canPack ? (
                <>
                  <input
                    ref={(el) => {
                      inputs.current[step.kind] = el
                    }}
                    type="file"
                    accept={SHIP_PHOTO_TYPES.join(',')}
                    capture="environment"
                    className="sr-only"
                    aria-label={`Add a ${step.label.toLowerCase()} photo`}
                    data-testid={`photo-input-${step.kind}`}
                    onChange={(e) => {
                      pick(step.kind, e.target.files)
                      e.target.value = ''
                    }}
                  />
                  <Button size="sm" loading={upload.isPending && upload.variables?.kind === step.kind} onClick={() => inputs.current[step.kind]?.click()}>
                    Add photo
                  </Button>
                </>
              ) : null}
            </div>
            <p className="small muted">{step.ask}</p>
            {mine.length ? (
              <div className="ship-photo-grid">
                {mine.map((p) => (
                  <figure key={p.id} className="ship-photo">
                    <a href={p.url} target="_blank" rel="noreferrer">
                      <img src={p.url} alt={`${step.label} photo`} loading="lazy" />
                    </a>
                    {canPack ? (
                      <button type="button" className="ship-photo-x" aria-label="Remove this photo" disabled={remove.isPending} onClick={() => remove.mutate(p.id)}>
                        ×
                      </button>
                    ) : null}
                  </figure>
                ))}
              </div>
            ) : null}
          </div>
        )
      })}
      {tooBig ? <Notice tone="error">{tooBig}</Notice> : null}
      <ErrorLine error={upload.error ?? remove.error ?? q.error} />
    </div>
  )
}
