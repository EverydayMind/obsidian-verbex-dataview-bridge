import { tokenize, type Token } from './fromScanner'

const CLAUSES = new Set(['from', 'where', 'sort', 'group', 'flatten', 'limit'])
const DIRECTIONS = new Set(['asc', 'desc', 'ascending', 'descending'])
const LITERALS = new Set(['true', 'false', 'null', 'and', 'or'])

type Clause = { name: string; tokens: Token[] }

/** A part of the query as a message names it. The message says it twice, and a query can be thousands of characters. */
export const quoted = (part: string): string => (part.length > 160 ? `${part.slice(0, 160)}…` : part)

const isWord = (token: Token | undefined, values: Set<string>): boolean =>
  token?.type === 'word' && values.has(token.text.toLowerCase())

/** The clauses in the order in which Dataview applies them. */
function clauses(tokens: Token[]): Clause[] {
  const found: Clause[] = []
  tokens.forEach((token, i) => {
    if (token.depth === 0 && isWord(token, CLAUSES) && tokens[i - 1]?.text !== '.') found.push({ name: token.text.toLowerCase(), tokens: [] })
    else found.at(-1)?.tokens.push(token)
  })
  return found
}

/** What a GROUP BY or FLATTEN calls its value: the name after AS, or the field itself when that is one word. */
function nameOf(tokens: Token[]): string | undefined {
  const as = tokens.findIndex((token) => token.depth === 0 && isWord(token, new Set(['as'])))
  const named = as >= 0 ? tokens[as + 1] : tokens.length === 1 ? tokens[0] : undefined
  return named && (named.type === 'word' ? named.text : named.type === 'str' ? named.text.slice(1, -1) : undefined)
}

/** The fields of a SORT with the names each one reads. A name after a dot or before a bracket is not a field of the row. */
function sortFields(tokens: Token[]): Array<{ tokens: Token[]; expression: string; down: boolean; names: string[] }> {
  const parts: Token[][] = [[]]
  for (const token of tokens) {
    if (token.depth === 0 && token.text === ',') parts.push([])
    else parts.at(-1)?.push(token)
  }
  return parts.filter((part) => part.length > 0).map((part) => {
    const direction = part.length > 1 && isWord(part.at(-1), DIRECTIONS) ? part.at(-1)?.text.toLowerCase() : undefined
    const field = direction ? part.slice(0, -1) : part
    return {
      tokens: part,
      expression: field.map((token) => token.text).join(''),
      down: direction?.startsWith('desc') ?? false,
      names: field.filter((token, i) => token.type === 'word' && !isWord(token, LITERALS) && field[i - 1]?.text !== '.' && field[i + 1]?.text !== '(').map((token) => token.text),
    }
  })
}

/**
 * A SORT behind GROUP BY compares the groups. A field that only a task or a note has is empty there, so that
 * SORT orders nothing, while the result looks like one in order. Undefined when every such SORT has something to compare.
 */
export function deadGroupSort(dql: string, rows: string): string | undefined {
  let group: { names: string[]; expression: string } | undefined
  const sortedBefore = new Set<string>()
  const dead: string[] = []
  let example = ''
  for (const { name, tokens } of clauses(tokenize(dql) ?? [])) {
    if (name === 'group') {
      const field = tokens.slice(1)
      const own = nameOf(field)
      const end = field.findIndex((token) => token.depth === 0 && isWord(token, new Set(['as'])))
      group = { names: ['key', ...(own && own !== 'key' ? [own] : []), 'rows'], expression: (end < 0 ? field : field.slice(0, end)).map((token) => token.text).join('') }
      dead.length = 0
    } else if (name === 'flatten' && group) {
      const own = nameOf(tokens)
      if (own && !group.names.includes(own)) group.names.splice(-1, 0, own)
    } else if (name === 'sort') {
      for (const field of sortFields(tokens)) {
        if (!group) {
          sortedBefore.add(field.expression)
          continue
        }
        // `row["My name"]` reads a name that is not one word.
        const known = new Set([...group.names, 'this', 'row'].map((value) => value.toLowerCase()))
        if (!field.names.length || field.names.some((value) => known.has(value.toLowerCase()))) continue
        // The rows are in this order already, or the groups are: Dataview puts them in the order of their key.
        if (sortedBefore.has(field.expression) || (field.expression === group.expression && !field.down)) continue
        dead.push(dql.slice(field.tokens[0].start, field.tokens[field.tokens.length - 1].end))
        if (!example && /^[\p{L}\p{N}_.-]+$/u.test(field.expression)) example = `min(rows.${field.expression})`
      }
    }
  }
  if (!group || !dead.length) return undefined
  const fields = quoted(dead.join(', '))
  const names = `${group.names.slice(0, -1).join(', ')} and ${group.names[group.names.length - 1]}`
  const groups = rows !== 'tasks' && example ? `, and SORT ${example} after it orders the groups` : ''
  return `SORT ${fields} after GROUP BY orders nothing: it compares the groups, and a group has only ${names}. SORT ${fields} before GROUP BY orders the ${rows} in each group${groups}.`
}
