import { isListPair, linkPath, type DataviewApiLike } from './dataviewTypes'

export const RENDER_SETTINGS = { allowHtml: false, defaultDateFormat: 'yyyy-MM-dd', defaultDateTimeFormat: 'yyyy-MM-dd HH:mm' }

export function renderValue(api: DataviewApiLike, value: unknown): unknown {
  if (typeof value === 'string') return value.replace(/[\r\n]+/g, ' ')
  if (!value || typeof value !== 'object') return value
  const date = value as { isLuxonDateTime?: boolean; toFormat?: (format: string) => string; hour?: number; minute?: number; second?: number; millisecond?: number }
  if (date.isLuxonDateTime && typeof date.toFormat === 'function') return date.toFormat(date.hour || date.minute || date.second || date.millisecond ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd')
  if (isListPair(value)) return api.widget?.listPair ? api.widget.listPair(renderValue(api, value.key), renderValue(api, value.value)) : value
  if (linkPath(value) || '$widget' in value) return value
  if (api.isDataArray?.(value)) return Array.from((value as { values: unknown[] }).values, v => renderValue(api, v))
  if (Array.isArray(value)) return value.map(v => renderValue(api, v))
  if (Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, renderValue(api, v)]))
}
