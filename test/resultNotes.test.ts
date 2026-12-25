import { describe, expect, it } from 'vitest'

import type { DvTableResult } from '../src/dql/dataviewTypes'
import { resultNotes } from '../src/dql/resultNotes'
import { runDql } from '../src/dql/runQuery'

import { fakeApi, link } from './fakeDataview'

const table = (headers: string[], values: unknown[][]): DvTableResult => ({ type: 'table', headers, values, idMeaning: { type: 'path' } })
const repeated = (dql: string, result: DvTableResult) => resultNotes(dql, result).filter((note) => note.startsWith('The columns '))

describe('a column that repeats the first one', () => {
  const notes = [link('30 Policy/A.md'), link('30 Policy/B.md')]
  const rows = notes.map((note) => [note, { ...note, display: 'Title' }, 'open', note])

  it('is named with the way to leave the first one out', () => {
    expect(repeated('TABLE file.link AS "제목", status, file.link AS "Note"', table(['File', '제목', 'status', 'Note'], rows))).toEqual([
      'The columns File and 제목 show the same link in all 2 rows. Dataview puts File first in every TABLE; TABLE WITHOUT ID leaves it out.',
      'The columns File and Note show the same link in all 2 rows. Dataview puts File first in every TABLE; TABLE WITHOUT ID leaves it out.',
    ])
    expect(repeated('TABLE file.link AS "제목"', table(['File', '제목'], rows.slice(0, 1).map((row) => row.slice(0, 2))))).toHaveLength(1)
  })

  it('is named for the key of the groups', () => {
    const grouped = table(['Group', '상태', 'length(rows)'], [['open', 'open', 3], ['done', 'done', 2]])
    expect(repeated('TABLE key AS "상태", length(rows) GROUP BY status', grouped)).toEqual([
      'The columns Group and 상태 show the same value in all 2 rows. Dataview puts Group first in every grouped TABLE; TABLE WITHOUT ID leaves it out.',
    ])
    expect(repeated('TABLE length(rows) GROUP BY count', table(['Group', 'length(rows)'], [[3, 3]]))).toEqual([])
  })

  it('is not named without the first column, for other notes, for a heading of the note or for empty cells', () => {
    expect(repeated('TABLE WITHOUT ID file.link AS "제목", file.link AS "Note"', table(['제목', 'Note'], notes.map((note) => [note, note])))).toEqual([])
    expect(repeated('TABLE policy', table(['File', 'policy'], [[notes[0], notes[1]], [notes[1], notes[1]]]))).toEqual([])
    expect(repeated('TABLE section', table(['File', 'section'], notes.map((note) => [note, { ...note, type: 'header', subpath: 'Plan' }])))).toEqual([])
    expect(repeated('TABLE key GROUP BY status', table(['Group', 'key'], [[null, null], [null, null]]))).toEqual([])
    expect(repeated('TABLE file.link', table(['File', 'file.link'], []))).toEqual([])
  })
})

describe('a TASK query that asks for columns', () => {
  const rejected = async (dql: string, error = 'Error: \n-- PARSING FAILED ---') => {
    const outcome = await runDql(fakeApi(error), dql, undefined)
    return outcome.ok ? '' : outcome.message
  }

  it('is answered with what TASK does not have and with the TABLE to write', async () => {
    for (const dql of [
      'TASK FROM "20 Meetings" WHERE !completed GROUP BY outlinks[0] AS "Owner" WITHOUT ID length(rows) AS "Open"',
      'TASK WITHOUT ID key FROM "20 Meetings" GROUP BY outlinks[0]',
      'task key AS "Owner", length(rows)\nFROM "20 Meetings" GROUP BY outlinks[0]',
    ])
      expect(await rejected(dql)).toMatch(/\nA TASK query lists the tasks themselves: .* write a TABLE, for example TABLE WITHOUT ID key, length\(rows\) FROM "folder" FLATTEN file\.tasks AS t/)
  })

  it('keeps the general advice for other mistakes', async () => {
    for (const dql of [
      'TASK FROM "20 Meetings" WHERE completed <> date(today)',
      'TASK WHERE text = "without id"',
      'TASK',
      'TABLE owner WITHOUT ID FROM "30 Policy"',
    ])
      expect(await rejected(dql)).toMatch(/\nCheck DQL syntax and field names; call fields to inspect available fields\.$/)
    expect(await rejected('TASK WITHOUT ID x', 'Error: the index is broken')).toMatch(/\nCheck DQL syntax/)
    expect(await rejected('TASK WITHOUT ID count(rows)', "Unrecognized function name 'count'")).toMatch(/\nNote: Dataview has no count\(\)\./)
  })
})
