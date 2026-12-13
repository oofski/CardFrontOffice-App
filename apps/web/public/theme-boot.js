// Applies the person's colour scheme before the first paint, so the page never
// flashes the default accent. The saved choice lives on their account; this
// is the last value this browser saw (lib/theme.ts keeps it in step).
try {
  var t = localStorage.getItem('cfo.theme')
  if (t && t !== 'website' && /^[a-z]+$/.test(t)) document.documentElement.dataset.theme = t
} catch {
  /* storage blocked: the default scheme it is */
}
