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
import { emptyConditionNotes } from './emptyConditions'
import { hasGroupBy, scanFrom } from './fromScanner'
import { deadGroupSort } from './groupSort'
import { hasTaskColumns, hasWithoutId, queryType } from './guards'
import { missingFieldNote } from './missingFields'
import { renderValue, RENDER_SETTINGS } from './values'
import { resultNotes } from './resultNotes'
import { taskGroupCounts, taskGroupNote, unmatchedKeyNote } from './taskGroupNotes'

/** Rows shown of a result that is not what the query says. More of them would bury the line that says so. */
const BROKEN_ROWS = 5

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
  /** The query ran, but does not do what it says. */
  broken?: true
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
  } catch (error) {
    const source = scan.kind === 'source' ? JSON.stringify(scan.source.slice(0, 128)) + (scan.source.length > 128 ? ' (truncated)' : '') : '(whole vault)'
    const kind = error instanceof Error ? error.name.slice(0, 64).replace(/[^a-zA-Z0-9_]/g, '') || 'Error' : 'non-Error exception'
    return failure('SOURCE_UNKNOWN', `Could not determine which notes this grouped query reads: pagePaths failed (${kind}); FROM source: ${source}. Check the source syntax or remove GROUP BY.`)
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
  first: string[],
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
  const checked: DvTableResult = {
    ...result,
    headers: dropId ? result.headers.slice(1) : result.headers,
    values: rows.map((row) => (dropId ? row.slice(1) : row)),
  }
  const notes = [...first, ...resultNotes(dql, checked, origin, first.length > 0)]
  if (!rows.length) return done('table', result.values.length, 0, evidence, 'No rows.', limit, evidenceCut, false, notes)
  const problem = rows.length > 1 ? deadGroupSort(dql, 'rows') : undefined
  const rendered = rowBody(renderTable(api, result, dropId, problem ? rows.slice(0, BROKEN_ROWS) : rows), limit, true)
  return done('table', result.values.length, rendered.shown, evidence, rendered.body, limit, evidenceCut, rendered.cut, notes, problem ? [problem] : [])
}

