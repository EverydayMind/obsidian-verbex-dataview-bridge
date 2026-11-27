import { hasGroupBy, tokenize } from './fromScanner'
import type { DvQueryResult } from './dataviewTypes'

export function resultNotes(dql: string, result: DvQueryResult, origin?: string): string[] {
  const tokens = tokenize(dql) ?? []
  const notes: string[] = []
  const word = (i: number, s: string) => tokens[i]?.type === 'word' && tokens[i].text.toLowerCase() === s
  const grouped = hasGroupBy(dql)
  const count = result.values.length
  if (!count) notes.push('If you expected rows, check the FROM source (folder in quotes, exact name), field names and values (`fields`), and that link fields are compared with links.')
  if (result.type === 'table' && count) {
    result.headers.forEach((header, index) => {
      if (result.values.every(row => row[index] == null)) notes.push(`Column "${header}" is empty in all ${count} rows. ${grouped ? 'After GROUP BY, fields of the grouped notes are read as rows.X, for example sum(rows.X).' : 'Check the field name with `fields`.'}`)
    })
    const tableEnd = tokens.findIndex(t => t.depth === 0 && t.type === 'word' && ['from', 'where', 'group', 'sort', 'flatten', 'limit'].includes(t.text.toLowerCase()))
    const end = tableEnd < 0 ? tokens.length : tableEnd
    const aliases: Array<{ name: string; expression: string }> = []
    for (let i = 0; i < end; i++) if (word(i, 'as') && tokens[i + 1]) aliases.push({ name: tokens[i + 1].text.replace(/^"|"$/g, ''), expression: tokens[i - 1]?.text ?? '' })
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
        if (alias && t.type === 'word' && tokens[j - 1]?.text !== '.' && tokens[j + 1]?.text !== '(') notes.push(`${clause} refers to "${alias.name}", which is also a column name defined with AS. Dataview runs SORT and WHERE before it builds the columns, so here "${alias.name}" is read as a field of the rows, not that column. To sort by the column, sort by its expression (for example length(rows)).`)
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
