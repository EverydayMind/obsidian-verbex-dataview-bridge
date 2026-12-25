import { describe, expect, it } from 'vitest'
import { runDql } from '../src/dql/runQuery'
import { fakeApi, item, link, listPair } from './fakeDataview'

const path = { type: 'path' } as const
const group = (name: string, on: object = path) => ({ type: 'group', name, on }) as never
const many = (count: number, prefix = 'N/') => Array.from({ length: count }, (_, i) => `${prefix}${i}.md`)

describe('TABLE', () => {
  const table = (rows: unknown[][], idMeaning: object = path, headers = ['File', 'Status']) =>
    ({ type: 'table', headers, values: rows, idMeaning }) as never

  it('forces ids and reports each row id path, origin first', async () => {
    const api = fakeApi(table([[link('A.md'), 'open'], [link('B/C.md'), 'done']]))
    const out = await runDql(api, 'TABLE status FROM "x"', 'Origin.md')
    expect(api.calls[0]).toEqual({ source: 'TABLE status FROM "x"', origin: 'Origin.md', settings: { forceId: true } })
    expect(out).toMatchObject({ ok: true, kind: 'table', rows: 2, shownRows: 2, evidence: ['Origin.md', 'A.md', 'B/C.md'] })
    expect(api.tables[0].headers).toEqual(['File', 'Status'])
  })
  it('drops the id column from the rendered output only for WITHOUT ID', async () => {
    const api = fakeApi(table([[link('A.md'), 'open']], path, ['File', 'Status']))
    const out = await runDql(api, 'TABLE\n  without   ID status', undefined)
    expect(api.tables[0]).toEqual({ headers: ['Status'], values: [['open']] })
    expect(out).toMatchObject({ ok: true, evidence: ['A.md'] })
    expect(out.ok && out.text).not.toContain('A.md')
    expect(api.calls[0].origin).toBe('')
  })
  it('uses header links for path meaning: heading and block links count as their file', async () => {
    const api = fakeApi(table([[link('A.md', 'header'), 1], [link('A.md', 'block'), 2]]))
    const out = await runDql(api, 'TABLE n', undefined)
    expect(out.ok && out.evidence).toEqual(['A.md'])
  })
  it('refuses when a row id is not a link', async () => {
    const api = fakeApi(table([['plain', 1]]))
    expect(await runDql(api, 'TABLE n', undefined)).toMatchObject({ ok: false, code: 'SOURCE_UNKNOWN' })
  })
  it('reports Dataview errors as QUERY_FAILED, not retryable', async () => {
    expect(await runDql(fakeApi('Parse error'), 'TABLE (', undefined)).toMatchObject({ ok: false, code: 'QUERY_FAILED', retryable: false })
    const throwing = fakeApi('x')
    throwing.query = async () => {
      throw new Error('boom')
    }
    expect(await runDql(throwing, 'TABLE a', undefined)).toMatchObject({ ok: false, code: 'QUERY_FAILED' })
  })
  it('says so for an empty result', async () => {
    const out = await runDql(fakeApi(table([])), 'TABLE a', 'O.md')
    expect(out).toMatchObject({ ok: true, rows: 0, shownRows: 0, evidence: ['O.md'] })
    expect(out.ok && out.text).toContain('No rows.')
  })

  describe('GROUP BY', () => {
    const grouped = (rows: unknown[][] = [['Projects', 3]]) => table(rows, group('folder'), ['folder', 'n'])
    it('uses every page the FROM selects as evidence, plus origin, and still drops the key column for WITHOUT ID', async () => {
      const api = fakeApi(grouped(), ['P/a.md', 'P/b.md'])
      const out = await runDql(api, 'TABLE WITHOUT ID length(rows) FROM "P" GROUP BY file.folder', 'Origin.md')
      expect(api.pageCalls).toEqual([{ query: '"P"', origin: 'Origin.md' }])
      expect(out).toMatchObject({ ok: true, evidence: ['Origin.md', 'P/a.md', 'P/b.md'] })
      expect(api.tables[0].headers).toEqual(['n'])
    })
    it('treats a nested group meaning like a group', async () => {
      const api = fakeApi(table([['x', 'y', 1]], group('a', group('b')), ['a', 'b', 'n']), ['P/a.md'])
      expect((await runDql(api, 'TABLE n FROM "P" GROUP BY a GROUP BY b', undefined)).ok).toBe(true)
      expect(api.pageCalls).toContainEqual({ query: '"P"', origin: '' })
    })
    it('without FROM it uses all pages', async () => {
      const api = fakeApi(grouped(), ['a.md', 'b.md', 'c.md'])
      const out = await runDql(api, 'TABLE length(rows) GROUP BY file.folder', undefined)
      expect(api.pageCalls).toEqual([{ query: '', origin: '' }])
      expect(out.ok && out.evidence).toEqual(['a.md', 'b.md', 'c.md'])
    })
    it('refuses when the scanner is unsure', async () => {
      const api = fakeApi(grouped(), ['a.md'])
      const out = await runDql(api, 'TABLE n FROM csv("x.csv") GROUP BY a', undefined)
      expect(out).toMatchObject({ ok: false, code: 'SOURCE_UNKNOWN', retryable: false })
      expect(api.pageCalls).toEqual([])
    })
    it('refuses when pagePaths throws', async () => {
      const api = fakeApi(grouped(), () => {
        throw new Error('parse')
      })
      expect(await runDql(api, 'TABLE n FROM "P" GROUP BY a', undefined)).toMatchObject({ ok: false, code: 'SOURCE_UNKNOWN' })
    })
    it('refuses above 256 notes and states the count; accepts exactly 256', async () => {
      const over = await runDql(fakeApi(grouped(), many(300)), 'TABLE n FROM "P" GROUP BY a', undefined)
      expect(over).toMatchObject({ ok: false, code: 'SOURCE_LIMIT' })
      expect(!over.ok && over.message).not.toContain('300 notes')
      expect(!over.ok && over.message).toContain('more than 150')
      expect((await runDql(fakeApi(grouped(), many(150)), 'TABLE n FROM "P" GROUP BY a', undefined)).ok).toBe(true)
      // origin counts toward the limit
      expect(await runDql(fakeApi(grouped(), many(150)), 'TABLE n FROM "P" GROUP BY a', 'Origin.md')).toMatchObject({ ok: false, code: 'SOURCE_LIMIT' })
      // origin already among the pages does not
      expect((await runDql(fakeApi(grouped(), many(150)), 'TABLE n FROM "P" GROUP BY a', 'N/3.md')).ok).toBe(true)
    })
  })

  it('cuts rows at the 256 source-note limit, in order, and says how many were returned', async () => {
    const rows = many(300).map((p) => [link(p), 1])
    const api = fakeApi(table(rows))
    const out = await runDql(api, 'TABLE n', 'Origin.md')
    expect(out).toMatchObject({ ok: true, rows: 300, shownRows: 149 })
    expect(out.ok && out.evidence.length).toBe(150)
    expect(out.ok && out.evidence[0]).toBe('Origin.md')
    expect(out.ok && out.evidence[149]).toBe('N/148.md')
    expect(api.tables).toHaveLength(149)
    expect(out.ok && out.text).toContain('149 returned')
    expect(out.ok && out.text).toContain('150-source-note limit')
  })
  it('keeps repeated paths without spending the budget', async () => {
    const rows = Array.from({ length: 600 }, (_, i) => [link(`N/${i % 100}.md`), i])
    const out = await runDql(fakeApi(table(rows)), 'TABLE n', undefined)
    expect(out).toMatchObject({ ok: true, rows: 600, shownRows: 600 })
    expect(out.ok && out.evidence.length).toBe(100)
  })
  it('bounds the text and says so', async () => {
    const rows = Array.from({ length: 400 }, (_, i) => [link(`N/${i % 5}.md`), 'x'.repeat(100) + i])
    const out = await runDql(fakeApi(table(rows)), 'TABLE n', undefined, 3000)
    expect(out.ok && out.text.length).toBeLessThan(3400)
    expect(out.ok && out.text).toContain('truncated')
  })
  it('keeps normal untruncated TABLE output unchanged', async () => {
    const api = fakeApi(table([[link('A.md'), 'open'], [link('B.md'), 'done']]))
    const out = await runDql(api, 'TABLE status FROM "x"', 'Origin.md')
    expect(out.ok).toBe(true)
    expect(out.ok && out.text).toBe(
      [
        'Dataview TABLE result: 2 rows.',
        '',
        '| File | Status |',
        '| --- | --- |',
        '| [[A.md]] | open |',
        '| [[B.md]] | done |',
      ].join('\n'),
    )
  })
  it('checks column emptiness across all evidence-backed rows when text is truncated', async () => {
    const rows = [
      [link('N/0.md'), null, 'x'.repeat(80)],
      [link('N/1.md'), null, 'x'.repeat(80)],
      [link('Private/Hidden.md'), 'done', 'x'.repeat(80)],
      [link('N/3.md'), 'done', 'x'.repeat(80)],
    ]
    const api = fakeApi(table(rows, path, ['File', 'Status', 'Pad']))
    const out = await runDql(api, 'TABLE status, pad', undefined, 260)
    expect(out).toMatchObject({ ok: true, rows: 4, shownRows: 2, evidence: ['N/0.md', 'N/1.md', 'Private/Hidden.md', 'N/3.md'] })
    expect(out.ok && out.text).not.toContain('Column "Status" is empty')

    const allEmpty = rows.map((row) => [row[0], null, row[2]])
    const outEmpty = await runDql(fakeApi(table(allEmpty, path, ['File', 'Status', 'Pad'])), 'TABLE status, pad', undefined, 260)
    expect(outEmpty).toMatchObject({ ok: true, rows: 4, shownRows: 2 })
    expect(outEmpty.ok && outEmpty.text).toContain('Column "Status" is empty in all 4 rows.')
  })
  it('never inspects rows dropped by the 150-source-note limit when judging empty columns', async () => {
    const rows = [
      ...many(150).map((p) => [link(p), null]),
      [link('Private/Secret.md'), 'secret-value'],
    ]
    const out = await runDql(fakeApi(table(rows)), 'TABLE status', undefined)
    expect(out).toMatchObject({ ok: true, rows: 151, shownRows: 150 })
    expect(out.ok && out.evidence).not.toContain('Private/Secret.md')
    expect(out.ok && out.text).toContain('Column "Status" is empty in all 150 rows.')
  })
  it('judges empty columns on all grouped result rows when a grouped TABLE is text-truncated', async () => {
    const rows = [
      ['g1', null, 'x'.repeat(80)],
      ['g2', 5, 'x'.repeat(80)],
    ]
    const api = fakeApi(table(rows, group('k'), ['k', 'val', 'pad']), ['P/a.md', 'P/b.md'])
    const out = await runDql(api, 'TABLE val, pad FROM "P" GROUP BY k', undefined, 160)
    expect(out).toMatchObject({ ok: true, rows: 2, shownRows: 1 })
    expect(out.ok && out.text).not.toContain('Column "val" is empty')
  })
  it('keeps resultNotes when 0 rows fit and the rendered body is empty', async () => {
    const rows = [[link('A.md'), null], [link('B.md'), null]]
    const out = await runDql(fakeApi(table(rows)), 'TABLE status WHERE this.status', undefined, 5)
    expect(out).toMatchObject({ ok: true, rows: 2, shownRows: 0 })
    expect(out.ok && out.text).toContain('Dataview TABLE result: 2 rows, 0 shown. The text was truncated.')
    expect(out.ok && out.text).toContain('Note: Column "Status" is empty in all 2 rows.')
    expect(out.ok && out.text).toContain('Note: This query uses this or [[]], but no origin was given')
    expect(out.ok && out.text).not.toContain('If you expected rows')
    expect(out.ok && out.text).not.toContain('\n\n')
  })
})

