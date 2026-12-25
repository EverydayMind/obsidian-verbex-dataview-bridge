import { type DataviewApiLike, linkPath } from './dataviewTypes'
import { type Token, scanFrom, tokenize } from './fromScanner'

const CLAUSES = new Set(['from', 'where', 'sort', 'group', 'flatten', 'limit'])
/** Words that stand where a field could, and are none. */
const NO_FIELD = new Set(['and', 'or', 'not', 'true', 'false', 'null', 'this', 'file', 'row', 'rows', 'key'])
const CONTAINS = new Set(['contains', 'icontains', 'econtains'])
/** Next to one of these a name is part of a longer expression. */
const JOINS = new Set(['.', '[', '(', '+', '-', '*', '/', '%'])
/** Above this reading the notes once more would be felt. */
const MAX_NOTES = 2000
const MAX_FACTS = 3

type Operand = { from: number; to: number; field?: string; text?: string; property?: string }
type Condition = { field: string; other: Operand; call?: string }

/** The operand that begins at this token: a field, a text, or a property of the note the query stands in. */
function operand(tokens: Token[], from: number): Operand | undefined {
  const token = tokens[from]
  const before = tokens[from - 1]?.text
  if (!token || before === '.') return undefined
  const done = (to: number, found: Partial<Operand>) => (JOINS.has(tokens[to + 1]?.text ?? '') ? undefined : { from, to, ...found })
  if (token.type === 'str') return done(from, { text: token.text.slice(1, -1).replace(/\\(.)/g, '$1') })
  if (token.type !== 'word') return undefined
  const word = token.text.toLowerCase()
  if (word !== 'this') return CLAUSES.has(word) || NO_FIELD.has(word) || CONTAINS.has(word) ? undefined : done(from, { field: token.text })
  if (tokens[from + 1]?.text === '.' && tokens[from + 2]?.type === 'word') return done(from + 2, { property: tokens[from + 2].text })
  if (tokens[from + 1]?.text === '[' && tokens[from + 2]?.type === 'str' && tokens[from + 3]?.text === ']') return done(from + 3, { property: tokens[from + 2].text.slice(1, -1) })
  return undefined
}

/** `field = other`, `other = field` and `contains(field, other)` in WHERE. */
function conditions(tokens: Token[]): Condition[] {
  const found: Condition[] = []
  const pair = (a: Operand | undefined, b: Operand | undefined, call?: string) => {
    if (a?.field && b && !b.field) found.push({ field: a.field, other: b, call })
    else if (!call && b?.field && a && !a.field) found.push({ field: b.field, other: a })
  }
  let where = false
  let left: Operand | undefined
  for (let i = 0; i < tokens.length; i++) {
    const { type, text, depth } = tokens[i]
    const word = text.toLowerCase()
    if (depth === 0 && type === 'word' && CLAUSES.has(word) && tokens[i - 1]?.text !== '.') {
      where = word === 'where'
      left = undefined
    } else if (where && type === 'word' && CONTAINS.has(word) && tokens[i + 1]?.text === '(') {
      const first = operand(tokens, i + 2)
      const second = first && tokens[first.to + 1]?.text === ',' ? operand(tokens, first.to + 2) : undefined
      if (second && tokens[second.to + 1]?.text === ')') pair(first, second, word)
    } else if (where && text === '=' && left?.to === i - 1) {
      pair(left, operand(tokens, i + 1))
      left = undefined
    } else if (where) {
      const here = operand(tokens, i)
      if (here && !JOINS.has(tokens[i - 1]?.text === '(' ? '' : (tokens[i - 1]?.text ?? ''))) left = here
      if (here) i = here.to
    }
  }
  return found
}

/** Properties of the note itself that WHERE reads, in any expression: this.person, this["my person"]. */
function ownProperties(tokens: Token[]): string[] {
  const found = new Set<string>()
  let where = false
  tokens.forEach(({ type, text, depth }, i) => {
    const word = text.toLowerCase()
    if (type !== 'word' || tokens[i - 1]?.text === '.') return
    if (depth === 0 && CLAUSES.has(word)) where = word === 'where'
    if (!where || word !== 'this') return
    const name = tokens[i + 2]
    if (tokens[i + 1]?.text === '.' && name?.type === 'word' && name.text !== 'file') found.add(name.text)
    if (tokens[i + 1]?.text === '[' && name?.type === 'str') found.add(name.text.slice(1, -1))
  })
  return [...found]
}

