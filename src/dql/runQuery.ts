import { MAX_EVIDENCE_PATHS } from '../provider/protocol'
import {
  DataviewApiLike,
  DvCalendarResult,
  DvListResult,
  DvQueryResult,
  DvTableResult,
  DvTaskResult,
  IdMeaning,
  isListPair,
  linkPath,
} from './dataviewTypes'
import { hasGroupBy, scanFrom } from './fromScanner'
import { hasWithoutId, queryType } from './guards'
import { renderValue, RENDER_SETTINGS } from './values'
import { resultNotes } from './resultNotes'

/** Text bound for one query result (the tool's maxResultChars is larger so headers and notes fit). */
export const RESULT_TEXT_CHARS = 20_000

export type QueryFailure = { ok: false; code: string; retryable: boolean; message: string }
export type QuerySuccess = {
  ok: true
  kind: DvQueryResult['type']
  /** Markdown of the result plus the facts the model needs (row counts, cuts). */
  text: string
  /** Distinct vault paths of the notes the rows came from, origin first. At most MAX_EVIDENCE_PATHS. */
  evidence: string[]
  rows: number
  shownRows: number
}
export type QueryOutcome = QuerySuccess | QueryFailure

const failure = (code: string, message: string, retryable = false): QueryFailure => ({ ok: false, code, retryable, message })

function isGroupMeaning(meaning: IdMeaning | undefined): boolean {
  return !meaning || meaning.type === 'group' // an unknown meaning is treated like group: fail closed to the superset rule
}

/** Evidence set that keeps insertion order and refuses to grow past the host limit. */
class EvidenceSet {
  private readonly paths = new Set<string>()
  constructor(seed: Iterable<string> = []) {
    for (const path of seed) this.paths.add(path)
  }
  /** Adds all paths when they fit; otherwise adds none and returns false. */
  addAll(paths: string[]): boolean {
    const extra = paths.filter((path) => !this.paths.has(path))
    const unique = new Set(extra)
    if (this.paths.size + unique.size > MAX_EVIDENCE_PATHS) return false
    for (const path of unique) this.paths.add(path)
    return true
  }
  get size(): number {
    return this.paths.size
  }
  toArray(): string[] {
    return [...this.paths]
  }
}

function clipText(text: string, limit: number): { text: string; clipped: boolean } {
  if (text.length <= limit) return { text, clipped: false }
  const cut = text.lastIndexOf('\n', limit)
  return { text: text.slice(0, cut > limit / 2 ? cut : limit), clipped: true }
}

/** Resolves the notes a grouped query reads: every page its FROM selects (plus origin). */
function groupSuperset(
  api: DataviewApiLike,
  dql: string,
  origin: string | undefined,
): { ok: true; paths: string[] } | QueryFailure {
  const scan = scanFrom(dql)
  if (scan.kind === 'unsure')
    return failure(
      'SOURCE_UNKNOWN',
      `Could not determine which notes this grouped query reads (${scan.reason}). Write FROM with folders, tags or links only, or remove GROUP BY.`,
    )
  let paths: string[]
  try {
    paths = Array.from(api.pagePaths(scan.kind === 'source' ? scan.source : '', origin ?? ''))
  } catch {
    return failure('SOURCE_UNKNOWN', 'Could not determine which notes this grouped query reads (the FROM source did not resolve).')
  }
  const unique = new Set(paths.filter((path) => typeof path === 'string'))
  if (origin) unique.add(origin)
  if (unique.size > MAX_EVIDENCE_PATHS)
    return failure(
      'SOURCE_LIMIT',
      `This grouped query reads more than ${MAX_EVIDENCE_PATHS} notes (the limit). Narrow FROM to one folder, tag or link. WHERE does not lower this count: a grouped query counts every note FROM selects. Every result's source notes count toward how many notes Verbex reads in one turn, so querying folder after folder can use that up; ask for the part that matters.`,
    )
  return { ok: true, paths: [...unique] }
}

const unreadable = () =>
  failure('SOURCE_UNKNOWN', 'Could not determine the source note of a result row, so the result was not returned.')