describe('LIST', () => {
  const list = (values: unknown[], primaryMeaning: object = path) => ({ type: 'list', values, primaryMeaning }) as never
  it('reads ids from plain links and from { key, value } pairs', async () => {
    const api = fakeApi(list([link('A.md'), listPair(link('B.md'), 'x')]))
    const out = await runDql(api, 'LIST status FROM "p"', 'O.md')
    expect(api.calls[0].settings).toEqual({ forceId: true })
    expect(out).toMatchObject({ ok: true, evidence: ['O.md', 'A.md', 'B.md'] })
    expect(api.lists[1][0]).toEqual(listPair(link('B.md'), 'x'))
  })
  it('WITHOUT ID shows only the value of each pair', async () => {
    const api = fakeApi(list([listPair(link('A.md'), 'open'), listPair(link('B.md'), 'done')]))
    const out = await runDql(api, 'LIST WITHOUT ID status', undefined)
    expect(api.lists).toEqual([['open'], ['done']])
    expect(out.ok && out.evidence).toEqual(['A.md', 'B.md'])
  })
  it('WITHOUT ID with no format keeps the links Dataview itself shows', async () => {
    const api = fakeApi(list([link('A.md')]))
    await runDql(api, 'LIST WITHOUT ID', undefined)
    expect(api.lists[0]).toEqual([link('A.md')])
  })
  it('GROUP BY lists use the FROM superset', async () => {
    const api = fakeApi(list(['Projects', 'Areas'], group('folder')), ['P/a.md'])
    const out = await runDql(api, 'LIST rows.file.link FROM "P" GROUP BY file.folder', undefined)
    expect(out).toMatchObject({ ok: true, evidence: ['P/a.md'] })
  })
  it('cuts rows at the limit', async () => {
    const out = await runDql(fakeApi(list(many(260).map((p) => link(p)))), 'LIST', undefined)
    expect(out).toMatchObject({ ok: true, rows: 260, shownRows: 150 })
  })
  it('refuses an id that is not a link', async () => {
    expect(await runDql(fakeApi(list(['x'])), 'LIST', undefined)).toMatchObject({ ok: false, code: 'SOURCE_UNKNOWN' })
  })
  it('keeps resultNotes when 0 LIST rows fit and the body is empty', async () => {
    const out = await runDql(fakeApi(list([listPair(link('A.md'), 'x'.repeat(100))])), 'LIST this.status', undefined, 10)
    expect(out).toMatchObject({ ok: true, rows: 1, shownRows: 0 })
    expect(out.ok && out.text).toContain('Note: This query uses this or [[]], but no origin was given')
    expect(out.ok && out.text).not.toContain('\n\n')
  })
})

