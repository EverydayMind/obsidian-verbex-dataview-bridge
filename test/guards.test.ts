import { describe, expect, it } from 'vitest'
import { MAX_QUERY_CHARS, guardQuery, hasWithoutId, normalizeNotePath, queryType } from '../src/dql/guards'

describe('guardQuery', () => {
  it('accepts plain DQL of every type, any case', () => {
    for (const dql of ['TABLE a FROM "x"', 'list', 'Task WHERE !completed', '  \n calendar due', 'LIST WITHOUT ID file.name'])
      expect(guardQuery(dql), dql).toEqual({ ok: true, dql })
  })
  it('refuses empty, non-string and over-long input', () => {
    for (const value of ['', '   \n', undefined, null, 5, {}]) expect(guardQuery(value).ok).toBe(false)
    expect(guardQuery('TABLE ' + 'a'.repeat(MAX_QUERY_CHARS)).ok).toBe(false)
    expect(guardQuery('TABLE ' + 'a'.repeat(MAX_QUERY_CHARS - 6)).ok).toBe(true)
  })
  it('refuses code fences, DataviewJS and inline JS', () => {
    const bad = [
      '```dataview\nTABLE a\n```',
      '~~~\nTABLE a\n~~~',
      'TABLE a\n```',
      'dataviewjs dv.table(["a"], [])',
      'TABLE $= dv.current().file.name',
      'TABLE x WHERE dv.pages().length > 1',
      '$= dv.pages()',
      '= this.file.name',
      'FROM "x"',
      'SELECT * FROM x',
      'TABLEX a',
    ]
    for (const dql of bad) expect(guardQuery(dql), dql).toMatchObject({ ok: false })
  })
  it('allows lambda arrows and the word dv inside a longer identifier', () => {
    expect(guardQuery('TABLE map(rows, (r) => r.file.name) AS n FROM "x" GROUP BY file.folder').ok).toBe(true)
    expect(guardQuery('TABLE advice FROM "x"').ok).toBe(true)
  })
  it('allows dataviewjs, dv. and $= inside quoted folder names and string literals', () => {
    for (const dql of [
      'LIST FROM "DataviewJS"',
      'TABLE file.name WHERE contains(file.name, "dv.log")',
      'TABLE file.name WHERE contains(title, "dataviewjs")',
      'TABLE file.name WHERE contains(body, "$= dv.current()")',
      'TABLE file.name WHERE url = "https://dv.example.com"',
      'TABLE file.name WHERE title = "say \\"dv.log\\" and \\"dataviewjs\\""',
    ])
      expect(guardQuery(dql), dql).toEqual({ ok: true, dql })
  })
  it('still refuses DataviewJS and inline JS outside string literals or with unclosed/ambiguous quotes', () => {
    for (const dql of [
      'LIST FROM "DataviewJS" WHERE dv.pages().length > 0',
      'TABLE "$=" WHERE $= dv.current()',
      'TABLE x WHERE title = "unclosed dv.pages()',
      'TABLE x WHERE title = "escaped \\" dv.pages()',
      'TABLE x WHERE title = "escaped \\\\" + dv.pages()',
      'LIST FROM "DataviewJS',
      'TABLE (x WHERE contains(x, "dv.log")',
      'TABLE "```dataviewjs"',
    ])
      expect(guardQuery(dql), dql).toMatchObject({ ok: false })
  })
})

describe('header detection', () => {
  it('detects WITHOUT ID with any case and whitespace', () => {
    expect(hasWithoutId('TABLE WITHOUT ID a, b')).toBe(true)
    expect(hasWithoutId('table without id a')).toBe(true)
    expect(hasWithoutId('LIST\n  WITHOUT\tID file.name')).toBe(true)
    expect(hasWithoutId('  \nTABLE   Without   Id\na')).toBe(true)
  })
  it('does not see it elsewhere', () => {
    expect(hasWithoutId('TABLE a FROM "x" WHERE title = "WITHOUT ID"')).toBe(false)
    expect(hasWithoutId('TABLE without_id_column FROM "x"')).toBe(false)
    expect(hasWithoutId('TASK WITHOUT ID')).toBe(false)
    expect(hasWithoutId('TABLE WITHOUT IDENTITY a')).toBe(false)
  })
  it('reads the query type', () => {
    expect(queryType('  Table x')).toBe('table')
    expect(queryType('CALENDAR d')).toBe('calendar')
    expect(queryType('nope')).toBeUndefined()
  })
})

describe('normalizeNotePath', () => {
  it('accepts vault-relative .md paths', () => {
    expect(normalizeNotePath('Projects/Plan.md')).toBe('Projects/Plan.md')
    expect(normalizeNotePath('/A/b.MD')).toBe('A/b.MD')
    expect(normalizeNotePath('A\\b.md')).toBe('A/b.md')
  })
  it('refuses non-notes, traversal and junk', () => {
    for (const value of ['a.txt', '../a.md', 'a/../b.md', '', 5, null, 'a//b.md', 'a\u0000.md', 'x'.repeat(1030) + '.md'])
      expect(normalizeNotePath(value), String(value)).toBeUndefined()
  })
})
