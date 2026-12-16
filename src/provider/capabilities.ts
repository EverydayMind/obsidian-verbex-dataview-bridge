/**
 * The Dataview API each tool needs. One table: the call path (readyApi) and the availability report
 * (toolAvailability) both resolve through resolveDataview, so "available" and "callable" cannot disagree.
 */
import type { DataviewApiLike, DataviewStatus } from '../dql/dataviewTypes'
import type { ToolName } from './protocol'

/** Members of the Dataview plugin API (`plugin.api`) that must be functions; the index must also be initialised. */
const DQL_API = ['query', 'pagePaths', 'markdownTable', 'markdownList', 'markdownTaskList'] as const

export const REQUIRED_API: Record<ToolName, readonly string[]> = {
  query: DQL_API,
  render_note_blocks: DQL_API,
  fields: ['pagePaths', 'page', 'value.typeOf'],
}

export type Resolved =
  | { ok: true; api: DataviewApiLike }
  | { ok: false; problem: 'disabled' }
  | { ok: false; problem: 'indexing'; version?: string }
  | { ok: false; problem: 'api_missing'; version?: string; missing: string[] }

function hasFunctionMember(api: unknown, member: string): boolean {
  try {
    const value = member
      .split('.')
      .reduce<unknown>((current, key) => (current && typeof current === 'object' ? (current as Record<string, unknown>)[key] : undefined), api)
    return typeof value === 'function'
  } catch {
    return false
  }
}

/** Order matters: off, then a version without the API (permanent), then still indexing (transient). */
export function resolveDataview(status: DataviewStatus, tool: ToolName): Resolved {
  if (status.state === 'missing') return { ok: false, problem: 'disabled' }
  if (status.state === 'not_ready' && status.missing?.length)
    return { ok: false, problem: 'api_missing', version: status.version, missing: [...status.missing] }
  const api = status.api
  if (!api || typeof api !== 'object') return { ok: false, problem: 'indexing', version: status.version }
  const missing = REQUIRED_API[tool].filter((member) => !hasFunctionMember(api, member))
  if (missing.length) return { ok: false, problem: 'api_missing', version: status.version, missing: [...missing] }
  if (status.state !== 'ready') return { ok: false, problem: 'indexing', version: status.version }
  return { ok: true, api: api as DataviewApiLike }
}
