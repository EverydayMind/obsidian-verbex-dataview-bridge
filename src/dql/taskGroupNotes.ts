import { tokenize } from './fromScanner'
import { quoted } from './groupSort'

const structural = new Set(['path', 'line', 'list', 'children', 'subtasks', 'parent', 'section', 'header', 'link', 'text', 'visual', 'status', 'checked', 'completed', 'fullyCompleted', 'task', 'real', 'annotated', 'lineCount', 'blockId', 'position', 'symbol', 'file'])

/** What a grouping shows of its keys. `broken` when that holds for every task, so that the query groups nothing. */
export type KeyFact = { text: string; broken: boolean }

/** How many of the first links are named; the count says how many there are. */
const NAMED = 6

/** The name of the note that a link of the task leads to, without its folder. */
function linkName(link: unknown): string {
  const path = typeof link === 'string' ? link : (link as { path?: unknown } | null | undefined)?.path
  return typeof path === 'string' ? path.replace(/^.*\//, '').replace(/\.md$/i, '') : ''
}

function keyText(key: unknown): string {
  if (key == null || key === '' || (Array.isArray(key) && !key.length)) return '(no value)'
  if (Array.isArray(key)) return key.map(keyText).join(' + ')
  const link = typeof key === 'object' ? linkName(key) : ''
  const text = link ? `[[${link}]]` : (typeof key === 'string' ? key : JSON.stringify(key) ?? '').replace(/\s+/g, ' ').trim()
  return text.length > 40 ? `${text.slice(0, 40)}…` : text
}

/**
 * How many groups there are and how many rows each holds. Counted from the text it goes wrong, and the text may be cut.
 * `room` bounds the list of groups, not the sentence around it.
 */
export function taskGroupCounts(groups: Array<{ key: unknown; rows: number }>, room: number): string | undefined {
  if (groups.length < 2) return undefined
  const named: string[] = []
  for (const group of groups) {
    const next = `${keyText(group.key)}: ${group.rows}`
    if ([...named, next].join(', ').length > room) break
    named.push(next)
  }
  const rest = groups.length - named.length
  if (!named.length) return `The result has ${groups.length} groups.`
  return `The result has ${groups.length} groups. Rows in each: ${named.join(', ')}${rest ? `, and ${rest} more group${rest === 1 ? '' : 's'}` : ''}.`
}

/** What stands after GROUP BY, up to AS or the next clause. */
function groupExpression(dql: string): string {
  const tokens = tokenize(dql) ?? []
  const word = (i: number, value: string) => tokens[i]?.type === 'word' && tokens[i].text.toLowerCase() === value
  const index = tokens.findIndex((token, i) => token.depth === 0 && word(i, 'group') && word(i + 1, 'by'))
  const start = index + 2
  if (index < 0 || !tokens[start]) return ''
  const end = tokens.findIndex((token, i) => i > start && token.depth === 0 && token.type === 'word' && ['as', 'sort', 'where', 'limit', 'flatten', 'group'].includes(token.text.toLowerCase()))
  return dql.slice(tokens[start].start, end < 0 ? dql.length : tokens[end].start).trim()
}

/**
 * regexreplace gives the text back as it was when its pattern matches nothing. Every task is then a group of its own,
 * which looks like a result.
 */
export function unmatchedKeyNote(dql: string, values: unknown[], cut: boolean): KeyFact | undefined {
  const expression = groupExpression(dql)
  if (!/^regexreplace\s*\(/i.test(expression)) return undefined
  let total = 0
  let unmatched = 0
  for (const group of values as Array<{ key?: unknown; rows?: unknown }>) {
    if (!Array.isArray(group?.rows)) return undefined
    for (const row of group.rows as Array<{ text?: unknown }>) {
      total++
      if (typeof group.key === 'string' && group.key === row?.text) unmatched++
    }
  }
  if (!unmatched) return undefined
  const any = expression.includes('[^]') ? ' In this pattern [^] means any character; write [^\\]] for any character except ].' : ''
  if (unmatched === total && total > 1 && !cut)
    return { broken: true, text: `GROUP BY regexreplace groups nothing. Its pattern matches none of the ${total} tasks, so the key of each is its whole text.${any}` }
  const tasks = unmatched === total ? `all ${total} tasks` : `${unmatched} of ${total} tasks`
  return {
    broken: false,
    text: `${cut ? 'Among the returned tasks, the' : 'The'} GROUP BY key is the whole task text for ${tasks}: the pattern in regexreplace does not match ${unmatched === total ? 'any of them' : 'those'}.${any}`,
  }
}

export function taskGroupNote(dql: string, values: unknown[], cut: boolean): KeyFact | undefined {
  const expression = groupExpression(dql)
  if (!expression) return undefined
  let total = 0
  let empty = 0
  const own = new Set<string>()
  const inherited = new Set<string>()
  const firstLinks = new Set<string>()
  let linked = 0
  const visit = (items: unknown[], missing: boolean) => {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      if ('key' in record && Array.isArray(record.rows)) {
        visit(record.rows, missing || record.key == null || record.key === '')
      } else {
        total++
        if (missing) empty++
        const first = Array.isArray(record.outlinks) ? linkName(record.outlinks[0]) : ''
        if (first) {
          linked++
          firstLinks.add(first)
        }
        // Dataview copies the fields of the note onto every task; the task's own fields are what a grouping usually needs.
        const note = (record.file as { frontmatter?: Record<string, unknown> } | undefined)?.frontmatter ?? {}
        for (const [key, value] of Object.entries(record)) {
          if (structural.has(key) || value == null || (Array.isArray(value) && !value.length)) continue
          ;(key in note ? inherited : own).add(key)
        }
      }
    }
  }
  visit(values, false)
  if (!empty || !total) return undefined
  const of = (some: number) => (some === total ? `all ${total} tasks` : `${some} of ${total} tasks`)
  const scope = cut ? ' Among the returned tasks,' : ''
  const name = (key: string) => (key === 'outlinks' ? 'outlinks (links in the task text)' : key)
  const names = [...[...own].sort().map(name), ...[...inherited].sort()].slice(0, 8)
  const fields = names.length ? ` Fields these tasks have: ${names.join(', ')}.` : ''
  // A person is often named only by a link in the text; the values show whether the first link is what was meant.
  const linkTexts = [...firstLinks].map((link) => `[[${link}]]`)
  const links = linked && !/\boutlinks\b/i.test(expression)
    ? ` outlinks[0], the first link in the task text, has a value for ${of(linked)}: ${linkTexts.slice(0, NAMED).join(', ')}${linkTexts.length > NAMED ? ', …' : ''} (${linkTexts.length} ${linkTexts.length === 1 ? 'value' : 'values'}).`
    : ''
  if (empty === total && total > 1 && values.length === 1 && !cut)
    return { broken: true, text: `GROUP BY ${quoted(expression)} groups nothing. It is empty for all ${total} tasks, so they stand under one heading without a name.${fields}${links}` }
  return { broken: false, text: `${scope} the GROUP BY key is empty for ${of(empty)} (${quoted(expression)}).${fields}${links}`.trimStart().replace(/^the /, 'The ') }
}
