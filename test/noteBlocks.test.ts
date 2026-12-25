import { describe, expect, it } from 'vitest'
import { MAX_BLOCKS, scanNote } from '../src/dql/noteBlocks'

describe('scanNote', () => {
  it('finds dataview blocks with 1-based start lines and their DQL', () => {
    const note = ['# T', '', '```dataview', 'TABLE a', 'FROM "x"', '```', 'text', '~~~dataview', 'LIST', '~~~'].join('\n')
    expect(scanNote(note).blocks).toEqual([
      { line: 3, dql: 'TABLE a\nFROM "x"' },
      { line: 8, dql: 'LIST' },
    ])
  })
  it('skips frontmatter, including a fenced-looking line inside it', () => {
    const note = ['---', 'a: ```dataview', 'b: 1', '---', '```dataview', 'LIST', '```'].join('\n')
    expect(scanNote(note).blocks).toEqual([{ line: 5, dql: 'LIST' }])
  })
  it('does not see fences nested in longer fences or in other languages', () => {
    const note = ['````markdown', '```dataview', 'TABLE a', '```', '````', '```js', '```dataview', '```', '', '```dataview', 'LIST', '```'].join('\n')
    expect(scanNote(note).blocks.map((b) => b.line)).toEqual([10])
  })
  it('needs a matching close: a shorter fence does not close, an unclosed fence ends the scan', () => {
    const longer = ['````dataview', 'LIST', '```', 'still inside', '````'].join('\n')
    expect(scanNote(longer).blocks).toEqual([{ line: 1, dql: 'LIST\n```\nstill inside' }])
    const open = ['```dataview', 'LIST', '', '```dataview', 'TABLE a'].join('\n')
    expect(scanNote(open).blocks).toHaveLength(0)
  })
  it('accepts up to three spaces of indent, any case of the language, extra info after it, CRLF', () => {
    const note = '  ```Dataview title\r\nLIST\r\n  ```\r\n'
    expect(scanNote(note).blocks).toEqual([{ line: 1, dql: 'LIST' }])
  })
  it('lists dataviewjs blocks and inline queries as not executed, never as blocks', () => {
    const note = ['```dataviewjs', 'dv.table([], [])', '```', 'Today `= date(today)` and `$= dv.current()` but `code` is not', '```dataview', 'LIST', '```'].join('\n')
    const scan = scanNote(note)
    expect(scan.blocks).toEqual([{ line: 5, dql: 'LIST' }])
    expect(scan.unrun).toEqual([
      { line: 1, kind: 'dataviewjs', excerpt: 'dataviewjs block', code: 'dv.table([], [])' },
      { line: 4, kind: 'inline', excerpt: '`= date(today)`' },
      { line: 4, kind: 'inline', excerpt: '`$= dv.current()`' },
    ])
  })
  it('caps blocks at 20 and counts the rest', () => {
    const note = Array.from({ length: 25 }, (_, i) => `\`\`\`dataview\nLIST ${i}\n\`\`\``).join('\n')
    const scan = scanNote(note)
    expect(scan.blocks).toHaveLength(MAX_BLOCKS)
    expect(scan.extraBlocks).toBe(5)
    expect(scan.blocks[19].line).toBe(58)
  })
  it('returns nothing for an empty note', () => {
    expect(scanNote('')).toEqual({ blocks: [], extraBlocks: 0, unrun: [], extraUnrun: 0 })
  })
})
