import { tokenize } from './fromScanner'

export const MAX_QUERY_CHARS = 8000

export type GuardResult = { ok: true; dql: string } | { ok: false; message: string }

const QUERY_TYPE = /^\s*(table|list|task|calendar)\b/i

function withoutStringLiterals(raw: string): string {
  const tokens = tokenize(raw)
  if (!tokens) return raw
  let out = ''
  let cursor = 0
  for (const token of tokens) {
    if (token.type !== 'str') continue
    out += raw.slice(cursor, token.start) + '""'
    cursor = token.end
  }
  return out + raw.slice(cursor)
}

/** DQL only: no code fences, no DataviewJS, no inline JS, and the text must open with a query type. */
export function guardQuery(raw: unknown): GuardResult {
  if (typeof raw !== 'string') return { ok: false, message: 'query must be a string of DQL text.' }
  if (!raw.trim()) return { ok: false, message: 'query is empty. Give a DQL query that starts with TABLE, LIST, TASK or CALENDAR.' }
  if (raw.length > MAX_QUERY_CHARS)
    return { ok: false, message: `query is ${raw.length} characters; the limit is ${MAX_QUERY_CHARS}.` }
  if (raw.includes('```') || raw.includes('~~~'))
    return { ok: false, message: 'query must be bare DQL text without a code fence. Remove the ``` or ~~~ lines.' }
  const outsideStrings = withoutStringLiterals(raw)
  if (/dataviewjs/i.test(outsideStrings) || outsideStrings.includes('$=') || /\bdv\s*\./.test(outsideStrings))
    return { ok: false, message: 'Only DQL runs. DataviewJS and inline JS ($=) are never executed.' }
  if (!QUERY_TYPE.test(raw))
    return { ok: false, message: 'query must start with TABLE, LIST, TASK or CALENDAR (inline "= expression" queries are not run).' }
  return { ok: true, dql: raw }
}

export type QueryType = 'table' | 'list' | 'task' | 'calendar'

export function queryType(dql: string): QueryType | undefined {
  const match = QUERY_TYPE.exec(dql)
  return match ? (match[1].toLowerCase() as QueryType) : undefined
}

/** True when the header is `TABLE WITHOUT ID` or `LIST WITHOUT ID` (any case, any whitespace or newlines). */
export function hasWithoutId(dql: string): boolean {
  return /^\s*(?:table|list)\s+without\s+id\b/i.test(dql)
}

/** True when a TASK query has what only TABLE and LIST take: values in front of FROM, or WITHOUT ID anywhere. */
export function hasTaskColumns(dql: string): boolean {
  if (queryType(dql) !== 'task') return false
  const words = (tokenize(dql) ?? []).filter((token) => token.depth === 0).map((token) => token.text.toLowerCase())
  return words.length > 1 && !['from', 'where', 'sort', 'group', 'flatten', 'limit'].includes(words[1])
    || words.some((word, index) => word === 'without' && words[index + 1] === 'id')
}

/** A vault path that points at a Markdown note, normalised the way Obsidian writes it. */
export function normalizeNotePath(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const value = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (!value || value.length > 1024 || Array.from(value).some((char) => char.charCodeAt(0) < 32)) return undefined
  if (value.split('/').some((part) => part === '..' || part === '.' || part === '')) return undefined
  if (!/\.md$/i.test(value)) return undefined
  return value
}
