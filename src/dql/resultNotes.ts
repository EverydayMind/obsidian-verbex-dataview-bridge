import { hasGroupBy, tokenize } from './fromScanner'
import { linkPath, type DvLink, type DvQueryResult, type DvTableResult } from './dataviewTypes'
import { hasWithoutId } from './guards'

/** Columns that only repeat the first one, which Dataview adds by itself: TABLE file.link AS "Title". */
function repeatedFirstColumn(result: DvTableResult, grouped: boolean): string[] {
  const { headers, values } = result
  const isLink = linkPath(values[0][0]) !== undefined
  const same = (a: unknown, b: unknown) => a != null && (a === b || linkPath(a) !== undefined && linkPath(a) === linkPath(b) && (a as DvLink).subpath === (b as DvLink).subpath)
  // One row can hold the same number or word in two columns by chance.
  if (!isLink && values.length < 2) return []
  return headers.flatMap((header, index) => index && values.every(row => same(row[0], row[index]))
    ? [`The columns ${headers[0]} and ${header} show the same ${isLink ? 'link' : 'value'} in all ${values.length} rows. Dataview puts ${headers[0]} first in every ${grouped ? 'grouped ' : ''}TABLE; TABLE WITHOUT ID leaves it out.`] : [])
}

export function resultNotes(dql: string, result: DvQueryResult, origin?: string, explained = false): string[] {
  const tokens = tokenize(dql) ?? []
  const notes: string[] = []
  const word = (i: number, s: string) => tokens[i]?.type === 'word' && tokens[i].text.toLowerCase() === s
  const grouped = hasGroupBy(dql)
  const count = result.values.length
  if (!count && !explained) notes.push('If you expected rows, check the FROM source (folder in quotes, exact name), field names and values (`fields`), and that link fields are compared with links.')
  if (result.type === 'table' && count) {
    result.headers.forEach((header, index) => {
      if (result.values.every(row => row[index] == null)) notes.push(`Column "${header}" is empty in all ${count} rows. ${grouped ? 'After GROUP BY, fields of the grouped notes are read as rows.X, for example sum(rows.X).' : 'Check the field name with `fields`.'}`)
    })
    if (!hasWithoutId(dql)) notes.push(...repeatedFirstColumn(result, grouped))
    const tableEnd = tokens.findIndex(t => t.depth === 0 && t.type === 'word' && ['from', 'where', 'group', 'sort', 'flatten', 'limit'].includes(t.text.toLowerCase()))
    const end = tableEnd < 0 ? tokens.length : tableEnd
    const aliases: Array<{ name: string; expression: string; original: string }> = []
    for (let i = 0; i < end; i++) if (word(i, 'as') && tokens[i + 1]) {
      let start = i - 1
      while (start > 0 && !(tokens[start - 1].depth === 0 && tokens[start - 1].text === ',')) start--
      if (word(start, 'table')) start += word(start + 1, 'without') && word(start + 2, 'id') ? 3 : 1
      const original = start < i ? dql.slice(tokens[start].start, tokens[i].start).trim() : ''
      aliases.push({ name: tokens[i + 1].text.replace(/^"|"$/g, ''), expression: tokens[i - 1]?.text ?? '', original: original.length <= 120 ? original : '' })
    }
    const defined = new Set<string>()
    for (let i = end; i < tokens.length; i++) if (word(i, 'as') && tokens[i + 1]) defined.add(tokens[i + 1].text.replace(/^"|"$/g, '').toLowerCase())
    for (let i = 0; i < tokens.length; i++) if (word(i, 'group') && word(i + 1, 'by') && tokens[i + 2]?.type === 'word') defined.add(tokens[i + 2].text.toLowerCase())
    for (let i = end; i < tokens.length; i++) if (word(i, 'sort') || word(i, 'where')) {
      const clause = tokens[i].text.toUpperCase()
      if (clause === 'SORT' && tokens[i + 1]?.type === 'str' && (!tokens[i + 2] || tokens[i + 2].depth === 0 && ['asc', 'desc', 'limit'].includes(tokens[i + 2].text.toLowerCase()))) notes.push(`SORT ${tokens[i + 1].text} sorts by a constant text, so it has no effect. Sort by a field or an expression.`)
      for (let j = i + 1; j < tokens.length; j++) {
        const t = tokens[j]
        if (t.depth === 0 && t.type === 'word' && ['sort', 'where', 'group', 'flatten', 'limit'].includes(t.text.toLowerCase())) break
        const alias = aliases.find(a => a.name.toLowerCase() === t.text.toLowerCase() && a.expression.toLowerCase() !== a.name.toLowerCase() && !defined.has(a.name.toLowerCase()))
        if (alias && t.type === 'word' && tokens[j - 1]?.text !== '.' && tokens[j + 1]?.text !== '(') {
          const direction = tokens[j + 1]?.depth === 0 && /^(asc|desc)$/i.test(tokens[j + 1].text) ? ` ${tokens[j + 1].text}` : ''
          const advice = clause === 'SORT' ? `Write SORT ${alias.original || "<the column's expression>"}${direction} instead.` : `Write the expression instead of ${alias.name}.`
          notes.push(`${clause} ${alias.name} does not ${clause === 'SORT' ? 'sort' : 'filter'} by the column ${alias.name}: Dataview runs ${clause} before it builds the columns. ${advice}`)
        }
      }
    }
    if (grouped && tokens.some((_, i) => word(i, 'without') && word(i + 1, 'id'))) {
      const groupIndex = tokens.findIndex((_, i) => word(i, 'group') && word(i + 1, 'by'))
      const groupName = tokens[groupIndex + 2]?.text.toLowerCase()
      const groupAlias = tokens.slice(groupIndex + 2).findIndex(t => t.depth === 0 && t.type === 'word' && ['as', 'sort', 'where', 'limit', 'flatten', 'group'].includes(t.text.toLowerCase()))
      const aliasIndex = groupIndex + 2 + groupAlias
      const alias = groupAlias >= 0 && word(aliasIndex, 'as') ? tokens[aliasIndex + 1]?.text.replace(/^"|"$/g, '').toLowerCase() : undefined
      if (!tokens.slice(0, end).some((t, i) => t.type === 'word' && tokens[i - 1]?.text !== '.' && tokens[i + 1]?.text !== '(' && ['key', groupName, alias].includes(t.text.toLowerCase()))) notes.push('WITHOUT ID hid the group key. Add key AS "<name>" as the first column to show it.')
    }
  }
  if (!origin && tokens.some((t, i) => (word(i, 'this') && tokens[i - 1]?.text !== '.') || t.type === 'link' && t.text === '[[]]')) notes.push('This query uses this or [[]], but no origin was given, so this refers to no note. Pass origin (the vault path of the note the query is for).')
  return [...new Set(notes)]
}
