import { describe, expect, it } from 'vitest'
import { dataviewStatus, hostSupport, pickLocale, verbexNeedsUpdate } from '../src/provider/hostSupport'
import { HOST_ADVERTISEMENT } from '../src/provider/protocol'
import { fakeApi } from './fakeDataview'

const advertising = (value: unknown, asGetter = false) => {
  const instance = {}
  Object.defineProperty(
    instance,
    HOST_ADVERTISEMENT,
    asGetter ? { get: () => value, enumerable: false } : { value, enumerable: false },
  )
  return instance
}
const good = { protocol: 'agentinterop', contracts: ['host-capabilities-v1'], hostVersion: '1.0.0' }
const app = (plugins: Record<string, unknown>, enabled = Object.keys(plugins)) => ({ plugins: { plugins, enabledPlugins: new Set(enabled) } })

describe('hostSupport', () => {
  it('supported only for an own data property with the contract listed', () => {
    expect(hostSupport(app({ verbex: advertising(good) }))).toBe('supported')
    expect(hostSupport(app({ verbex: advertising({ ...good, contracts: ['other'] }) }))).toBe('not_found')
    expect(hostSupport(app({ verbex: advertising({ ...good, protocol: 'x' }) }))).toBe('not_found')
    expect(hostSupport(app({ verbex: advertising({ ...good, contracts: 'host-capabilities-v1' }) }))).toBe('not_found')
    expect(hostSupport(app({ verbex: {} }))).toBe('not_found')
  })
  it('never runs a getter', () => {
    let ran = false
    const instance = {}
    Object.defineProperty(instance, HOST_ADVERTISEMENT, { get: () => ((ran = true), good) })
    expect(hostSupport(app({ verbex: instance }))).toBe('not_found')
    expect(ran).toBe(false)
    expect(hostSupport(app({ verbex: advertising(good, true) }))).toBe('not_found')
  })
  it('is unknown without a plugin registry', () => {
    expect(hostSupport(undefined)).toBe('unknown')
    expect(hostSupport({})).toBe('unknown')
  })
})

describe('verbexNeedsUpdate', () => {
  it('is true only when Verbex is enabled but does not advertise', () => {
    expect(verbexNeedsUpdate(app({ verbex: {} }))).toBe(true)
    expect(verbexNeedsUpdate(app({ verbex: advertising(good) }))).toBe(false)
    expect(verbexNeedsUpdate(app({ verbex: {} }, []))).toBe(false)
    expect(verbexNeedsUpdate(app({ dataview: {} }))).toBe(false)
    expect(verbexNeedsUpdate({})).toBe(false)
  })
})

describe('dataviewStatus', () => {
  const dataview = (extra: Record<string, unknown>) => ({ manifest: { version: '0.5.68' }, ...extra })
  it('reports missing, not ready and ready', () => {
    expect(dataviewStatus(app({}, []))).toEqual({ state: 'missing' })
    expect(dataviewStatus(app({ dataview: dataview({}) }, []))).toEqual({ state: 'missing' })
    expect(dataviewStatus(app({ dataview: dataview({}) }))).toEqual({ state: 'not_ready', version: '0.5.68' })
    const api = fakeApi('x')
    expect(dataviewStatus(app({ dataview: dataview({ api, index: { initialized: false } }) }))).toEqual({ state: 'not_ready', version: '0.5.68', api })
    expect(dataviewStatus(app({ dataview: dataview({ api, index: { initialized: true } }) }))).toEqual({ state: 'ready', version: '0.5.68', api })
  })
  it('falls back to api.index.initialized and never throws', () => {
    const api = Object.assign(fakeApi('x'), { index: { initialized: true } })
    expect(dataviewStatus(app({ dataview: dataview({ api }) })).state).toBe('ready')
    const hostile = { plugins: { get enabledPlugins(): never { throw new Error('x') } } }
    expect(dataviewStatus(hostile)).toEqual({ state: 'missing' })
  })
  it('reports an API-unavailable state with member name when a getter throws after enabledPlugins check', () => {
    const throwingApi = dataview({ index: { initialized: true } })
    Object.defineProperty(throwingApi, 'api', { get: () => { throw new Error('boom') } })
    expect(dataviewStatus(app({ dataview: throwingApi }))).toEqual({ state: 'not_ready', version: '0.5.68', missing: ['api'] })

    const throwingIndex = dataview({ api: fakeApi('x') })
    Object.defineProperty(throwingIndex, 'index', { get: () => { throw new Error('boom') } })
    expect(dataviewStatus(app({ dataview: throwingIndex }))).toEqual({ state: 'not_ready', version: '0.5.68', missing: ['index.initialized'] })

    const throwingApiIndex = Object.assign(fakeApi('x'), {})
    Object.defineProperty(throwingApiIndex, 'index', { get: () => { throw new Error('boom') } })
    expect(dataviewStatus(app({ dataview: dataview({ api: throwingApiIndex }) }))).toEqual({
      state: 'not_ready',
      version: '0.5.68',
      missing: ['api.index.initialized'],
    })

    const throwingPlugins = { plugins: { enabledPlugins: new Set(['dataview']), get plugins(): never { throw new Error('boom') } } }
    expect(dataviewStatus(throwingPlugins)).toEqual({ state: 'not_ready', missing: ['plugins.dataview'] })

    const throwingManifest = { api: fakeApi('x'), index: { initialized: true } }
    Object.defineProperty(throwingManifest, 'manifest', { get: () => { throw new Error('boom') } })
    expect(dataviewStatus(app({ dataview: throwingManifest }))).toMatchObject({ state: 'ready', version: undefined })
  })
})

describe('pickLocale', () => {
  it('maps Obsidian language codes', () => {
    expect(pickLocale('ko')).toBe('ko')
    expect(pickLocale('KO-KR')).toBe('ko')
    expect(pickLocale('en')).toBe('en')
    expect(pickLocale('ja')).toBe('en')
    expect(pickLocale(undefined)).toBe('en')
  })
})
