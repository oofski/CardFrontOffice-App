import { DEFAULT_THEME, isThemeKey, type ThemeKey } from '@cfo/domain'

/**
 * The colour scheme on screen. The choice is saved on the person's account
 * (PATCH /api/me/preferences) and mirrored in localStorage so the next page
 * load paints in it from the first frame (public/theme-boot.js).
 */
const KEY = 'cfo.theme'

export function applyTheme(theme: string | null | undefined): ThemeKey {
  const t: ThemeKey = isThemeKey(theme) ? theme : DEFAULT_THEME
  const root = document.documentElement
  if (t === DEFAULT_THEME) delete root.dataset.theme
  else root.dataset.theme = t
  try {
    localStorage.setItem(KEY, t)
  } catch {
    /* storage blocked: the scheme still applies for this page */
  }
  return t
}

export function currentTheme(): ThemeKey {
  const t = document.documentElement.dataset.theme
  return isThemeKey(t) ? t : DEFAULT_THEME
}
