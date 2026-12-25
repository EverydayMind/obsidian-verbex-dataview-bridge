import { MAX_EVIDENCE_PATHS } from '../provider/protocol'
import type { DataviewApiLike } from './dataviewTypes'
import type { QueryOutcome } from './runQuery'

const TASK_KEYS = new Set('symbol link section text tags line lineCount list outlinks path children task annotated position subtasks real header parent blockId status checked completed fullyCompleted'.split(' '))
const quote = (value: unknown): string => {
  const text = String(value).replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim()
  return `"${text.slice(0, 80).replace(/"/g, '\\"')}"${text.length > 80 ? ' (truncated)' : ''}`
}
const fieldName = (value: string): string => value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 60)
const canonicalize = (value: string): string => (value.match(/\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*|[0-9\p{Letter}_-]+|\s+/gu) ?? []).map(part => /^\s/u.test(part) ? '-' : /^[0-9\p{Letter}_-]/u.test(part) ? part.toLocaleLowerCase() : part).join('')
const typeName = (api: DataviewApiLike, value: unknown): string => api.value!.typeOf(value)
const display = (value: unknown): string => {
  if (value && typeof value === 'object') {
    const v = value as { path?: string; toISODate?: () => string | null; toString?: () => string }
    if (v.path) return `[[${v.path}]]`
    if (typeof v.toISODate === 'function') {
      const iso = v.toISODate()
      if (iso) return iso
    }
  }
  return String(value)
}

const formatRanked = (items: unknown[]): string => {
  const counts = new Map<string, number>()
  for (const value of items) { const s = display(value); counts.set(s, (counts.get(s) ?? 0) + 1) }
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const shown = ranked.length > 30 ? 3 : 8
  return `${ranked.length > shown ? `${ranked.length} distinct values; first ${shown}: ` : ''}${ranked.slice(0, shown).map(([v, n]) => `${quote(v)} (${n})`).join(', ')}`
}