function summary(kind: string, rows: number, shown: number, evidenceCut: boolean, textCut: boolean): string {
  const parts = [`Dataview ${kind.toUpperCase()} result: ${rows} row${rows === 1 ? '' : 's'}`]
  if (shown < rows)
    parts.push(
      evidenceCut
        ? `${shown} returned; the result was cut at the ${MAX_EVIDENCE_PATHS}-source-note limit`
        : `${shown} shown`,
    )
  const head = `${parts.join(', ')}.`
  return textCut ? `${head} The text was truncated.` : head
}

function renderTable(api: DataviewApiLike, result: DvTableResult, dropId: boolean, rows: unknown[][]): string[] {
  const headers = dropId ? result.headers.slice(1) : result.headers
  const values = dropId ? rows.map((row) => row.slice(1)) : rows
  const rendered = values.map(row => api.markdownTable(headers, [row.map(v => renderValue(api, v))], RENDER_SETTINGS).trimEnd().split('\n'))
  return [rendered[0].slice(0, 2).join('\n'), ...rendered.map(lines => lines.slice(2).join('\n'))]
}

function rowBody(parts: string[], limit: number, header: boolean): { body: string; shown: number; cut: boolean } {
  const out: string[] = []
  let shown = 0
  for (let i = 0; i < parts.length; i++) {
    const candidate = [...out, parts[i]].join('\n')
    if (candidate.length > limit) return { body: out.join('\n'), shown, cut: true }
    out.push(parts[i]); if (!header || i > 0) shown++
  }
  return { body: out.join('\n'), shown, cut: false }
}

function table(
  api: DataviewApiLike,
  dql: string,
  origin: string | undefined,
  result: DvTableResult,
  dropId: boolean,
  limit: number,
): QueryOutcome {
  const evidence = new EvidenceSet(origin ? [origin] : [])
  let rows = result.values
  let evidenceCut = false
  if (hasGroupBy(dql) || isGroupMeaning(result.idMeaning)) {
    const superset = groupSuperset(api, dql, origin)
    if (!superset.ok) return superset
    evidence.addAll(superset.paths)
  } else {
    let keep = 0
    for (const row of rows) {
      const path = linkPath(row[0])
      if (!path) return unreadable()
      if (!evidence.addAll([path])) {
        evidenceCut = true
        break
      }
      keep++
    }
    rows = rows.slice(0, keep)
  }
  if (!rows.length) return done('table', result.values.length, 0, evidence, 'No rows.', limit, evidenceCut)
  const rendered = rowBody(renderTable(api, result, dropId, rows), limit, true)
  return done('table', result.values.length, rendered.shown, evidence, rendered.body, limit, evidenceCut, rendered.cut)
}

function list(
  api: DataviewApiLike,
  dql: string,
  origin: string | undefined,
  result: DvListResult,
  dropId: boolean,
  limit: number,
): QueryOutcome {
  const evidence = new EvidenceSet(origin ? [origin] : [])
  let rows = result.values
  let evidenceCut = false
  if (hasGroupBy(dql) || isGroupMeaning(result.primaryMeaning)) {
    const superset = groupSuperset(api, dql, origin)
    if (!superset.ok) return superset
    evidence.addAll(superset.paths)
  } else {
    let keep = 0
    for (const row of rows) {
      const path = linkPath(isListPair(row) ? row.key : row)
      if (!path) return unreadable()
      if (!evidence.addAll([path])) {
        evidenceCut = true
        break
      }
      keep++
    }
    rows = rows.slice(0, keep)
  }
  // WITHOUT ID with a format expression: Dataview shows only the value of each { key: id, value } pair.
  const shown = dropId ? rows.map((row) => (isListPair(row) ? row.value : row)) : rows
  if (!rows.length) return done('list', result.values.length, 0, evidence, 'No rows.', limit, evidenceCut)
  const rendered = rowBody(shown.map(row => api.markdownList([renderValue(api, row)], RENDER_SETTINGS).trimEnd()), limit, false)
  return done('list', result.values.length, rendered.shown, evidence, rendered.body, limit, evidenceCut, rendered.cut)
}

const isGroup = (entry: unknown): entry is { key: unknown; rows: unknown[] } =>
  !!entry &&
  typeof entry === 'object' &&
  !Array.isArray(entry) &&
  Object.keys(entry).length === 2 &&
  'key' in entry &&
  Array.isArray((entry as { rows?: unknown }).rows)

