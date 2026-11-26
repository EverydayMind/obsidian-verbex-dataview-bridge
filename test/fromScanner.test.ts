import { describe, expect, it } from 'vitest'
import { scanFrom } from '../src/dql/fromScanner'

const source = (dql: string) => {
  const scan = scanFrom(dql)
  return scan.kind === 'source' ? scan.source : scan.kind
}

describe('scanFrom', () => {
  it('reads quoted folders, tags and links', () => {
    expect(source('TABLE a FROM "Projects" WHERE b')).toBe('"Projects"')
    expect(source('TABLE a FROM #project/active SORT a')).toBe('#project/active')
    expect(source('LIST FROM [[Home]] LIMIT 3')).toBe('[[Home]]')
    expect(source('LIST FROM outgoing([[Home]])')).toBe('outgoing([[Home]])')
    expect(source('LIST FROM [[Home#Section|alias]] GROUP BY file.folder')).toBe('[[Home#Section|alias]]')
  })
  it('handles negation, and/or, & and |, parentheses', () => {
    expect(source('TABLE a FROM "A" and -"A/Old" WHERE x')).toBe('"A" and -"A/Old"')
    expect(source('TABLE a FROM ("A" OR #t) AND !"B" SORT a')).toBe('("A" OR #t) AND !"B"')
    expect(source('TABLE a FROM #a & #b | #c')).toBe('#a & #b | #c')
  })
  it('handles clauses and FROM on separate lines, in any case', () => {
    const dql = 'TABLE rows.file.link\nfrom\n  "Projects"\n  and #x\nGroup\nBy file.folder'
    expect(source(dql)).toBe('"Projects"\n  and #x')
    expect(source('TABLE a\nFROM "p"\r\nwhere a\r\nsort b\nflatten c\nlimit 4')).toBe('"p"')
  })
  it('stops at each clause keyword', () => {
    for (const clause of ['WHERE x', 'SORT x', 'GROUP BY x', 'FLATTEN x', 'LIMIT 3'])
      expect(source(`TABLE a FROM "p" ${clause}`), clause).toBe('"p"')
  })
  it('ignores keywords inside quotes, links, tags and brackets', () => {
    expect(source('TABLE a FROM "where from sort group by" WHERE x')).toBe('"where from sort group by"')
    expect(source('TABLE a FROM [[from where limit]] SORT a')).toBe('[[from where limit]]')
    expect(source('TABLE a FROM #sort and #limit WHERE x')).toBe('#sort and #limit')
    expect(source('TABLE "FROM \\"x\\"" AS t, [[from]] AS l FROM "real"')).toBe('"real"')
    expect(source('TABLE contains([1, 2], 3) AS c FROM "x" WHERE y')).toBe('"x"')
  })
  it('does not treat a field named from, or a dotted .from, as FROM', () => {
    expect(source('TABLE x.from AS f FROM "real"')).toBe('"real"')
  })
  it('returns none without FROM', () => {
    expect(scanFrom('TABLE a WHERE b GROUP BY c').kind).toBe('none')
    expect(scanFrom('TABLE "FROM x" AS t').kind).toBe('none')
  })
  it('is unsure about anything it does not fully understand', () => {
    for (const dql of [
      'TABLE a FROM csv("x.csv") WHERE b',
      'TABLE a FROM "unterminated WHERE b',
      'TABLE a FROM [[open WHERE b',
      'TABLE a FROM WHERE b',
      'TABLE a FROM',
      'TABLE a FROM ("A" WHERE b',
      'TABLE a FROM folder WHERE b',
      'TABLE a FROM "A" xor "B"',
      'TABLE a FROM "A" , "B"',
      'TABLE a FROM "A" from "B"',
      'TABLE a FROM outgoing "B"',
    ])
      expect(scanFrom(dql).kind, dql).toBe('unsure')
  })
})
