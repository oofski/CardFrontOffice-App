import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME, THEME_KEYS, THEMES } from '../../packages/domain/src/themes'

const css = readFileSync(new URL('../../packages/ui/src/styles.css', import.meta.url), 'utf8')

function lum(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]
  return (x + 0.05) / (y + 0.05)
}

/** The accent ramp a scheme defines: :root for the default, its [data-theme] block for the rest. */
function ramp(key: string): Record<string, string> {
  const block = key === DEFAULT_THEME ? css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {'))) : css.match(new RegExp(`\\[data-theme='${key}'\\] \\{([^}]*)\\}`))?.[1]
  if (!block) return {}
  const out: Record<string, string> = {}
  for (const m of block.matchAll(/--(brand-[\w-]+):\s*(#[0-9a-f]{6})/gi)) out[m[1]!] = m[2]!.toLowerCase()
  return out
}

describe('colour schemes', () => {
  it('every scheme a person can pick has a full accent ramp in the stylesheet', () => {
    for (const k of THEME_KEYS) {
      const r = ramp(k)
      for (const step of ['brand-900', 'brand-800', 'brand-700', 'brand-600', 'brand-500', 'brand-400', 'brand-300', 'brand-soft', 'brand-soft-2', 'brand-50']) {
        expect(r[step], `${k} is missing --${step}`).toMatch(/^#[0-9a-f]{6}$/)
      }
      expect(r['brand-500']).toBe(THEMES[k].swatch.toLowerCase())
    }
  })

  it('keeps words readable in every scheme', () => {
    for (const k of THEME_KEYS) {
      const r = ramp(k)
      // White on a primary button, and accent words on the pale tint (active nav, badges).
      expect(contrast('#ffffff', r['brand-500']!), `${k}: white on 500`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(r['brand-700']!, r['brand-soft']!), `${k}: 700 on soft`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(r['brand-600']!, '#ffffff'), `${k}: links`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('the default is the website palette', () => {
    expect(DEFAULT_THEME).toBe('website')
    expect(ramp('website')['brand-500']).toBe('#00854f')
  })
})