const isGrouping = (values: unknown[]): boolean => values.every(isGroup)

function taskGroupValues(api: DataviewApiLike, values: unknown[]): unknown[] {
  if (!values.length || !isGrouping(values)) return values
  return (values as Array<{ key: unknown; rows: unknown[] }>).map(group => ({ key: renderValue(api, group.key), rows: taskGroupValues(api, group.rows) }))
}

/** Paths of one task item and its children. Returns undefined when an item has no path. */
function itemPaths(item: unknown, into: string[]): boolean {
  if (!item || typeof item !== 'object') return false
  const record = item as { path?: unknown; children?: unknown }
  if (typeof record.path !== 'string' || !record.path) return false
  into.push(record.path)
  if (Array.isArray(record.children)) for (const child of record.children) if (!itemPaths(child, into)) return false
  return true
}

/**
 * Keeps tasks (and groups of tasks) in order while the distinct source set stays within the limit.
 * Returns the pruned grouping, the number of top-level items kept, and whether anything was dropped.
 */
function pruneTasks(
  values: unknown[],
  evidence: EvidenceSet,
): { values: unknown[]; kept: number; total: number; cut: boolean; ok: boolean } {
  if (isGrouping(values) && values.length) {
    let kept = 0
    let total = 0
    let cut = false
    const out: unknown[] = []
    for (const group of values as Array<{ key: unknown; rows: unknown[] }>) {
      const inner = pruneTasks(group.rows, evidence)
      if (!inner.ok) return { values: [], kept: 0, total: 0, cut: false, ok: false }
      total += inner.total
      kept += inner.kept
      if (inner.cut) cut = true
      if (inner.kept || !group.rows.length) out.push({ key: group.key, rows: inner.values })
      if (inner.cut) {
        // Later groups are dropped as well, but still counted so the facts stay honest.
        const index = values.indexOf(group)
        for (const rest of (values as Array<{ rows: unknown[] }>).slice(index + 1)) total += countItems(rest.rows)
        break
      }
    }
    return { values: out, kept, total, cut, ok: true }
  }
  const out: unknown[] = []
  let cut = false
  for (let index = 0; index < values.length; index++) {
    const paths: string[] = []
    if (!itemPaths(values[index], paths)) return { values: [], kept: 0, total: 0, cut: false, ok: false }
    if (!evidence.addAll(paths)) {
      cut = true
      return { values: out, kept: out.length, total: values.length, cut, ok: true }
    }
    out.push(values[index])
  }
  return { values: out, kept: out.length, total: values.length, cut, ok: true }
}

function countItems(rows: unknown[]): number {
  return isGrouping(rows) && rows.length
    ? (rows as Array<{ rows: unknown[] }>).reduce((sum, group) => sum + countItems(group.rows), 0)
    : rows.length
}

function task(api: DataviewApiLike, dql: string, origin: string | undefined, result: DvTaskResult, limit: number): QueryOutcome {
  const evidence = new EvidenceSet(origin ? [origin] : [])
  const pruned = pruneTasks(result.values, evidence)
  if (!pruned.ok) return unreadable()
  if (!pruned.kept) return done('task', pruned.total, 0, evidence, 'No rows.', limit, pruned.cut)
  if (hasGroupBy(dql) || isGrouping(pruned.values)) return done('task', pruned.total, pruned.kept, evidence, api.markdownTaskList(taskGroupValues(api, pruned.values), RENDER_SETTINGS), limit, pruned.cut)
  const descendants = new Set<string>()
  const visit = (item: unknown) => {
    const rec = item as { children?: unknown[]; path?: string; line?: number }
    for (const child of rec.children ?? []) { const c = child as { path?: string; line?: number }; descendants.add(`${c.path}:${c.line}`); visit(child) }
  }
  for (const item of pruned.values) visit(item)
  let previous = ''
  const parts: string[] = []
  for (const item of pruned.values) {
    const rec = item as { path: string; line?: number }
    if (descendants.has(`${rec.path}:${rec.line}`)) continue
    if (rec.path !== previous) { const name = rec.path.split('/').pop()?.replace(/\.md$/i, '') ?? rec.path; parts.push(`From [[${rec.path}|${name}]]:`); previous = rec.path }
    parts.push(api.markdownTaskList([item], RENDER_SETTINGS).trimEnd())
  }
  return done('task', pruned.total, pruned.kept, evidence, parts.join('\n'), limit, pruned.cut)
}

