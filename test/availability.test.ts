import { describe, expect, it } from 'vitest'
import { dataviewStatus } from '../src/provider/hostSupport'
import { buildDescriptor } from '../src/provider/descriptor'
import { REQUIRED_API } from '../src/provider/capabilities'
import { TOOL_NAMES } from '../src/provider/protocol'
import { createBridgeRuntime } from '../src/provider/provider'
import { errorOf, fakeApi, ports, texts } from './fakeDataview'

const table = { type: 'table', headers: ['a'], values: [], idMeaning: { type: 'path' } } as never
const registry = (plugin?: unknown, enabled = true) => ({
  plugins: { plugins: plugin ? { dataview: plugin } : {}, enabledPlugins: new Set(enabled ? ['dataview'] : []) },
})
const fullApi = () => fakeApi(table)
const withoutMember = (member: string) => {
  const api: Record<string, unknown> = { ...fullApi() }
  delete api[member]
  return api
}
const plugin = (api: unknown, initialized: boolean | undefined = true, version = '0.6.0') => ({
  manifest: { version },
  api,
  index: { initialized },
})

/** Wired like main.ts: status from dataviewStatus over a fake plugin registry. */
function wired(app: unknown, locale: 'ko' | 'en' = 'ko', host = true) {
  const runtime = createBridgeRuntime(
    {
      hostSupported: () => host,
      dataview: () => dataviewStatus(app),
      locale: () => locale,
      noteExists: () => true,
      readNote: async () => '```dataview\nLIST\n```',
    },
    '0.1.0',
  )
  const report = () => (runtime.provider.toolAvailability as () => any)()
  const call = (name: string) =>
    (runtime.provider.callTool as (n: string, a: unknown) => Promise<any>)(name, name === 'query' ? { query: 'LIST' } : name === 'fields' ? {} : { path: 'N.md' })
  const describe = () => (runtime.provider.describe as () => Promise<any>)()
  return { runtime, report, call, describe }
}

describe('toolAvailability member', () => {
  it('is present only with the host advertisement and removed on dispose, as an own data property', () => {
    const off = wired(registry(plugin(fullApi())), 'ko', false)
    expect('toolAvailability' in off.runtime.provider).toBe(false)
    const on = wired(registry(plugin(fullApi())))
    const descriptor = Object.getOwnPropertyDescriptor(on.runtime.provider, 'toolAvailability')
    expect(descriptor && 'value' in descriptor && typeof descriptor.value === 'function').toBe(true)
    on.runtime.dispose()
    expect('toolAvailability' in on.runtime.provider).toBe(false)
  })
  it('follows the host advertisement as it appears and disappears', () => {
    let host = false
    const runtime = createBridgeRuntime({ ...ports({ api: fullApi() }), hostSupported: () => host }, '0.1.0')
    expect('toolAvailability' in runtime.provider).toBe(false)
    host = true
    runtime.syncHostMembers()
    expect('toolAvailability' in runtime.provider).toBe(true)
    host = false
    runtime.syncHostMembers()
    expect('toolAvailability' in runtime.provider).toBe(false)
  })
  it('reports nothing unavailable when Dataview is ready', () => {
    expect(wired(registry(plugin(fullApi()))).report()).toEqual({ version: 1, unavailable: [] })
  })
})

