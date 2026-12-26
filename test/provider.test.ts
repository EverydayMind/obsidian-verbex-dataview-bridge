import { describe, expect, it } from 'vitest'
import { TOOL_MAX_RESULT_CHARS, buildDescriptor } from '../src/provider/descriptor'
import { createBridgeRuntime } from '../src/provider/provider'
import { errorOf, evidenceOf, fakeApi, item, link, ports, texts } from './fakeDataview'

const table = (rows: unknown[][]) => ({ type: 'table', headers: ['File', 'S'], values: rows, idMeaning: { type: 'path' } }) as never
const NOTE = ['# Dashboard', '', '```dataview', 'TABLE s FROM "P"', '```', '', '```dataviewjs', 'dv.table([], [])', '```', 'inline `= this.file.name`'].join('\n')

function setup(options: Parameters<typeof ports>[0] = {}) {
  const runtime = createBridgeRuntime(ports(options), '0.1.0')
  const call = (name: string, args: unknown, ctx?: { signal?: AbortSignal }) =>
    (runtime.provider.callTool as (n: string, a: unknown, c?: unknown) => Promise<any>)(name, args, ctx)
  const describe = () => (runtime.provider.describe as () => Promise<any>)()
  return { runtime, call, describe }
}

describe('describe()', () => {
  it('without a host advertisement: provider present, no tools, no new _meta keys, no host members', async () => {
    const { describe: d, runtime } = setup({ host: false })
    const descriptor = await d()
    expect(descriptor.provider).toMatchObject({ id: 'verbex-dataview-bridge', name: 'Verbex Dataview Bridge', version: '0.1.0' })
    expect(descriptor.tools).toEqual([])
    expect(JSON.stringify(descriptor)).not.toContain('codeBlockLanguages')
    expect(Object.keys(runtime.provider)).not.toContain('describeAssets')
    expect(Object.keys(runtime.provider)).not.toContain('readAsset')
  })
  it('with it: two read tools with the agreed _meta', async () => {
    const descriptor = await setup().describe()
    expect(descriptor.tools.map((tool: any) => tool.name)).toEqual(['fields', 'query', 'render_note_blocks'])
    for (const tool of descriptor.tools) {
      expect(tool._meta).toEqual({
        'dev.agentinterop/effect': 'read',
        'dev.agentinterop/group': 'core',
        'dev.agentinterop/keywords': ['dataview', 'dql', '데이터뷰'],
        'dev.agentinterop/maxResultChars': TOOL_MAX_RESULT_CHARS,
        'dev.agentinterop/codeBlockLanguages': ['dataview'],
      })
      expect(tool.description.length).toBeLessThanOrEqual(1024)
      expect(tool.description).toMatch(/Read-only/)
      expect(tool.description).toMatch(/DataviewJS and inline JS are never executed/)
      expect(tool.description).toMatch(/GROUP BY/)
      expect(tool.description).toMatch(/AI-private/)
      expect(tool.description).toMatch(/not traced/)
      expect(tool.inputSchema.additionalProperties).toBe(false)
    }
    expect(descriptor.tools[1].inputSchema.required).toEqual(['query'])
    expect(descriptor.tools[2].inputSchema.required).toEqual(['path'])
    expect(TOOL_MAX_RESULT_CHARS).toBeLessThanOrEqual(40_000)
  })
  it('does not depend on Dataview: identical descriptor with Dataview missing, loading or ready', async () => {
    const api = fakeApi(table([]))
    const outputs = await Promise.all(
      [{ state: 'missing' }, { state: 'not_ready' }, { state: 'ready', api }].map((dataview) => setup({ dataview: dataview as never }).describe()),
    )
    expect(JSON.stringify(outputs[0])).toBe(JSON.stringify(outputs[1]))
    expect(JSON.stringify(outputs[0])).toBe(JSON.stringify(outputs[2]))
    expect(JSON.stringify(outputs[0])).toBe(JSON.stringify(buildDescriptor('0.1.0', true)))
  })
  it('re-checks the host at every describe(), also for the host-only members', async () => {
    let host = false
    const runtime = createBridgeRuntime(ports({ hostSupported: () => host }), '0.1.0')
    const p = runtime.provider
    expect((await (p.describe as () => Promise<any>)()).tools).toEqual([])
    host = true
    expect((await (p.describe as () => Promise<any>)()).tools).toHaveLength(3)
    expect(typeof Object.getOwnPropertyDescriptor(p, 'describeAssets')?.value).toBe('function')
    host = false
    expect((await (p.describe as () => Promise<any>)()).tools).toEqual([])
    expect(Object.getOwnPropertyDescriptor(p, 'describeAssets')).toBeUndefined()
  })
  it('host members are own data properties (never getters) and stop after dispose', () => {
    const { runtime } = setup()
    for (const name of ['describeAssets', 'readAsset']) {
      const d = Object.getOwnPropertyDescriptor(runtime.provider, name)!
      expect(typeof d.value, name).toBe('function')
      expect('get' in d && d.get).toBeFalsy()
    }
    expect(runtime.syncHostMembers()).toBe(true)
    runtime.dispose()
    expect(Object.getOwnPropertyDescriptor(runtime.provider, 'describeAssets')).toBeUndefined()
  })
})