export function collectFields(api: DataviewApiLike, source: string, origin?: string): QueryOutcome {
  let paths: string[]
  try { paths = [...new Set(Array.from(api.pagePaths(source, origin ?? '')))] } catch (error) {
    return { ok: false, code: 'INVALID_ARGUMENT', retryable: false, message: `FROM source could not be resolved (${error instanceof Error ? error.name.slice(0, 64).replace(/[^a-zA-Z0-9_]/g, '') || 'Error' : 'non-Error exception'}). Check the FROM source syntax.` }
  }
  const evidence = new Set(paths)
  if (origin) evidence.add(origin)
  if (evidence.size > MAX_EVIDENCE_PATHS) return { ok: false, code: 'SOURCE_LIMIT', retryable: false, message: `This source selects more than ${MAX_EVIDENCE_PATHS} notes (the limit). Narrow FROM to one folder, tag or link. Every result's source notes count toward how many notes Verbex reads in one turn, so querying folder after folder can use that up; ask for the part that matters.` }
  const success = (text: string): QueryOutcome => ({ ok: true, kind: 'list', text, evidence: [...evidence], rows: paths.length, shownRows: paths.length })
  const applied = `Applied from: ${source ? JSON.stringify(source.slice(0, 128)) + (source.length > 128 ? ' (truncated)' : '') : '(whole vault)'}; origin: ${origin ? JSON.stringify(origin.slice(0, 128)) + (origin.length > 128 ? ' (truncated)' : '') : '(none)'}.`
  if (!paths.length) return success(`FROM selects no notes.\n${applied}`)
  const pages: Record<string, unknown>[] = []
  let unreadable = 0
  let totalTasks = 0
  let completed = 0
  const taskFields = new Map<string, number>()
  const firstLinks: unknown[] = []
  for (const path of paths) {
    const page = api.page!(path, origin ?? '') as Record<string, unknown> | undefined
    const file = page?.file as { path?: string; tasks?: Iterable<Record<string, unknown>> } | undefined
    if (!page || file?.path !== path) { unreadable++; continue }
    pages.push(page)
    const seen = new Set<string>()
    for (const task of file.tasks ?? []) {
      const id = `${String(task.path)}:${String(task.line)}`
      if (seen.has(id)) continue
      seen.add(id); totalTasks++; if (task.completed === true) completed++
      for (const [key, value] of Object.entries(task)) if (!TASK_KEYS.has(key) && value != null) taskFields.set(key, (taskFields.get(key) ?? 0) + 1)
      const first = Array.from((task.outlinks ?? []) as Iterable<unknown>)[0]
      if (first != null) firstLinks.push(first)
    }
  }
  const keys = new Set(pages.flatMap((page) => Object.keys(page).filter((key) => key !== 'file')))
  const aliases = new Map<string, string[]>()
  for (const key of [...keys]) {
    const canonical = canonicalize(key)
    if (canonical !== key && keys.has(canonical) && pages.every((page) => JSON.stringify(page[key]) === JSON.stringify(page[canonical]))) {
      keys.delete(key); aliases.set(canonical, [...(aliases.get(canonical) ?? []), key])
    }
  }
  const lines = [`Fields in ${paths.length} selected notes.`, applied]
  if (unreadable) lines.push(`${unreadable} notes could not be read from the index.`)
  const sorted = [...keys].sort((a, b) => pages.filter(p => p[b] != null).length - pages.filter(p => p[a] != null).length || a.localeCompare(b))
  if (sorted.length > 40) lines.push(`Showing 40 of ${sorted.length} fields; remaining fields omitted.`)
  const allTypes = new Set<string>()
  for (const key of sorted.slice(0, 40)) {
    const values = pages.map(p => p[key]).filter(v => v != null)
    const types = new Set(values.map(v => typeName(api, v)))
    for (const type of types) allTypes.add(type)
    const samples: unknown[] = values.flatMap(v => Array.isArray(v) ? v as unknown[] : [v])
    const numeric = values.filter((v): v is number => typeof v === 'number')
    const dateSamples = types.has('date') ? samples.filter(v => typeName(api, v) === 'date').map(display).sort() : []
    const nonDateSamples = dateSamples.length ? samples.filter(v => typeName(api, v) !== 'date') : []
    const summary =
      numeric.length === values.length && numeric.length
        ? `${Math.min(...numeric)} ~ ${Math.max(...numeric)}`
        : dateSamples.length
          ? nonDateSamples.length
            ? `${quote(dateSamples[0])} ~ ${quote(dateSamples[dateSamples.length - 1])} (${dateSamples.length} date${dateSamples.length === 1 ? '' : 's'}); ${nonDateSamples.length} non-date: ${formatRanked(nonDateSamples)}`
            : `${quote(dateSamples[0])} ~ ${quote(dateSamples[dateSamples.length - 1])}`
          : formatRanked(samples)
    const names = [...types].map(t => t === 'string' ? 'text' : t === 'array' ? `list (${[...new Set(samples.map(v => typeName(api, v)))].join(', ')})` : t).join(', ')
    lines.push(`${fieldName(key)}${(aliases.get(key) ?? []).map(a => ` (${quote(fieldName(a))})`).join('')}: ${values.length} notes, ${pages.length - values.length} missing; ${names || 'no values'}; ${summary}`)
  }
  if (allTypes.has('link')) lines.push('Compare links with links, e.g. contains(attendees, [[Name]]) or this.file.link, not text.')
  if (allTypes.has('array')) lines.push('Use contains() for lists.')
  if (allTypes.has('date')) lines.push('Compare dates with date(2026-10-01).')
  if ([...keys, ...[...aliases.values()].flat()].some(k => /\s/.test(k))) lines.push('For names with spaces use row["field name"].')
  lines.push(`Tasks: ${totalTasks} total, ${completed} completed, ${totalTasks - completed} incomplete.`)
  for (const [key, count] of taskFields) lines.push(`Task field ${fieldName(key)}: ${count} tasks with a value.`)
  // A person or project is often named only by a link in the task text, which no field name shows.
  if (firstLinks.length) lines.push(`Task field outlinks (links in the task text): ${firstLinks.length} tasks with a value. outlinks[0], the first link: ${formatRanked(firstLinks)}`)
  if (totalTasks) lines.push(`Use TASK for tasks, due for deadlines, ${firstLinks.length ? 'completed for completion, and outlinks[0] for the first name linked in the task text.' : 'and completed for completion.'}`)
  const text = lines.join('\n')
  const marker = `\nText truncated: ${text.length} characters total.`
  return success(text.length > 8000 ? text.slice(0, 8000 - marker.length) + marker : text)
}
