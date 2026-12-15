import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, CenterLoader, Field, Input, Notice, Textarea } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { useWorkspace } from '../../lib/session'
import { salesApi, type SalesSettings } from './api'

/** What the invoice and the reminder say about paying, and the card fee. */
export function SalesSettingsScreen() {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const slug = ws.org.slug
  const settings = useQuery({ queryKey: ['sales', slug, 'settings'], queryFn: () => api.get<SalesSettings>(salesApi(slug, '/settings')) })
  const [instructions, setInstructions] = useState('')
  const [fee, setFee] = useState('3.0')
  const [loaded, setLoaded] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!settings.data || loaded) return
    setLoaded(true)
    setInstructions(settings.data.paymentInstructions ?? '')
    setFee((settings.data.cardFeeBp / 100).toFixed(1))
  }, [settings.data, loaded])

  if (settings.isLoading) return <CenterLoader />
  if (settings.error) return <Notice tone="error">{errorMessage(settings.error)}</Notice>

  const save = async () => {
    setMsg(null)
    const m = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(fee.trim())
    if (!m) return setMsg({ tone: 'error', text: 'The card fee is a percentage, like 3 or 2.9.' })
    const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
    setSaving(true)
    try {
      await api.put(salesApi(slug, '/settings'), { paymentInstructions: instructions || null, cardFeeBp: bp })
      await qc.invalidateQueries({ queryKey: ['sales', slug] })
      setMsg({ tone: 'success', text: 'Saved.' })
    } catch (e) {
      setMsg({ tone: 'error', text: errorMessage(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card title="Sales settings">
      <div className="stack so-settings">
        <Field label="How to pay you" htmlFor="so-instructions" hint="Printed on every invoice and put in payment reminders.">
          <Textarea id="so-instructions" rows={4} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Pay by bank transfer to Demo Breaks, account ending 0000." />
        </Field>
        <Field label="Card fee (%)" htmlFor="so-fee" hint="Added to an order when the buyer may pay by card.">
          <Input id="so-fee" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} />
        </Field>
        {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}
        <div>
          <Button variant="primary" onClick={() => void save()} loading={saving}>
            Save
          </Button>
        </div>
      </div>
    </Card>
  )
}
