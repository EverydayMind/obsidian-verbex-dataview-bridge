/**
 * Minimal local types for the Dataview 0.5.68 plugin API (src/api/plugin-api.ts of
 * blacksmithgu/obsidian-dataview, confirmed against the shipped 0.5.68 bundle). The published
 * `obsidian-dataview` typings import repository-relative modules that do not resolve outside the
 * Dataview source tree, so only the members this bridge uses are declared here.
 */

/** query/engine.ts IdentifierMeaning: what a row id stands for. */
export type IdMeaning = { type: 'path' } | { type: 'group'; name: string; on: IdMeaning }

/** data-model/value.ts Link (class instance in Dataview; only these fields are read). */
export type DvLink = { path: string; type?: string; display?: string; subpath?: string; embed?: boolean }

export type DvTableResult = { type: 'table'; headers: string[]; values: unknown[][]; idMeaning: IdMeaning }
export type DvListResult = { type: 'list'; values: unknown[]; primaryMeaning: IdMeaning }
/** `values` is a Grouping<SListItem>: a list of items, or a list of { key, rows } groups. */
export type DvTaskResult = { type: 'task'; values: unknown[] }
export type DvCalendarResult = {
  type: 'calendar'
  values: Array<{ date: unknown; link: DvLink; value?: unknown[] }>
}
export type DvQueryResult = DvTableResult | DvListResult | DvTaskResult | DvCalendarResult

/** api/result.ts Result: Success has `value`, Failure has `error`. */
export type DvResult = { successful: true; value: DvQueryResult } | { successful: false; error: string }

/** settings.ts DataviewSettings: what of a note Dataview runs at all. */
export type DataviewSettingsLike = {
  enableDataviewJs?: unknown
  enableInlineDataviewJs?: unknown
  enableInlineDataview?: unknown
  dataviewJsKeyword?: unknown
  inlineQueryPrefix?: unknown
  inlineJsQueryPrefix?: unknown
}

export type DataviewApiLike = {
  settings?: DataviewSettingsLike
  query(source: string, originFile?: string, settings?: { forceId?: boolean }): Promise<DvResult>
  /** Returns a DataArray<string>; iterable. Throws on a parse error. */
  pagePaths(query?: string, originFile?: string): Iterable<string>
  page?(path: string, originFile?: string): unknown
  value?: { typeOf(value: unknown): string }
  isDataArray?(value: unknown): boolean
  widget?: { listPair(key: unknown, value: unknown): unknown }
  markdownTable(headers: string[], values: unknown[][], settings?: Record<string, unknown>): string
  markdownList(values: unknown[], settings?: Record<string, unknown>): string
  markdownTaskList(values: unknown[], settings?: Record<string, unknown>): string
}

export type DataviewStatus =
  | { state: 'missing' }
  /** `api` is present when Dataview's API object exists but its index is not initialised yet. Members are checked per tool. */
  | { state: 'not_ready'; version?: string; api?: unknown; missing?: string[] }
  | { state: 'ready'; version?: string; api: unknown }

/** Widgets.listPair (data-model/value.ts): LIST rows with an id keep { key, value }. */
export function isListPair(value: unknown): value is { key: unknown; value: unknown } {
  return !!value && typeof value === 'object' && (value as { $widget?: unknown }).$widget === 'dataview:list-pair'
}

/** A Dataview Link, recognised by shape so test doubles work: string path and a link `type`. */
export function linkPath(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  const link = value as { path?: unknown; type?: unknown; $widget?: unknown }
  if (link.$widget !== undefined) return undefined
  if (typeof link.path !== 'string' || !link.path) return undefined
  if (link.type !== 'file' && link.type !== 'header' && link.type !== 'block') return undefined
  return link.path
}
