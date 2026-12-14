/**
 * WHO DID WHAT, IN PLAIN WORDS.
 *
 * Every write in a workspace is already in the audit log (ctx.audit), keyed by
 * an action like 'note.update' or 'inventory.product.create'. RM's History tab
 * read the records the app already kept rather than keeping a second copy, and
 * this does the same: these functions only turn a stored line into a sentence.
 *
 * A module that writes a new action gets readable words for free (the generic
 * fallback reads 'inventory.product.create' as "Product added"); a module that
 * wants better words adds them to HISTORY_ACTION_WORDS.
 */

/** Hand-written words for actions whose generic reading would be clumsy. */
export const HISTORY_ACTION_WORDS: Record<string, string> = {
  'workspace.create': 'Created the workspace',
  'workspace.update': 'Changed the workspace details',
  'workspace.logo.update': 'Uploaded a new logo',
  'workspace.logo.remove': 'Removed the logo',
  'workspace.support_access.update': 'Changed the support access setting',
  'invitation.create': 'Invited someone',
  'invitation.accept': 'Accepted an invitation and joined',
  'invitation.cancel': 'Cancelled an invitation',
  'member.role.update': 'Changed someone’s role',
  'member.remove': 'Removed someone from the workspace',
  'support.start': 'Card Front Office support opened the workspace',
  'support.end': 'Card Front Office support left the workspace',
  'support.expire': 'A support visit timed out',
  'note.create': 'Wrote a note',
  'note.update': 'Edited a note',
  'note.delete': 'Deleted a note',
  'home.reminder.create': 'Sent a reminder',
  'home.reminder.done': 'Ticked off a reminder',
  'home.reminder.reopen': 'Put a reminder back on the list',
  'home.reminder.delete': 'Deleted a reminder',
  'home.todo.create': 'Added a to-do',
  'home.todo.update': 'Changed a to-do',
  'home.todo.done': 'Ticked off a to-do',
  'home.todo.reopen': 'Un-ticked a to-do',
  'home.todo.delete': 'Deleted a to-do',
  'home.todo.clear_done': 'Cleared the ticked to-dos',
  'home.recurring.create': 'Set up a repeating job',
  'home.recurring.update': 'Changed a repeating job',
  'home.recurring.done': 'Ticked off a repeating job',
  'home.recurring.undo': 'Undid a tick on a repeating job',
  'home.recurring.delete': 'Deleted a repeating job',
  'home.brief.close': 'Closed the morning brief'
}

/**
 * The areas a line can be narrowed to: the first part of its action. Module
 * keys use their sidebar names (MODULES in @cfo/entitlements); the rest are the
 * workspace's own settings.
 */
export const HISTORY_AREA_LABELS: Record<string, string> = {
  workspace: 'Settings',
  invitation: 'People & access',
  member: 'People & access',
  support: 'Support visits',
  note: 'Notes',
  home: 'Home',
  streaming: 'Streaming',
  shipping: 'Shipping',
  contacts: 'Contacts',
  inventory: 'Inventory',
  purchasing: 'Purchase orders',
  sales: 'Sales orders',
  quickbooks: 'QuickBooks',
  finance: 'Finance',
  team: 'Selling desk',
  people: 'People',
  supplierShops: 'Supplier shops',
  corrections: 'Corrections',
  website: 'Website',
  pricing: 'Pricing'
}

/** The area key for an action. Several actions share one ('invitation' and 'member' are both access). */
export function historyAreaOf(action: string): string {
  const head = String(action ?? '').split('.')[0] ?? ''
  if (head === 'invitation' || head === 'member') return 'access'
  return head
}

/** The words for an area key. */
export function historyAreaLabel(area: string): string {
  if (area === 'access') return 'People & access'
  return HISTORY_AREA_LABELS[area] ?? capitalise(area.replace(/[_-]/g, ' '))
}

/** The action prefixes an area filter matches, for the query (LIKE 'x.%'). */
export function historyAreaPrefixes(area: string): string[] {
  if (area === 'access') return ['invitation', 'member']
  return [area]
}

const VERB_WORDS: Record<string, string> = {
  create: 'added',
  add: 'added',
  update: 'changed',
  edit: 'changed',
  delete: 'deleted',
  remove: 'removed',
  done: 'ticked off',
  reopen: 'reopened',
  undo: 'undone',
  close: 'closed',
  cancel: 'cancelled',
  void: 'voided',
  receive: 'received',
  pay: 'paid',
  ship: 'shipped',
  pack: 'packed',
  import: 'imported',
  approve: 'approved',
  deny: 'denied',
  move: 'moved',
  archive: 'archived',
  restore: 'restored',
  start: 'started',
  end: 'ended',
  send: 'sent',
  upload: 'uploaded'
}

function capitalise(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s
}

