import { createHash } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { whatnotFeePeriods, whatnotLedgerImports, whatnotLedgerQuarantine, whatnotLedgerRowImports, whatnotLedgerRows, whatnotLedgerTrash, whatnotStatements } from '@cfo/db'
import {
  businessDateOf,
  isBusinessDate,
  newId,
  streamAttributeRow,
  streamBucketDef,
  streamDayFigures,
  streamDescribeImports,
  streamEffectiveFeeRates,
  streamEmptyImportStats,
  streamImportWarnings,
  streamLedgerFingerprintSource,
  streamLedgerStatementFigures,
  streamOverlappingFeePeriod,
  streamParseLedgerCsv,
  streamScopeForBucket,
  streamStageLedgerRows,
  streamValidateFeePeriod,
  STREAM_LEDGER_BUCKETS,
  STREAM_LEDGER_CLASSIFIER_VERSION,
  STREAM_RATE_SCOPES,
  type StreamWindow
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict, HttpError, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { orgKey } from '../../storage'
import type { ModuleDeps } from '..'
import { iso, loadFeePeriods, loadWindows, reattribute, unattributed } from './common'

/**
 * THE WHATNOT LEDGER: uploading Whatnot's CSV, what each upload brought in
 * (warnings, unreadable lines), deleting an upload to the trash and restoring
 * it, re-filing rows after shows change, the fee rates in force, and the
 * statements typed in to check the ledger against. See LEDGER.md.
 */

const F = 'streaming.whatnotLedger' as const
export const LEDGER_MAX_BYTES = 15 * 1024 * 1024
const CHUNK = 500

const fingerprint = (source: string): string => createHash('sha256').update(source).digest('hex')

type ImportRow = typeof whatnotLedgerImports.$inferSelect
type LedgerRow = typeof whatnotLedgerRows.$inferSelect

function importView(i: ImportRow) {
  return {
    id: i.id,
    filename: i.filename,
    rowsParsed: i.rowsParsed,
    rowsImported: i.rowsImported,
    rowsDuplicate: i.rowsDuplicate,
    rowsRepaired: i.rowsRepaired,
    rowsQuarantined: i.rowsQuarantined,
    firstOccurredAt: iso(i.firstOccurredAt),
    lastOccurredAt: iso(i.lastOccurredAt),
    warnings: (i.warnings as string[]) ?? [],
    hasFile: !!i.fileKey,
    fileBytes: i.fileBytes,
    uploads: i.uploads,
    createdByName: i.createdByName,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString()
  }
}

const rowView = (r: LedgerRow) => ({
  id: r.id,
  occurredAt: r.occurredAt.toISOString(),
  amountCents: r.amountCents,
  listingId: r.listingId,
  orderId: r.orderId,
  message: r.message,
  txnType: r.txnType,
  bucket: r.bucket,
  bucketLabel: streamBucketDef(r.bucket).label,
  sessionId: r.sessionId,
  streamDate: r.streamDate,
  attribution: r.attribution,
  breakNumber: r.breakNumber,
  repaired: r.repaired
})

async function requireImport(ctx: OrgCtx, id: string): Promise<ImportRow> {
  const [row] = await ctx.tx.select().from(whatnotLedgerImports).where(eq(whatnotLedgerImports.id, uuidOrNil(id)))
  if (!row) throw notFound('That upload')
  return row
}

type Upload = { body: Buffer; filename: string } | { error: HttpError }

async function readUpload(req: FastifyRequest): Promise<Upload> {
  try {
    if (!req.isMultipart()) return { error: badRequest('Choose the ledger CSV to upload.', 'no_file') }
    const file = await req.file({ limits: { fileSize: LEDGER_MAX_BYTES, files: 1 } })
    if (!file) return { error: badRequest('Choose the ledger CSV to upload.', 'no_file') }
    const body = await file.toBuffer()
    if (file.file.truncated) return { error: badRequest('That file is over 15 MB. Upload one week or month at a time.', 'file_too_large') }
    const filename = (file.filename || 'ledger.csv').replace(/[\r\n]/g, ' ').slice(0, 200)
    return { body, filename }
  } catch {
    return { error: badRequest('That file is over 15 MB. Upload one week or month at a time.', 'file_too_large') }
  }
}

/** Bring one ledger file in. Overlapping files are safe: a row already held is recognised by its fingerprint. */
async function importLedger(ctx: OrgCtx, deps: ModuleDeps, filename: string, body: Buffer) {
  const tz = ctx.org.timeZone
  const text = body.toString('utf8')
  const parsed = streamParseLedgerCsv(text)
  if (parsed.headerError) throw badRequest(parsed.headerError, 'not_a_ledger')
  const staged = streamStageLedgerRows(parsed, tz)
  const quarantine = [...parsed.quarantine, ...staged.quarantine].sort((a, b) => a.lineNumber - b.lineNumber)
  if (!staged.rows.length && !quarantine.length) throw badRequest('That file has the right columns but no rows.', 'empty_ledger')

  const [prior] = await ctx.tx.select().from(whatnotLedgerImports).where(sql`lower(${whatnotLedgerImports.filename}) = lower(${filename})`).limit(1)
  const importId = prior?.id ?? newId()
  const windows = await loadWindows(ctx.tx)
  const byId = new Map<string, StreamWindow>(windows.map((w) => [w.id, w]))

  // One fingerprint per row; a row repeated inside the same file counts once.
  const seen = new Set<string>()
  const unique: Array<(typeof staged.rows)[number] & { fp: string }> = []
  for (const r of staged.rows) {
    const fp = fingerprint(streamLedgerFingerprintSource(r.occurredAt, r.amountCents, r.listingId, r.orderId, r.message, r.txnType, tz))
    if (seen.has(fp)) continue
    seen.add(fp)
    unique.push({ ...r, fp })
  }
  const held = new Map<string, string>()
  for (let i = 0; i < unique.length; i += 1000) {
    const fps = unique.slice(i, i + 1000).map((u) => u.fp)
    const rows = await ctx.tx.select({ id: whatnotLedgerRows.id, fp: whatnotLedgerRows.fingerprint }).from(whatnotLedgerRows).where(inArray(whatnotLedgerRows.fingerprint, fps))
    for (const r of rows) held.set(r.fp, r.id)
  }

  const stats = streamEmptyImportStats()
  const fresh: Array<typeof whatnotLedgerRows.$inferInsert> = []
  const rowIds: string[] = []
  for (const u of unique) {
    const found = streamAttributeRow(u.bucket, u.instantMs, windows)
    if (u.bucket !== 'payout') {
      stats.eligible += 1
      if (u.bucket === 'unclassified') {
        stats.unclassified += 1
        stats.unclassifiedExample ??= u.message
      }
      if (found.attribution === 'in_window' && found.session) stats.perSession.set(found.session.id, (stats.perSession.get(found.session.id) ?? 0) + 1)
      if (found.attribution === 'carried_back') {
        stats.carriedBackRows += 1
        stats.carriedBackCents += u.amountCents
      }
      if (found.attribution === 'unattributed') {
        stats.unattributedRows += 1
        stats.unattributedCents += u.amountCents
        const day = businessDateOf(u.occurredAt, tz)
        const e = stats.unattributedByDay.get(day) ?? { rows: 0, cents: 0 }
        e.rows += 1
        e.cents += u.amountCents
        stats.unattributedByDay.set(day, e)
      }
    }
    const existing = held.get(u.fp)
    if (existing) {
      rowIds.push(existing)
      continue
    }
    const id = newId()
    rowIds.push(id)
    fresh.push({
      id,
      orgId: ctx.org.id,
      importId,
      occurredAt: new Date(u.occurredAt),
      amountCents: u.amountCents,
      listingId: u.listingId,
      orderId: u.orderId,
      message: u.message,
      txnType: u.txnType,
      bucket: u.bucket,
      sessionId: found.session?.id ?? null,
      streamDate: found.session ? found.session.streamDate : found.attribution === 'own_day' ? businessDateOf(u.occurredAt, tz) : null,
      attribution: found.attribution,
      breakNumber: u.breakNumber,
      productName: u.productName,
      fingerprint: u.fp,
      repaired: u.repaired,
      classifierVersion: STREAM_LEDGER_CLASSIFIER_VERSION
    })
  }

  const warnings = streamImportWarnings(stats, byId, quarantine.length, parsed.repaired)
  const times = staged.rows.map((r) => r.instantMs)
  const key = orgKey(ctx.org.id, 'streaming', 'ledger', `${importId}.csv`)
  await deps.storage.put(key, body, 'text/csv')
  const record = {
    filename,
    rowsParsed: parsed.dataLines,
    rowsImported: fresh.length,
    rowsDuplicate: unique.length - fresh.length + (staged.rows.length - unique.length),
    rowsRepaired: parsed.repaired,
    rowsQuarantined: quarantine.length,
    firstOccurredAt: times.length ? new Date(Math.min(...times)) : null,
    lastOccurredAt: times.length ? new Date(Math.max(...times)) : null,
    warnings,
    fileKey: key,
    fileBytes: body.length,
    updatedAt: new Date()
  }
  let saved: ImportRow
  if (prior) {
    // The same file uploaded again (usually a longer export of the same week) folds into its first upload.
    ;[saved] = (await ctx.tx
      .update(whatnotLedgerImports)
      .set({ ...record, rowsImported: prior.rowsImported + fresh.length, uploads: prior.uploads + 1 })
      .where(eq(whatnotLedgerImports.id, prior.id))
      .returning()) as [ImportRow]
    await ctx.tx.delete(whatnotLedgerQuarantine).where(eq(whatnotLedgerQuarantine.importId, prior.id))
  } else {
    ;[saved] = (await ctx.tx
      .insert(whatnotLedgerImports)
      .values({ id: importId, orgId: ctx.org.id, ...record, createdBy: ctx.user.id, createdByName: ctx.user.name })
      .returning()) as [ImportRow]
  }
  for (let i = 0; i < fresh.length; i += CHUNK) await ctx.tx.insert(whatnotLedgerRows).values(fresh.slice(i, i + CHUNK))
  for (let i = 0; i < rowIds.length; i += CHUNK) {
    await ctx.tx
      .insert(whatnotLedgerRowImports)
      .values(rowIds.slice(i, i + CHUNK).map((rowId) => ({ orgId: ctx.org.id, rowId, importId })))
      .onConflictDoNothing()
  }
  for (let i = 0; i < quarantine.length; i += CHUNK) {
    await ctx.tx.insert(whatnotLedgerQuarantine).values(quarantine.slice(i, i + CHUNK).map((q) => ({ orgId: ctx.org.id, importId, lineNumber: q.lineNumber, rawLine: q.raw, reason: q.reason })))
  }
  await ctx.audit({
    action: 'streaming.ledger.upload',
    entity: 'whatnot_ledger_import',
    entityId: importId,
    before: prior ? importView(prior) : null,
    after: { filename, rowsParsed: parsed.dataLines, rowsImported: fresh.length, rowsQuarantined: quarantine.length, warnings: warnings.length }
  })
  return { ...importView(saved), folded: !!prior, rowsNew: fresh.length }
}

const periodBody = z.object({
  fromDate: z.string(),
  toDate: z.string().nullable(),
  commissionPpm: z.number().int(),
  taxPpm: z.number().int(),
  processingPpm: z.number().int(),
  processingFlatCents: z.number().int(),
  scope: z.enum(['all', 'break_spots', 'whole_products']).default('all'),
  note: z.string().trim().max(300).default('')
})

const moneyOrNull = z.number().int().min(-1_000_000_000_00).max(1_000_000_000_00).nullable()
const statementBody = z.object({
  fromDate: z.string().refine(isBusinessDate, 'Enter a real date.'),
  toDate: z.string().refine(isBusinessDate, 'Enter a real date.'),
  grossSalesCents: moneyOrNull.default(null),
  feesCents: moneyOrNull.default(null),
  tipsCents: moneyOrNull.default(null),
  shippingCents: moneyOrNull.default(null),
  refundsCents: moneyOrNull.default(null),
  payoutCents: moneyOrNull.default(null),
  note: z.string().trim().max(300).default('')
})

async function statementLedger(ctx: OrgCtx, from: string, to: string) {
  const periods = await loadFeePeriods(ctx.tx)
  const rows = await ctx.tx
    .select({ bucket: whatnotLedgerRows.bucket, amountCents: whatnotLedgerRows.amountCents, streamDate: whatnotLedgerRows.streamDate })
    .from(whatnotLedgerRows)
    .where(and(gte(whatnotLedgerRows.streamDate, from), lte(whatnotLedgerRows.streamDate, to), ne(whatnotLedgerRows.bucket, 'payout')))
  const figures = streamDayFigures(
    rows.map((r) => ({ ...r, rates: streamEffectiveFeeRates(periods, r.streamDate!, streamScopeForBucket(r.bucket)) })),
    []
  )
  const payouts = await ctx.tx.select({ occurredAt: whatnotLedgerRows.occurredAt, amountCents: whatnotLedgerRows.amountCents }).from(whatnotLedgerRows).where(eq(whatnotLedgerRows.bucket, 'payout'))
  let payout = 0
  for (const p of payouts) {
    const d = businessDateOf(p.occurredAt, ctx.org.timeZone)
    if (d >= from && d <= to) payout += p.amountCents
  }
  return streamLedgerStatementFigures(figures, payout)
}

export function registerLedgerRoutes(r: OrgRouter, deps: ModuleDeps): void {
  r.route({
    method: 'POST',
    url: '/streaming/ledger/imports',
    feature: F,
    permission: 'finance.manage',
    prepare: readUpload,
    handler: async (ctx, _req, _reply, file) => {
      if ('error' in file) throw file.error
      return importLedger(ctx, deps, file.filename, file.body)
    }
  })

  r.route({
    method: 'GET',
    url: '/streaming/ledger/imports',
    feature: F,
    permission: 'finance.view',
    handler: async (ctx) => {
      const imports = await ctx.tx.select().from(whatnotLedgerImports).orderBy(desc(whatnotLedgerImports.createdAt)).limit(200)
      const trash = await ctx.tx.select().from(whatnotLedgerTrash).where(isNull(whatnotLedgerTrash.restoredAt)).orderBy(desc(whatnotLedgerTrash.deletedAt)).limit(50)
      const [waiting] = await ctx.tx.select({ n: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(${whatnotLedgerRows.amountCents}), 0)::bigint` }).from(whatnotLedgerRows).where(unattributed)
      const [stale] = await ctx.tx.select({ n: sql<number>`count(*)::int` }).from(whatnotLedgerRows).where(ne(whatnotLedgerRows.classifierVersion, STREAM_LEDGER_CLASSIFIER_VERSION))
      const totalRows = imports.reduce((s, i) => s + i.rowsImported, 0)
      return {
        standing: streamDescribeImports({
          importCount: imports.length,
          rowsImported: totalRows,
          quarantined: imports.reduce((s, i) => s + i.rowsQuarantined, 0),
          withWarnings: imports.filter((i) => ((i.warnings as string[]) ?? []).length > 0).length
        }),
        imports: imports.map(importView),
        trash: trash.map((t) => ({ id: t.id, filename: t.filename, rowsRemoved: t.rowsRemoved, removedCents: t.removedCents, rowsKept: t.rowsKept, deletedAt: t.deletedAt.toISOString(), deletedByName: t.deletedByName })),
        waiting: { rows: waiting?.n ?? 0, cents: Number(waiting?.cents ?? 0) },
        staleRows: stale?.n ?? 0,
        buckets: STREAM_LEDGER_BUCKETS
      }
    }
  })

  r.route({
    method: 'GET',
    url: '/streaming/ledger/imports/:importId',
    feature: F,
    permission: 'finance.view',
    handler: async (ctx, req) => {
      const imp = await requireImport(ctx, (req.params as { importId: string }).importId)
      const quarantine = await ctx.tx.select().from(whatnotLedgerQuarantine).where(eq(whatnotLedgerQuarantine.importId, imp.id)).orderBy(asc(whatnotLedgerQuarantine.lineNumber)).limit(500)
      const byBucket = await ctx.tx
        .select({ bucket: whatnotLedgerRows.bucket, n: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(${whatnotLedgerRows.amountCents}), 0)::bigint` })
        .from(whatnotLedgerRowImports)
        .innerJoin(whatnotLedgerRows, eq(whatnotLedgerRows.id, whatnotLedgerRowImports.rowId))
        .where(eq(whatnotLedgerRowImports.importId, imp.id))
        .groupBy(whatnotLedgerRows.bucket)
      return {
        ...importView(imp),
        quarantine: quarantine.map((q) => ({ lineNumber: q.lineNumber, raw: q.rawLine, reason: q.reason })),
        buckets: byBucket.map((b) => ({ bucket: b.bucket, label: streamBucketDef(b.bucket).label, rows: b.n, cents: Number(b.cents) }))
      }
    }
  })

  r.route({
    method: 'GET',
    url: '/streaming/ledger/imports/:importId/file',
    feature: F,
    permission: 'finance.view',
    handler: async (ctx, req) => {
      const imp = await requireImport(ctx, (req.params as { importId: string }).importId)
      if (!imp.fileKey) throw notFound('That file')
      return { url: await deps.storage.signedUrl(imp.fileKey), filename: imp.filename }
    }
  })

  /** Delete an upload: rows another upload also holds stay; the rest go to the trash, whole, so it can be restored. */
  r.route({
    method: 'DELETE',
    url: '/streaming/ledger/imports/:importId',
    feature: F,
    permission: 'finance.manage',
    handler: async (ctx, req) => {
      const imp = await requireImport(ctx, (req.params as { importId: string }).importId)
      const links = await ctx.tx.select({ rowId: whatnotLedgerRowImports.rowId }).from(whatnotLedgerRowImports).where(eq(whatnotLedgerRowImports.importId, imp.id))
      const ids = links.map((l) => l.rowId)
      const others = new Map<string, string>()
      for (let i = 0; i < ids.length; i += 1000) {
        const rows = await ctx.tx
          .select({ rowId: whatnotLedgerRowImports.rowId, importId: whatnotLedgerRowImports.importId })
          .from(whatnotLedgerRowImports)
          .where(and(inArray(whatnotLedgerRowImports.rowId, ids.slice(i, i + 1000)), ne(whatnotLedgerRowImports.importId, imp.id)))
        for (const r of rows) others.set(r.rowId, r.importId)
      }
      const onlyHere = ids.filter((id) => !others.has(id))
      const kept = ids.filter((id) => others.has(id))
      const removed: LedgerRow[] = []
      for (let i = 0; i < onlyHere.length; i += 1000) removed.push(...(await ctx.tx.select().from(whatnotLedgerRows).where(inArray(whatnotLedgerRows.id, onlyHere.slice(i, i + 1000)))))
      // Rows that stay but were first brought in by this upload now belong to another that holds them.
      for (const id of kept) await ctx.tx.update(whatnotLedgerRows).set({ importId: others.get(id)! }).where(and(eq(whatnotLedgerRows.id, id), eq(whatnotLedgerRows.importId, imp.id)))
      const quarantine = await ctx.tx.select().from(whatnotLedgerQuarantine).where(eq(whatnotLedgerQuarantine.importId, imp.id))
      const removedCents = removed.reduce((s, r) => s + (r.bucket === 'payout' ? 0 : r.amountCents), 0)
      const [trash] = await ctx.tx
        .insert(whatnotLedgerTrash)
        .values({
          orgId: ctx.org.id,
          originalImportId: imp.id,
          filename: imp.filename,
          rowsRemoved: removed.length,
          removedCents,
          rowsKept: kept.length,
          firstOccurredAt: imp.firstOccurredAt,
          lastOccurredAt: imp.lastOccurredAt,
          payload: { v: 1, import: imp, quarantine, rows: removed, keptRowIds: kept },
          fileKey: imp.fileKey,
          deletedByName: ctx.user.name
        })
        .returning()
      for (let i = 0; i < onlyHere.length; i += 1000) await ctx.tx.delete(whatnotLedgerRows).where(inArray(whatnotLedgerRows.id, onlyHere.slice(i, i + 1000)))
      await ctx.tx.delete(whatnotLedgerImports).where(eq(whatnotLedgerImports.id, imp.id))
      await ctx.audit({ action: 'streaming.ledger.delete', entity: 'whatnot_ledger_import', entityId: imp.id, before: importView(imp), after: { trashId: trash!.id, rowsRemoved: removed.length, rowsKept: kept.length, removedCents } })
      return { trashId: trash!.id, rowsRemoved: removed.length, rowsKept: kept.length, removedCents }
    }
  })

  r.route({
    method: 'POST',
    url: '/streaming/ledger/trash/:trashId/restore',
    feature: F,
    permission: 'finance.manage',
    handler: async (ctx, req) => {
      const [t] = await ctx.tx.select().from(whatnotLedgerTrash).where(eq(whatnotLedgerTrash.id, uuidOrNil((req.params as { trashId: string }).trashId)))
      if (!t) throw notFound('That deleted upload')
      if (t.restoredAt) throw conflict('That upload has already been restored.', 'already_restored')
      const p = t.payload as { import: Record<string, unknown>; quarantine: Array<Record<string, unknown>>; rows: Array<Record<string, unknown>>; keptRowIds: string[] }
      const [clash] = await ctx.tx.select({ id: whatnotLedgerImports.id }).from(whatnotLedgerImports).where(eq(whatnotLedgerImports.id, t.originalImportId))
      if (clash) throw conflict('That upload is already in the list.', 'already_restored')
      const d = (v: unknown): Date | null => (v ? new Date(v as string) : null)
      const im = p.import
      await ctx.tx.insert(whatnotLedgerImports).values({
        id: t.originalImportId,
        orgId: ctx.org.id,
        filename: im.filename as string,
        rowsParsed: im.rowsParsed as number,
        rowsImported: im.rowsImported as number,
        rowsDuplicate: im.rowsDuplicate as number,
        rowsRepaired: im.rowsRepaired as number,
        rowsQuarantined: im.rowsQuarantined as number,
        firstOccurredAt: d(im.firstOccurredAt),
        lastOccurredAt: d(im.lastOccurredAt),
        warnings: im.warnings ?? [],
        fileKey: t.fileKey,
        fileBytes: (im.fileBytes as number) ?? 0,
        uploads: (im.uploads as number) ?? 1,
        createdByName: (im.createdByName as string) ?? '',
        createdAt: d(im.createdAt) ?? new Date()
      })
      // A row someone uploaded again while this was in the trash is already back; link to it instead.
      const fps = p.rows.map((r) => r.fingerprint as string)
      const held = new Map<string, string>()
      for (let i = 0; i < fps.length; i += 1000) {
        const rows = await ctx.tx.select({ id: whatnotLedgerRows.id, fp: whatnotLedgerRows.fingerprint }).from(whatnotLedgerRows).where(inArray(whatnotLedgerRows.fingerprint, fps.slice(i, i + 1000)))
        for (const r of rows) held.set(r.fp, r.id)
      }
      const back = p.rows
        .filter((r) => !held.has(r.fingerprint as string))
        .map((r) => ({
          id: r.id as string,
          orgId: ctx.org.id,
          importId: t.originalImportId,
          occurredAt: new Date(r.occurredAt as string),
          amountCents: Number(r.amountCents),
          listingId: (r.listingId as string) ?? '',
          orderId: (r.orderId as string) ?? '',
          message: (r.message as string) ?? '',
          txnType: (r.txnType as string) ?? '',
          status: (r.status as string) ?? '',
          bucket: r.bucket as string,
          sessionId: null,
          streamDate: null,
          attribution: 'unattributed',
          breakNumber: (r.breakNumber as number | null) ?? null,
          productName: (r.productName as string) ?? '',
          fingerprint: r.fingerprint as string,
          repaired: !!r.repaired,
          classifierVersion: Number(r.classifierVersion)
        }))
      for (let i = 0; i < back.length; i += CHUNK) await ctx.tx.insert(whatnotLedgerRows).values(back.slice(i, i + CHUNK))
      const linkIds = [...back.map((r) => r.id), ...held.values(), ...(p.keptRowIds ?? [])]
      const live = new Set<string>()
      for (let i = 0; i < linkIds.length; i += 1000) {
        const rows = await ctx.tx.select({ id: whatnotLedgerRows.id }).from(whatnotLedgerRows).where(inArray(whatnotLedgerRows.id, linkIds.slice(i, i + 1000)))
        for (const r of rows) live.add(r.id)
      }
      const links = [...live]
      for (let i = 0; i < links.length; i += CHUNK) {
        await ctx.tx.insert(whatnotLedgerRowImports).values(links.slice(i, i + CHUNK).map((rowId) => ({ orgId: ctx.org.id, rowId, importId: t.originalImportId }))).onConflictDoNothing()
      }
      if (p.quarantine.length) {
        await ctx.tx.insert(whatnotLedgerQuarantine).values(p.quarantine.map((q) => ({ orgId: ctx.org.id, importId: t.originalImportId, lineNumber: q.lineNumber as number, rawLine: q.rawLine as string, reason: q.reason as string })))
      }
      if (back.length) {
        const times = back.map((r) => r.occurredAt.getTime())
        await reattribute(ctx, { fromMs: Math.min(...times) - 1, toMs: Math.max(...times) + 1, sessionIds: [] })
      }
      await ctx.tx.update(whatnotLedgerTrash).set({ restoredAt: new Date(), restoredByName: ctx.user.name }).where(eq(whatnotLedgerTrash.id, t.id))
      await ctx.audit({ action: 'streaming.ledger.restore', entity: 'whatnot_ledger_import', entityId: t.originalImportId, before: { trashId: t.id }, after: { rowsRestored: back.length, rowsAlreadyBack: held.size } })
      return { importId: t.originalImportId, rowsRestored: back.length, rowsAlreadyBack: held.size }
    }
  })

  /** Re-file every row to its show: after adding a missing show, or fixing a forgotten end time. */
  r.route({
    method: 'POST',
    url: '/streaming/ledger/reattribute',
    feature: F,
    permission: 'finance.manage',
    handler: async (ctx) => {
      const moved = await reattribute(ctx)
      await ctx.audit({ action: 'streaming.ledger.reattribute', entity: 'whatnot_ledger_rows', entityId: null, before: null, after: { moved } })
      return { moved }
    }
  })

  r.route({
    method: 'GET',
    url: '/streaming/ledger/rows',
    feature: F,
    permission: 'finance.view',
    handler: async (ctx, req) => {
      const q = parse(
        z.object({ sessionId: z.string().uuid().optional(), day: z.string().refine(isBusinessDate).optional(), waiting: z.enum(['1']).optional(), bucket: z.string().max(40).optional() }),
        req.query
      )
      const conds = []
      if (q.sessionId) conds.push(eq(whatnotLedgerRows.sessionId, q.sessionId))
      if (q.day) conds.push(eq(whatnotLedgerRows.streamDate, q.day))
      if (q.waiting) conds.push(unattributed)
      if (q.bucket) conds.push(eq(whatnotLedgerRows.bucket, q.bucket))
      const rows = await ctx.tx
        .select()
        .from(whatnotLedgerRows)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(asc(whatnotLedgerRows.occurredAt))
        .limit(1000)
      return { rows: rows.map(rowView), truncated: rows.length === 1000 }
    }
  })

  // ----- Fee periods -----

  r.route({
    method: 'GET',
    url: '/streaming/fee-periods',
    feature: F,
    permission: 'finance.view',
    handler: async (ctx) => ({ periods: await loadFeePeriods(ctx.tx), scopes: STREAM_RATE_SCOPES })
  })

  const savePeriod = async (ctx: OrgCtx, body: z.infer<typeof periodBody>, id: string | null) => {
    const err = streamValidateFeePeriod(body)
    if (err) throw badRequest(err, 'bad_rates')
    const clash = streamOverlappingFeePeriod(await loadFeePeriods(ctx.tx), body, id ?? undefined)
    if (clash) throw conflict(`That shares days with the period from ${clash.fromDate}${clash.toDate ? ` to ${clash.toDate}` : ' onwards'}. End that one first.`, 'overlap')
  }

  r.route({
    method: 'POST',
    url: '/streaming/fee-periods',
    feature: F,
    permission: 'finance.manage',
    handler: async (ctx, req) => {
      const body = parse(periodBody, req.body)
      await savePeriod(ctx, body, null)
      const [row] = await ctx.tx.insert(whatnotFeePeriods).values({ orgId: ctx.org.id, ...body }).returning()
      await ctx.audit({ action: 'streaming.fees.create', entity: 'whatnot_fee_period', entityId: row!.id, before: null, after: row })
      return row
    }
  })

  r.route({
    method: 'PATCH',
    url: '/streaming/fee-periods/:periodId',
    feature: F,
    permission: 'finance.manage',
    handler: async (ctx, req) => {
      const [before] = await ctx.tx.select().from(whatnotFeePeriods).where(eq(whatnotFeePeriods.id, uuidOrNil((req.params as { periodId: string }).periodId)))
      if (!before) throw notFound('That fee period')
      const body = parse(periodBody, req.body)
      await savePeriod(ctx, body, before.id)
      const [row] = await ctx.tx.update(whatnotFeePeriods).set({ ...body, updatedAt: new Date() }).where(eq(whatnotFeePeriods.id, before.id)).returning()
      await ctx.audit({ action: 'streaming.fees.update', entity: 'whatnot_fee_period', entityId: before.id, before, after: row })
      return row
    }
  })

  r.route({
    method: 'DELETE',
    url: '/streaming/fee-periods/:periodId',
    feature: F,
    permission: 'finance.manage',
    handler: async (ctx, req) => {
      const [before] = await ctx.tx.select().from(whatnotFeePeriods).where(eq(whatnotFeePeriods.id, uuidOrNil((req.params as { periodId: string }).periodId)))
      if (!before) throw notFound('That fee period')
      await ctx.tx.delete(whatnotFeePeriods).where(eq(whatnotFeePeriods.id, before.id))
      await ctx.audit({ action: 'streaming.fees.delete', entity: 'whatnot_fee_period', entityId: before.id, before, after: null })
      return { ok: true }
    }
  })

  // ----- Statements -----

  r.route({
    method: 'GET',
    url: '/streaming/statements',
    feature: F,
    permission: 'finance.view',
    handler: async (ctx) => {
      const rows = await ctx.tx.select().from(whatnotStatements).orderBy(desc(whatnotStatements.fromDate)).limit(60)
      const out = []
      for (const s of rows) out.push({ ...s, ledger: await statementLedger(ctx, s.fromDate, s.toDate) })
      return { statements: out }
    }
  })

  r.route({
    method: 'POST',
    url: '/streaming/statements',
    feature: F,
    permission: 'finance.manage',
    handler: async (ctx, req) => {
      const body = parse(statementBody, req.body)
      if (body.toDate < body.fromDate) throw badRequest('The end date is before the start date.', 'bad_range')
      const [row] = await ctx.tx.insert(whatnotStatements).values({ orgId: ctx.org.id, ...body }).returning()
      await ctx.audit({ action: 'streaming.statement.create', entity: 'whatnot_statement', entityId: row!.id, before: null, after: row })
      return { ...row!, ledger: await statementLedger(ctx, row!.fromDate, row!.toDate) }
    }
  })

  r.route({
    method: 'PATCH',
    url: '/streaming/statements/:statementId',
    feature: F,
    permission: 'finance.manage',
    handler: async (ctx, req) => {
      const [before] = await ctx.tx.select().from(whatnotStatements).where(eq(whatnotStatements.id, uuidOrNil((req.params as { statementId: string }).statementId)))
      if (!before) throw notFound('That statement')
      const body = parse(statementBody, req.body)
      if (body.toDate < body.fromDate) throw badRequest('The end date is before the start date.', 'bad_range')
      const [row] = await ctx.tx.update(whatnotStatements).set({ ...body, updatedAt: new Date() }).where(eq(whatnotStatements.id, before.id)).returning()
      await ctx.audit({ action: 'streaming.statement.update', entity: 'whatnot_statement', entityId: before.id, before, after: row })
      return { ...row!, ledger: await statementLedger(ctx, row!.fromDate, row!.toDate) }
    }
  })

  r.route({
    method: 'DELETE',
    url: '/streaming/statements/:statementId',
    feature: F,
    permission: 'finance.manage',
    handler: async (ctx, req) => {
      const [before] = await ctx.tx.select().from(whatnotStatements).where(eq(whatnotStatements.id, uuidOrNil((req.params as { statementId: string }).statementId)))
      if (!before) throw notFound('That statement')
      await ctx.tx.delete(whatnotStatements).where(eq(whatnotStatements.id, before.id))
      await ctx.audit({ action: 'streaming.statement.delete', entity: 'whatnot_statement', entityId: before.id, before, after: null })
      return { ok: true }
    }
  })
}
