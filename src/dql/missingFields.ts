import type { DataviewApiLike } from './dataviewTypes'
import { type Token, scanFrom, tokenize } from './fromScanner'

/** Fields Dataview gives to tasks. A note has one of them only when it was written there. */
const OF_TASKS = new Set(['annotated', 'checked', 'completed', 'completion', 'created', 'due', 'fullycompleted', 'outlinks', 'scheduled', 'start', 'status', 'subtasks', 'text', 'visual'])
const CLAUSES = new Set(['from', 'where', 'sort', 'group', 'flatten', 'limit'])
const READING = new Set(['where', 'sort', 'group'])
/** Words of the language, and names that are always there. */
const KNOWN = new Set(['and', 'or', 'not', 'by', 'as', 'asc', 'desc', 'ascending', 'descending', 'true', 'false', 'null', 'this', 'file', 'row', 'rows', 'key'])
/** Their brackets hold words such as today or days, which are no fields. */
const LITERAL_CALLS = new Set(['date', 'dur'])
const MAX_NAMES = 4
/** Above this the second pass over the notes would be felt. */
const MAX_NOTES = 2000

/** The place after the bracket that opens at this token. */
function afterCall(tokens: Token[], open: number): number {
  const { depth } = tokens[open]
  let i = open + 1
  while (i < tokens.length && !(tokens[i].text === ')' && tokens[i].depth <= depth)) i++
  return i
}

/** Names given in the query itself: after AS, and the parameters of (x) => functions. */
function givenNames(tokens: Token[]): Set<string> {
  const given = new Set<string>()
  tokens.forEach((token, i) => {
    if (token.type === 'word' && token.text.toLowerCase() === 'as' && tokens[i + 1]) given.add(tokens[i + 1].text.replace(/^"|"$/g, '').toLowerCase())
    if (token.text !== '=' || tokens[i + 1]?.text !== '>' || tokens[i - 1]?.text !== ')') return
    for (let back = i - 2; back >= 0 && tokens[back].text !== '('; back--) if (tokens[back].type === 'word') given.add(tokens[back].text.toLowerCase())
  })
  return given
}

/** The fields that WHERE, SORT and GROUP BY read by a bare name, and whether one stands behind a !. */
function namesRead(dql: string): Map<string, boolean> {
  const tokens = tokenize(dql) ?? []
  const given = givenNames(tokens)
  const names = new Map<string, boolean>()
  let clause = ''
  for (let i = 0; i < tokens.length; i++) {
    const { type, text, depth } = tokens[i]
    if (type !== 'word') continue
    const word = text.toLowerCase()
    if (depth === 0 && CLAUSES.has(word)) {
      clause = word
      continue
    }
    if (tokens[i + 1]?.text === '(') {
      if (LITERAL_CALLS.has(word)) i = afterCall(tokens, i + 1)
      continue
    }
    if (!READING.has(clause) || KNOWN.has(word) || given.has(word) || tokens[i - 1]?.text === '.' || tokens[i + 1]?.text === ':') continue
    names.set(text, names.get(text) || tokens[i - 1]?.text === '!')
  }
  return names
}

/** Which of the names no selected note has a value for. One pass over the notes, as the query itself makes. */
async function withoutValue(api: DataviewApiLike, names: string[], source: string, origin: string | undefined): Promise<string[]> {
  const counts = names.map((name) => `length(filter(rows.${name}, (x) => x != null))`).join(', ')
  const response = await api.query(`TABLE WITHOUT ID ${counts}${source && ` FROM ${source}`} GROUP BY true`, origin ?? '')
  if (!response.successful || response.value.type !== 'table') return []
  const [row] = response.value.values
  return row?.length === names.length ? names.filter((_, i) => row[i] === 0) : []
}

/**
 * A name that no note has is empty in every row, and a condition such as !completed then keeps every note without a
 * word. Most often the field is one of tasks, while the rows of TABLE and LIST are notes.
 */
export async function missingFieldNote(api: DataviewApiLike, dql: string, origin?: string): Promise<string | undefined> {
  const read = namesRead(dql)
  const scan = scanFrom(dql)
  if (!read.size || scan.kind === 'unsure') return undefined
  const source = scan.kind === 'source' ? scan.source : ''
  let missing: string[]
  try {
    if (Array.from(api.pagePaths(source, origin ?? '')).length > MAX_NOTES) return undefined
    missing = await withoutValue(api, [...read.keys()].slice(0, MAX_NAMES), source, origin)
  } catch {
    return undefined
  }
  if (!missing.length) return undefined
  const fact = `No note that FROM selects has a value in the field${missing.length === 1 ? '' : 's'} ${missing.join(', ')}.`
  const ofTasks = missing.filter((name) => OF_TASKS.has(name.toLowerCase()))
  if (!ofTasks.length) return `${fact} \`fields\` lists the fields they have.`
  const negated = ofTasks.find((name) => read.get(name))
  return `${fact} The rows of TABLE and LIST are notes, not tasks${negated ? `, so !${negated} is true for every note` : ''}. For tasks use TASK, or add FLATTEN file.tasks AS t and write t.${ofTasks[0]}.`
}