/** camelCase / snake_case to plain lower-case words. */
export function historyHumanise(key: string): string {
  return String(key ?? '')
    .replace(/Cents$/, '')
    .replace(/UserId$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.-]+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * The headline for an action: hand-written words when there are some,
 * otherwise "<Thing> <verb>" from its parts ('sales.order.void' -> "Order voided").
 */
export function historyActionWords(action: string): string {
  const known = HISTORY_ACTION_WORDS[action]
  if (known) return known
  const parts = String(action ?? '').split('.').filter(Boolean)
  if (parts.length === 0) return 'Changed something'
  const verb = parts[parts.length - 1]!
  const thingParts = parts.length > 2 ? parts.slice(1, -1) : parts.length === 2 ? [parts[0]!] : []
  const thing = historyHumanise(thingParts.join(' '))
  const done = VERB_WORDS[verb] ?? historyHumanise(verb)
  if (!thing) return capitalise(done)
  return capitalise(`${thing} ${done}`)
}

/** One field that changed between before and after. */
export interface HistoryChange {
  field: string
  label: string
  from: string | null
  to: string | null
}

/** Fields never worth a line: identifiers and bookkeeping. */
const SKIP_FIELDS = new Set(['id', 'orgId', 'org_id', 'createdAt', 'updatedAt', 'created_at', 'updated_at', 'createdBy', 'userId', 'logoKey', 'bytes'])

/** A stored value as a short string: money from *Cents fields as dollars, booleans as yes/no. */
export function historyValueText(field: string, value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value === 'number' && /Cents$|_cents$/.test(field)) {
    const neg = value < 0
    const abs = Math.abs(Math.trunc(value))
    const dollars = Math.floor(abs / 100).toLocaleString('en-US')
    return `${neg ? '-' : ''}$${dollars}.${String(abs % 100).padStart(2, '0')}`
  }
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return value.length > 140 ? `${value.slice(0, 137)}…` : value
  if (Array.isArray(value)) return value.length ? value.map((v) => historyValueText(field, v) ?? '—').join(', ') : null
  return null
}

/** A field holding a person (assigneeUserId): shown as their name, never the id. */
export function historyIsPersonField(field: string): boolean {
  return /UserId$|_user_id$/.test(field)
}

/** Any other id (productId, orderId): not readable, so not a line of its own. */
function isOtherIdField(field: string): boolean {
  return !historyIsPersonField(field) && /(?:Id|_id)$/.test(field)
}

/**
 * What changed, field by field. On a create only `after` is set; on a delete only
 * `before`. Nested objects are skipped: a line is a sentence, not a diff tool.
 * `names` turns the people in person fields into names; one it does not know
 * reads as "Someone no longer here".
 */
export function historyChanges(before: unknown, after: unknown, names: ReadonlyMap<string, string> = new Map()): HistoryChange[] {
  const b = isPlainObject(before) ? before : {}
  const a = isPlainObject(after) ? after : {}
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])]
  const out: HistoryChange[] = []
  const text = (k: string, v: unknown): string | null => {
    if (historyIsPersonField(k) && typeof v === 'string' && v) return names.get(v) ?? 'Someone no longer here'
    return historyValueText(k, v)
  }
  for (const k of keys) {
    if (SKIP_FIELDS.has(k) || isOtherIdField(k)) continue
    const bv = b[k]
    const av = a[k]
    if (isPlainObject(bv) || isPlainObject(av)) continue
    const from = k in b ? text(k, bv) : null
    const to = k in a ? text(k, av) : null
    if (k in b && k in a && from === to) continue
    if (from === null && to === null) continue
    out.push({ field: k, label: capitalise(historyHumanise(k)), from, to })
  }
  return out
}

/** The people named in person fields of a line, for looking up their names. */
export function historyPersonIds(...values: unknown[]): string[] {
  const out = new Set<string>()
  for (const v of values) {
    if (!isPlainObject(v)) continue
    for (const [k, x] of Object.entries(v)) if (historyIsPersonField(k) && typeof x === 'string' && x) out.add(x)
  }
  return [...out]
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * A short name for the record a line is about, from what was written with it:
 * a label (N-1001), a number, a name or title, an email, or the start of a body.
 */
export function historyRecordLabel(entity: string, before: unknown, after: unknown): string | null {
  const src = { ...(isPlainObject(before) ? before : {}), ...(isPlainObject(after) ? after : {}) }
  const pick = (k: string): string | null => (typeof src[k] === 'string' && (src[k] as string).trim() ? (src[k] as string).trim() : null)
  const label = pick('label') ?? pick('title') ?? pick('name') ?? pick('email')
  if (label) return label.length > 60 ? `${label.slice(0, 57)}…` : label
  if (typeof src.number === 'number' && entity === 'note') return `N-${src.number}`
  if (typeof src.number === 'number') return `#${src.number}`
  const body = pick('body')
  if (body) return body.length > 60 ? `${body.slice(0, 57)}…` : body
  return null
}

/** The words for an entity name: 'home_todo' -> "to-do", 'note' -> "note". */
const ENTITY_WORDS: Record<string, string> = {
  organization: 'workspace',
  member: 'member',
  invitation: 'invitation',
  support_session: 'support visit',
  note: 'note',
  home_reminder: 'reminder',
  home_todo: 'to-do',
  home_recurring_task: 'repeating job',
  home_brief: 'morning brief'
}

export function historyEntityWords(entity: string): string {
  return ENTITY_WORDS[entity] ?? historyHumanise(entity)
}

/** Lines whose details must not be shown to the workspace (written by Card Front Office staff). */
export function historyHidesDetails(action: string): boolean {
  return action.startsWith('support.')
}

/** Never shown to a workspace at all: console actions (CLAUDE.md rule 4) and platform operations. */
export function historyIsHidden(action: string): boolean {
  return action.startsWith('admin.') || action.startsWith('platform.')
}
