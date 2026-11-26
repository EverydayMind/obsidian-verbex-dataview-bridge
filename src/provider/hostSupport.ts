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
export function hostSupport(app: unknown): HostSupport {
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
      advertisement.contracts.includes(HOST_CAPABILITIES_CONTRACT)
    )
      return 'supported'
  }
  return 'not_found'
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
  try {
    const registry = registryOf(app)
    if (!registry?.enabledPlugins?.has(DATAVIEW_PLUGIN_ID)) return { state: 'missing' }
    const plugin = registry.plugins?.[DATAVIEW_PLUGIN_ID] as
      | { api?: unknown; index?: { initialized?: unknown }; manifest?: { version?: unknown } }
      | undefined
    const version = typeof plugin?.manifest?.version === 'string' ? plugin.manifest.version : undefined
    const api = plugin?.api as (Record<string, unknown> & { index?: { initialized?: unknown } }) | undefined
    if (!plugin || !api || typeof api !== 'object') return { state: 'not_ready', version }
    const initialized = plugin.index?.initialized ?? api.index?.initialized
    return initialized === true ? { state: 'ready', version, api } : { state: 'not_ready', version, api }
  } catch {
    return { state: 'missing' }
  }
}

export function pickLocale(raw: unknown): 'ko' | 'en' {
  return typeof raw === 'string' && raw.toLowerCase().startsWith('ko') ? 'ko' : 'en'
}
