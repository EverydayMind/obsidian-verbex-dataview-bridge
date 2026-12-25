import { describe, expect, it } from 'vitest'
import { deadGroupSort } from '../src/dql/groupSort'
import { runDql } from '../src/dql/runQuery'
import { fakeApi, item, link } from './fakeDataview'

const tasks = (dql: string) => deadGroupSort(`TASK FROM "Meetings" WHERE !completed ${dql}`, 'tasks')

describe('a SORT behind GROUP BY', () => {
  it('orders nothing by a field that only the tasks have', () => {
    expect(tasks('GROUP BY outlinks[0]\nSORT due ASC')).toBe(
      'SORT due ASC after GROUP BY orders nothing: it compares the groups, and a group has only key and rows. SORT due ASC before GROUP BY orders the tasks in each group.',
    )
    expect(tasks('group by outlinks[0] as "담당" sort due, file.name desc')).toBe(
      'SORT due, file.name desc after GROUP BY orders nothing: it compares the groups, and a group has only key, 담당 and rows. SORT due, file.name desc before GROUP BY orders the tasks in each group.',
    )
    expect(tasks('GROUP BY outlinks[0] SORT length(file.tasks) DESC')).toContain('SORT length(file.tasks) DESC after')
    expect(tasks('GROUP BY outlinks[0] SORT key ASC, due ASC')).toMatch(/^SORT due ASC after/)
  })
  it.each([
    'GROUP BY outlinks[0] SORT key DESC',
    'GROUP BY outlinks[0] SORT length(rows) DESC',
    'GROUP BY outlinks[0] SORT rows.due ASC',
    'GROUP BY outlinks[0] SORT rows[0].due',
    'GROUP BY outlinks[0] SORT min(map(rows, (r) => r.due))',
    'GROUP BY outlinks[0] AS "담당" SORT 담당 DESC',
    'GROUP BY outlinks[0] AS who SORT who DESC',
    'GROUP BY outlinks[0] AS "담당 부서" SORT row["담당 부서"] DESC',
    'GROUP BY status SORT status DESC',
    'GROUP BY outlinks[0] SORT this.file.name',
    'GROUP BY outlinks[0] FLATTEN rows AS r SORT r.due',
    'GROUP BY outlinks[0] FLATTEN rows SORT rows.due',
    'SORT due ASC GROUP BY outlinks[0]',
    'SORT due ASC',
    'GROUP BY outlinks[0]',
    'GROUP BY outlinks[0] LIMIT 5',
    'WHERE contains(text, "group by x sort due")',
    'SORT due ASC, file.sort // group by a sort due',
  ])('has something to compare in %s', (dql) => {
    expect(tasks(dql)).toBeUndefined()
  })
  it('is not named when the order is there anyway', () => {
    expect(tasks('SORT due ASC GROUP BY outlinks[0] SORT due ASC')).toBeUndefined()
    expect(tasks('GROUP BY file.folder SORT file.folder ASC')).toBeUndefined()
    expect(tasks('GROUP BY file.folder SORT file.folder DESC')).toContain('SORT file.folder DESC after GROUP BY orders nothing')
  })
  it('counts from the last GROUP BY', () => {
    expect(tasks('GROUP BY status SORT status DESC GROUP BY key SORT length(rows) DESC')).toBeUndefined()
    expect(tasks('GROUP BY status AS s GROUP BY rows.kind SORT s')).toContain('a group has only key and rows')
  })
  it('names a way to order the groups of a table', () => {
    expect(deadGroupSort('TABLE length(rows) FROM "Meetings" GROUP BY status SORT date DESC', 'rows')).toBe(
      'SORT date DESC after GROUP BY orders nothing: it compares the groups, and a group has only key, status and rows. SORT date DESC before GROUP BY orders the rows in each group, and SORT min(rows.date) after it orders the groups.',
    )
    expect(deadGroupSort('LIST GROUP BY status SORT upper(kind)', 'rows')).toMatch(/orders the rows in each group\.$/)
  })
  it('names a long expression by its beginning', () => {
    const text = tasks(`GROUP BY outlinks[0] SORT default(due, "${'z'.repeat(7000)}")`)
    expect(text).toMatch(/^SORT default\(due, "z+… after GROUP BY orders nothing/)
    expect(text?.length).toBeLessThan(700)
  })
  it('leaves a query alone that it cannot read', () => {
    expect(deadGroupSort('TASK GROUP BY "a SORT due', 'tasks')).toBeUndefined()
  })
})

describe('the result of such a query', () => {
  const groups = [
    { key: link('People/A.md'), rows: Array.from({ length: 6 }, (_, i) => item(`N${i}.md`, `t${i}`)) },
    { key: link('People/B.md'), rows: [item('M.md', 'u')] },
  ]
  it('begins with the problem, shows a few tasks and still counts the groups', async () => {
    const api = fakeApi({ type: 'task', values: groups } as never)
    const out = await runDql(api, 'TASK GROUP BY outlinks[0] SORT due', undefined)
    expect(out).toMatchObject({ ok: true, rows: 7, shownRows: 5, broken: true })
    expect(out.ok && out.text.split('\n').slice(0, 3)).toEqual([
      expect.stringMatching(/^Problem: SORT due after GROUP BY orders nothing/),
      'Dataview TASK result: 7 rows, 5 shown.',
      'Note: The result has 2 groups. Rows in each: [[A]]: 6, [[B]]: 1.',
    ])
    expect(out.ok && out.evidence).toHaveLength(7)
  })
  it('names both problems when the grouping groups nothing either', async () => {
    const out = await runDql(fakeApi({ type: 'task', values: [{ key: null, rows: groups[0].rows }] } as never), 'TASK GROUP BY owner SORT due', undefined)
    expect(out.ok && out.text.split('\n').slice(0, 3)).toEqual([
      expect.stringMatching(/^Problem: GROUP BY owner groups nothing/),
      expect.stringMatching(/^Problem: SORT due after GROUP BY orders nothing/),
      'Dataview TASK result: 6 rows, 5 shown.',
    ])
  })
  it('does so for a table and a list, and not for one row', async () => {
    const meaning = { type: 'group', name: 'status', on: { type: 'path' } }
    const table = (count: number) => fakeApi({ type: 'table', headers: ['Group', 'n'], values: Array.from({ length: count }, (_, i) => [`s${i}`, i]), idMeaning: meaning } as never, ['A.md'])
    const out = await runDql(table(8), 'TABLE length(rows) FROM "x" GROUP BY status SORT date', undefined)
    expect(out).toMatchObject({ ok: true, rows: 8, shownRows: 5, broken: true })
    expect(out.ok && out.text).toMatch(/^Problem: SORT date after GROUP BY orders nothing/)
    expect(await runDql(table(1), 'TABLE length(rows) FROM "x" GROUP BY status SORT date', undefined)).not.toHaveProperty('broken')
    const list = fakeApi({ type: 'list', values: ['a', 'b'], primaryMeaning: meaning } as never, ['A.md'])
    expect(await runDql(list, 'LIST FROM "x" GROUP BY status SORT date', undefined)).toMatchObject({ ok: true, rows: 2, shownRows: 2, broken: true })
  })
})