describe('TASK', () => {
  const task = (values: unknown[]) => ({ type: 'task', values }) as never
  it('runs as is and walks flat items, children and groupings', async () => {
    const flat = fakeApi(task([item('A.md', 'a', { children: [item('B.md', 'b')] }), item('C.md', 'c')]))
    const out = await runDql(flat, 'TASK FROM "p"', 'O.md')
    expect(flat.calls[0].settings).toBeUndefined()
    expect(out).toMatchObject({ ok: true, kind: 'task', rows: 2, evidence: ['O.md', 'A.md', 'B.md', 'C.md'] })

    const grouped = fakeApi(task([{ key: link('A.md'), rows: [item('A.md', 'a')] }, { key: 'x', rows: [{ key: 1, rows: [item('D.md', 'd')] }] }]))
    const out2 = await runDql(grouped, 'TASK GROUP BY file.link', undefined)
    expect(out2).toMatchObject({ ok: true, rows: 2, shownRows: 2, evidence: ['A.md', 'D.md'] })
  })
  it('does not use the FROM scanner even with GROUP BY', async () => {
    const api = fakeApi(task([{ key: 'k', rows: [item('A.md', 'a')] }]), ['should-not-be-used.md'])
    const out = await runDql(api, 'TASK FROM csv("x") GROUP BY file.link', undefined)
    expect(out).toMatchObject({ ok: true, evidence: ['A.md'] })
    expect(api.pageCalls).toEqual([])
  })
  it('refuses an item without a path', async () => {
    expect(await runDql(fakeApi(task([{ text: 'x', children: [] }])), 'TASK', undefined)).toMatchObject({ ok: false, code: 'SOURCE_UNKNOWN' })
  })
  it('cuts flat tasks at the limit', async () => {
    const api = fakeApi(task(many(300).map((p) => item(p, 't'))))
    const out = await runDql(api, 'TASK', undefined)
    expect(out).toMatchObject({ ok: true, rows: 300, shownRows: 150 })
    expect(api.taskLists).toHaveLength(150)
  })
  it('cuts grouped tasks at the limit and drops later groups', async () => {
    const rows = [
      { key: 'g1', rows: many(200, 'A/').map((p) => item(p, 't')) },
      { key: 'g2', rows: many(100, 'B/').map((p) => item(p, 't')) },
      { key: 'g3', rows: [item('C/1.md', 't')] },
    ]
    const api = fakeApi(task(rows))
    const out = await runDql(api, 'TASK GROUP BY a', undefined)
    expect(out).toMatchObject({ ok: true, rows: 301, shownRows: 150 })
    const kept = api.taskLists[0] as Array<{ key: string; rows: unknown[] }>
    expect(kept.map((g) => g.key)).toEqual(['g1'])
    expect(kept[0].rows).toHaveLength(150)
  })
  it('states the groups of the whole result also when its text is cut, but not when source notes are left out', async () => {
    const rows = [
      { key: link('People/A.md'), rows: [item('A.md', 'first'), item('A.md', 'second')] },
      { key: link('People/B.md'), rows: [item('B.md', 'x'.repeat(300))] },
    ]
    const cut = await runDql(fakeApi(task(rows)), 'TASK GROUP BY outlinks[0]', undefined, 200)
    expect(cut.ok && cut.text).toContain('The text was truncated.')
    expect(cut.ok && cut.text).toContain('Note: The result has 2 groups. Rows in each: [[A]]: 2, [[B]]: 1.')
    const many = Array.from({ length: 200 }, (_, i) => ({ key: `g${i}`, rows: [item(`N${i}.md`, 't')] }))
    const pruned = await runDql(fakeApi(task(many)), 'TASK GROUP BY a', undefined)
    expect(pruned.ok && pruned.text).toContain('source-note limit')
    expect(pruned.ok && pruned.text).not.toContain('Rows in each')
  })
  it('begins with the problem and shows a few rows when the grouping groups nothing', async () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => item(`N${i}.md`, `t${i}`))
    const api = fakeApi(task([{ key: null, rows: rows(12) }]))
    const out = await runDql(api, 'TASK GROUP BY owner', undefined)
    expect(out).toMatchObject({ ok: true, rows: 12, shownRows: 5, broken: true })
    expect(out.ok && out.evidence).toHaveLength(12)
    expect(out.ok && out.text.split('\n').slice(0, 2)).toEqual([
      expect.stringMatching(/^Problem: GROUP BY owner groups nothing\. It is empty for all 12 tasks/),
      'Dataview TASK result: 12 rows, 5 shown.',
    ])
    expect((api.taskLists.at(-1) as Array<{ rows: unknown[] }>)[0].rows).toHaveLength(5)

    const alone = await runDql(fakeApi(task(rows(8).map((row) => ({ key: row.text, rows: [row] })))), 'TASK GROUP BY regexreplace(text, "by (.+)", "$1")', undefined)
    expect(alone).toMatchObject({ ok: true, rows: 8, shownRows: 5, broken: true })
    expect(alone.ok && alone.text).not.toContain('Rows in each')
  })
  it('keeps every row and the count first when only some keys are empty', async () => {
    const rows = [{ key: null, rows: [item('A.md', 'a')] }, { key: 'Kim', rows: [item('B.md', 'b')] }]
    const out = await runDql(fakeApi(task(rows)), 'TASK GROUP BY owner', undefined)
    expect(out).toMatchObject({ ok: true, rows: 2, shownRows: 2 })
    expect(out).not.toHaveProperty('broken')
    expect(out.ok && out.text).toMatch(/^Dataview TASK result: 2 rows\.\nNote: /)
    expect(out.ok && out.text).toContain('Note: The GROUP BY key is empty for 1 of 2 tasks (owner).')
  })
  it('counts only complete flat tasks when truncated mid-task and omits orphan file headers', async () => {
    const items = [
      item('A.md', 'short'),
      item('B.md', 'x'.repeat(120)),
      item('C.md', 'after'),
    ]
    const api = fakeApi(task(items))
    const out = await runDql(api, 'TASK', undefined, 130)
    expect(out).toMatchObject({ ok: true, rows: 3, shownRows: 1 })
    expect(out.ok && out.text).toContain('Dataview TASK result: 3 rows, 1 shown. The text was truncated.')
    expect(out.ok && out.text).toContain('From [[A.md|A]]:')
    expect(out.ok && out.text).not.toContain('From [[B.md|B]]:')

    // Even the first task exceeds the limit: 0 complete tasks shown, resultNotes still attached.
    const outZero = await runDql(fakeApi(task([item('A.md', 'x'.repeat(120))])), 'TASK WHERE this.done', undefined, 40)
    expect(outZero).toMatchObject({ ok: true, rows: 1, shownRows: 0 })
    expect(outZero.ok && outZero.text).toContain('Dataview TASK result: 1 row, 0 shown. The text was truncated.')
    expect(outZero.ok && outZero.text).toContain('Note: This query uses this or [[]], but no origin was given')
    expect(outZero.ok && outZero.text).not.toContain('\n\n')
  })
  it('counts only complete grouped tasks on text truncation without dangling group headers', async () => {
    const rows = [
      { key: 'Alpha', rows: [item('A.md', 'first'), item('A.md', 'second')] },
      { key: 'Beta', rows: [item('B.md', 'third-long-task-text'), item('B.md', 'fourth')] },
    ]
    const api = fakeApi(task(rows))
    api.markdownTaskList = (values) =>
      (values as Array<{ key: string; rows: Array<{ text: string }> }>)
        .map((g) => `#### ${g.key}\n${g.rows.map((t) => `- [ ] ${t.text}`).join('\n')}`)
        .join('\n') + '\n'
    const out = await runDql(api, 'TASK GROUP BY group', undefined, 50)
    expect(out).toMatchObject({ ok: true, rows: 4, shownRows: 2 })
    expect(out.ok && out.text).toContain('Dataview TASK result: 4 rows, 2 shown. The text was truncated.')
    expect(out.ok && out.text).toContain('#### Alpha')
    expect(out.ok && out.text).not.toContain('#### Beta')

    const outZero = await runDql(api, 'TASK GROUP BY group', undefined, 10)
    expect(outZero).toMatchObject({ ok: true, rows: 4, shownRows: 0 })
    expect(outZero.ok && outZero.text).toContain('Dataview TASK result: 4 rows, 0 shown. The text was truncated.')
  })
})

