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
      expect(api.pageCalls.length).toBe(1)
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
      expect(!over.ok && over.message).toContain('300 notes')
      expect(!over.ok && over.message).toContain('at most 256')
      expect((await runDql(fakeApi(grouped(), many(256)), 'TABLE n FROM "P" GROUP BY a', undefined)).ok).toBe(true)
      // origin counts toward the limit
      expect(await runDql(fakeApi(grouped(), many(256)), 'TABLE n FROM "P" GROUP BY a', 'Origin.md')).toMatchObject({ ok: false, code: 'SOURCE_LIMIT' })
      // origin already among the pages does not
      expect((await runDql(fakeApi(grouped(), many(256)), 'TABLE n FROM "P" GROUP BY a', 'N/3.md')).ok).toBe(true)
    })
  })

  it('cuts rows at the 256 source-note limit, in order, and says how many were returned', async () => {
    const rows = many(300).map((p) => [link(p), 1])
    const api = fakeApi(table(rows))
    const out = await runDql(api, 'TABLE n', 'Origin.md')
    expect(out).toMatchObject({ ok: true, rows: 300, shownRows: 255 })
    expect(out.ok && out.evidence.length).toBe(256)
    expect(out.ok && out.evidence[0]).toBe('Origin.md')
    expect(out.ok && out.evidence[255]).toBe('N/254.md')
    expect(api.tables[0].values).toHaveLength(255)
    expect(out.ok && out.text).toContain('255 returned')
    expect(out.ok && out.text).toContain('256-source-note limit')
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
})

describe('LIST', () => {
  const list = (values: unknown[], primaryMeaning: object = path) => ({ type: 'list', values, primaryMeaning }) as never
  it('reads ids from plain links and from { key, value } pairs', async () => {
    const api = fakeApi(list([link('A.md'), listPair(link('B.md'), 'x')]))
    const out = await runDql(api, 'LIST status FROM "p"', 'O.md')
    expect(api.calls[0].settings).toEqual({ forceId: true })
    expect(out).toMatchObject({ ok: true, evidence: ['O.md', 'A.md', 'B.md'] })
    expect(api.lists[0][1]).toEqual(listPair(link('B.md'), 'x'))
  })
  it('WITHOUT ID shows only the value of each pair', async () => {
    const api = fakeApi(list([listPair(link('A.md'), 'open'), listPair(link('B.md'), 'done')]))
    const out = await runDql(api, 'LIST WITHOUT ID status', undefined)
    expect(api.lists[0]).toEqual(['open', 'done'])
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
    expect(out).toMatchObject({ ok: true, rows: 260, shownRows: 256 })
  })
  it('refuses an id that is not a link', async () => {
    expect(await runDql(fakeApi(list(['x'])), 'LIST', undefined)).toMatchObject({ ok: false, code: 'SOURCE_UNKNOWN' })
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
    expect(out.ok && out.evidence).toEqual(['A.md'])
    expect(api.pageCalls).toEqual([])
  })
  it('refuses an item without a path', async () => {
    expect(await runDql(fakeApi(task([{ text: 'x', children: [] }])), 'TASK', undefined)).toMatchObject({ ok: false, code: 'SOURCE_UNKNOWN' })
  })
  it('cuts flat tasks at the limit', async () => {
    const api = fakeApi(task(many(300).map((p) => item(p, 't'))))
    const out = await runDql(api, 'TASK', undefined)
    expect(out).toMatchObject({ ok: true, rows: 300, shownRows: 256 })
    expect(api.taskLists[0]).toHaveLength(256)
  })
  it('cuts grouped tasks at the limit and drops later groups', async () => {
    const rows = [
      { key: 'g1', rows: many(200, 'A/').map((p) => item(p, 't')) },
      { key: 'g2', rows: many(100, 'B/').map((p) => item(p, 't')) },
      { key: 'g3', rows: [item('C/1.md', 't')] },
    ]
    const api = fakeApi(task(rows))
    const out = await runDql(api, 'TASK GROUP BY a', undefined)
    expect(out).toMatchObject({ ok: true, rows: 301, shownRows: 256 })
    const kept = api.taskLists[0] as Array<{ key: string; rows: unknown[] }>
    expect(kept.map((g) => g.key)).toEqual(['g1', 'g2'])
    expect(kept[1].rows).toHaveLength(56)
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
    expect(await runDql(fakeApi(calendar(rows)), 'CALENDAR d', undefined)).toMatchObject({ ok: true, shownRows: 256 })
    expect(await runDql(fakeApi(calendar([{ date: date('x'), link: {} }])), 'CALENDAR d', undefined)).toMatchObject({ ok: false })
  })
})