describe('reasons', () => {
  const both = (report: any) => {
    expect(report.version).toBe(1)
    expect(report.unavailable.map((entry: any) => entry.name)).toEqual([...TOOL_NAMES])
    for (const entry of report.unavailable) expect(entry.reason.length).toBeLessThanOrEqual(200)
    return report.unavailable[0].reason as string
  }
  it('Dataview off (disabled or not installed)', () => {
    expect(both(wired(registry(undefined, false)).report())).toBe('Dataview가 꺼져 있습니다')
    expect(both(wired(registry(plugin(fullApi()), false), 'en').report())).toBe('Dataview is turned off')
  })
  it('still indexing: not initialised, or the API object is not there yet', () => {
    expect(both(wired(registry(plugin(fullApi(), false))).report())).toBe('Dataview가 색인을 만드는 중입니다')
    expect(both(wired(registry({ manifest: { version: '0.6.0' }, api: fullApi() }), 'en').report())).toBe('Dataview is still building its index')
    expect(both(wired(registry(plugin(undefined))).report())).toBe('Dataview가 색인을 만드는 중입니다')
    expect(both(wired(registry(undefined, true)).report())).toBe('Dataview가 색인을 만드는 중입니다')
  })
  for (const member of REQUIRED_API.query)
    it(`API member ${member} missing names it and the installed version`, () => {
      expect(wired(registry(plugin(withoutMember(member)))).report().unavailable.find((e: any) => e.name === 'query').reason).toBe(`이 Dataview 판(0.6.0)에는 ${member} API가 없습니다`)
      expect(wired(registry(plugin(withoutMember(member))), 'en').report().unavailable.find((e: any) => e.name === 'query').reason).toBe(`This Dataview version (0.6.0) has no ${member} API`)
    })
  it('a member that is not a function counts as missing, and missing API wins over still indexing', () => {
    const api = { ...fullApi(), pagePaths: 3 }
    expect(both(wired(registry(plugin(api, false))).report())).toContain('pagePaths')
  })
  it('lists every missing member', () => {
    const api: Record<string, unknown> = { ...fullApi() }
    delete api.markdownList
    delete api.markdownTaskList
    expect(wired(registry(plugin(api))).report().unavailable[0].reason).toBe('이 Dataview 판(0.6.0)에는 markdownList, markdownTaskList API가 없습니다')
  })
  it('the version is left out when unknown', () => {
    const p = { api: withoutMember('query'), index: { initialized: true } }
    expect(wired(registry(p), 'en').report().unavailable[0].reason).toBe('This Dataview version has no query API')
  })
})

describe('robustness', () => {
  it('never throws, even if a plugin getter or a port throws', () => {
    const hostile = { manifest: { version: '1' }, index: { initialized: true } }
    Object.defineProperty(hostile, 'api', { get: () => { throw new Error('x') } })
    expect(() => wired(registry(hostile)).report()).not.toThrow()
    const runtime = createBridgeRuntime(
      { ...ports({ api: fullApi() }), dataview: () => { throw new Error('boom') }, locale: () => { throw new Error('boom') } },
      '0.1.0',
    )
    expect((runtime.provider.toolAvailability as () => unknown)()).toEqual({ version: 1, unavailable: [] })
  })
  const states = () => [
    registry(undefined, false),
    registry(undefined, true),
    registry(plugin(fullApi(), false)),
    registry(plugin(withoutMember('pagePaths'))),
    registry(plugin(withoutMember('query'))),
    registry(plugin(fullApi())),
  ]
  it('the descriptor is identical in every state', async () => {
    for (const app of states()) expect(JSON.stringify(await wired(app).describe())).toBe(JSON.stringify(buildDescriptor('0.1.0', true)))
  })
  it('the call path refuses exactly when the report lists the tool, per tool', async () => {
    for (const app of states()) {
      const w = wired(app)
      const listed = new Set(w.report().unavailable.map((entry: any) => entry.name))
      for (const name of TOOL_NAMES) {
        const code = errorOf(await w.call(name))?.code
        const refused = code === 'DATAVIEW_DISABLED' || code === 'INDEX_NOT_READY' || code === 'DATAVIEW_API_UNAVAILABLE'
        expect(refused, `${name}: ${code}`).toBe(listed.has(name))
      }
    }
  })
  it('the call-time error for a missing member names it and the version', async () => {
    const result = await wired(registry(plugin(withoutMember('pagePaths')))).call('query')
    expect(errorOf(result)).toEqual({ code: 'DATAVIEW_API_UNAVAILABLE', retryable: false })
    expect(texts(result)).toContain('0.6.0')
    expect(texts(result)).toContain('pagePaths')
  })
})
