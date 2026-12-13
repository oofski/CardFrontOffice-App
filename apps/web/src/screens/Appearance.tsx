import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { THEME_KEYS, THEMES, type ThemeKey } from '@cfo/domain'
import { Notice } from '@cfo/ui'
import { api, errorMessage } from '../lib/api'
import { applyTheme, currentTheme } from '../lib/theme'

/**
 * My account → Appearance: pick a colour scheme. It changes on screen at once,
 * is saved to the account (so it follows the person to every device), and
 * only ever changes the accent: text, warnings and the support bar stay put.
 */
export function Appearance({ disabled }: { disabled?: boolean }) {
  const qc = useQueryClient()
  const [selected, setSelected] = useState<ThemeKey>(currentTheme())
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const choose = async (t: ThemeKey): Promise<void> => {
    const previous = selected
    setSelected(t)
    setSaved(false)
    setError(null)
    applyTheme(t)
    try {
      await api.patch('/api/me/preferences', { theme: t })
      await qc.invalidateQueries({ queryKey: ['me'] })
      setSaved(true)
    } catch (err) {
      applyTheme(previous)
      setSelected(previous)
      setError(errorMessage(err))
    }
  }

  return (
    <div className="stack">
      <p className="muted">Choose the colour you work in. Only you see it; everyone else keeps their own.</p>
      <div className="theme-grid" role="radiogroup" aria-label="Colour scheme">
        {THEME_KEYS.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={selected === k}
            className="theme-option"
            disabled={disabled}
            onClick={() => void choose(k)}
            data-testid={`theme-${k}`}
          >
            <span className="theme-swatch" style={{ background: THEMES[k].swatch }} aria-hidden />
            <span>{THEMES[k].label}</span>
            {selected === k ? <span className="tick" aria-hidden>✓</span> : null}
          </button>
        ))}
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {saved ? <span className="muted small" role="status">Saved to your account.</span> : null}
    </div>
  )
}