describe('CALENDAR', () => {
  const calendar = (values: unknown[]) => ({ type: 'calendar', values }) as never
  const date = (iso: string) => ({ toISODate: () => iso })
  it('lists date and link and reports the link paths', async () => {
    const api = fakeApi(calendar([{ date: date('2026-01-02'), link: link('A.md') }, { date: date('2026-01-03'), link: link('B.md') }]))
    const out = await runDql(api, 'CALENDAR due FROM "p"', 'O.md')
    expect(api.calls[0].settings).toBeUndefined()
    expect(out).toMatchObject({ ok: true, kind: 'calendar', rows: 2, evidence: ['O.md', 'A.md', 'B.md'] })
    expect(out.ok && out.text).toContain('- 2026-01-02: [[A.md]]')
  })
  it('cuts at the limit and refuses a link without a path', async () => {
    const rows = many(260).map((p) => ({ date: date('2026-01-01'), link: link(p) }))
    expect(await runDql(fakeApi(calendar(rows)), 'CALENDAR d', undefined)).toMatchObject({ ok: true, shownRows: 150 })
    expect(await runDql(fakeApi(calendar([{ date: date('x'), link: {} }])), 'CALENDAR d', undefined)).toMatchObject({ ok: false })
  })
  it('counts only complete CALENDAR entries when text-truncated', async () => {
    const rows = [
      { date: date('2026-01-01'), link: link('A.md') },
      { date: date('2026-01-02'), link: link('B.md') },
      { date: date('2026-01-03'), link: link('Very/Long/Path/C.md') },
    ]
    const out = await runDql(fakeApi(calendar(rows)), 'CALENDAR due', undefined, 55)
    expect(out).toMatchObject({ ok: true, rows: 3, shownRows: 2 })
    expect(out.ok && out.text).toContain('Dataview CALENDAR result: 3 rows, 2 shown. The text was truncated.')
    expect(out.ok && out.text).toContain('- 2026-01-02: [[B.md]]')
    expect(out.ok && out.text).not.toContain('Very/Long/Path/C.md')

    const outZero = await runDql(fakeApi(calendar(rows)), 'CALENDAR due WHERE this.due', undefined, 10)
    expect(outZero).toMatchObject({ ok: true, rows: 3, shownRows: 0 })
    expect(outZero.ok && outZero.text).toContain('Dataview CALENDAR result: 3 rows, 0 shown. The text was truncated.')
    expect(outZero.ok && outZero.text).toContain('Note: This query uses this or [[]], but no origin was given')
    expect(outZero.ok && outZero.text).not.toContain('\n\n')
  })
})
