/** Finds fenced code blocks in a Markdown note. Pure text work; nothing here runs a query. */

export const MAX_BLOCKS = 20
export const MAX_LISTED_UNRUN = 20

export type DataviewBlock = { line: number; dql: string }
/** `code` is the text of a dataviewjs block. */
export type UnrunItem = { line: number; kind: 'dataviewjs' | 'inline'; excerpt: string; code?: string }
export type NoteScan = {
  blocks: DataviewBlock[]
  /** Dataview fenced blocks beyond MAX_BLOCKS. */
  extraBlocks: number
  unrun: UnrunItem[]
  extraUnrun: number
}

const OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/
const INLINE = /`(\$?=)[^`\n]*`/g

/** Number of leading lines that form a YAML frontmatter block (0 when there is none). */
function frontmatterLines(lines: string[]): number {
  if (lines[0]?.trimEnd() !== '---') return 0
  for (let i = 1; i < lines.length; i++) {
    const text = lines[i].trimEnd()
    if (text === '---' || text === '...') return i + 1
  }
  return 0
}

export function scanNote(markdown: string): NoteScan {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: DataviewBlock[] = []
  const unrun: UnrunItem[] = []
  let extraBlocks = 0
  let extraUnrun = 0
  const addUnrun = (item: UnrunItem) => {
    if (unrun.length < MAX_LISTED_UNRUN) unrun.push(item)
    else extraUnrun++
  }
  let i = frontmatterLines(lines)
  while (i < lines.length) {
    const open = OPEN.exec(lines[i])
    if (!open) {
      for (const match of lines[i].matchAll(INLINE)) addUnrun({ line: i + 1, kind: 'inline', excerpt: match[0].slice(0, 80) })
      i++
      continue
    }
    const fence = open[2]
    const info = open[3].trim()
    // A backtick fence cannot have a backtick in its info string; then the line is ordinary text.
    if (fence[0] === '`' && info.includes('`')) {
      for (const match of lines[i].matchAll(INLINE)) addUnrun({ line: i + 1, kind: 'inline', excerpt: match[0].slice(0, 80) })
      i++
      continue
    }
    const closeAt = findClose(lines, i + 1, fence)
    if (closeAt < 0) break // unclosed fence: the rest of the note is inside it and nothing there is a block
    const language = (info.split(/\s+/)[0] ?? '').toLowerCase()
    if (language === 'dataview') {
      if (blocks.length < MAX_BLOCKS) blocks.push({ line: i + 1, dql: lines.slice(i + 1, closeAt).join('\n') })
      else extraBlocks++
    } else if (language === 'dataviewjs') {
      addUnrun({ line: i + 1, kind: 'dataviewjs', excerpt: 'dataviewjs block', code: lines.slice(i + 1, closeAt).join('\n') })
    }
    i = closeAt + 1
  }
  return { blocks, extraBlocks, unrun, extraUnrun }
}

function findClose(lines: string[], from: number, fence: string): number {
  const char = fence[0]
  for (let i = from; i < lines.length; i++) {
    const text = lines[i].replace(/^ {0,3}/, '').trimEnd()
    if (text.length >= fence.length && text.split('').every((c) => c === char)) return i
  }
  return -1
}
