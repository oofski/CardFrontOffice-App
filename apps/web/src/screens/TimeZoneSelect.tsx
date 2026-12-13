import { COMMON_TIME_ZONES, isValidTimeZone } from '@cfo/domain'
import { Select } from '@cfo/ui'

/** The common zones, plus the current value and the browser's own if they are not in the list. */
export function TimeZoneSelect({ id, value, onChange, disabled }: { id?: string; value: string; onChange: (tz: string) => void; disabled?: boolean }) {
  let browser = ''
  try {
    browser = Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    browser = ''
  }
  const zones = [...new Set([value, ...(isValidTimeZone(browser) ? [browser] : []), ...COMMON_TIME_ZONES].filter(Boolean))]
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
      {zones.map((z) => (
        <option key={z} value={z}>
          {z.replace(/_/g, ' ')}
        </option>
      ))}
    </Select>
  )
}
