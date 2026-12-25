import { describe, expect, it } from 'vitest'
import { runDql } from '../src/dql/runQuery'
import { fakeApi, link } from './fakeDataview'

const NOTES: Record<string, Record<string, unknown>> = {
  'P/a.md': { owner: link('People/Mina.md'), team: [link('People/Mina.md'), link('People/Jun.md')], status: 'open', reviewer: link('People/Jun.md') },
  'P/b.md': { owner: link('People/Jun.md'), team: [], status: 'done', reviewer: 'Jun' },
  'P/c.md': { owner: null, team: [link('People/Jun.md')], status: 'open' },
}
const HOME = 'Home/board.md'

/** No query finds a row; the notes have the fields above, and the note of the query has `own`. */
const dataview = (own: Record<string, unknown> = {}, values: unknown[][] = []) => {
  const api = fakeApi((source) => (source.includes('length(filter(rows.')
    ? { type: 'table', headers: ['n'], values: [[1]], idMeaning: { type: 'group', name: 'true', on: { type: 'path' } } }
    : source.startsWith('LIST') ? { type: 'list', values, primaryMeaning: { type: 'path' } } : { type: 'table', headers: ['File'], values, idMeaning: { type: 'path' } }) as never, Object.keys(NOTES))
  api.page = (path) => (path === HOME ? own : NOTES[path])
  return api
}
const notesOf = async (dql: string, own?: Record<string, unknown>, origin: string | undefined = HOME) => {
  const out = await runDql(dataview(own), dql, origin)
  return out.ok ? out.text.split('\n').filter((line) => line.startsWith('Note: ')).map((line) => line.slice(6)) : [out.message]
}

describe('a condition that matches no note', () => {
  it('says that a text never equals a link, before and after a value is chosen', async () => {
    expect(await notesOf('TABLE status FROM "P" WHERE owner = this.person')).toEqual([
      'No row matches because `this.person` has no value in this note yet. With a text in it no row will match either: ' +
      '`owner` is a link in every note that has it, and a text never equals a link. Write owner = link(this.person), which works for a text and for a link.'])
    expect(await notesOf('LIST FROM "P" WHERE this.person = owner AND status = "open"', { person: 'Mina' })).toEqual([
      '`this.person` is the text "Mina": `owner` is a link in every note that has it, and a text never equals a link. Write owner = link(this.person), which works for a text and for a link.'])
  })

  it.each([
    ['TABLE status FROM "P" WHERE owner = "Mina"', '`owner` is a link in every note that has it, and a text never equals a link. Write owner = [[Mina]].'],
    ['TABLE status FROM "P" WHERE (status = "open" AND owner = "[[Mina]]") SORT owner', '`owner` is a link in every note that has it, and a text never equals a link. Write owner = [[Mina]].'],
    ['TABLE status FROM "P" WHERE contains(team, "Mina")', '`team` holds links in every note that has it, and a text never equals a link. Write contains(team, [[Mina]]).'],
    ['TABLE status FROM "P" WHERE team = "Mina"', '`team` holds links in every note that has it, and a text never equals a link. Write contains(team, [[Mina]]).'],
    ['TABLE status FROM "P" WHERE icontains(owner, this["my person"])', 'No row matches because `this["my person"]` has no value in this note yet. With a text in it no row will match either: `owner` is a link in every note that has it, and a text never equals a link. Write icontains(owner, link(this["my person"])), which works for a text and for a link.'],
  ])('names the comparison to write instead: %s', async (dql, note) => {
    expect(await notesOf(dql)).toEqual([note])
  })

  const unset = (name: string) => `\`${name}\` has no value in this note yet, so 0 rows say nothing about the query. To test it, run the query once with a value written in place of \`${name}\`.`
  it.each([
    ['TABLE owner FROM "P" WHERE status = this.stage', ['this.stage']],
    ['TABLE status FROM "P" WHERE this.person != "" AND contains(string(owner), this.person)', ['this.person']],
    ['TABLE status FROM "P" WHERE owner.file.name = this["my person"] AND status = this.stage', ['this["my person"]', 'this.stage']],
    ['TABLE status FROM "P" WHERE owner = link(this.담당자) SORT this.sorted', ['this.담당자']],
  ])('names a property of the note that is still empty, in any expression: %s', async (dql, names) => {
    expect(await notesOf(dql)).toEqual(names.map(unset))
  })

  it('names all of many empty properties in one sentence', async () => {
    expect(await notesOf('LIST FROM "P" WHERE default(this.a, false) OR this.b OR this.c OR this.d')).toEqual([
      '`this.a`, `this.b`, `this.c`, `this.d` have no value in this note yet, so 0 rows say nothing about the query. To test it, run the query once with values written in their place.'])
  })

  it('knows an empty list as no value, and does not repeat what the comparison with a link has said', async () => {
    expect(await notesOf('LIST FROM "P" WHERE contains(this.stages, status)', { stages: [] })).toEqual([unset('this.stages')])
    expect(await notesOf('TABLE status FROM "P" WHERE owner = this.person AND this.person')).toEqual([expect.stringMatching(/^No row matches because `this\.person` has no value/)])
  })

  it.each([
    ['the property holds a link', 'TABLE status FROM "P" WHERE owner = this.person', { person: link('People/Zoe.md') }],
    ['the field holds links and texts', 'TABLE status FROM "P" WHERE reviewer = "Zoe"', {}],
    ['a link is compared', 'TABLE status FROM "P" WHERE owner = [[Zoe]] AND contains(team, link("Zoe"))', {}],
    ['a part of the link is read', 'TABLE status FROM "P" WHERE owner.file.name = "Zoe" AND string(owner) = "Zoe"', {}],
    ['the comparison is another one', 'TABLE status FROM "P" WHERE owner != "Mina" AND status = "gone"', {}],
    ['the text is joined to another', 'TABLE status FROM "P" WHERE owner = "Mi" + "na"', {}],
    ['it is no condition', 'TABLE owner = "Mina" FROM "P" WHERE status = "gone"', {}],
    ['the property of the note has a value', 'TABLE status FROM "P" WHERE contains(string(owner), this.person)', { person: 'Zoe' }],
    ['only the file of the note is read', 'TABLE status FROM "P" WHERE owner = this.file.link', {}],
    ['the empty property stands outside WHERE', 'TABLE this.person FROM "P" WHERE status = "gone" SORT this.person', {}],
  ])('keeps the general advice when %s', async (_why, dql, own) => {
    expect((await notesOf(dql, own))[0]).toMatch(/^If you expected rows/)
  })

  it('says nothing of it when rows are found, and does not read the notes', async () => {
    const api = dataview({}, [[link('P/a.md')]])
    const out = await runDql(api, 'TABLE status FROM "P" WHERE owner = "Mina" OR status = "open"', HOME)
    expect(out.ok && out.text).not.toContain('never equals')
    expect(api.pageCalls.length).toBeLessThanOrEqual(1)
  })
})
