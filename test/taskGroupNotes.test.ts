import { describe, expect, it } from 'vitest'
import { taskGroupCounts, taskGroupNote, unmatchedKeyNote } from '../src/dql/taskGroupNotes'
import { buildTools } from '../src/provider/descriptor'

describe('grouped task facts', () => {
  const task = { path: 'Sample.md', line: 1, due: 'tomorrow', outlinks: ['Person'], children: [] }
  it('reports empty keys and fields from returned tasks', () => {
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: null, rows: [task, task] }], false)).toEqual({
      broken: true,
      text: 'GROUP BY owner groups nothing. It is empty for all 2 tasks, so they stand under one heading without a name. Fields these tasks have: due, outlinks (links in the task text). outlinks[0], the first link in the task text, has a value for all 2 tasks: [[Person]] (1 value).',
    })
  })
  it('does not call a grouping broken for one task or for a part of the result', () => {
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: null, rows: [task] }], false)).toMatchObject({ broken: false })
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: null, rows: [task, task] }], true))
      .toMatchObject({ broken: false, text: expect.stringContaining('Among the returned tasks, the GROUP BY key is empty for all 2 tasks (owner).') })
  })
  it('lists the fields of the task before those copied from its note and leaves out empty lists', () => {
    const inNote = { ...task, subtasks: [], tags: [], real: true, attendees: ['A'], kind: 'weekly', file: { frontmatter: { attendees: [], kind: '' } } }
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: null, rows: [inNote] }], false)?.text)
      .toContain('Fields these tasks have: due, outlinks (links in the task text), attendees, kind.')
  })
  it('reports partial keys and a cut scope', () => {
    expect(taskGroupNote('TASK GROUP BY outlinks[0] AS "Owner"', [{ key: null, rows: [task] }, { key: 'A', rows: [task] }], true)?.text)
      .toContain('Among the returned tasks, the GROUP BY key is empty for 1 of 2 tasks (outlinks[0]).')
  })
  it('names what the first link of each task holds, unless the key already is a link', () => {
    const to = (...paths: string[]) => ({ ...task, outlinks: paths.map(path => ({ path, type: 'file', embed: false })) })
    const rows = [...'ABCDEFG'].map(name => to(`People/${name}.md`, 'Plan.md'))
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: null, rows: [...rows, rows[0]] }], false)?.text)
      .toContain(' outlinks[0], the first link in the task text, has a value for all 8 tasks: [[A]], [[B]], [[C]], [[D]], [[E]], [[F]], … (7 values).')
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: null, rows: [to('People/A.md'), to()] }], false)?.text)
      .toContain('has a value for 1 of 2 tasks: [[A]] (1 value).')
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: null, rows: [to()] }], false)?.text).not.toContain('outlinks[0]')
    expect(taskGroupNote('TASK GROUP BY outlinks[1]', [{ key: null, rows: [to('People/A.md')] }], false)?.text).not.toContain('the first link')
  })
  it('omits the note when keys have values', () => {
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: 'A', rows: [task] }], false)).toBeUndefined()
  })
})

describe('group counts', () => {
  const link = (path: string) => ({ path, type: 'file', embed: false })
  it('gives the number of groups and the rows in each', () => {
    expect(taskGroupCounts([{ key: link('People/A.md'), rows: 5 }, { key: null, rows: 2 }, { key: [link('B.md'), link('C.md')], rows: 1 }, { key: 'x'.repeat(50), rows: 3 }], 600))
      .toBe(`The result has 4 groups. Rows in each: [[A]]: 5, (no value): 2, [[B]] + [[C]]: 1, ${'x'.repeat(40)}…: 3.`)
  })
  it('stays within its room and says how many groups it leaves out', () => {
    const groups = Array.from({ length: 12 }, (_, i) => ({ key: `g${i}`, rows: i }))
    expect(taskGroupCounts(groups, 12)).toBe('The result has 12 groups. Rows in each: g0: 0, g1: 1, and 10 more groups.')
    expect(taskGroupCounts(groups, 3)).toBe('The result has 12 groups.')
  })
  it('says nothing about a single group', () => {
    expect(taskGroupCounts([{ key: 'A', rows: 9 }], 600)).toBeUndefined()
  })
})

describe('regexreplace as the key', () => {
  const alone = (text: string) => ({ key: text, rows: [{ text }] })
  const query = (pattern: string) => `TASK FROM "P" WHERE !completed GROUP BY regexreplace(text, "${pattern}", "$1") AS "Owner" SORT due`
  it('says when the pattern matched none of the tasks or only some', () => {
    expect(unmatchedKeyNote(query('.*owner (.+)'), [alone('a'), alone('b')], false))
      .toEqual({ broken: true, text: 'GROUP BY regexreplace groups nothing. Its pattern matches none of the 2 tasks, so the key of each is its whole text.' })
    expect(unmatchedKeyNote(query('.*owner (.+)'), [alone('a')], false))
      .toEqual({ broken: false, text: 'The GROUP BY key is the whole task text for all 1 tasks: the pattern in regexreplace does not match any of them.' })
    expect(unmatchedKeyNote(query('.*owner (.+)'), [alone('a'), { key: 'Kim', rows: [{ text: 'x owner Kim' }, { text: 'y owner Kim' }] }], true))
      .toEqual({ broken: false, text: 'Among the returned tasks, the GROUP BY key is the whole task text for 1 of 3 tasks: the pattern in regexreplace does not match those.' })
  })
  it('says what [^] means where the pattern has it', () => {
    expect(unmatchedKeyNote(query('.*owner \\[\\[([^]]+)\\]\\].*'), [alone('a owner [[Kim]]'), alone('b owner [[Lee]]')], false)?.text)
      .toContain('so the key of each is its whole text. In this pattern [^] means any character; write [^\\]] for any character except ].')
  })
  it('says nothing about keys that were cut out, or other keys', () => {
    expect(unmatchedKeyNote(query('.*owner (.+)'), [{ key: 'Kim', rows: [{ text: 'x owner Kim' }] }], false)).toBeUndefined()
    expect(unmatchedKeyNote('TASK GROUP BY text', [alone('a')], false)).toBeUndefined()
    expect(unmatchedKeyNote('TASK WHERE completed', [{ text: 'a' }], false)).toBeUndefined()
  })
})

it('advertises the saved note trigger only when supported', () => {
  const meta = (supported: boolean) => buildTools(true, supported).find(tool => tool.name === 'render_note_blocks')?._meta as Record<string, unknown>
  expect(meta(false)['dev.agentinterop/savedNoteTriggers']).toBeUndefined()
  expect(meta(true)['dev.agentinterop/savedNoteTriggers']).toEqual(['```dataview'])
})
