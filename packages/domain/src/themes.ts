/**
 * COLOUR SCHEMES a person can choose (My account → Appearance).
 *
 * The default, "website", is the marketing website's palette
 * (cardfrontoffice.com): its green accent, ink and grey-green panels. The
 * others change ONLY the
 * accent ramp; text, surfaces, borders and the warning/danger/success colours
 * stay put, so every contrast pair in the stylesheet still holds. Each accent
 * was checked: white on its 500 is at least 5:1, and its 700 on its pale tint
 * at least 7:1.
 *
 * Orange and red are deliberately absent: orange is the support-access bar and
 * red is danger, and neither may ever look like ordinary chrome.
 *
 * The ramps themselves live in packages/ui/src/styles.css as
 * [data-theme="<key>"] blocks; tests/unit/themes.test.ts fails if a key here
 * has no block there.
 */
export const THEME_KEYS = ['website', 'blue', 'indigo', 'teal', 'violet', 'graphite'] as const
export type ThemeKey = (typeof THEME_KEYS)[number]
export const DEFAULT_THEME: ThemeKey = 'website'

export const THEMES: Record<ThemeKey, { key: ThemeKey; label: string; swatch: string }> = {
  website: { key: 'website', label: 'Website green', swatch: '#00854f' },
  blue: { key: 'blue', label: 'Blue', swatch: '#3358ff' },
  indigo: { key: 'indigo', label: 'Indigo', swatch: '#4f46e5' },
  teal: { key: 'teal', label: 'Teal', swatch: '#0f766e' },
  violet: { key: 'violet', label: 'Violet', swatch: '#7c3aed' },
  graphite: { key: 'graphite', label: 'Graphite', swatch: '#374151' }
}

export function isThemeKey(v: unknown): v is ThemeKey {
  return typeof v === 'string' && (THEME_KEYS as readonly string[]).includes(v)
}