function list(
  api: DataviewApiLike,
  dql: string,
  origin: string | undefined,
  result: DvListResult,
  dropId: boolean,
  limit: number,
  first: string[],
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
  const notes = [...first, ...resultNotes(dql, result, origin, first.length > 0)]
  if (!rows.length) return done('list', result.values.length, 0, evidence, 'No rows.', limit, evidenceCut, false, notes)
  const problem = rows.length > 1 ? deadGroupSort(dql, 'rows') : undefined
  const rendered = rowBody((problem ? shown.slice(0, BROKEN_ROWS) : shown).map(row => api.markdownList([renderValue(api, row)], RENDER_SETTINGS).trimEnd()), limit, false)
  return done('list', result.values.length, rendered.shown, evidence, rendered.body, limit, evidenceCut, rendered.cut, notes, problem ? [problem] : [])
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

function takeTaskItems(values: unknown[], remaining: { left: number }): unknown[] {
  if (remaining.left <= 0) return []
  if (isGrouping(values) && values.length) {
    const out: unknown[] = []
    for (const group of values as Array<{ key: unknown; rows: unknown[] }>) {
      if (remaining.left <= 0) break
      const inner = takeTaskItems(group.rows, remaining)
      if (inner.length) out.push({ key: group.key, rows: inner })
    }
    return out
  }
  const taken = values.slice(0, remaining.left)
  remaining.left -= taken.length
  return taken
}

function renderGroupedTasks(
  api: DataviewApiLike,
  grouped: unknown[],
  kept: number,
  limit: number,
): { body: string; shown: number; cut: boolean } {
  const full = api.markdownTaskList(grouped, RENDER_SETTINGS).trimEnd()
  if (full.length <= limit) return { body: full, shown: kept, cut: false }
  let lo = 1
  let hi = kept - 1
  let bestCount = 0
  let bestBody = ''
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const candidate = api.markdownTaskList(takeTaskItems(grouped, { left: mid }), RENDER_SETTINGS).trimEnd()
    if (candidate.length <= limit) {
      bestCount = mid
      bestBody = candidate
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return { body: bestBody, shown: bestCount, cut: true }
}

function task(api: DataviewApiLike, dql: string, origin: string | undefined, result: DvTaskResult, limit: number): QueryOutcome {
  const evidence = new EvidenceSet(origin ? [origin] : [])
  const pruned = pruneTasks(result.values, evidence)
  if (!pruned.ok) return unreadable()
  const notes = resultNotes(dql, result, origin)
  if (!pruned.kept) return done('task', pruned.total, 0, evidence, 'No rows.', limit, pruned.cut, false, notes)
  if (hasGroupBy(dql) || isGrouping(pruned.values)) {
    const facts = [taskGroupNote(dql, pruned.values, pruned.cut), unmatchedKeyNote(dql, pruned.values, pruned.cut)].filter((fact) => fact !== undefined)
    const broken = facts.find((fact) => fact.broken)
    const unsorted = pruned.kept > 1 ? deadGroupSort(dql, 'tasks') : undefined
    const problems = [...(broken ? [broken.text] : []), ...(unsorted ? [unsorted] : [])]
    const some = problems.length ? takeTaskItems(pruned.values, { left: BROKEN_ROWS }) : pruned.values
    const rendered = renderGroupedTasks(api, taskGroupValues(api, some), problems.length ? countItems(some) : pruned.kept, limit)
    if (broken) return done('task', pruned.total, rendered.shown, evidence, rendered.body, limit, false, false, notes, problems)
    const grouped = taskGroupValues(api, pruned.values)
    // Groups beyond the source-note limit are not returned, so a count of the groups would be of a part.
    const counts = !pruned.cut && isGrouping(grouped)
      ? taskGroupCounts((grouped as Array<{ key: unknown; rows: unknown[] }>).map((group) => ({ key: group.key, rows: countItems(group.rows) })), Math.min(600, Math.floor(limit / 4)))
      : undefined
    if (counts) notes.unshift(counts)
    notes.push(...facts.map((fact) => fact.text))
    return done('task', pruned.total, rendered.shown, evidence, rendered.body, limit, pruned.cut && !problems.length, rendered.cut, notes, problems)
  }
  const descendants = new Set<string>()
  const visit = (item: unknown) => {
    const rec = item as { children?: unknown[]; path?: string; line?: number }
    for (const child of rec.children ?? []) { const c = child as { path?: string; line?: number }; descendants.add(`${c.path}:${c.line}`); visit(child) }
  }
  for (const item of pruned.values) visit(item)
  const skippedCounts = new Map<string, number>()
  for (const item of pruned.values) {
    const rec = item as { path?: string; line?: number }
    const key = `${rec.path}:${rec.line}`
    if (descendants.has(key)) skippedCounts.set(key, (skippedCounts.get(key) ?? 0) + 1)
  }
  const claimDescendants = (item: unknown): number => {
    const rec = item as { children?: unknown[] }
    let claimed = 0
    for (const child of rec.children ?? []) {
      const c = child as { path?: string; line?: number }
      const key = `${c.path}:${c.line}`
      const count = skippedCounts.get(key)
      if (count) {
        claimed += count
        skippedCounts.delete(key)
      }
      claimed += claimDescendants(child)
    }
    return claimed
  }
  let previous = ''
  const chunks: Array<{ text: string; items: number }> = []
  for (const item of pruned.values) {
    const rec = item as { path: string; line?: number }
    if (descendants.has(`${rec.path}:${rec.line}`)) continue
    const rendered = api.markdownTaskList([item], RENDER_SETTINGS).trimEnd()
    const header = rec.path !== previous ? `From [[${rec.path}|${rec.path.split('/').pop()?.replace(/\.md$/i, '') ?? rec.path}]]:` : undefined
    previous = rec.path
    chunks.push({ text: header ? `${header}\n${rendered}` : rendered, items: 1 + claimDescendants(item) })
  }
  const out: string[] = []
  let shown = 0
  let cut = false
  for (const chunk of chunks) {
    const candidate = out.length ? `${out.join('\n')}\n${chunk.text}` : chunk.text
    if (candidate.length > limit) {
      cut = true
      break
    }
    out.push(chunk.text)
    shown += chunk.items
  }
  return done('task', pruned.total, cut ? shown : pruned.kept, evidence, out.join('\n'), limit, pruned.cut, cut, notes)
}

function dateText(value: unknown): string {
  const date = value as { toISODate?: () => string | null; toString?: () => string }
  if (date && typeof date.toISODate === 'function') {
    const iso = date.toISODate()
    if (iso) return iso
  }
  return String(value)
}

function calendar(dql: string, origin: string | undefined, result: DvCalendarResult, limit: number): QueryOutcome {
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
  const notes = resultNotes(dql, result, origin)
  if (!lines.length) return done('calendar', result.values.length, 0, evidence, 'No rows.', limit, evidenceCut, false, notes)
  const rendered = rowBody(lines, limit, false)
  return done('calendar', result.values.length, rendered.shown, evidence, rendered.body, limit, evidenceCut, rendered.cut, notes)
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
  extraNotes: string[] = [],
  problems: string[] = [],
): QuerySuccess {
  const clipped = clipText(body, limit)
  const head = summary(kind, rows, shownRows, evidenceCut, clipped.clipped || rowCut)
  const notes: string[] = []
  if (rowCut) notes.push(`The text shows the first ${shownRows} of ${rows} rows. Add LIMIT or narrow FROM/WHERE to see the rest.`)
  else if (clipped.clipped) notes.push('The text was truncated.')
  notes.push(...extraNotes)
  // A result that begins with a count of rows reads as a success, whatever a note under it says.
  const header = [...problems.map((problem) => `Problem: ${problem}`), head, ...notes.map((note) => `Note: ${note}`)].join('\n')
  const trimmed = clipped.text.trimEnd()
  const text = trimmed ? `${header}\n\n${trimmed}` : header
  return { ok: true, kind, text, evidence: evidence.toArray(), rows, shownRows, ...(problems.length ? { broken: true as const } : {}) }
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
    return failure('QUERY_FAILED', `Dataview could not run the query: ${boundedMessage(error)}. Check the query and Dataview availability.`)
  }
  if (!response.successful) return failure('QUERY_FAILED', `Dataview rejected the query: ${boundedMessage(response.error)}\n${rejectionAdvice(dql, String(response.error))}`)
  const result = response.value
  const ofNotes = result.type === 'table' || result.type === 'list'
  const missing = ofNotes ? await missingFieldNote(api, dql, origin) : undefined
  const first = [...(missing ? [missing] : []), ...(ofNotes && !result.values.length ? emptyConditionNotes(api, dql, origin) : [])]
  try {
    switch (result.type) {
      case 'table':
        return table(api, dql, origin, result, dropId, limit, first)
      case 'list':
        return list(api, dql, origin, result, dropId, limit, first)
      case 'task':
        return task(api, dql, origin, result, limit)
      case 'calendar':
        return calendar(dql, origin, result, limit)
      default:
        return failure('QUERY_FAILED', 'Dataview returned a result type this bridge does not support.')
    }
  } catch (error) {
    return failure('QUERY_FAILED', `Dataview could not render the result: ${boundedMessage(error)}. Check the returned values and try a simpler query.`)
  }
}

/** What to write instead, where Dataview's own message only names the words that may follow. */
function rejectionAdvice(dql: string, error: string): string {
  if (error.includes("Unrecognized function name 'count'")) return 'Note: Dataview has no count(). After GROUP BY, count with length(rows).'
  if (error.includes('PARSING FAILED') && hasTaskColumns(dql))
    return 'A TASK query lists the tasks themselves: it has no columns and no WITHOUT ID. GROUP BY and SORT work in it. For numbers per group write a TABLE, for example TABLE WITHOUT ID key, length(rows) FROM "folder" FLATTEN file.tasks AS t WHERE !t.completed GROUP BY t.outlinks[0].'
  return 'Check DQL syntax and field names; call fields to inspect available fields.'
}

export function boundedMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.length > 1000 ? `${text.slice(0, 1000)}...` : text
}
