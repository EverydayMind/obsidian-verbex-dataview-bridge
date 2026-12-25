import { describe, expect, it } from 'vitest'
import { runDql } from '../src/dql/runQuery'
import { fakeApi, link } from './fakeDataview'

const isCount = (source: string) => source.includes('length(filter(rows.')
/** Answers the count query with `counts` and every other query with one note. */
const dataview = (counts: number[], pages = ['P/a.md']) =>
  fakeApi((source) => (isCount(source)
    ? { type: 'table', headers: counts.map(() => 'n'), values: [counts], idMeaning: { type: 'group', name: 'true', on: { type: 'path' } } }
    : source.startsWith('LIST')
      ? { type: 'list', values: [link('P/a.md')], primaryMeaning: { type: 'path' } }
      : { type: 'table', headers: ['File', 'n'], values: [[link('P/a.md'), 1]], idMeaning: { type: 'path' } }) as never, pages)
const textOf = async (api: ReturnType<typeof fakeApi>, dql: string) => { const out = await runDql(api, dql, undefined); return out.ok ? out.text : out.message }

describe('fields that no selected note has', () => {
  it('says that a field of tasks is empty in a TABLE of notes, and what to write instead', async () => {
    const api = dataview([0])
    expect(await textOf(api, 'TABLE n FROM "P" WHERE !completed')).toContain(
      'Note: No note that FROM selects has a value in the field completed. The rows of TABLE and LIST are notes, not tasks, so !completed is true for every note. ' +
      'For tasks use TASK, or add FLATTEN file.tasks AS t and write t.completed.')
    expect(api.calls[1].source).toBe('TABLE WITHOUT ID length(filter(rows.completed, (x) => x != null)) FROM "P" GROUP BY true')
  })

  it('names only the fields that are missing, in a LIST too', async () => {
    const text = await textOf(dataview([1, 0, 0]), 'LIST FROM "P" WHERE status != "done" AND contains(text, "x") SORT stauts')
    expect(text).toContain('has a value in the fields text, stauts.')
    expect(text).toContain('not tasks. For tasks use TASK, or add FLATTEN file.tasks AS t and write t.text.')
  })

  it('points to the field list when the name is no field of tasks', async () => {
    expect(await textOf(dataview([0]), 'TABLE n FROM "P" WHERE stauts != "done"')).toContain('has a value in the field stauts. `fields` lists the fields they have.')
  })

  it('says nothing when a note has the field', async () => {
    expect(await textOf(dataview([3]), 'TABLE n FROM "P" WHERE !archived')).not.toContain('No note that FROM selects')
  })

  it.each([
    'TABLE n FROM "P"',
    'TABLE wrong AS "W" FROM "P" LIMIT 3',
    'TABLE n FROM "P" FLATTEN file.tasks AS t WHERE !t.completed SORT t.text ASC',
    'TABLE n FROM "P" WHERE length(filter(file.tasks, (t) => !t.completed)) > 0',
    'TABLE n FROM "P" WHERE file.mtime >= date(today) - dur(7 days) SORT file.name DESC',
    'TABLE n FROM "P" GROUP BY file.folder AS "place" SORT place, length(rows), key',
    'TABLE n FROM "P" WHERE row["due date"] AND this.file.name',
  ])('asks nothing for names that the query or the language gives: %s', async (dql) => {
    const api = dataview([0])
    await runDql(api, dql, undefined)
    expect(api.calls.filter((call) => isCount(call.source))).toEqual([])
  })

  it('stays silent when it cannot tell', async () => {
    const many = dataview([0], Array.from({ length: 2001 }, (_, i) => `P/${i}.md`))
    expect(await textOf(many, 'TABLE n WHERE !completed')).not.toContain('No note')
    expect(many.calls).toHaveLength(1)
    const empty = fakeApi((source) => ({ type: 'table', headers: ['File'], values: isCount(source) ? [] : [[link('P/a.md')]], idMeaning: { type: 'path' } }) as never, [])
    expect(await textOf(empty, 'TABLE n FROM "P" WHERE !completed')).not.toContain('No note')
    const failing = fakeApi((source) => (isCount(source) ? 'broken' : { type: 'table', headers: ['File'], values: [[link('P/a.md')]], idMeaning: { type: 'path' } }) as never, ['P/a.md'])
    expect(await textOf(failing, 'TABLE n FROM "P" WHERE !completed')).toContain('Dataview TABLE result: 1 row')
    const unsure = dataview([0])
    await runDql(unsure, 'TABLE n FROM csv("x.csv") WHERE !completed', undefined)
    expect(unsure.calls).toHaveLength(1)
  })
})
