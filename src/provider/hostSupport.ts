import type { DataviewStatus } from '../dql/dataviewTypes'
import { DATAVIEW_PLUGIN_ID, HOST_ADVERTISEMENT, HOST_CAPABILITIES_CONTRACT, VERBEX_PLUGIN_ID } from './protocol'

export type HostSupport = 'supported' | 'not_found' | 'unknown'

type PluginRegistry = { plugins?: Record<string, unknown>; enabledPlugins?: Set<string> }
const registryOf = (app: unknown): PluginRegistry | undefined => {
  const registry = (app as { plugins?: PluginRegistry } | undefined)?.plugins
  return registry && typeof registry === 'object' ? registry : undefined
}

/**
 * Feature-detects the Verbex host advertisement (host-capabilities-v1 section 6) without running host code:
 * an own data property of a plugin instance, never a getter. Checked again on every call because Verbex may
 * load after this plugin.
 */
export function contractSupport(app: unknown, contract: string): HostSupport {
  const plugins = registryOf(app)?.plugins
  if (!plugins || typeof plugins !== 'object') return 'unknown'
  for (const instance of Object.values(plugins)) {
    if (!instance || typeof instance !== 'object') continue
    const descriptor = Object.getOwnPropertyDescriptor(instance, HOST_ADVERTISEMENT)
    if (!descriptor || !('value' in descriptor)) continue
    const advertisement = descriptor.value as { protocol?: unknown; contracts?: unknown }
    if (
      advertisement?.protocol === 'agentinterop' &&
      Array.isArray(advertisement.contracts) &&
      advertisement.contracts.includes(contract)
    )
      return 'supported'
  }
  return 'not_found'
}

export function hostSupport(app: unknown): HostSupport {
  return contractSupport(app, HOST_CAPABILITIES_CONTRACT)
}

export function pluginEnabled(app: unknown, id: string): boolean {
  return registryOf(app)?.enabledPlugins?.has(id) === true
}

/** True when a Verbex plugin is enabled but does not advertise host-capabilities-v1 (an older Verbex). */
export function verbexNeedsUpdate(app: unknown): boolean {
  return pluginEnabled(app, VERBEX_PLUGIN_ID) && hostSupport(app) !== 'supported'
}

/**
 * Reads the Dataview plugin state through the plugin registry. Never throws. Whether the API has the members a tool
 * needs is decided per tool by resolveDataview (capabilities.ts), not here.
 */
export function dataviewStatus(app: unknown): DataviewStatus {
  let registry: PluginRegistry | undefined
  try {
    registry = registryOf(app)
    if (!registry?.enabledPlugins?.has(DATAVIEW_PLUGIN_ID)) return { state: 'missing' }
  } catch {
    return { state: 'missing' }
  }
  let plugin: { api?: unknown; index?: { initialized?: unknown }; manifest?: { version?: unknown } } | undefined
  try {
    plugin = registry.plugins?.[DATAVIEW_PLUGIN_ID] as
      | { api?: unknown; index?: { initialized?: unknown }; manifest?: { version?: unknown } }
      | undefined
  } catch {
    return { state: 'not_ready', missing: ['plugins.dataview'] }
  }
  let version: string | undefined
  try {
    version = typeof plugin?.manifest?.version === 'string' ? plugin.manifest.version : undefined
  } catch {
    version = undefined
  }
  if (!plugin) return { state: 'not_ready', version }
  let api: (Record<string, unknown> & { index?: { initialized?: unknown } }) | undefined
  try {
    api = plugin.api as (Record<string, unknown> & { index?: { initialized?: unknown } }) | undefined
  } catch {
    return { state: 'not_ready', version, missing: ['api'] }
  }
  if (!api || typeof api !== 'object') return { state: 'not_ready', version }
  let initialized: unknown
  try {
    initialized = plugin.index?.initialized
  } catch {
    return { state: 'not_ready', version, missing: ['index.initialized'] }
  }
  if (initialized === undefined || initialized === null) {
    try {
      initialized = api.index?.initialized
    } catch {
      return { state: 'not_ready', version, missing: ['api.index.initialized'] }
    }
  }
  return initialized === true ? { state: 'ready', version, api } : { state: 'not_ready', version, api }
}

export function pickLocale(raw: unknown): 'ko' | 'en' {
  return typeof raw === 'string' && raw.toLowerCase().startsWith('ko') ? 'ko' : 'en'
}
