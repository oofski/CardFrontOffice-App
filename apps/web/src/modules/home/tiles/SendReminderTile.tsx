import { useState, type FormEvent } from 'react'
import { Button, Checkbox, Notice, Textarea } from '@cfo/ui'
import { HOME_REMINDER_MAX_LENGTH } from '@cfo/domain'
import { errorMessage } from '../../../lib/api'
import { homeApi, useHomeWrite } from '../api'
import { TileFrame } from './Frame'

/**
 * SEND A REMINDER: anybody may, and it lands in the inbox of the people who
 * read it (home.inbox). Ported from RM's staff board. Urgent ones go to the top
 * of the inbox.
 */
export function SendReminderTile() {
  const [body, setBody] = useState('')
  const [urgent, setUrgent] = useState(false)
  const [sent, setSent] = useState(false)
  const send = useHomeWrite(homeApi.sendReminder, () => {
    setBody('')
    setUrgent(false)
    setSent(true)
  })
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (!body.trim()) return
    setSent(false)
    send.mutate({ body: body.trim(), urgent })
  }
  return (
    <TileFrame title="Send a reminder" testId="tile-send-reminder">
      <form className="stack tight home-pad" onSubmit={submit}>
        <p className="muted small">Out of mailers, a customer to call back, a box that came in damaged: it goes to the people who look after the inbox.</p>
        {send.isError ? <Notice tone="error">{errorMessage(send.error)}</Notice> : null}
        {sent ? <Notice tone="success">Sent.</Notice> : null}
        <label htmlFor="send-reminder" className="sr-only">
          Reminder
        </label>
        <Textarea id="send-reminder" rows={3} value={body} maxLength={HOME_REMINDER_MAX_LENGTH} placeholder="What should they know?" onChange={(e) => setBody(e.target.value)} />
        <div className="row between wrap">
          <Checkbox label="Urgent" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
          <Button type="submit" variant="primary" loading={send.isPending} disabled={!body.trim()}>
            Send reminder
          </Button>
        </div>
      </form>
    </TileFrame>
  )
}
