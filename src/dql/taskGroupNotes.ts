import { tokenize } from './fromScanner'

const structural = new Set(['path', 'line', 'list', 'children', 'subtasks', 'parent', 'section', 'header', 'link', 'text', 'visual', 'status', 'checked', 'completed', 'fullyCompleted', 'task', 'real', 'annotated', 'lineCount', 'blockId', 'position', 'symbol', 'file'])

export function taskGroupNote(dql: string, values: unknown[], cut: boolean): string | undefined {
  const tokens = tokenize(dql) ?? []
  const word = (i: number, value: string) => tokens[i]?.type === 'word' && tokens[i].text.toLowerCase() === value
  const index = tokens.findIndex((token, i) => token.depth === 0 && word(i, 'group') && word(i + 1, 'by'))
  if (index < 0 || !tokens[index + 2]) return undefined
  const start = index + 2
  const end = tokens.findIndex((token, i) => i > start && token.depth === 0 && token.type === 'word' && ['as', 'sort', 'where', 'limit', 'flatten', 'group'].includes(token.text.toLowerCase()))
  const expression = dql.slice(tokens[start].start, end < 0 ? dql.length : tokens[end].start).trim()
  let total = 0
  let empty = 0
  const own = new Set<string>()
  const inherited = new Set<string>()
  const visit = (items: unknown[], missing: boolean) => {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      if ('key' in record && Array.isArray(record.rows)) {
        visit(record.rows, missing || record.key == null || record.key === '')
      } else {
        total++
        if (missing) empty++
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
  const count = empty === total ? `all ${total} tasks` : `${empty} of ${total} tasks`
  const scope = cut ? ' Among the returned tasks,' : ''
  const name = (key: string) => (key === 'outlinks' ? 'outlinks (links in the task text)' : key)
  const names = [...[...own].sort().map(name), ...[...inherited].sort()].slice(0, 8)
  return `${scope} the GROUP BY key is empty for ${count} (${expression}).${names.length ? ` Fields these tasks have: ${names.join(', ')}.` : ''}`.trimStart().replace(/^the /, 'The ')
}