const spelled = (property: string): string => (/^[\p{L}_][\p{L}\p{N}_-]*$/u.test(property) ? `this.${property}` : `this["${property}"]`)
const listOf = (api: DataviewApiLike, value: unknown): unknown[] | undefined =>
  Array.isArray(value) ? value : api.isDataArray?.(value) ? Array.from(value as Iterable<unknown>) : undefined
const read = (page: Record<string, unknown> | undefined, name: string): unknown => page?.[name] ?? page?.[name.toLowerCase()]
const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === ''

/** Whether the field holds a link, or a list of links, in every note that has it. What stands in a note is not told: the note may be private. */
function linksIn(api: DataviewApiLike, paths: string[], field: string, origin: string | undefined): 'link' | 'list' | undefined {
  let kind: 'link' | 'list' | undefined
  for (const path of paths) {
    const value = read(api.page?.(path, origin ?? '') as Record<string, unknown> | undefined, field)
    const list = listOf(api, value)
    if (isEmpty(value) || list?.length === 0) continue
    if ((list ?? [value]).some((entry) => linkPath(entry) === undefined)) return undefined
    kind = list ? 'list' : (kind ?? 'link')
  }
  return kind
}

/**
 * Why a condition matches no note: a text compared with links, and a property of the note itself that is still empty.
 * The first one never becomes true, also not after a value is chosen, and an empty table does not show that.
 */
export function emptyConditionNotes(api: DataviewApiLike, dql: string, origin?: string): string[] {
  const scan = scanFrom(dql)
  const tokens = tokenize(dql) ?? []
  const compared = scan.kind === 'unsure' ? [] : conditions(tokens)
  const asked = origin ? ownProperties(tokens) : []
  if (!compared.length && !asked.length) return []
  try {
    const paths = compared.length ? [...new Set(Array.from(api.pagePaths(scan.kind === 'source' ? scan.source : '', origin ?? '')))] : []
    const own = origin ? (api.page?.(origin, origin) as Record<string, unknown> | undefined) : undefined
    const facts = compared.flatMap(({ field, other, call }) => {
      const name = other.property === undefined ? undefined : spelled(other.property)
      if (name && !own) return []
      const value = name ? read(own, other.property!) : other.text
      const unset = isEmpty(value)
      if (!unset && typeof value !== 'string') return []
      const links = paths.length > MAX_NOTES ? undefined : linksIn(api, paths, field, origin)
      if (!links) return []
      const holds = `\`${field}\` ${links === 'list' ? 'holds links' : 'is a link'} in every note that has it, and a text never equals a link.`
      const target = name ? `link(${name})` : `[[${String(value).replace(/^\[\[|\]\]$/g, '')}]]`
      const right = call || links === 'list' ? `${call ?? 'contains'}(${field}, ${target})` : `${field} = ${target}`
      if (!name) return [`${holds} Write ${right}.`]
      return [unset
        ? `No row matches because \`${name}\` has no value in this note yet. With a text in it no row will match either: ${holds} Write ${right}, which works for a text and for a link.`
        : `\`${name}\` is the text "${String(value).slice(0, 80)}": ${holds} Write ${right}, which works for a text and for a link.`]
    })
    // A value in the place of the property tests the query without changing the note.
    const told = facts.join(' ')
    const open = own ? asked.filter((property) => isEmpty(read(own, property)) || listOf(api, read(own, property))?.length === 0).map(spelled) : []
    const untold = open.map((name) => `\`${name}\``).filter((name) => !told.includes(name))
    if (untold.length > 2) facts.unshift(`${untold.join(', ')} have no value in this note yet, so 0 rows say nothing about the query. To test it, run the query once with values written in their place.`)
    else for (const name of untold) facts.push(`${name} has no value in this note yet, so 0 rows say nothing about the query. To test it, run the query once with a value written in place of ${name}.`)
    return [...new Set(facts)].slice(0, MAX_FACTS)
  } catch {
    return []
  }
}