describe('callTool query', () => {
  it('returns Markdown and the source notes of every row', async () => {
    const api = fakeApi(table([[link('P/a.md'), 'open']]))
    const { call } = setup({ api, notes: { 'Origin.md': '' } })
    const result = await call('query', { query: 'TABLE s FROM "P"', origin: 'Origin.md' })
    expect(result.isError).toBeUndefined()
    expect(texts(result)).toContain('Dataview TABLE result: 1 row')
    expect(evidenceOf(result)).toEqual(['Origin.md', 'P/a.md'])
    expect(Object.keys(result._meta)).toEqual(['dev.agentinterop/evidencePaths'])
    expect(JSON.parse(JSON.stringify(result))).toEqual(result)
  })
  it('refuses invalid arguments before touching Dataview', async () => {
    const api = fakeApi(table([]))
    const { call } = setup({ api, notes: { 'N.md': '', 'x.txt': '' } })
    for (const args of [
      {},
      { query: '' },
      { query: '```dataview\nLIST\n```' },
      { query: 'dataviewjs x' },
      { query: 'LIST', extra: 1 },
      { query: 'LIST', origin: 'Missing.md' },
      { query: 'LIST', origin: 'x.txt' },
      { query: 'LIST', origin: '../N.md' },
      { query: 'LIST', origin: 5 },
      null,
      [],
    ]) {
      const result = await call('query', args)
      expect(result.isError, JSON.stringify(args)).toBe(true)
      expect(errorOf(result), JSON.stringify(args)).toEqual({ code: 'INVALID_ARGUMENT', retryable: false })
    }
    expect(api.calls).toEqual([])
  })
  it('Dataview disabled: not retryable error with the exact instruction', async () => {
    const result = await setup({ dataview: { state: 'missing' } }).call('query', { query: 'LIST' })
    expect(result.isError).toBe(true)
    expect(texts(result)).toBe('Dataview is not enabled; turn it on in Settings → Community plugins.')
    expect(errorOf(result)).toEqual({ code: 'DATAVIEW_DISABLED', retryable: false })
  })
  it('index not ready: retryable error', async () => {
    const result = await setup({ dataview: { state: 'not_ready' } }).call('query', { query: 'LIST' })
    expect(errorOf(result)).toEqual({ code: 'INDEX_NOT_READY', retryable: true })
  })
  it('query failures and source refusals carry their codes', async () => {
    expect(errorOf(await setup({ api: fakeApi('Parse error') }).call('query', { query: 'TABLE (' }))).toEqual({ code: 'QUERY_FAILED', retryable: false })
    const grouped = fakeApi({ type: 'table', headers: ['k', 'n'], values: [['x', 1]], idMeaning: { type: 'group', name: 'k', on: { type: 'path' } } } as never, Array.from({ length: 300 }, (_, i) => `N/${i}.md`))
    const result = await setup({ api: grouped }).call('query', { query: 'TABLE n FROM "N" GROUP BY k' })
    expect(errorOf(result)).toEqual({ code: 'SOURCE_LIMIT', retryable: false })
    expect(texts(result)).toContain('more than 150 notes')
    expect(evidenceOf(result)).toEqual([])
  })
  it('unknown tool, host missing, cancelled, disposed', async () => {
    const api = fakeApi(table([]))
    expect(errorOf(await setup({ api }).call('nope', {}))).toEqual({ code: 'UNKNOWN_TOOL', retryable: false })
    expect(errorOf(await setup({ api, host: false }).call('query', { query: 'LIST' }))).toEqual({ code: 'HOST_UNSUPPORTED', retryable: false })
    const controller = new AbortController()
    controller.abort()
    expect(errorOf(await setup({ api }).call('query', { query: 'LIST' }, { signal: controller.signal }))?.code).toBe('CANCELLED')
    const disposed = setup({ api })
    disposed.runtime.dispose()
    expect(errorOf(await disposed.call('query', { query: 'LIST' }))?.code).toBe('DISPOSED')
  })
  it('turns an unexpected exception into INTERNAL', async () => {
    const api = fakeApi(table([[link('A.md'), 1]]))
    api.markdownTable = () => {
      throw new Error('renderer exploded')
    }
    const result = await setup({ api }).call('query', { query: 'TABLE s' })
    expect(errorOf(result)?.code).toBe('QUERY_FAILED')
    const bad = setup({ api, noteExists: () => { throw new Error('vault gone') } })
    expect(errorOf(await bad.call('query', { query: 'LIST', origin: 'A.md' }))?.code).toBe('INTERNAL')
  })
})

