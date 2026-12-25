import { describe, expect, it } from 'vitest'

import type { DvTableResult } from '../src/dql/dataviewTypes'
import { resultNotes } from '../src/dql/resultNotes'

import { link } from './fakeDataview'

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
