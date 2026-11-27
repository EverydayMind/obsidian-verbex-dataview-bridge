/**
 * Extracts the FROM source text of a DQL query, conservatively.
 *
 * Grammar handled (Dataview 0.5.68 query/parse.ts sources): quoted folders "...", #tags,
 * [[links]] (incoming), outgoing([[link]]), negation with - or !, and/or/&/|, parentheses.
 * FROM is the first `from` word outside quotes, links and brackets; it ends at the next
 * WHERE / SORT / GROUP BY / FLATTEN / LIMIT word outside quotes, links and brackets.
 * Anything that is not one of the tokens above inside FROM (csv("..."), a stray word,
 * unbalanced brackets, an unterminated quote) makes the scan "unsure": the caller refuses
 * instead of guessing which notes a grouped query reads.
 */

export type FromScan =
  | { kind: 'none' }
  | { kind: 'source'; source: string }
  | { kind: 'unsure'; reason: string }

export type Token =
  | { type: 'str' | 'link' | 'tag' | 'word' | 'punct'; text: string; start: number; end: number; depth: number }

const CLAUSE_WORDS = new Set(['where', 'sort', 'group', 'flatten', 'limit'])
const WORD_START = /[\p{L}_]/u
const WORD_PART = /[\p{L}\p{N}_]/u
const TAG_PART = /[\p{L}\p{N}_/-]/u

/** Splits the query into tokens; returns undefined when a quote or link is unterminated. */
export function tokenize(dql: string): Token[] | undefined {
  const tokens: Token[] = []
  let depth = 0
  let i = 0
  while (i < dql.length) {
    const ch = dql[i]
    if (ch === '/' && dql[i + 1] === '/') {
      while (i < dql.length && dql[i] !== '\n') i++
      continue
    }
    if (/\s/.test(ch)) {
      i++
      continue
    }
    const start = i
    if (ch === '"') {
      i++
      while (i < dql.length && dql[i] !== '"') i += dql[i] === '\\' ? 2 : 1
      if (i >= dql.length) return undefined
      i++
      tokens.push({ type: 'str', text: dql.slice(start, i), start, end: i, depth })
    } else if (ch === '[' && dql[i + 1] === '[') {
      const close = dql.indexOf(']]', i + 2)
      if (close < 0) return undefined
      i = close + 2
      tokens.push({ type: 'link', text: dql.slice(start, i), start, end: i, depth })
    } else if (ch === '#' && i + 1 < dql.length && TAG_PART.test(dql[i + 1])) {
      i++
      while (i < dql.length && TAG_PART.test(dql[i])) i++
      tokens.push({ type: 'tag', text: dql.slice(start, i), start, end: i, depth })
    } else if (WORD_START.test(ch)) {
      i++
      while (i < dql.length && (WORD_PART.test(dql[i]) || (dql[i] === '-' && i + 1 < dql.length && WORD_PART.test(dql[i + 1])))) i++
      tokens.push({ type: 'word', text: dql.slice(start, i), start, end: i, depth })
    } else {
      i++
      if (ch === '(' || ch === '[' || ch === '{') {
        tokens.push({ type: 'punct', text: ch, start, end: i, depth })
        depth++
      } else if (ch === ')' || ch === ']' || ch === '}') {
        depth--
        tokens.push({ type: 'punct', text: ch, start, end: i, depth })
      } else tokens.push({ type: 'punct', text: ch, start, end: i, depth })
    }
  }
  return depth === 0 ? tokens : undefined
}

export function hasGroupBy(dql: string): boolean {
  const tokens = tokenize(dql) ?? []
  return tokens.some((t, i) => t.depth === 0 && t.type === 'word' && t.text.toLowerCase() === 'group' && tokens[i - 1]?.text !== '.' && tokens[i + 1]?.depth === 0 && tokens[i + 1]?.text.toLowerCase() === 'by')
}

export function validFrom(source: string): boolean {
  if (source.includes('//')) return false
  const scan = scanFrom(`FROM ${source}`)
  return scan.kind === 'source' && scan.source === source.trim()
}

export function scanFrom(dql: string): FromScan {
  const tokens = tokenize(dql)
  if (!tokens) return { kind: 'unsure', reason: 'unbalanced quote, link or bracket' }
  const isWord = (token: Token | undefined, word: string) =>
    !!token && token.type === 'word' && token.text.toLowerCase() === word
  const fromAt = tokens.findIndex(
    (token, index) => token.depth === 0 && isWord(token, 'from') && !(tokens[index - 1]?.text === '.'),
  )
  if (fromAt < 0) return { kind: 'none' }
  const collected: Token[] = []
  let j = fromAt + 1
  for (; j < tokens.length; j++) {
    const token = tokens[j]
    if (token.depth === 0 && token.type === 'word' && CLAUSE_WORDS.has(token.text.toLowerCase())) break
    collected.push(token)
  }
  if (!collected.length) return { kind: 'unsure', reason: 'FROM has no source' }
  // A clause word alone in the source (for example GROUP without BY) would already have ended it; check the rest.
  for (let k = 0; k < collected.length; k++) {
    const token = collected[k]
    if (token.type === 'str' || token.type === 'link' || token.type === 'tag') continue
    if (token.type === 'punct') {
      if ('()-!&|'.includes(token.text)) continue
      return { kind: 'unsure', reason: `unexpected "${token.text}" in FROM` }
    }
    const word = token.text.toLowerCase()
    if (word === 'and' || word === 'or') continue
    if (word === 'outgoing' && collected[k + 1]?.text === '(') continue
    return { kind: 'unsure', reason: `unsupported "${token.text}" in FROM` }
  }
  const first = collected[0]
  const last = collected[collected.length - 1]
  return { kind: 'source', source: dql.slice(first.start, last.end) }
}
