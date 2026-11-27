import type { DataviewApiLike, DataviewStatus, DvQueryResult } from '../src/dql/dataviewTypes'
import type { BridgePorts } from '../src/provider/provider'

/** Shaped like Dataview 0.5.68 (api/plugin-api.ts, data-model/value.ts Link, serialized SListItem). */
export const link = (path: string, type: 'file' | 'header' | 'block' = 'file') => ({ path, type, embed: false })
export const listPair = (key: unknown, value: unknown) => ({ $widget: 'dataview:list-pair', key, value })
export const item = (path: string, text: string, extra: Record<string, unknown> = {}) => ({ path, text, task: true, status: ' ', children: [], ...extra })

export type FakeApi = DataviewApiLike & {
  calls: { source: string; origin?: string; settings?: { forceId?: boolean } }[]
  tables: { headers: string[]; values: unknown[][] }[]
  lists: unknown[][]
  taskLists: unknown[][]
  pageCalls: { query?: string; origin?: string }[]
}

export function fakeApi(
  result: DvQueryResult | string | ((source: string) => DvQueryResult | string),
  pages: string[] | ((query?: string) => string[]) = [],
): FakeApi {
  const api: FakeApi = {
    calls: [],
    tables: [],
    lists: [],
    taskLists: [],
    pageCalls: [],
    async query(source, origin, settings) {
      api.calls.push({ source, origin, settings })
      const value = typeof result === 'function' ? result(source) : result
      return typeof value === 'string' ? { successful: false, error: value } : { successful: true, value }
    },
    pagePaths(query, origin) {
      api.pageCalls.push({ query, origin })
      return typeof pages === 'function' ? pages(query) : pages
    },
    page(path) { return { file: { path, tasks: [] } } },
    value: { typeOf(value) { return Array.isArray(value) ? 'array' : typeof value } },
    widget: { listPair },
    markdownTable(headers, values) {
      api.tables.push({ headers, values })
      return [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...values.map((row) => `| ${row.map(cell).join(' | ')} |`), ''].join('\n')
    },
    markdownList(values) {
      api.lists.push(values)
      return values.map((value) => `- ${cell(value)}`).join('\n') + '\n'
    },
    markdownTaskList(values) {
      api.taskLists.push(values)
      return JSON.stringify(values) + '\n'
    },
  }
  return api
}

const cell = (value: unknown): string => {
  if (value && typeof value === 'object' && 'path' in value) return `[[${(value as { path: string }).path}]]`
  if (value && typeof value === 'object' && '$widget' in value) {
    const pair = value as unknown as { key: unknown; value: unknown }
    return `${cell(pair.key)}: ${cell(pair.value)}`
  }
  return String(value)
}

export function ports(overrides: Partial<Omit<BridgePorts, 'dataview'>> & { api?: FakeApi; notes?: Record<string, string>; host?: boolean; locale?: 'ko' | 'en'; dataview?: DataviewStatus } = {}): BridgePorts {
  const notes = overrides.notes ?? {}
  return {
    hostSupported: overrides.hostSupported ?? (() => overrides.host ?? true),
    dataview: overrides.dataview ? () => overrides.dataview! : overrides.dataview === undefined && overrides.api ? () => ({ state: 'ready', version: '0.5.68', api: overrides.api! }) : () => ({ state: 'missing' }),
    locale: () => overrides.locale ?? 'en',
    noteExists: overrides.noteExists ?? ((path) => path in notes),
    readNote: overrides.readNote ?? (async (path) => notes[path] ?? ''),
  }
}

export const texts = (result: { content: Array<{ text: string }> }): string => result.content.map((part) => part.text).join('\n')
export const evidenceOf = (result: { _meta?: Record<string, unknown> }): string[] =>
  ((result._meta ?? {})['dev.agentinterop/evidencePaths'] as string[] | undefined) ?? []
export const errorOf = (result: { _meta?: Record<string, unknown> }) => (result._meta ?? {})['dev.agentinterop/error'] as { code: string; retryable: boolean } | undefined
