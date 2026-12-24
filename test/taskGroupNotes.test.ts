import { describe, expect, it } from 'vitest'
import { taskGroupNote } from '../src/dql/taskGroupNotes'
import { buildTools } from '../src/provider/descriptor'

describe('grouped task facts', () => {
  const task = { path: 'Sample.md', line: 1, due: 'tomorrow', outlinks: ['Person'], children: [] }
  it('reports empty keys and fields from returned tasks', () => {
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: null, rows: [task, task] }], false))
      .toBe('The GROUP BY key is empty for all 2 tasks (owner). Fields these tasks have: due, outlinks (links in the task text).')
  })
  it('lists the fields of the task before those copied from its note and leaves out empty lists', () => {
    const inNote = { ...task, subtasks: [], tags: [], real: true, attendees: ['A'], kind: 'weekly', file: { frontmatter: { attendees: [], kind: '' } } }
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: null, rows: [inNote] }], false))
      .toContain('Fields these tasks have: due, outlinks (links in the task text), attendees, kind.')
  })
  it('reports partial keys and a cut scope', () => {
    expect(taskGroupNote('TASK GROUP BY outlinks[0] AS "Owner"', [{ key: null, rows: [task] }, { key: 'A', rows: [task] }], true))
      .toContain('Among the returned tasks, the GROUP BY key is empty for 1 of 2 tasks (outlinks[0]).')
  })
  it('omits the note when keys have values', () => {
    expect(taskGroupNote('TASK GROUP BY owner', [{ key: 'A', rows: [task] }], false)).toBeUndefined()
  })
})

it('advertises the saved note trigger only when supported', () => {
  const meta = (supported: boolean) => buildTools(true, supported).find(tool => tool.name === 'render_note_blocks')?._meta as Record<string, unknown>
  expect(meta(false)['dev.agentinterop/savedNoteTriggers']).toBeUndefined()
  expect(meta(true)['dev.agentinterop/savedNoteTriggers']).toEqual(['```dataview'])
})