describe('callTool render_note_blocks', () => {
  it('runs each dataview block with the note as origin; lists dataviewjs and inline as not executed', async () => {
    const api = fakeApi(table([[link('P/a.md'), 'open']]))
    const { call } = setup({ api, notes: { 'Dash.md': NOTE } })
    const result = await call('render_note_blocks', { path: 'Dash.md' })
    const text = texts(result)
    expect(result.isError).toBeUndefined()
    expect(api.calls).toHaveLength(1)
    expect(api.calls[0].origin).toBe('Dash.md')
    expect(text).toContain('1 dataview block found')
    expect(text).toContain('### Block 1 (line 3)')
    expect(text).toContain('Query: TABLE s FROM "P"')
    expect(text).toContain('Line 7: dataviewjs block not executed')
    expect(text).toContain('Line 10: inline query `= this.file.name` not executed')
    expect(evidenceOf(result)).toEqual(['Dash.md', 'P/a.md'])
  })
  it('names a source in a dataviewjs block that Dataview cannot read, without running the block', async () => {
    const note = ['```dataviewjs', 'dv.list(dv.pages("My Folder").file.link)', '```'].join('\n')
    const api = fakeApi(table([]), (query) => {
      if (query && !query.startsWith('"')) throw new Error('PARSING FAILED')
      return ['My Folder/a.md']
    })
    const result = await setup({ api, notes: { 'N.md': note } }).call('render_note_blocks', { path: 'N.md' })
    expect(texts(result)).toContain(
      `Line 1: dataviewjs block not executed (DataviewJS/inline is never run). In it dv.pages("My Folder") fails, because the text is no valid source. A folder needs quotes of its own inside the text: dv.pages('"My Folder"').`,
    )
    expect(api.calls).toHaveLength(0)
    expect(evidenceOf(result)).toEqual(['N.md'])
  })
  it('says what the note shows where the settings of Dataview keep an item from running', async () => {
    const note = ['`$= dv.current().file.name` and `= this.file.name`', '```dataviewjs', 'dv.list([1])', '```', '```dataviewjs', 'dv.list([2])', '```'].join('\n')
    const shown = async (settings?: Record<string, unknown>) =>
      texts(await setup({ api: { ...fakeApi(table([])), ...(settings ? { settings } : {}) }, notes: { 'N.md': note } }).call('render_note_blocks', { path: 'N.md' }))
    const defaults = await shown({ enableInlineDataview: true, enableDataviewJs: false, enableInlineDataviewJs: false })
    expect(defaults).toContain('at lines 2, 5 the note shows "Dataview JS queries are disabled" and no result. Two ways: write it as a ```dataview block')
    expect(defaults).toContain('tell the user to turn on "Enable JavaScript queries" in Dataview\'s settings.')
    expect(defaults).toContain('Inline JavaScript queries are off in Dataview\'s settings, so at line 1 the note shows no result. An inline query without $ (`= this.<property>`) needs no such setting.')
    expect(defaults).not.toContain('Inline queries are off')
    const inlineOnly = await shown({ enableInlineDataview: false, enableDataviewJs: true, enableInlineDataviewJs: false })
    expect(inlineOnly).toContain('Inline queries are off in Dataview\'s settings, so at line 1')
    expect(inlineOnly).toContain('Inline JavaScript queries are off in Dataview\'s settings, so at line 1 the note shows no result.\n')
    expect(inlineOnly).not.toContain('Dataview JS queries are disabled')
    // With a keyword and prefixes of the user's own, these items are plain code to Dataview.
    const off = { enableInlineDataview: false, enableDataviewJs: false, enableInlineDataviewJs: false }
    expect(await shown({ ...off, dataviewJsKeyword: 'dvjs', inlineJsQueryPrefix: 'js=', inlineQueryPrefix: 'dv=' })).not.toContain('settings')
    expect(await shown({ ...off, dataviewJsKeyword: 'dataviewjs', inlineJsQueryPrefix: '$=', inlineQueryPrefix: '=' })).toContain('JavaScript queries are off')
    // On, or not told: nothing is claimed.
    for (const settings of [{ enableInlineDataview: true, enableDataviewJs: true, enableInlineDataviewJs: true }, undefined, {}]) expect(await shown(settings)).not.toContain('settings')
  })
  it('shows a failing block as text and keeps going', async () => {
    const note = ['```dataview', 'TABLE (', '```', '```dataview', 'LIST', '```'].join('\n')
    const api = fakeApi((source) => (source.startsWith('TABLE') ? 'Parse error' : ({ type: 'list', values: [link('A.md')], primaryMeaning: { type: 'path' } } as never)))
    const result = await setup({ api, notes: { 'N.md': note } }).call('render_note_blocks', { path: 'N.md' })
    expect(result.isError).toBeUndefined()
    expect(texts(result)).toContain('Error (QUERY_FAILED)')
    expect(texts(result)).toContain('Dataview LIST result')
    expect(evidenceOf(result)).toEqual(['N.md', 'A.md'])
    expect(texts(result).split('\n')[0]).toBe('Note "N.md": 2 dataview blocks found, 1 with a problem.')
  })
  it('counts a block that groups nothing in the first line', async () => {
    const note = ['```dataview', 'TASK GROUP BY owner', '```'].join('\n')
    const check = (key: unknown) => setup({ api: fakeApi({ type: 'task', values: [{ key, rows: [item('T/1.md', 'x'), item('T/2.md', 'y')] }] } as never), notes: { 'N.md': note } }).call('render_note_blocks', { path: 'N.md' })
    const broken = texts(await check(null))
    expect(broken.split('\n')[0]).toBe('Note "N.md": 1 dataview block found, 1 with a problem.')
    expect(broken).toContain('Query: TASK GROUP BY owner\nProblem: GROUP BY owner groups nothing.')
    expect(texts(await check('Kim')).split('\n')[0]).toBe('Note "N.md": 1 dataview block found.')
  })
  it('reports a note without blocks', async () => {
    const result = await setup({ api: fakeApi(table([])), notes: { 'N.md': 'plain' } }).call('render_note_blocks', { path: 'N.md' })
    expect(texts(result)).toContain('0 dataview blocks found')
    expect(evidenceOf(result)).toEqual(['N.md'])
  })
  it('runs at most 20 blocks', async () => {
    const note = Array.from({ length: 22 }, () => '```dataview\nLIST\n```').join('\n')
    const api = fakeApi({ type: 'list', values: [], primaryMeaning: { type: 'path' } } as never)
    const result = await setup({ api, notes: { 'N.md': note } }).call('render_note_blocks', { path: 'N.md' })
    expect(api.calls).toHaveLength(20)
    expect(texts(result)).toContain('2 further dataview blocks not run (limit 20 per call)')
  })
  it('stops adding blocks when the combined sources would pass 256 and says so', async () => {
    const note = ['a', 'b', 'c', 'd'].map((x) => '```dataview\nLIST ' + x + '\n```').join('\n')
    const api = fakeApi((source) => {
      const start = { a: 0, b: 200, c: 400, d: 600 }[source.slice(-1) as 'a' | 'b' | 'c' | 'd']
      return { type: 'list', values: Array.from({ length: 100 }, (_, i) => link(`N/${start + i}.md`)), primaryMeaning: { type: 'path' } } as never
    })
    const result = await setup({ api, notes: { 'N.md': note } }).call('render_note_blocks', { path: 'N.md' })
    const text = texts(result)
    expect(text).toContain('Not shown: adding this block would exceed the 150-source-note limit')
    expect(text).toContain('2 further blocks were not run')
    expect(evidenceOf(result)).toHaveLength(101)
    expect(evidenceOf(result)[0]).toBe('N.md')
  })
  it('validates the path and Dataview state', async () => {
    const { call } = setup({ api: fakeApi(table([])), notes: { 'N.md': '' } })
    expect(errorOf(await call('render_note_blocks', { path: 'Missing.md' }))?.code).toBe('INVALID_ARGUMENT')
    expect(errorOf(await call('render_note_blocks', {}))?.code).toBe('INVALID_ARGUMENT')
    expect(errorOf(await setup({ dataview: { state: 'missing' }, notes: { 'N.md': '' } }).call('render_note_blocks', { path: 'N.md' }))?.code).toBe('DATAVIEW_DISABLED')
    expect(errorOf(await setup({ dataview: { state: 'not_ready' }, notes: { 'N.md': '' } }).call('render_note_blocks', { path: 'N.md' }))).toEqual({ code: 'INDEX_NOT_READY', retryable: true })
  })
  it('keeps the task tool path-based: walks task paths of a block', async () => {
    const note = ['```dataview', 'TASK', '```'].join('\n')
    const api = fakeApi({ type: 'task', values: [item('T/1.md', 'x')] } as never)
    const result = await setup({ api, notes: { 'N.md': note } }).call('render_note_blocks', { path: 'N.md' })
    expect(evidenceOf(result)).toEqual(['N.md', 'T/1.md'])
  })
})

