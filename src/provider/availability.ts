import { resolveDataview, type Resolved } from './capabilities'
import type { DataviewStatus } from '../dql/dataviewTypes'
import { TOOL_NAMES, type ToolName } from './protocol'

/** host-capabilities-v1 section 8. Hide-only, unapproved: the descriptor never changes with it. */
export type ToolAvailability = { version: 1; unavailable: Array<{ name: string; reason: string }> }

type Locale = 'ko' | 'en'
const MAX_REASON = 200

const clip = (text: string): string => (text.length > MAX_REASON ? `${text.slice(0, MAX_REASON - 3)}...` : text)

/** People-facing reason for a resolved state, or undefined when the tool can run. */
export function reasonFor(resolved: Resolved, locale: Locale): string | undefined {
  if (resolved.ok) return undefined
  const ko = locale === 'ko'
  switch (resolved.problem) {
    case 'disabled':
      return ko ? 'Dataview가 꺼져 있습니다' : 'Dataview is turned off'
    case 'indexing':
      return ko ? 'Dataview가 색인을 만드는 중입니다' : 'Dataview is still building its index'
    case 'api_missing': {
      const version = resolved.version
      const names = resolved.missing.join(', ')
      return clip(
        ko
          ? `이 Dataview 판${version ? `(${version})` : ''}에는 ${names} API가 없습니다`
          : `This Dataview version${version ? ` (${version})` : ''} has no ${names} API`,
      )
    }
  }
}

export const unavailableReason = (tool: ToolName, status: DataviewStatus, locale: Locale): string | undefined =>
  reasonFor(resolveDataview(status, tool), locale)

/** Builds the report. Never throws; the ports are called once. */
export function buildToolAvailability(readStatus: () => DataviewStatus, readLocale: () => Locale): ToolAvailability {
  try {
    const status = readStatus()
    const locale = readLocale()
    const unavailable: ToolAvailability['unavailable'] = []
    for (const name of TOOL_NAMES) {
      const reason = unavailableReason(name, status, locale)
      if (reason) unavailable.push({ name, reason })
    }
    return { version: 1, unavailable }
  } catch {
    return { version: 1, unavailable: [] }
  }
}