function dateText(value: unknown): string {
  const date = value as { toISODate?: () => string | null; toString?: () => string }
  if (date && typeof date.toISODate === 'function') {
    const iso = date.toISODate()
    if (iso) return iso
  }
  return String(value)
}

function calendar(origin: string | undefined, result: DvCalendarResult, limit: number): QueryOutcome {
  const evidence = new EvidenceSet(origin ? [origin] : [])
  const lines: string[] = []
  let evidenceCut = false
  for (const entry of result.values) {
    const path = linkPath(entry.link)
    if (!path) return unreadable()
    if (!evidence.addAll([path])) {
      evidenceCut = true
      break
    }
    lines.push(`- ${dateText(entry.date)}: [[${path}]]`)
  }
  if (!lines.length) return done('calendar', result.values.length, 0, evidence, 'No rows.', limit, evidenceCut)
  return done('calendar', result.values.length, lines.length, evidence, lines.join('\n'), limit, evidenceCut)
}

function done(
  kind: DvQueryResult['type'],
  rows: number,
  shownRows: number,
  evidence: EvidenceSet,
  body: string,
  limit: number,
  evidenceCut: boolean,
  rowCut = false,
): QuerySuccess {
  const clipped = clipText(body, limit)
  const head = summary(kind, rows, shownRows, evidenceCut, clipped.clipped || rowCut)
  const note = rowCut ? `\nNote: The text shows the first ${shownRows} of ${rows} rows. Add LIMIT or narrow FROM/WHERE to see the rest.` : clipped.clipped ? '\nNote: The text was truncated.' : ''
  const text = clipped.text ? `${head}${note}\n\n${clipped.text.trimEnd()}` : `${head}${note}`
  return { ok: true, kind, text, evidence: evidence.toArray(), rows, shownRows }
}

/**
 * Runs one DQL query through the Dataview API and returns Markdown plus the notes the rows came from.
 * The caller has already applied the guards and checked that Dataview is ready.
 */
export async function runDql(
  api: DataviewApiLike,
  dql: string,
  origin: string | undefined,
  limit: number = RESULT_TEXT_CHARS,
): Promise<QueryOutcome> {
  const type = queryType(dql)
  // TABLE and LIST run with ids forced on so every row keeps its source; WITHOUT ID is applied to the output only.
  const dropId = hasWithoutId(dql)
  let response
  try {
    response = await api.query(dql, origin ?? '', type === 'table' || type === 'list' ? { forceId: true } : undefined)
  } catch (error) {
    return failure('QUERY_FAILED', `Dataview could not run the query: ${boundedMessage(error)}`)
  }
  if (!response.successful) return failure('QUERY_FAILED', `Dataview rejected the query: ${boundedMessage(response.error)}${String(response.error).includes("Unrecognized function name 'count'") ? '\nNote: Dataview has no count(). After GROUP BY, count with length(rows).' : ''}`)
  const result = response.value
  try {
    let outcome: QueryOutcome
    switch (result.type) {
      case 'table':
        outcome = table(api, dql, origin, result, dropId, limit); break
      case 'list':
        outcome = list(api, dql, origin, result, dropId, limit); break
      case 'task':
        outcome = task(api, dql, origin, result, limit); break
      case 'calendar':
        outcome = calendar(origin, result, limit); break
      default:
        return failure('QUERY_FAILED', 'Dataview returned a result type this bridge does not support.')
    }
    if (outcome.ok) {
      const displayed = result.type === 'table' ? { ...result, headers: dropId ? result.headers.slice(1) : result.headers, values: result.values.slice(0, outcome.shownRows).map(row => dropId ? row.slice(1) : row) } : result
      const notes = resultNotes(dql, displayed, origin)
      if (notes.length) outcome.text = outcome.text.replace('\n\n', `\n${notes.map(note => `Note: ${note}`).join('\n')}\n\n`)
    }
    return outcome
  } catch (error) {
    return failure('QUERY_FAILED', `Dataview could not render the result: ${boundedMessage(error)}`)
  }
}

export function boundedMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.length > 1000 ? `${text.slice(0, 1000)}...` : text
}
